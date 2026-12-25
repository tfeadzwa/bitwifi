import { randomUUID } from 'node:crypto';
import { classifyVerification } from './verification.js';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const isUuid = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function normalizePhone(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'customerPhone is required.');
  const phone = value.replace(/[\s-]/g, '').replace(/^\+?263/, '0');
  if (!/^07\d{8}$/.test(phone)) throw new HttpError(400, 'Use a valid Zimbabwe mobile number.');
  return phone;
}
export function publicOrder(row) {
  return {
    id: row.id,
    packageId: row.package_id,
    currency: row.currency,
    amountCents: row.amount_cents,
    state: row.state,
    providerStatus: row.provider_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sandbox: true,
  };
}

export class OrderService {
  constructor(db, provider) {
    this.db = db;
    this.provider = provider;
  }
  async get(id) {
    if (!isUuid(id)) throw new HttpError(400, 'Invalid order ID.');
    const row = (await this.db.query('SELECT * FROM sandbox_orders WHERE id = $1', [id])).rows[0];
    if (!row) throw new HttpError(404, 'Sandbox order not found.');
    return row;
  }

  async create({ packageId, customerPhone, idempotencyKey }) {
    if (!isUuid(idempotencyKey)) throw new HttpError(400, 'Supply a UUID Idempotency-Key header.');
    const phone = normalizePhone(customerPhone);
    if (typeof packageId !== 'string') throw new HttpError(400, 'packageId is required.');
    const existing = (
      await this.db.query('SELECT * FROM sandbox_orders WHERE idempotency_key = $1', [
        idempotencyKey,
      ])
    ).rows[0];
    if (existing) return this.existing(existing, packageId, phone);

    const pkg = (
      await this.db.query('SELECT * FROM wifi_packages WHERE id = $1 AND active = true', [
        packageId,
      ])
    ).rows[0];
    if (!pkg) throw new HttpError(404, 'Wi-Fi package not found.');
    if (pkg.price_cents < 100 || pkg.price_cents > 50000) {
      throw new HttpError(
        422,
        'EcoCash USD is not available for this package (documented minimum $1).',
      );
    }
    const id = randomUUID();
    const insert = await this.db.query(
      `INSERT INTO sandbox_orders (id, idempotency_key, package_id, customer_phone, amount_cents, currency, state)
       VALUES ($1,$2,$3,$4,$5,$6,'CREATED')
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
      [id, idempotencyKey, pkg.id, phone, pkg.price_cents, pkg.currency],
    );
    if (!insert.rows.length) {
      const row = (
        await this.db.query('SELECT * FROM sandbox_orders WHERE idempotency_key = $1', [
          idempotencyKey,
        ])
      ).rows[0];
      return this.existing(row, packageId, phone);
    }

    // Never retry an ambiguous gateway submission automatically.
    // A network failure can mean the provider has already accepted the order.
    let result;
    try {
      result = await this.provider.makeEcocashPayment({
        id,
        customerPhone: phone,
        priceCents: pkg.price_cents,
        currency: pkg.currency,
      });
      if (typeof result?.referenceNumber !== 'string' || !result.referenceNumber)
        throw new Error('Missing reference');
    } catch {
      await this.db.query(
        "UPDATE sandbox_orders SET state='PAYMENT_UNKNOWN', updated_at=now() WHERE id=$1",
        [id],
      );
      return { order: await this.get(id), created: true };
    }
    await this.db.query(
      `UPDATE sandbox_orders SET provider_reference=$2, provider_status=$3,
       state='AWAITING_VERIFICATION', updated_at=now() WHERE id=$1`,
      [id, result.referenceNumber, result.transactionStatus ?? null],
    );
    return { order: await this.get(id), created: true };
  }

  existing(row, packageId, phone) {
    if (!row || row.package_id !== packageId || row.customer_phone !== phone) {
      throw new HttpError(409, 'Idempotency-Key already used for a different request.');
    }
    return { order: row, created: false };
  }

  async verify(id) {
    const order = await this.get(id);
    if (['PAID', 'FAILED', 'REVIEW_REQUIRED'].includes(order.state)) return order;
    if (!order.provider_reference)
      throw new HttpError(
        409,
        'No provider reference. Reconcile in the sandbox dashboard before attempting another payment.',
      );
    let result;
    try {
      result = await this.provider.checkPayment(order.provider_reference);
    } catch {
      throw new HttpError(
        502,
        'Cannot verify the sandbox payment right now. Retry verification, not payment.',
      );
    }
    const next = classifyVerification(order, result);
    await this.db.query(
      `UPDATE sandbox_orders SET state=$2, provider_status=$3, updated_at=now()
       WHERE id=$1 AND state IN ('CREATED','AWAITING_VERIFICATION','PAYMENT_UNKNOWN')`,
      [id, next, typeof result?.transactionStatus === 'string' ? result.transactionStatus : null],
    );
    return this.get(id);
  }

  async byReference(reference) {
    return (
      await this.db.query('SELECT id FROM sandbox_orders WHERE provider_reference = $1', [
        reference,
      ])
    ).rows[0];
  }
}
