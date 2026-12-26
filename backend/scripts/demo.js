import { randomUUID, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { pool } from '../src/db/pool.js';
import { loadConfig } from '../src/config/env.js';

const config = loadConfig();
if (
  config.enableSandboxPayments ||
  config.nodeEnv !== 'development' ||
  process.env.PGDATABASE !== 'bitwifi'
)
  throw Error('Demo requires local mock mode and bitwifi.');
const url = 'http://127.0.0.1:' + config.port + '/api/v1';
const headers = {
  authorization: 'Bearer ' + randomBytes(32).toString('hex'),
  'Idempotency-Key': randomUUID(),
  'Content-Type': 'application/json',
};
async function request(path, options = {}) {
  const response = await fetch(url + path, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    ...options,
  });
  if (!response.ok)
    throw Error('Demo request failed: ' + response.status + ' ' + (await response.json()).message);
  if (path.endsWith('download')) return response.text();
  return response.json();
}
try {
  const { data } = await request('/config');
  assert.equal(data.paymentMode, 'mock');
  assert.equal(data.smsMode, 'mock');
  const { packages } = await request('/packages');
  const pkg = packages.find((p) => p.id === '2-days');
  assert.ok(pkg?.ecocashUsdEligible);
  console.log('Catalog:', packages.length, 'plans. Selected', pkg.name, pkg.priceCents, 'cents.');
  // These inert fixtures have no network access value. Never overwrite a used fixture.
  if (data.voucherMode === 'inventory')
    await pool.query(
      `WITH batch AS (
 INSERT INTO voucher_batches(package_id,label) VALUES('2-days','Local two-day demo fixtures')
 ON CONFLICT(label) DO UPDATE SET label=excluded.label WHERE voucher_batches.package_id='2-days' RETURNING id)
 INSERT INTO vouchers(batch_id,package_id,code) SELECT batch.id,'2-days',unnest($1::text[]) FROM batch
 ON CONFLICT(code) DO NOTHING`,
      [
        [
          'TEST-DEMO-2D-A',
          'TEST-DEMO-2D-B',
          'TEST-DEMO-2D-C',
          'TEST-DEMO-2D-D',
          'TEST-DEMO-2D-E',
          'TEST-DEMO-2D-F',
          'TEST-DEMO-2D-G',
          'TEST-DEMO-2D-H',
        ],
      ],
    );
  const submission = {
    method: 'POST',
    body: JSON.stringify({ packageId: pkg.id, customerPhone: '0770000000' }),
  };
  const { data: order } = await request('/orders', submission);
  assert.equal((await request('/orders', submission)).data.id, order.id);
  console.log('Order:', order.id, order.state);
  const path = '/orders/' + order.id;
  let latest;
  for (let i = 0; i < 15; i++) {
    await wait(1000);
    latest = (await request(path + '/status')).data;
    if (latest.smsStatus === 'MOCK') break;
  }
  assert.equal(latest.state, 'PAID');
  assert.equal(latest.smsStatus, 'MOCK');
  const {
    data: { code },
  } = await request(path + '/voucher');
  const text = await request(path + '/voucher/download');
  assert.ok(code.startsWith('TEST-') && text.includes(code));
  console.log(
    'Simulated payment verified, SMS mocked, voucher retrieved and download matched:',
    code,
  );
} finally {
  await pool.end();
}
