import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readReceipt, reserveReceipt } from '../scripts/purchase-receipt.js';
import { randomUUID, randomBytes } from 'node:crypto';
import { callbackReceiver } from '../src/services/test-callback.js';
import {
  PesepayLive,
  productionSettings,
  ecocashLimits,
  encryptPayload,
  decryptPayload,
} from '../src/services/pesepay.js';
import { loadConfig } from '../src/config/env.js';
import { verifiedLivePayment } from '../src/services/verification.js';

test('live verification binds an omitted merchant reference to the exact reason and callback', () => {
  const order = { id: randomUUID(), amount_cents: 25, currency: 'USD', provider_reference: 'abc' };
  const callback = 'https://example.org/callback';
  const result = {
    transactionStatus: 'SUCCESS',
    referenceNumber: order.provider_reference,
    reasonForPayment: 'BIT-WiFi order ' + order.id,
    resultUrl: callback,
    amountDetails: { amount: 0.25, currencyCode: 'USD' },
  };
  assert.ok(verifiedLivePayment(order, result, callback));
  assert.ok(!verifiedLivePayment(order, result, undefined));
  for (const changed of [
    { merchantReference: 'wrong' },
    { reasonForPayment: result.reasonForPayment + ' extra' },
    { resultUrl: callback + '/other' },
    { referenceNumber: 'other' },
    { amountDetails: { amount: 0.25, currencyCode: 'ZWL' } },
    { amountDetails: { amount: 0.5, currencyCode: 'USD' } },
    { transactionStatus: 'PENDING' },
  ]) {
    assert.equal(verifiedLivePayment(order, { ...result, ...changed }, callback), false);
  }
});

const settings = {
  PESEPAY_SANDBOX: 'false',
  PESEPAY_CURRENCY: 'USD',
  PESEPAY_ECOCASH_METHOD_CODE: 'PZW211',
  PESEPAY_INTEGRATION_KEY: randomUUID(),
  PESEPAY_ENCRYPTION_KEY: randomBytes(16).toString('hex'),
};
const keys = productionSettings(settings);
test('only one terminal can reserve a payment and a damaged receipt blocks further attempts', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'bitwifi-test-'));
  const path = join(dir, 'receipt.json');
  t.after(async () => {
    await unlink(path);
    await rmdir(dir);
  });
  assert.equal(await readReceipt(path), null);
  const races = await Promise.allSettled([reserveReceipt(path), reserveReceipt(path)]);
  assert.equal(races.filter((r) => r.status === 'fulfilled').length, 1);
  assert.deepEqual(await readReceipt(path), races.find((r) => r.status === 'fulfilled').value);
  await assert.rejects(reserveReceipt(path), { code: 'EEXIST' });
  await writeFile(path, 'null');
  await assert.rejects(readReceipt(path), /Invalid receipt/);
  await assert.rejects(reserveReceipt(path), { code: 'EEXIST' });
});
const resultUrl = 'https://callback.example/result';
const method = {
  code: 'PZW211',
  minimumAmount: 0.01,
  maximumAmount: 500,
  active: true,
  redirectRequired: false,
  currencies: ['USD'],
};

test('live settings are explicit and cannot enable live HTTP checkout', () => {
  for (const key of Object.keys(settings))
    assert.throws(() => productionSettings({ ...settings, [key]: '' }));
  assert.throws(() => productionSettings({ ...settings, PESEPAY_SANDBOX: 'true' }));
  assert.equal(loadConfig(settings).enableSandboxPayments, false);
  assert.throws(() => loadConfig({ PAYMENT_MODE: 'live' }));
});
test('discovery uses public USD limits without merchant keys and rejects ambiguous or inactive methods', async () => {
  const limits = await ecocashLimits(async (url, opts) => {
    assert.equal(
      url,
      'https://api.pesepay.com/api/payments-engine/v1/payment-methods/for-currency?currencyCode=USD',
    );
    assert.equal(opts.headers.authorization, undefined);
    assert.equal(opts.redirect, 'error');
    return Response.json([method]);
  });
  assert.deepEqual(limits, { min: 1, max: 50000 });
  for (const rows of [
    [],
    [method, method],
    [{ ...method, active: false }],
    [{ ...method, maximumAmount: null }],
    [{ ...method, currencies: ['ZWL'] }],
  ])
    await assert.rejects(ecocashLimits(async () => Response.json(rows)));
});
test('one approved EcoCash charge is encrypted, bound to amount and phone and independently checked', async () => {
  const payment = {
    id: randomUUID(),
    priceCents: 25,
    customerPhone: '0771234567',
    currency: 'USD',
  };
  const options = {
    ...keys,
    resultUrl,
    approval: { phone: payment.customerPhone, cents: 25 },
    limits: { min: 1, max: 50000 },
  };
  let calls = 0;
  const provider = new PesepayLive({
    ...options,
    fetcher: async (url, request) => {
      calls++;
      assert.equal(url.origin, 'https://api.pesepay.com');
      assert.equal(request.headers.authorization, keys.integrationKey);
      assert.equal(request.redirect, 'error');
      if (calls === 1) {
        assert.equal(url.pathname, '/api/payments-engine/v2/payments/make-payment');
        assert.equal(request.method, 'POST');
        const data = decryptPayload(JSON.parse(request.body).payload, keys.encryptionKey);
        assert.equal(data.merchantReference, payment.id);
        assert.equal(data.paymentMethodCode, 'PZW211');
        assert.deepEqual(data.amountDetails, { amount: 0.25, currencyCode: 'USD' });
        assert.deepEqual(data.paymentMethodRequiredFields, {
          customerPhoneNumber: payment.customerPhone,
        });
        assert.equal(data.resultUrl, resultUrl);
      } else {
        assert.equal(url.pathname, '/api/payments-engine/v1/payments/check-payment');
        assert.equal(request.method, 'GET');
        assert.equal(url.searchParams.get('referenceNumber'), 'TEST/123');
      }
      return Response.json({
        payload: encryptPayload(
          { referenceNumber: 'TEST/123', transactionStatus: calls === 1 ? 'PENDING' : 'SUCCESS' },
          keys.encryptionKey,
        ),
      });
    },
  });
  assert.equal((await provider.makeEcocashPayment(payment)).transactionStatus, 'PENDING');
  assert.throws(() => provider.makeEcocashPayment(payment));
  assert.equal((await provider.checkPayment('TEST/123')).transactionStatus, 'SUCCESS');
  assert.equal(calls, 2);
  for (const changed of [{ priceCents: 26 }, { customerPhone: '0781234567' }]) {
    const other = new PesepayLive({ ...options, fetcher: () => assert.fail() });
    assert.throws(() => other.makeEcocashPayment({ ...payment, ...changed }), /approval/);
  }
  assert.throws(() => new PesepayLive(keys).makeEcocashPayment(payment), /approval/);
});
test('temporary receiver serves only proof and authenticated callback signals', async (t) => {
  const signals = [];
  const receiver = callbackReceiver(keys.integrationKey, async (ref) => signals.push(ref));
  const server = receiver.app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const url = base + receiver.path;
  assert.equal(await (await fetch(url)).text(), receiver.proof);
  assert.equal((await fetch(base + '/api/v1/admin/orders')).status, 404);
  assert.equal((await fetch(base + '/api/v1/orders', { method: 'POST' })).status, 404);
  const post = (authorization, body) =>
    fetch(url, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const fake = { transactionStatus: 'SUCCESS', referenceNumber: 'stub' };
  assert.equal((await post('bad', fake)).status, 401);
  assert.equal((await post(keys.integrationKey, {})).status, 400);
  assert.deepEqual(signals, []);
  assert.equal((await post(keys.integrationKey, fake)).status, 202);
  assert.deepEqual(signals, ['stub']);
});
