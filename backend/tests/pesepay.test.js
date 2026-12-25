import test from 'node:test';
import assert from 'node:assert/strict';
import { PesepaySandbox, encryptPayload, decryptPayload } from '../src/services/pesepay.js';
import { classifyVerification } from '../src/services/verification.js';
import { loadConfig } from '../src/config/env.js';
import { normalizePhone } from '../src/services/orders.js';

const key = '0123456789abcdef0123456789abcdef'; // deliberately fake test fixture
const integrationKey = 'fake-test-key';
test('encryption and decryption preserve JSON, including unicode', () => {
  const data = { amount: 1.5, description: 'Wi-Fi – test' };
  assert.deepEqual(decryptPayload(encryptPayload(data, key), key), data);
  assert.throws(() => encryptPayload(data, 'short'));
});

test('direct charge sends the encrypted sandbox v2 payload', async () => {
  let calls = 0;
  const provider = new PesepaySandbox({
    integrationKey,
    encryptionKey: key,
    resultUrl: 'http://localhost:3000/callback',
    fetcher: async (url, opts) => {
      calls++;
      assert.equal(
        url.href,
        'https://api.test.sandbox.pesepay.com/payments-engine/v2/payments/make-payment',
      );
      assert.equal(opts.headers.authorization, integrationKey);
      assert.equal(opts.method, 'POST');
      const data = decryptPayload(JSON.parse(opts.body).payload, key);
      assert.deepEqual(data.amountDetails, { amount: 1.5, currencyCode: 'USD' });
      assert.equal(data.merchantReference, 'test-order');
      assert.deepEqual(data.paymentMethodRequiredFields, { customerPhoneNumber: '0770000000' });
      assert.equal(data.paymentMethodCode, 'PZW211');
      return new Response(
        JSON.stringify({
          payload: encryptPayload({ referenceNumber: 'TEST-1', transactionStatus: 'PENDING' }, key),
        }),
      );
    },
  });
  const result = await provider.makeEcocashPayment({
    id: 'test-order',
    customerPhone: '0770000000',
    priceCents: 150,
    currency: 'USD',
  });
  assert.equal(result.transactionStatus, 'PENDING');
  assert.equal(calls, 1);
  assert.throws(
    () =>
      provider.makeEcocashPayment({
        id: 'test-order',
        customerPhone: '0770000000',
        priceCents: 50,
        currency: 'USD',
      }),
    /range/,
  );
  assert.equal(calls, 1);
});

test('status check uses fixed sandbox endpoint and encoded reference', async () => {
  const provider = new PesepaySandbox({
    integrationKey,
    encryptionKey: key,
    fetcher: async (url, opts) => {
      assert.equal(url.pathname, '/payments-engine/v1/payments/check-payment');
      assert.equal(url.searchParams.get('referenceNumber'), 'abc&123');
      assert.equal(opts.method, 'GET');
      return new Response(
        JSON.stringify({
          payload: encryptPayload(
            { referenceNumber: 'abc&123', transactionStatus: 'SUCCESS' },
            key,
          ),
        }),
      );
    },
  });
  assert.equal((await provider.checkPayment('abc&123')).transactionStatus, 'SUCCESS');
});

test('non-successful HTTP response is rejected without exposing provider data', async () => {
  const provider = new PesepaySandbox({
    integrationKey,
    encryptionKey: key,
    fetcher: async () => new Response('private error details', { status: 403 }),
  });
  await assert.rejects(provider.checkPayment('TEST-1'), /HTTP 403/);
});

test('only matched independently verified SUCCESS is paid', () => {
  const order = {
    id: 'local-id',
    provider_reference: 'TEST-1',
    amount_cents: 100,
    currency: 'USD',
  };
  const good = {
    referenceNumber: 'TEST-1',
    merchantReference: 'local-id',
    transactionStatus: 'SUCCESS',
    amountDetails: { amount: 1, currencyCode: 'USD' },
  };
  assert.equal(classifyVerification(order, good), 'PAID');
  assert.equal(
    classifyVerification(order, { ...good, transactionStatus: 'PENDING' }),
    'AWAITING_VERIFICATION',
  );
  assert.equal(
    classifyVerification(order, { ...good, transactionStatus: 'INSUFFICIENT_FUNDS' }),
    'FAILED',
  );
  assert.equal(
    classifyVerification(order, { ...good, referenceNumber: 'other' }),
    'REVIEW_REQUIRED',
  );
  assert.equal(
    classifyVerification(order, { ...good, merchantReference: 'other' }),
    'REVIEW_REQUIRED',
  );
  assert.equal(
    classifyVerification(order, { ...good, amountDetails: { amount: 2, currencyCode: 'USD' } }),
    'REVIEW_REQUIRED',
  );
  assert.equal(
    classifyVerification(order, { ...good, amountDetails: { amount: 1, currencyCode: 'ZiG' } }),
    'REVIEW_REQUIRED',
  );
  assert.equal(
    classifyVerification(order, { ...good, amountDetails: undefined }),
    'REVIEW_REQUIRED',
  );
});

test('sandbox endpoints are off by default and production/public binding is refused', () => {
  assert.equal(loadConfig({}).enableSandboxPayments, false);
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /disabled/);
  assert.throws(() => loadConfig({ HOST: '0.0.0.0' }), /loopback/);
  assert.throws(() => loadConfig({ ENABLE_SANDBOX_PAYMENTS: 'true' }), /key/);
  assert.equal(
    loadConfig({
      ENABLE_SANDBOX_PAYMENTS: 'true',
      PESEPAY_INTEGRATION_KEY: integrationKey,
      PESEPAY_ENCRYPTION_KEY: key,
    }).enableSandboxPayments,
    true,
  );
});

test('normalizes local and international Zimbabwe phone numbers', () => {
  assert.equal(normalizePhone('+263 77 000 0000'), '0770000000');
  assert.throws(() => normalizePhone('abc'), /valid Zimbabwe/);
});
