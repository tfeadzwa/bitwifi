import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { encryptPayload, decryptPayload } from '../src/services/pesepay.js';
const { Miniflare, Response, convertV4MiniflareOptions } = createRequire(
  process.env.WRANGLER_PACKAGE,
)('miniflare');
const origin = 'https://bitwifi.co.zw';
const bindings = {
  PILOT_ACCESS: crypto.randomUUID(),
  PILOT_EXPIRES: new Date(Date.now() + 3600000).toISOString(),
  RUIJIE_APP_ID: 'stub',
  RUIJIE_SECRET: 'stub',
  RUIJIE_GROUP_ID: '42',
  PESEPAY_INTEGRATION_KEY: crypto.randomUUID(),
  PESEPAY_ENCRYPTION_KEY: 'a'.repeat(32),
  PESEPAY_CURRENCY: 'USD',
  PESEPAY_ECOCASH_METHOD_CODE: 'PZW211',
  PESEPAY_SANDBOX: 'false',
};
let referenceVerified = false,
  ref,
  charges = 0,
  vouchers = 0;
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: 'pilot',
        modules: true,
        scriptPath: 'pilot/.local/pilot-build/worker.js',
        compatibilityDate: '2026-12-01',
        compatibilityFlags: ['nodejs_compat', 'fetch_redirect_error'],
        bindings,
        durableObjects: { CHECKOUT: { className: 'PilotCheckout', useSQLite: true } },
        outboundService: async (req) => {
          const url = new URL(req.url);
          const path = url.pathname;
          const json = (data) => Response.json(data);
          const encrypted = (data) =>
            json({ payload: encryptPayload(data, bindings.PESEPAY_ENCRYPTION_KEY) });
          if (path.endsWith('/for-currency'))
            return json([
              {
                code: 'PZW211',
                active: true,
                redirectRequired: false,
                currencies: ['USD'],
                minimumAmount: 0.01,
                maximumAmount: 500,
              },
            ]);
          if (path.endsWith('/access_token')) return json({ code: 0, accessToken: 'fake' });
          if (path.endsWith('/list/42'))
            return json({
              code: 0,
              count: 1,
              data: [
                {
                  name: '30m',
                  authProfileId: '99',
                  id: 10,
                  timePeriod: 30,
                  durationCtrlType: 0,
                  limitClients: 1,
                },
              ],
            });
          if (path.endsWith('/make-payment')) {
            charges++;
            ref = decryptPayload(
              (await req.json()).payload,
              bindings.PESEPAY_ENCRYPTION_KEY,
            ).merchantReference;
            return encrypted({ referenceNumber: 'abc' });
          }
          if (path.endsWith('/check-payment'))
            return encrypted({
              referenceNumber: 'abc',
              reasonForPayment: 'BIT-WiFi order ' + ref,
              resultUrl: origin + (referenceVerified ? '/pilot/api/callback' : '/other'),
              transactionStatus: 'SUCCESS',
              amountDetails: { amount: 0.25, currencyCode: 'USD' },
            });
          if (path.endsWith('/create/42')) {
            vouchers++;
            return json({
              code: 0,
              voucherData: {
                code: 0,
                count: 1,
                list: [
                  { uuid: 'sample', codeNo: 'SAMPLE1', profileId: '99', status: 1, comment: ref },
                ],
              },
            });
          }
          throw Error('unknown endpoint');
        },
      },
    ],
  }),
);
const ask = async (action, body = {}, auth = 'Bearer ' + bindings.PILOT_ACCESS) => {
  const r = await mf.dispatchFetch(origin + '/pilot/api/' + action, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', authorization: auth },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  console.log(action, r.status, result.state || '-');
  return { status: r.status, ...result };
};
try {
  assert.equal((await ask('status', {}, 'denied')).status, 401);
  assert.equal((await ask('status')).state, 'READY');
  const data = { id: '30-minutes', phone: '0781234567', cents: 25 };
  assert.equal((await ask('purchase', { ...data, cents: 1 })).status, 409);
  await Promise.all([ask('purchase', data), ask('purchase', data)]);
  assert.equal(charges, 1);
  await ask('callback', { referenceNumber: 'abc' }, bindings.PESEPAY_INTEGRATION_KEY);
  await new Promise((r) => setTimeout(r, 5000));
  const held = await ask('status');
  assert.equal(held.state, 'REVIEW');
  assert.equal(vouchers, 0);
  assert.equal((await ask('recover', { id: 'wrong' })).status, 409);
  referenceVerified = true;
  const attempts = await Promise.all([ask('recover', held), ask('recover', held)]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [202, 409]);
  await new Promise((r) => setTimeout(r, 2500));
  assert.equal((await ask('status')).code, 'SAMPLE1');
  assert.equal((await ask('recover', held)).status, 409);
  assert.equal((await ask('purchase', data)).state, 'ISSUED');
  assert.equal(charges, 1);
  assert.equal(vouchers, 1);
  console.log('Single payment, verification and voucher passed in workerd with fake network.');
} finally {
  await mf.dispose();
}
