import { createHash } from 'node:crypto';
import { one, transaction } from '../db/transaction.js';
import { HttpError, isUuid, normalizePhone } from './orders.js';
import { allocate, reserve } from './inventory.js';
import { classifyVerification, verifiedLivePayment } from './verification.js';
import { pinProfile, queueVerified, issueNext, simulatedIssuer } from './issuance.js';
import { liveIssuer } from './ruijie-sync.js';

// Only an explicitly provisioned live payment adapter can select real issuance.
// Neither the local environment nor a request can promote a test provider.
export function createCheckout(db, provider, config) {
  if (provider.environment === 'live') {
    if (config.voucherMode !== 'ruijie' || config.nodeEnv !== 'production')
      throw Error('Live issuance requires production configuration');
    return new Checkout(db, provider, 'live', liveIssuer(db, config.ruijie));
  }
  if (config.voucherMode === 'ruijie') throw Error('Live payment provider required');
  return new Checkout(
    db,
    provider,
    config.enableSandboxPayments ? 'sandbox' : 'mock',
    config.voucherMode === 'ruijie-simulated' ? simulatedIssuer() : null,
  );
}

export function digest(token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
    throw new HttpError(401, 'Private token required.');
  return createHash('sha256').update(token).digest('hex');
}
export const eligible = (cents) => cents >= 100 && cents <= 50000;
export function summary(row) {
  return {
    id: row.id,
    mode: row.mode,
    packageId: row.package_id,
    amountCents: row.amount_cents,
    currency: row.currency,
    state: row.state,
    voucherStatus: row.voucher_status ?? (row.state === 'PAID' ? 'ISSUED' : null),
    smsStatus: row.sms_status ?? null,
  };
}
async function record(c, id, event) {
  await c.query('INSERT INTO payment_events(order_id,event) VALUES($1,$2)', [id, event]);
}

export class Checkout {
  constructor(db, provider, mode, issuer = null) {
    if (mode === 'live' && (provider.environment !== 'live' || issuer?.live !== true))
      throw Error('Live payment and issuance providers required');
    if (issuer && issuer.live !== (mode === 'live')) throw Error('Voucher issuer mode mismatch');
    this.issuer = issuer;
    this.db = db;
    this.provider = provider;
    this.mode = mode;
  }
  async fulfill(orderId = null) {
    return issueNext(this.db, this.mode, this.issuer, orderId);
  }

  async create(body, key, token, quote = null) {
    const hash = digest(token);
    if (
      !isUuid(key) ||
      typeof body?.packageId !== 'string' ||
      Object.keys(body).some((k) => !['packageId', 'customerPhone'].includes(k))
    )
      throw new HttpError(400, 'Supply UUID Idempotency-Key, packageId and customerPhone only.');
    const phone = normalizePhone(body.customerPhone);
    if (!/^07[789]/.test(phone)) throw new HttpError(422, 'EcoCash requires an Econet number.');
    if (this.provider.testNumbersOnly && !['0777777777', '0770000000'].includes(phone))
      throw new HttpError(422, 'Use a documented sandbox phone number.');
    const { packageId } = body;
    const initial = await transaction(this.db, async (c) => {
      // Serialize retries before deciding whether a new reservation is needed.
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key.toLowerCase()]);
      const existing = await one(
        c,
        'SELECT o.*,r.state voucher_status FROM orders o LEFT JOIN ruijie_issuance r ON r.order_id=o.id WHERE o.idempotency_key=$1',
        [key],
      );
      if (existing) {
        if (
          existing.token_hash !== hash ||
          existing.customer_phone !== phone ||
          existing.package_id !== packageId ||
          existing.mode !== this.mode
        )
          throw new HttpError(409, 'Conflicting idempotency key.');
        return { created: false, row: existing };
      }
      const pkg = await one(c, 'SELECT * FROM wifi_packages WHERE id=$1 AND active FOR SHARE', [
        packageId,
      ]);
      if (!pkg) throw new HttpError(404, 'Package unavailable.');
      if (
        quote &&
        (pkg.id !== quote.id ||
          pkg.price_cents !== quote.cents ||
          pkg.currency !== quote.currency ||
          pkg.duration_minutes !== quote.minutes)
      )
        throw new HttpError(409, 'Package terms changed. Check the price before continuing.');
      if (!(this.provider.accepts?.(pkg.price_cents) ?? eligible(pkg.price_cents)))
        throw new HttpError(422, 'EcoCash unavailable for this amount.');
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))', [phone]);
      if (
        await one(
          c,
          "SELECT 1 FROM orders WHERE customer_phone=$1 AND created_at>now()-interval '5 minutes' OFFSET 4 LIMIT 1",
          [phone],
        )
      )
        throw new HttpError(429, 'Too many recent orders.');
      const row = await one(
        c,
        `INSERT INTO orders(mode,package_id,package_name,customer_phone,amount_cents,currency,token_hash,idempotency_key,state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,'SUBMITTING') ON CONFLICT(token_hash) DO NOTHING RETURNING *`,
        [this.mode, packageId, pkg.name, phone, pkg.price_cents, pkg.currency, hash, key],
      );
      if (!row) throw new HttpError(409, 'Use a fresh private token for each order.');
      if (this.issuer) await pinProfile(c, row, pkg, this.issuer);
      else await reserve(c, row);
      await record(c, row.id, this.issuer ? 'PROFILE_SELECTED' : 'RESERVED');
      return { created: true, row };
    });
    if (!initial.created) return initial;
    const { row } = initial;
    // A committed SUBMITTING order is never resubmitted, even after a crash.
    let ref;
    try {
      const response = await this.provider.makeEcocashPayment({
        id: row.id,
        customerPhone: phone,
        priceCents: row.amount_cents,
        currency: row.currency,
      });
      if (typeof response?.referenceNumber === 'string' && response.referenceNumber.trim())
        ref = response.referenceNumber;
    } catch {
      /* No reliable reference. Hold for operator reconciliation. */
    }
    try {
      return await this.submitted(row.id, ref);
    } catch (e) {
      if (e.code !== '23505') throw e;
      return this.submitted(row.id, null);
    }
  }
  async submitted(id, ref) {
    return transaction(this.db, async (c) => {
      const row = await one(
        c,
        `UPDATE orders SET provider_reference=$2,state=CASE WHEN $2::text IS NULL THEN 'PAYMENT_UNKNOWN' ELSE 'AWAITING_VERIFICATION' END,
 next_check=CASE WHEN $2::text IS NOT NULL THEN now()+interval '2 seconds' END WHERE id=$1 AND state='SUBMITTING' RETURNING *`,
        [id, ref ?? null],
      );
      await record(c, id, row.state);
      if (this.issuer) row.voucher_status = 'WAITING';
      return { created: true, row };
    });
  }
  async read(id, token) {
    if (!isUuid(id)) throw new HttpError(400, 'Invalid order ID.');
    const row = await one(
      this.db,
      `SELECT o.*,r.state voucher_status,(SELECT state FROM notifications WHERE order_id=o.id ORDER BY id DESC LIMIT 1) sms_status
 FROM orders o LEFT JOIN ruijie_issuance r ON r.order_id=o.id WHERE o.id=$1 AND token_hash=$2 AND o.mode=$3`,
      [id, digest(token), this.mode],
    );
    if (!row) throw new HttpError(404, 'Order unavailable.');
    return row;
  }
  async voucher(row) {
    const item = await one(
      this.db,
      "SELECT v.code FROM fulfilled_vouchers v JOIN orders o ON o.id=v.order_id WHERE o.id=$1 AND o.state='PAID'",
      [row.id],
    );
    if (!item) throw new HttpError(409, 'Voucher unavailable.');
    return item;
  }
  async resend(row) {
    await transaction(this.db, async (c) => {
      await one(c, 'SELECT id FROM orders WHERE id=$1 FOR UPDATE', [row.id]);
      const added = await one(
        c,
        `INSERT INTO notifications(order_id,kind)
 SELECT order_id,'RECOVERY' FROM fulfilled_vouchers WHERE order_id=$1
 AND EXISTS(SELECT FROM orders WHERE id=$1 AND state='PAID')
 AND NOT EXISTS(SELECT FROM notifications WHERE order_id=$1 AND (state IN ('SENDING','REVIEW','QUEUED','RETRY') OR (kind='RECOVERY' AND created_at>now()-interval '10 minutes')))
 RETURNING id`,
        [row.id],
      );
      if (!added) throw new HttpError(409, 'Recovery unavailable or recently requested.');
    });
  }
  async signal(reference) {
    await this.db.query(
      `UPDATE orders SET next_check=now() WHERE provider_reference=$1 AND mode=$2
 AND state='AWAITING_VERIFICATION' AND next_check>now() AND next_check<now()+interval '50 seconds'`,
      [reference, this.mode],
    );
  }
  async reconcile(orderId = null) {
    // Lease a single due payment. No open transaction during provider I/O.
    const order = await one(
      this.db,
      `UPDATE orders SET next_check=now()+interval '90 seconds',checks=checks+1
 WHERE id=(SELECT id FROM orders WHERE mode=$1 AND next_check<=now() AND state='AWAITING_VERIFICATION'
 AND ($2::uuid IS NULL OR id=$2)
 ORDER BY next_check LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
      [this.mode, orderId],
    );
    if (!order) return false;
    let result;
    try {
      result = await this.provider.checkPayment(order.provider_reference);
    } catch {
      result = null;
    }
    let state = result ? classifyVerification(order, result) : 'AWAITING_VERIFICATION';
    if (
      this.mode === 'live' &&
      state === 'PAID' &&
      !verifiedLivePayment(order, result, this.provider.resultUrl)
    )
      state = 'REVIEW_REQUIRED';
    const status = typeof result?.transactionStatus === 'string' ? result.transactionStatus : null;
    if (state === 'FAILED' && status === 'CANCELLED') state = 'CANCELLED';
    if (state === 'FAILED' && status === 'REVERSED') state = 'REVERSED';
    if (state === 'FAILED' && status === 'TIME_OUT') state = 'AWAITING_VERIFICATION';
    await transaction(this.db, async (c) => {
      const current = await one(
        c,
        "SELECT *,reserved_until<=now() expired,created_at<now()-interval '24 hours' stale FROM orders WHERE id=$1 FOR UPDATE",
        [order.id],
      );
      if (current.state !== 'AWAITING_VERIFICATION' || current.checks !== order.checks) return;
      if (state === 'AWAITING_VERIFICATION' && current.stale) state = 'REVIEW_REQUIRED';
      if (state === 'PAID' && !(await queueVerified(c, order))) await allocate(c, order.id);
      if (['FAILED', 'CANCELLED', 'REVERSED', 'REVIEW_REQUIRED'].includes(state)) {
        await c.query(
          "UPDATE ruijie_issuance SET state=$2,updated_at=now() WHERE order_id=$1 AND state='WAITING'",
          [order.id, state === 'REVIEW_REQUIRED' ? 'REVIEW' : 'CANCELLED'],
        );
      }
      if (['FAILED', 'CANCELLED', 'REVERSED'].includes(state))
        await c.query(
          "UPDATE vouchers SET state='AVAILABLE',order_id=NULL WHERE order_id=$1 AND state='RESERVED'",
          [order.id],
        );
      const delay = current.expired ? 300 : Math.min(60, 5 * order.checks);
      await c.query(
        `UPDATE orders SET state=$2,provider_status=$3,paid_at=CASE WHEN $2='PAID' THEN now() END,
 next_check=CASE WHEN $2='AWAITING_VERIFICATION' THEN now()+$4::int*interval '1 second' END WHERE id=$1`,
        [order.id, state, status, delay],
      );
      await record(c, order.id, result ? state : 'CHECK_UNAVAILABLE');
    });
    return true;
  }
}

export class MockPayments {
  async makeEcocashPayment({ id, priceCents }) {
    return { referenceNumber: 'mock/' + id + '/' + priceCents };
  }
  async checkPayment(referenceNumber) {
    const [, merchantReference, cents] = referenceNumber.split('/');
    return {
      referenceNumber,
      merchantReference,
      transactionStatus: 'SUCCESS',
      amountDetails: { amount: Number(cents) / 100, currencyCode: 'USD' },
    };
  }
}
