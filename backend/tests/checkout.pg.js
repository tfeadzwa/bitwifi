import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { Checkout, MockPayments } from '../src/services/checkout.js';
import { loadConfig } from '../src/config/env.js';
import { createAdmin } from '../src/services/admin.js';
import { deliver, mockSms } from '../src/services/sms.js';
import { one } from '../src/db/transaction.js';
import { sweep, startWorkers } from '../src/jobs/worker.js';
import { budget, sync } from '../src/services/ruijie-sync.js';
import { issuanceChecks } from './issuance.pg.js';

const secret = () => randomBytes(32).toString('hex');
test('PostgreSQL checkout with injected providers', async (t) => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.PGHOST));
  const schema = 'test_' + randomBytes(12).toString('hex');
  const db = new pg.Pool({ database: 'bitwifi_test', options: '-c search_path=' + schema });
  let server;
  t.after(async () => {
    server?.close();
    try {
      await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    } finally {
      await db.end();
    }
  });
  assert.equal((await one(db, 'SELECT current_database() AS name')).name, 'bitwifi_test');
  await db.query('CREATE SCHEMA ' + schema);
  const dir = new URL('../database/migrations/', import.meta.url);
  await db.query('CREATE TABLE schema_migrations(name text PRIMARY KEY)');
  for (const name of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) {
    await db.query(await readFile(new URL(name, dir), 'utf8'));
    await db.query('INSERT INTO schema_migrations VALUES($1)', [name]);
  }
  const mock = new MockPayments();
  let submissions = 0,
    checks = 0,
    scenario = 'SUCCESS';
  const provider = {
    async makeEcocashPayment(params) {
      submissions++;
      if (scenario === 'ambiguous') throw Error();
      return mock.makeEcocashPayment(params);
    },
    async checkPayment(ref) {
      checks++;
      if (scenario === 'outage') throw Error();
      const result = await mock.checkPayment(ref);
      if (scenario === 'mismatch') result.amountDetails.amount = 0.01;
      else result.transactionStatus = scenario;
      return result;
    },
  };
  const checkout = new Checkout(db, provider, 'sandbox');
  const config = loadConfig({
    PAYMENT_MODE: 'sandbox',
    PESEPAY_INTEGRATION_KEY: 'fixture',
    PESEPAY_ENCRYPTION_KEY: secret().slice(0, 32),
  });
  server = createApp({ config, db, checkout, provider }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const call = async (path, token, body, key, method) => {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = token === 'fixture' ? token : 'Bearer ' + token;
    if (key) headers['idempotency-key'] = key;
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1' + path, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers,
      body: JSON.stringify(body),
    });
    const json = response.headers.get('content-type').includes('json');
    const data = json ? await response.json() : await response.text();
    return { status: response.status, data: json ? (data.data ?? data) : data };
  };
  const password = secret();
  let admin;
  const batch = { packageId: '2-days', label: 'First', csv: 'code\nTEST-ONE' };
  await t.test('admin roles, authentication, CSV validation and rollback', async () => {
    assert.equal((await call('/admin/orders')).status, 401);
    for (const role of ['admin', 'viewer']) {
      await createAdmin(db, role, password, role);
      const login = await call('/admin/auth/login', null, { username: role, password });
      assert.equal(login.status, 200);
      if (role === 'admin') admin = login.data.token;
      else
        assert.equal((await call('/admin/vouchers/import', login.data.token, batch)).status, 403);
    }
    const upload = (body) => call('/admin/vouchers/import', admin, body);
    assert.equal((await upload({ ...batch, csv: 'code\nreal-code' })).status, 400);
    assert.equal((await upload(batch)).status, 201);
    assert.equal(
      (await upload({ ...batch, label: 'Another', csv: 'code\nTEST-TWO\nTEST-ONE' })).status,
      409,
    );
    assert.equal((await one(db, 'SELECT count(*)::int AS n FROM vouchers')).n, 1);
    assert.equal(
      (
        await call('/admin/packages', admin, {
          id: 'trial',
          name: 'Trial',
          priceCents: 200,
          durationMinutes: 90,
        })
      ).status,
      201,
    );
    assert.equal(
      (await call('/admin/packages/trial', admin, { priceCents: 250 }, null, 'PATCH')).status,
      200,
    );
    assert.equal((await call('/packages/trial')).data.priceCents, 250);
  });
  await t.test(
    'protected Ruijie snapshot accepts finite quotas without mixing live and mock stock',
    async () => {
      assert.equal((await call('/admin/ruijie')).status, 401);
      assert.equal((await call('/admin/ruijie', admin)).data.syncedAt, null);
      const cloud = {
        async profiles() {
          return [
            {
              profileId: 'a',
              name: 'Daily',
              minutes: 1440,
              durationMode: 0,
              quotaMB: 500,
              devices: 1,
            },
            { profileId: 'b', name: '30min', minutes: 30, durationMode: 0, quotaMB: 0, devices: 1 },
            { profileId: 'c', name: 'Recurring', minutes: 60, durationMode: 1, quotaMB: 0 },
          ];
        },
        async inventory() {
          return { total: 12, unused: 10 };
        },
      };
      await sync(db, cloud, 42);
      const snapshot = (await call('/admin/ruijie', admin)).data;
      const byId = (id) => snapshot.packages.find((p) => p.id === id);
      assert.equal(byId('1-day').status, 'MATCHED');
      assert.equal(byId('5-days'), undefined);
      assert.equal(byId('1-hour').status, 'NO_DURATION_MATCH');
      assert.deepEqual(byId('30-minutes').candidates, ['b']);
      assert.equal(snapshot.inventory.unused, 10);
      assert.equal((await one(db, 'SELECT count(*)::int AS n FROM vouchers')).n, 1);
      cloud.inventory = async () => {
        throw Error('interrupted');
      };
      await assert.rejects(sync(db, cloud, 42), /interrupted/);
      assert.deepEqual((await call('/admin/ruijie', admin)).data, snapshot);
      const charge = budget(db);
      await charge();
      await db.query(
        "INSERT INTO ruijie_requests SELECT now()-interval '2 hours' FROM generate_series(1,4500)",
      );
      await assert.rejects(charge(), /budget/);
    },
  );
  const body = { customerPhone: '0770000000', packageId: '2-days' };
  const key = randomUUID(),
    token = secret();
  let path, id;
  await t.test('invalid selections, amount manipulation and method limits', async () => {
    for (const [change, expected] of [
      [{ amountCents: 1 }, 400],
      [{ packageId: 'invalid' }, 404],
      [{ packageId: '5-days' }, 404],
      [{ customerPhone: 'bad' }, 400],
      [{ packageId: '30-minutes' }, 422],
    ]) {
      assert.equal((await call('/orders', token, { ...body, ...change }, key)).status, expected);
    }
    assert.equal((await call('/payment-methods?packageId=30-minutes')).data[0].enabled, false);
    assert.equal((await call('/packages/5-days')).status, 404);
    assert.equal((await call('/payment-methods?packageId=5-days')).status, 404);
  });
  await t.test('competing reservations and idempotent submission', async () => {
    const attempt = () => call('/orders', token, body, key);
    const responses = await Promise.all([attempt(), attempt()]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 201]);
    id = responses[0].data.id;
    path = '/orders/' + id;
    assert.equal(responses[1].data.id, id);
    assert.equal((await call('/orders', secret(), body, randomUUID())).status, 409);
    assert.equal(submissions, 1);
    assert.equal((await call(path + '/voucher')).status, 401);
    assert.equal((await call(path + '/voucher', secret())).status, 404);
    assert.equal((await call(path + '/voucher', token)).status, 409);
  });
  const due = async () => {
    await db.query("UPDATE orders SET next_check=now() WHERE state='AWAITING_VERIFICATION'");
    await checkout.reconcile();
  };
  await t.test(
    'forged and repeated callbacks, pending, outage, late success and atomic outbox',
    async () => {
      const hook = '/webhooks/pesepay';
      const msg = {
        referenceNumber: (await checkout.read(id, token)).provider_reference,
        transactionStatus: 'SUCCESS',
      };
      assert.equal((await call(hook, null, msg)).status, 401);
      for (let i = 0; i < 2; i++) assert.equal((await call(hook, 'fixture', msg)).status, 202);
      assert.equal((await call(path + '/status', token)).data.state, 'AWAITING_VERIFICATION');
      assert.equal(checks, 0);
      for (scenario of ['PENDING', 'outage']) {
        await due();
        assert.equal((await call(path, token)).data.state, 'AWAITING_VERIFICATION');
      }
      await db.query("UPDATE orders SET reserved_until=now()-interval '1 hour',next_check=now()");
      scenario = 'SUCCESS';
      await Promise.all([checkout.reconcile(), checkout.reconcile()]);
      assert.equal((await call(path, token)).data.state, 'PAID');
      await call(hook, 'fixture', msg);
      assert.equal(await checkout.reconcile(), false);
      assert.equal((await one(db, 'SELECT count(*)::int n FROM notifications')).n, 1);
      assert.equal((await call(path + '/voucher', token)).data.code, 'TEST-ONE');
      assert.match((await call(path + '/voucher/download', token)).data, /TEST-ONE/);
    },
  );
  await t.test('SMS retry, safe recovery, ambiguous submission and voucher retention', async () => {
    await deliver(db, {
      async sendSMS() {
        throw Object.assign(Error(), { notSubmitted: true });
      },
    });
    assert.equal((await call(path, token)).data.smsStatus, 'RETRY');
    assert.equal(await deliver(db, mockSms('mock')), false);
    await db.query('UPDATE notifications SET due=now()');
    await deliver(db, {
      async sendSMS(_phone, text) {
        assert.match(text, /USD 1.00.*TEST-ONE/);
        return { reference: 'receipt', state: 'QUEUED_FOR_SENDING' };
      },
    });
    assert.equal((await call(path, token)).data.smsStatus, 'QUEUED_FOR_SENDING');
    assert.equal((await call(path + '/voucher/resend', token, {})).status, 202);
    assert.equal((await call(path + '/voucher/resend', token, {})).status, 409);
    await deliver(db, {
      async sendSMS() {
        throw Error('unknown');
      },
    });
    assert.equal((await call(path, token)).data.smsStatus, 'REVIEW');
    assert.equal((await call(path + '/voucher', token)).data.code, 'TEST-ONE');
  });
  await t.test(
    'two independent buyers for one voucher, failure, cancellation, missing callback and mismatch',
    async () => {
      await call('/admin/vouchers/import', admin, {
        ...batch,
        label: 'more',
        csv: 'code\nTEST-TWO',
      });
      const buy = (phone) =>
        checkout.create({ ...body, customerPhone: phone }, randomUUID(), secret());
      const attempts = await Promise.allSettled([buy('0770000001'), buy('0770000002')]);
      assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
      assert.equal(
        attempts.find((a) => a.status === 'rejected').reason.code,
        'VOUCHER_OUT_OF_STOCK',
      );
      for (scenario of ['FAILED', 'CANCELLED', 'mismatch']) {
        if (scenario !== 'FAILED') await buy('0770000003');
        await due();
        const v = await one(db, "SELECT state FROM vouchers WHERE code='TEST-TWO'");
        assert.equal(v.state, scenario === 'mismatch' ? 'RESERVED' : 'AVAILABLE');
      }
      await call('/admin/vouchers/import', admin, {
        ...batch,
        label: 'last',
        csv: 'code\nTEST-THREE\nTEST-FOUR',
      });
      scenario = 'SUCCESS';
      const { row } = await buy('0770000004');
      await due();
      assert.equal((await one(db, 'SELECT state FROM orders WHERE id=$1', [row.id])).state, 'PAID');
      scenario = 'ambiguous';
      const unknown = await buy('0770000005');
      assert.equal(unknown.row.state, 'PAYMENT_UNKNOWN');
      await db.query('UPDATE orders SET reserved_until=now()');
      await sweep(db);
      assert.equal(
        (await one(db, 'SELECT state FROM orders WHERE id=$1', [unknown.row.id])).state,
        'REVIEW_REQUIRED',
      );
    },
  );
  await t.test(
    'real worker timers fulfill mock checkout without a connected customer',
    async () => {
      const seeded = await call('/admin/vouchers/import', admin, {
        ...batch,
        label: 'mock',
        csv: 'code\nTEST-OFFLINE',
        packageId: '1-week',
      });
      assert.equal(seeded.status, 201);
      const simulation = new Checkout(db, new MockPayments(), 'mock');
      const token = secret();
      const order = await simulation.create(
        { packageId: '1-week', customerPhone: '0770000006' },
        randomUUID(),
        token,
      );
      const stop = startWorkers(db, simulation, mockSms('mock'));
      try {
        const deadline = Date.now() + 15000;
        let row;
        do {
          await new Promise((resolve) => setTimeout(resolve, 500));
          row = await simulation.read(order.row.id, token);
        } while (row.sms_status !== 'MOCK' && Date.now() < deadline);
        assert.equal(row.state, 'PAID');
        assert.equal(row.sms_status, 'MOCK');
        assert.equal((await simulation.voucher(row)).code, 'TEST-OFFLINE');
      } finally {
        await stop();
      }
    },
  );
  await issuanceChecks(t, db);
  await t.test('inventory and reports omit codes, logout invalidates session', async () => {
    for (const name of [
      'orders',
      'vouchers',
      'vouchers/inventory',
      'vouchers/batches',
      'reports',
      'ruijie/issuance',
      'customers',
      'audit',
      'payments',
      'sms',
    ]) {
      const response = await call('/admin/' + name, admin);
      assert.equal(response.status, 200);
      assert.doesNotMatch(JSON.stringify(response.data), /TEST-ONE/);
    }
    await call('/admin/auth/logout', admin, {});
    assert.equal((await call('/admin/orders', admin)).status, 401);
  });
});
