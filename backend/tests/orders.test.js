import test from 'node:test';
import assert from 'node:assert/strict';
import { OrderService } from '../src/services/orders.js';
import { randomUUID } from 'node:crypto';

// Minimal in-memory database double: real PostgreSQL migration tests are separate.
function fakeDb() {
  const rows = new Map();
  const pkg = { id: '1-hour', price_cents: 100, currency: 'USD' };
  return {
    rows,
    async query(sql, values = []) {
      let row;
      if (sql.includes('WHERE idempotency_key ='))
        return { rows: [...rows.values()].filter((o) => o.idempotency_key === values[0]) };
      if (sql.includes('FROM wifi_packages')) return { rows: values[0] === pkg.id ? [pkg] : [] };
      if (sql.includes('INSERT INTO sandbox_orders')) {
        if ([...rows.values()].some((o) => o.idempotency_key === values[1])) return { rows: [] };
        row = {
          id: values[0],
          idempotency_key: values[1],
          package_id: values[2],
          customer_phone: values[3],
          amount_cents: values[4],
          currency: values[5],
          state: 'CREATED',
        };
        rows.set(row.id, row);
        return { rows: [row] };
      }
      row = rows.get(values[0]);
      if (sql.includes('SELECT * FROM sandbox_orders WHERE id ='))
        return { rows: row ? [row] : [] };
      if (sql.includes("SET state='PAYMENT_UNKNOWN'")) row.state = 'PAYMENT_UNKNOWN';
      else if (sql.includes('SET provider_reference='))
        Object.assign(row, {
          provider_reference: values[1],
          provider_status: values[2],
          state: 'AWAITING_VERIFICATION',
        });
      else if (sql.includes('SET state=$2'))
        Object.assign(row, { state: values[1], provider_status: values[2] });
      else throw new Error('unexpected SQL: ' + sql);
      return { rows: [] };
    },
  };
}

test('order submitted only once for duplicate idempotency key; separate verification changes state', async () => {
  const db = fakeDb();
  let attempts = 0,
    orderId;
  const service = new OrderService(db, {
    async makeEcocashPayment(input) {
      attempts++;
      orderId = input.id;
      return { referenceNumber: 'test-ref', transactionStatus: 'SUCCESS' };
    },
    async checkPayment() {
      return {
        referenceNumber: 'test-ref',
        merchantReference: orderId,
        transactionStatus: 'SUCCESS',
        amountDetails: { amount: 1, currencyCode: 'USD' },
      };
    },
  });
  const request = {
    packageId: '1-hour',
    customerPhone: '0770000000',
    idempotencyKey: randomUUID(),
  };
  const first = await service.create(request);
  assert.equal(first.order.state, 'AWAITING_VERIFICATION');
  const repeat = await service.create(request);
  assert.equal(repeat.created, false);
  assert.equal(repeat.order.id, first.order.id);
  assert.equal(attempts, 1);
  await assert.rejects(
    service.create({ ...request, customerPhone: '0780000000' }),
    /different request/,
  );
  assert.equal((await service.verify(orderId)).state, 'PAID');
});

test('ambiguous gateway submission is never automatically retried', async () => {
  const db = fakeDb();
  let attempts = 0;
  const service = new OrderService(db, {
    async makeEcocashPayment() {
      attempts++;
      throw new Error('timeout');
    },
  });
  const request = {
    packageId: '1-hour',
    customerPhone: '0770000000',
    idempotencyKey: randomUUID(),
  };
  const first = await service.create(request);
  assert.equal(first.order.state, 'PAYMENT_UNKNOWN');
  await service.create(request);
  assert.equal(attempts, 1);
  await assert.rejects(service.verify(first.order.id), /Reconcile/);
});
