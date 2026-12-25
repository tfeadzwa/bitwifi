import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

test('PostgreSQL-compatible embedded SQL and API: catalog, duplicate order, callback and verification', async () => {
  const db = new PGlite();
  let server;
  try {
    await db.exec('CREATE TABLE schema_migrations (name text PRIMARY KEY)');
    await db.exec(
      await readFile(new URL('../database/migrations/001_initial.sql', import.meta.url), 'utf8'),
    );
    await db.query('INSERT INTO schema_migrations VALUES ($1)', ['001_initial.sql']);
    let providerCalls = 0;
    let paid = false;
    const provider = {
      async makeEcocashPayment() {
        providerCalls++;
        return { referenceNumber: 'sandbox-ref', transactionStatus: 'PENDING' };
      },
      async checkPayment() {
        return {
          referenceNumber: 'sandbox-ref',
          transactionStatus: paid ? 'SUCCESS' : 'PENDING',
          amountDetails: { amount: 1, currencyCode: 'USD' },
        };
      },
    };
    const config = loadConfig({
      ENABLE_SANDBOX_PAYMENTS: 'true',
      PESEPAY_INTEGRATION_KEY: 'fake-key',
      PESEPAY_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef',
    });
    server = createApp({ db, config, provider }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const catalog = await (await fetch(base + '/api/v1/packages')).json();
    assert.equal(catalog.packages.length, 7);
    const idempotencyKey = randomUUID();
    const post = (path, body, headers = {}) =>
      fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      });
    const create = () =>
      post(
        '/api/v1/sandbox/orders',
        { packageId: '1-hour', customerPhone: '0770000000', amountCents: 1 },
        { 'Idempotency-Key': idempotencyKey },
      );
    const responses = await Promise.all([create(), create()]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
    const orders = await Promise.all(responses.map((r) => r.json()));
    assert.equal(orders[0].id, orders[1].id);
    assert.equal(orders[0].amountCents, 100); // client price ignored
    assert.equal(providerCalls, 1);
    const callback = '/api/v1/sandbox/pesepay/result';
    const forged = { referenceNumber: 'sandbox-ref', transactionStatus: 'SUCCESS' };
    assert.equal((await post(callback, forged)).status, 401);
    assert.equal((await post(callback, forged, { authorization: 'fake-key' })).status, 202);
    const path = '/api/v1/sandbox/orders/' + orders[0].id;
    assert.equal((await (await fetch(base + path)).json()).state, 'AWAITING_VERIFICATION');
    paid = true;
    const verified = await post(path + '/verify', {});
    assert.equal(verified.status, 200);
    assert.equal((await verified.json()).state, 'PAID');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM sandbox_orders')).rows[0].n, 1);
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await db.close();
  }
});
