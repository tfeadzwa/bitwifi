import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { phoneHash, seal } from './shared.js';
import { processPaymentEmails } from './payment-email.js';
import { voucherSms } from './voucher.js';
import { encryptPayload, decryptPayload } from '../src/services/pesepay.js';
const { Miniflare, Response, convertV4MiniflareOptions } = createRequire(
  process.env.WRANGLER_PACKAGE || import.meta.url,
)('miniflare');
const secret = () => randomBytes(32).toString('hex');
const origin = 'https://bitwifi.co.zw';
const env = {
  ADMIN_PASS: secret(),
  VIEWER_PASS: secret(),
  BILLING_KEY: secret(),
  PILOT_ACCESS: secret(),
  CHECKOUT_ENABLED: 'true',
  INBOXIQ_USERNAME: 'mock',
  INBOXIQ_PASSWORD: secret(),
  INBOXIQ_API_KEY: secret(),
  PESEPAY_INTEGRATION_KEY: randomUUID(),
  PESEPAY_ENCRYPTION_KEY: secret().slice(0, 32),
  PESEPAY_CURRENCY: 'USD',
  PESEPAY_SANDBOX: 'false',
  PESEPAY_ECOCASH_METHOD_CODE: 'PZW211',
  RUIJIE_APP_ID: 'stub',
  RUIJIE_SECRET: 'fake',
  RUIJIE_GROUP_ID: '42',
};
const pilot = {
  id: randomUUID(),
  minutes: 30,
  packageId: '30-minutes',
  group_id: '42',
  user_group_id: 10,
  profile_id: 'p',
  amount_cents: 25,
  currency: 'USD',
  created: Date.now() - 10000,
  paidAt: Date.now(),
  code: 'ORIGINAL',
  voucherId: 'v1',
  state: 'ISSUED',
  provider_reference: 'pilot',
};
const config = JSON.parse(readFileSync('edge/wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
let charges = 0,
  issued = 0,
  scenario = 'success';
const payments = new Map([['pilot', pilot.id]]);
const messages = [];
const issuedVouchers = [];
const script =
  readFileSync('edge/.local/edge-build/worker.js', 'utf8') +
  '\nPilotCheckout.prototype.fetch = async function(){return Response.json(' +
  JSON.stringify(pilot) +
  ')}';
const mf = new Miniflare(
  convertV4MiniflareOptions({
    workers: [
      {
        name: 'billing',
        modules: true,
        script,
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        bindings: env,
        // The isolated suite simulates several buyers behind the same test IP.
        ratelimits: Object.fromEntries(
          config.ratelimits.map(({ name, ...r }) => [
            name,
            ['ORDER_LIMIT', 'LOGIN_LIMIT'].includes(name)
              ? { ...r, simple: { ...r.simple, limit: 50 } }
              : r,
          ]),
        ),
        d1Databases: ['DB'],
        durableObjects: {
          CHECKOUT: { className: 'PilotCheckout', useSQLite: true },
          SMS_RETRY: { className: 'SmsRetry', useSQLite: true },
        },
        outboundService: async (req) => {
          const url = new URL(req.url),
            path = url.pathname;
          const encrypted = (data) =>
            Response.json({ payload: encryptPayload(data, env.PESEPAY_ENCRYPTION_KEY) });
          if (url.href === 'https://api.inboxiq.co.zw/api/v1/send-sms') {
            messages.push({
              ...(await req.json()),
              key: req.headers.get('key'),
              auth: req.headers.get('authorization'),
            });
            if (scenario === 'sms-dns')
              return new Response('error code: 1016', {
                status: 530,
                headers: { 'cf-ray': '0123456789abcdef-JNB' },
              });
            if (scenario === 'sms-error') return new Response('unknown', { status: 503 });
            return Response.json({
              smsReference: 'sample-ref',
              deliveryStatus: 'QUEUED_FOR_SENDING',
            });
          }
          if (path.endsWith('/for-currency'))
            return Response.json([
              {
                code: 'PZW211',
                active: true,
                redirectRequired: false,
                currencies: ['USD'],
                minimumAmount: 0.01,
                maximumAmount: 500,
              },
            ]);
          if (path.endsWith('/access_token'))
            return Response.json({ code: 0, accessToken: 'fake' });
          if (path.endsWith('/maint/devices'))
            return Response.json({
              code: 0,
              totalCount: 1,
              deviceList: [
                {
                  serialNumber: 'mock',
                  groupId: 42,
                  onlineStatus: 'ON',
                  staNums: 3,
                  staActiveNums: 2,
                },
              ],
            });
          if (path.endsWith('/getList/42')) {
            if (scenario === 'cloud-offline') return new Response('unavailable', { status: 503 });
            return Response.json({
              code: 0,
              voucherData: { code: 0, count: issuedVouchers.length, list: issuedVouchers },
            });
          }
          if (path.endsWith('/list/42')) {
            if (url.searchParams.get('pageIndex') === '1')
              return Response.json({
                code: 0,
                count: 2,
                data: [{ id: 9, name: 'Other', authProfileId: 'other', timePeriod: 120 }],
              });
            assert.equal(url.searchParams.get('pageIndex'), '2');
            return Response.json({
              code: 0,
              count: 2,
              data: [
                {
                  name: '30m',
                  authProfileId: 'p',
                  id: 10,
                  timePeriod: 30,
                  durationCtrlType: 0,
                  limitClients: 1,
                },
              ],
            });
          }
          if (path.endsWith('/make-payment')) {
            const data = decryptPayload((await req.json()).payload, env.PESEPAY_ENCRYPTION_KEY);
            const referenceNumber = 'ref-' + ++charges;
            payments.set(referenceNumber, data.merchantReference);
            return encrypted({ referenceNumber });
          }
          if (path.endsWith('/check-payment')) {
            const ref = url.searchParams.get('referenceNumber');
            return encrypted({
              referenceNumber: ref,
              reasonForPayment: 'BIT-WiFi order ' + payments.get(ref),
              resultUrl:
                origin + (ref === 'pilot' ? '/pilot/api/callback' : '/api/v1/webhooks/pesepay'),
              ...(scenario === 'conflict' ? { merchantReference: 'other' } : {}),
              transactionStatus: /^[A-Z_]+$/.test(scenario) ? scenario : 'SUCCESS',
              amountDetails: { amount: scenario === 'wrong' ? 0.35 : 0.25, currencyCode: 'USD' },
            });
          }
          if (path.endsWith('/create/42')) {
            issued++;
            if (scenario === 'ambiguous') return new Response('unknown', { status: 503 });
            const { comment, phone } = await req.json();
            issuedVouchers.push({
              uuid: randomUUID(),
              voucherCode: 'SAMPLE1',
              profileId: 'p',
              status: 1,
              comment,
              phone,
            });
            return Response.json({
              code: 0,
              voucherData: {
                code: 0,
                count: 1,
                list: [
                  {
                    uuid: issuedVouchers.at(-1).uuid,
                    voucherCode: 'SAMPLE1',
                    profileId: 'p',
                    status: 1,
                    comment,
                  },
                ],
              },
            });
          }
          throw Error('Unexpected request');
        },
      },
    ],
  }),
);
async function call(path, auth, data, status = 200, key, method) {
  const response = await mf.dispatchFetch(
    origin + (path.startsWith('/') ? path : '/api/v1/' + path),
    {
      method: method || (data ? 'POST' : 'GET'),
      headers: {
        origin,
        'content-type': 'application/json',
        authorization: 'Bearer ' + auth,
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(data),
    },
  );
  const result = await response.json();
  assert.ok(
    [status].flat().includes(response.status),
    path + ' ' + response.status + ' ' + JSON.stringify(result),
  );
  return result.data ?? result;
}
try {
  const db = await mf.getD1Database('DB', 'billing');
  const schema = [
    '0001_billing',
    '0002_support',
    '0003_sms',
    '0004_recovery',
    '0005_payment_retries',
    '0006_voucher_recovery',
    '0007_recovery_links',
    '0008_recovery_quota_resets',
    '0009_recovery_requests',
    '0010_account_passwords',
    '0011_sms_retries',
    '0012_payment_emails',
    '0013_payment_checks',
  ]
    .map((n) => readFileSync('edge/migrations/' + n + '.sql', 'utf8'))
    .join('\n');
  for (const chunk of schema.split(
    /;\r?\n(?=(?:\s*ALTER|\s*CREATE|\s*INSERT INTO (?:wifi_packages|account_passwords)|\s*$))/,
  )) {
    if (chunk.trim()) await db.prepare(chunk.trim()).run();
  }
  assert.equal((await call('packages')).packages.length, 8);
  assert.equal((await call('packages')).smsEnabled, true);
  const portal = 'https://portal-eu.ruijienetworks.com';
  const portalRequest = (path, headers = {}, method = 'GET') =>
    mf.dispatchFetch(origin + '/api/v1/' + path, {
      method,
      headers: { origin: portal, 'CF-Connecting-IP': '192.0.2.218', ...headers },
    });
  const portalPrices = await portalRequest('packages');
  assert.equal(portalPrices.headers.get('access-control-allow-origin'), portal);
  assert.equal((await portalPrices.json()).portalCheckout, true);
  const publicPrices = await portalRequest('packages', {
    origin: 'http://portal-eu.ruijienetworks.com',
  });
  assert.equal((await publicPrices.json()).portalCheckout, false);
  for (const [path, method] of [
    ['orders', 'POST'],
    ['orders/current/retry', 'POST'],
    ['orders/current', 'GET'],
    ['vouchers/recover', 'POST'],
  ]) {
    const options = await portalRequest(
      path,
      { 'Access-Control-Request-Method': method },
      'OPTIONS',
    );
    assert.equal(options.status, 204);
    assert.equal(options.headers.get('access-control-allow-origin'), portal);
    assert.equal(options.headers.get('access-control-allow-credentials'), null);
    assert.match(options.headers.get('access-control-allow-headers'), /Idempotency-Key/);
  }
  for (const path of [
    'admin/orders',
    'orders/current/retry/extra',
    'vouchers/view',
    'webhooks/pesepay',
  ]) {
    const options = await portalRequest(
      path,
      { 'Access-Control-Request-Method': 'POST' },
      'OPTIONS',
    );
    assert.equal(options.headers.get('access-control-allow-origin'), null);
  }
  for (const other of ['null', portal + '.example.net', portal.replace('https:', 'http:')]) {
    assert.equal((await portalRequest('orders/current', { origin: other })).status, 403);
  }
  assert.equal((await portalRequest('orders/current')).status, 401);
  await call('admin/orders', null, undefined, 401);
  const login = async (username) =>
    (
      await call('admin/auth/login', null, {
        username,
        password: username === 'viewer' ? env.VIEWER_PASS : env.ADMIN_PASS,
      })
    ).token;
  const admin = await login('admin'),
    viewer = await login('viewer');
  await call('admin/ruijie/sync', viewer, {}, 403);
  await call('admin/ruijie/sync', admin, {});
  assert.equal((await call('payment-methods?packageId=30-minutes'))[0].enabled, true);
  assert.equal((await call('admin/pilot/import', admin, {})).imported, true);
  assert.equal((await call('admin/pilot/import', admin, {})).imported, false);
  const host = 'https://admin.bitwifi.co.zw';
  const loginResponse = await mf.dispatchFetch(host + '/api/v1/admin/auth/login', {
    method: 'POST',
    headers: { origin: host, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'viewer', password: env.VIEWER_PASS }),
  });
  assert.equal(loginResponse.status, 200);
  assert.equal((await loginResponse.json()).data.token, undefined);
  const cookie = loginResponse.headers.get('set-cookie');
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', '__Host-bitwifi='])
    assert.ok(cookie.includes(flag));
  const session = await mf.dispatchFetch(host + '/api/v1/admin/session', { headers: { cookie } });
  assert.equal((await session.json()).data.role, 'viewer');
  const inventory = await mf.dispatchFetch(host + '/api/v1/admin/vouchers/inventory', {
    headers: { cookie },
  });
  const stock = (await inventory.json()).data;
  assert.equal(stock.current, true);
  assert.ok(stock.packages.some((p) => p.profile === '30m' && p.priceEligible));
  await call('admin/network', null, undefined, 401);
  assert.equal((await call('admin/network', viewer)).devices[0].connected, 3);
  assert.ok(stock.syncedAt > 0 && stock.packages.some((p) => p.id === '30-minutes'));
  assert.ok(Array.isArray(await call('admin/vouchers/inventory', viewer)));
  assert.equal(
    (await mf.dispatchFetch(host + '/api/v1/admin/orders', { headers: { cookie, origin } })).status,
    403,
  );
  const pilotPath = 'admin/manage/order/' + pilot.id;
  await call(pilotPath + '/code', viewer, {}, 403);
  await call(pilotPath + '/note', viewer, { note: 'unauthorized', revision: 0 }, 403);
  assert.equal((await call(pilotPath + '/code', admin, {})).code, 'ORIGINAL');
  assert.equal((await call(pilotPath + '/check', admin, {})).status, 'SUCCESS');
  await call(pilotPath + '/note', admin, { note: 'Verified', revision: 0 });
  await call(pilotPath + '/note', admin, { note: 'Stale', revision: 0 }, 409);
  assert.equal((await call(pilotPath, admin)).note, 'Verified');
  assert.equal((await call(pilotPath, viewer)).note, '');
  assert.equal((await call('admin/manage/overview?days=30', viewer)).stats.revenue, 25);
  assert.equal((await call('admin/manage/vouchers', viewer)).rows.length, 1);
  assert.equal((await call('admin/manage/payments?status=FAILED', viewer)).rows.length, 0);
  await call(
    'admin/packages/30-minutes',
    admin,
    { revision: 999, priceCents: 200 },
    409,
    null,
    'PATCH',
  );
  assert.ok(!config.routes.some(({ pattern }) => pattern.includes('/pilot')));
  for (const path of ['status', 'purchase', 'callback']) {
    const retired = await call('/pilot/api/' + path, env.PILOT_ACCESS, {}, 404);
    assert.equal(retired.code, undefined);
  }
  assert.equal((await call('admin/reports', viewer))[0].live_total_cents, 25);
  assert.equal(messages.length, 0);
  await call('admin/packages/30-minutes', admin, { lowStock: 6 }, 200, null, 'PATCH');
  const order = { packageId: '30-minutes', priceCents: 25, customerPhone: '0781234567' };
  const auth = secret(),
    key = randomUUID();
  await call('orders', auth, { ...order, priceCents: 24 }, 409, key);
  const create = () => call('orders', auth, order, [200, 201], key);
  const [a, b] = await Promise.all([create(), create()]);
  assert.equal(a.id, b.id);
  async function settled(id, t) {
    for (let i = 0; i < 30; i++) {
      const state = await call('orders/' + id, t);
      if (['ISSUED', 'REVIEW'].includes(state.voucherStatus) || state.state === 'REVIEW_REQUIRED')
        return state;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw Error('Order failed to settle');
  }
  assert.equal((await settled(a.id, auth)).voucherStatus, 'ISSUED');
  async function waitForSms(t, expected) {
    for (let i = 0; i < 30; i++) {
      const s = await call('orders/current', t);
      if (s.smsStatus === expected) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error('Missing SMS status ' + expected);
  }
  await waitForSms(auth, 'SUBMITTED');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].destination, '263781234567');
  assert.equal(issuedVouchers[0].phone, order.customerPhone);
  assert.equal(issuedVouchers[0].comment, a.id);
  const viewKey = (message) => message.messageText.match(/#v=([A-Za-z0-9_-]{22})$/m)[1];
  const expectedSms = async (id, kind, key) => {
    const { paid_at } = await db.prepare('SELECT paid_at FROM orders WHERE id=?').bind(id).first();
    return voucherSms({ paid_at, minutes: 30, amount_cents: 25 }, 'SAMPLE1', kind, key);
  };
  const view = (key, status = 200) => call('vouchers/view', null, { key }, status);
  const purchaseKey = viewKey(messages[0]);
  assert.equal(messages[0].messageText, await expectedSms(a.id, 'PURCHASE', purchaseKey));
  const purchased = await view(purchaseKey);
  assert.equal(purchased.id, a.id);
  assert.equal(purchased.code, 'SAMPLE1');
  assert.ok(purchased.ticket.includes('USD 0.25'));
  await view(purchaseKey, 410);
  assert.ok(messages[0].key === env.INBOXIQ_API_KEY && messages[0].auth.startsWith('Basic '));
  assert.equal((await call('admin/manage/order/' + a.id, admin)).order.sms.reference, 'sample-ref');
  await call('orders/current', secret(), undefined, 404);
  await call('orders/' + a.id + '/voucher/resend', auth, {}, 409);
  const voucherPath = 'orders/' + a.id + '/voucher';
  const portalVoucher = await portalRequest(voucherPath, { authorization: 'Bearer ' + auth });
  assert.equal(portalVoucher.headers.get('access-control-allow-origin'), portal);
  assert.equal((await portalVoucher.json()).data.code, 'SAMPLE1');
  assert.equal(
    (await portalRequest(voucherPath, { authorization: 'Bearer ' + secret() })).status,
    404,
  );
  const voucher = await call(voucherPath, auth);
  assert.equal(voucher.code, 'SAMPLE1');
  assert.equal(voucher.duration, '30 min');
  assert.match(voucher.ticket, /Network: BIT-WiFi\nVoucher code: SAMPLE1/);
  assert.ok(voucher.ticket.includes(a.id) && voucher.ticket.includes('USD 0.25'));
  assert.ok(!voucher.ticket.includes(auth) && !voucher.ticket.includes(order.customerPhone));
  const file = await mf.dispatchFetch(origin + '/api/v1/' + voucherPath + '/download', {
    headers: { origin, authorization: 'Bearer ' + auth },
  });
  assert.match(file.headers.get('content-disposition'), /attachment; filename="BIT-WiFi-.*\.txt"/);
  assert.match(file.headers.get('cache-control'), /no-store/);
  assert.equal(await file.text(), voucher.ticket);
  await call(voucherPath + '/download', secret(), undefined, 404);
  await call('orders/' + a.id + '/voucher', secret(), undefined, 404);
  await call('orders', secret(), order, 409, key);
  assert.equal(charges, 1);
  assert.equal(issued, 1);
  for (scenario of ['wrong', 'conflict', 'ambiguous']) {
    const t = secret(),
      k = randomUUID();
    const r = await call('orders', t, order, 201, k);
    const final = await settled(r.id, t);
    assert.equal(final.state, scenario === 'ambiguous' ? 'PAID' : 'REVIEW_REQUIRED');
    await call('orders', t, order, 200, k);
    await call('orders/' + r.id + '/voucher', t, undefined, 409);
  }
  assert.equal(charges, 4);
  const clients = await call('admin/manage/customers', admin);
  assert.equal(clients.rows.length, 1);
  const profile = await call('admin/manage/customer/' + clients.rows[0].id, admin);
  assert.equal(profile.history.length, 4);
  assert.equal(profile.order.phone_hash, undefined);
  assert.equal(issued, 2);
  assert.equal(messages.length, 1);
  scenario = 'sms-error';
  const other = secret();
  const last = await call('orders', other, order, 201, randomUUID());
  await waitForSms(other, 'REVIEW');
  assert.equal(
    (await call('admin/manage/order/' + last.id, admin)).order.sms.provider_status,
    'HTTP_503',
  );
  assert.equal((await call('orders/' + last.id + '/voucher', other)).code, 'SAMPLE1');
  assert.equal(messages.length, 2);
  assert.equal(issued, 3);
  assert.equal(charges, 5);
  // A natural terminal result must stop polling, including a TIME_OUT from PesePay.
  for (const [i, failure] of ['TIME_OUT', 'DECLINED', 'SERVICE_UNAVAILABLE'].entries()) {
    scenario = 'PROCESSING';
    const t = secret();
    const result = await call(
      'orders',
      t,
      { ...order, customerPhone: '078123450' + i },
      201,
      randomUUID(),
    );
    for (let pass = 0; pass < 40; pass++) {
      const row = await db
        .prepare('SELECT checks,due FROM orders WHERE id=?')
        .bind(result.id)
        .first();
      if (row.checks && row.due < Date.now() + 10000) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    scenario = failure;
    await db.prepare('UPDATE orders SET due=1 WHERE id=?').bind(result.id).run();
    const checked = await call('orders/current', t);
    assert.equal(checked.state, 'FAILED');
    assert.equal(checked.failure, failure);
    const label = failure === 'TIME_OUT' ? 'TIMED_OUT' : 'FAILED';
    const listed = (await call('admin/manage/payments?q=' + result.id + '&status=' + label, viewer))
      .rows;
    assert.equal(listed[0].payment_status, label);
    assert.equal(listed[0].provider_status, failure);
    assert.equal(listed[0].voucher_stage, 'CANCELLED');
    assert.equal(checked.voucherStatus, 'CANCELLED');
  }
  assert.equal(messages.length, 2);
  scenario = 'success';
  const before = [charges, issued];
  const recover = (customerPhone) => call('vouchers/recover', null, { customerPhone }, [202, 429]);
  const unknown = await recover('0781111111');
  assert.deepEqual(unknown, { accepted: true });
  assert.deepEqual(await recover('0781234500'), unknown);
  assert.equal(messages.length, 2);
  // Immediate recovery of the latest paid voucher, even when purchase SMS was unconfirmed.
  // A distinct payment time catches accidental use of the recovery or issuance time.
  await db
    .prepare('UPDATE orders SET paid_at=? WHERE id=?')
    .bind(Date.now() - 3600000, last.id)
    .run();
  const responses = await Promise.all([recover('+263781234567'), recover(order.customerPhone)]);
  assert.deepEqual(
    responses.filter((r) => r.accepted),
    [unknown],
  );
  const wait = responses.find((r) => !r.accepted);
  assert.equal(wait.reason, 'COOLDOWN');
  assert.ok(wait.retryAfter > 0 && wait.retryAfter <= 60);
  assert.ok(wait.retryAt > Date.now());
  for (let count = 0; count < 30 && messages.length < 3; count++)
    await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(messages.length, 3);
  assert.equal(messages[2].destination, '263781234567');
  assert.notEqual(viewKey(messages[2]), purchaseKey);
  for (let count = 0; count < 30; count++) {
    const { recovery } = (await call('admin/manage/order/' + last.id, admin)).order;
    if (recovery?.reference === 'sample-ref') break;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  assert.equal(
    (await call('admin/manage/order/' + last.id, admin)).order.recovery.state,
    'SUBMITTED',
  );
  assert.equal(
    messages[2].messageText,
    await expectedSms(last.id, 'RECOVERY', viewKey(messages[2])),
  );
  assert.equal(
    (await db.prepare("SELECT count(*) n FROM notifications WHERE kind='RECOVERY'").first()).n,
    1,
  );
  assert.deepEqual([charges, issued], before);
  assert.equal(
    (await call('vouchers/recover', null, { customerPhone: order.customerPhone }, 429)).reason,
    'NETWORK',
  );
  async function checkBlocked(customerPhone, reason, ip) {
    const res = await mf.dispatchFetch(origin + '/api/v1/vouchers/recover', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ customerPhone }),
    });
    assert.equal(res.status, 429);
    const info = await res.json();
    assert.equal(info.success, false);
    assert.equal(info.reason, reason);
    assert.equal(res.headers.get('retry-after'), String(info.retryAfter));
    assert.ok(info.retryAt > Date.now());
    return info.retryAt;
  }
  assert.equal(await checkBlocked('+263781234567', 'COOLDOWN', '192.0.2.90'), wait.retryAt);
  await checkBlocked('0781111111', 'COOLDOWN', '192.0.2.90');
  // A new IP still shares the wallet cooldown and three-per-day allowance.
  async function anotherCopy(customerPhone = order.customerPhone, ip = '192.0.2.14') {
    await db
      .prepare("UPDATE notifications SET created_at=created_at-61000 WHERE kind='RECOVERY'")
      .run();
    const res = await mf.dispatchFetch(origin + '/api/v1/vouchers/recover', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ customerPhone }),
    });
    assert.equal(res.status, 202);
    assert.deepEqual((await res.json()).data, unknown);
    for (let attempt = 0; attempt < 40; attempt++) {
      const latest = await db
        .prepare("SELECT * FROM notifications WHERE kind='RECOVERY' ORDER BY id DESC LIMIT 1")
        .first();
      if (!['QUEUED', 'SENDING'].includes(latest.state)) return latest;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error('Recovery did not finish');
  }
  issuedVouchers[1].status = '3';
  issuedVouchers[0].status = '2';
  issuedVouchers[0].expiryTime = Date.now() + 600000;
  const older = await anotherCopy();
  assert.equal(older.recovery_source, 'RUIJIE');
  assert.equal(older.order_id, a.id);
  assert.equal(older.state, 'SUBMITTED');
  assert.equal((await view(viewKey(messages[3]))).id, a.id);
  scenario = 'cloud-offline';
  const fallback = await anotherCopy();
  assert.equal(fallback.recovery_source, 'D1_FALLBACK');
  assert.equal(fallback.order_id, a.id);
  assert.equal(messages.length, 5);
  const earliest = await db
    .prepare("SELECT MIN(created_at) AS ts FROM notifications WHERE kind='RECOVERY'")
    .first();
  const release = await checkBlocked(order.customerPhone, 'DAILY', '192.0.2.14');
  assert.equal(release, earliest.ts + 86400000);
  assert.equal(await checkBlocked(order.customerPhone, 'DAILY', '192.0.2.91'), release);
  assert.equal(messages.length, 5);
  // A reset releases only the selected receipts. Future recoveries count normally.
  await db
    .prepare(
      `INSERT INTO recovery_quota_resets(notification_id,reset_at)
    SELECT n.id,? FROM notifications n JOIN orders o ON o.id=n.order_id
    WHERE o.phone_hash=? AND n.kind='RECOVERY' AND n.state='SUBMITTED'`,
    )
    .bind(Date.now(), phoneHash(env, order.customerPhone))
    .run();
  assert.equal((await db.prepare('SELECT count(*) n FROM recovery_quota_resets').first()).n, 3);
  await checkBlocked(order.customerPhone, 'COOLDOWN', '192.0.2.90');
  const afterReset = await anotherCopy(order.customerPhone, '192.0.2.16');
  assert.equal(afterReset.state, 'SUBMITTED');
  assert.ok(afterReset.id > fallback.id);
  assert.equal(messages.length, 6);
  assert.equal(
    (
      await db
        .prepare(
          `SELECT count(*) n FROM notifications n
    WHERE kind='RECOVERY' AND state='SUBMITTED' AND reference IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM recovery_quota_resets r WHERE r.notification_id=n.id)`,
        )
        .first()
    ).n,
    1,
  );
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) n FROM notifications WHERE kind='RECOVERY' AND state='SUBMITTED'")
        .first()
    ).n,
    4,
  );
  await db
    .prepare("UPDATE notifications SET created_at=created_at-86400000 WHERE kind='RECOVERY'")
    .run();
  await db.prepare('UPDATE orders SET recovery_expiry=1 WHERE id=?').bind(a.id).run();
  const none = await anotherCopy();
  assert.equal(none.state, 'SKIPPED');
  assert.equal(messages.length, 6);
  assert.deepEqual([charges, issued], before);
  scenario = 'success';
  await view('bad', 410);
  await view(viewKey(messages[2]), 410); // newer voucher has since expired
  await db.prepare('UPDATE recovery_links SET expires_at=1').run();
  await view(viewKey(messages[4]), 410);
  // The operator links the original paid pilot. Its purchase SMS remains disabled.
  const originalPhone = '0782345678';
  await db
    .prepare(
      "UPDATE orders SET phone_hash=?,phone_cipher=?,last_four=?,sms_requested=1,issued_at=? WHERE source='pilot'",
    )
    .bind(
      phoneHash(env, originalPhone),
      seal(env, originalPhone, 'phone:' + pilot.id),
      originalPhone.slice(-4),
      Date.now(),
    )
    .run();
  issuedVouchers.push({
    uuid: pilot.voucherId,
    voucherCode: pilot.code,
    profileId: pilot.profile_id,
    phone: originalPhone,
    status: 1,
  });
  const recovered = await anotherCopy(originalPhone, '192.0.2.15');
  assert.equal(recovered.order_id, pilot.id);
  assert.equal(recovered.state, 'SUBMITTED');
  assert.equal(messages.length, 7);
  assert.equal(messages.at(-1).destination, '263782345678');
  assert.ok(messages.at(-1).messageText.includes(pilot.code));
  const keyFromSms = viewKey(messages.at(-1));
  const opens = await Promise.all([view(keyFromSms, [200, 410]), view(keyFromSms, [200, 410])]);
  const opened = opens.filter((r) => r.code === pilot.code);
  assert.equal(opened.length, 1);
  assert.ok(opened[0].ticket.includes(pilot.id) && opened[0].ticket.includes(pilot.code));
  assert.ok(
    !JSON.stringify(opened).includes(originalPhone) &&
      !JSON.stringify(opened).includes(env.PILOT_ACCESS),
  );
  await view(keyFromSms, 410);
  assert.deepEqual([charges, issued], before);
  await call('/pilot/api/status', env.PILOT_ACCESS, {}, 404);
  async function pendingOrder(customerPhone) {
    scenario = 'PROCESSING';
    const access = secret();
    const current = await call('orders', access, { ...order, customerPhone }, 201, randomUUID());
    await waitUntilProcessing(current.id);
    assert.ok(current.retryAfterMs > 0);
    return { access, orderId: current.id };
  }
  async function waitUntilProcessing(id) {
    for (let i = 0; i < 50; i++) {
      const saved = await db
        .prepare('SELECT checks,due,state FROM orders WHERE id=?')
        .bind(id)
        .first();
      if (saved.checks && saved.state === 'AWAITING_VERIFICATION' && saved.due < Date.now() + 10000)
        return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error('Expected a pending payment');
  }
  const ageOrder = async (id) =>
    db
      .prepare('UPDATE orders SET created_at=? WHERE id=?')
      .bind(Date.now() - 120001, id)
      .run();
  const { access, orderId } = await pendingOrder('0780123456');
  const attempt = { orderId, notDebited: true };
  const retryPath = 'orders/current/retry';
  const retryKey = randomUUID();
  const initial = charges;
  await call(retryPath, access, attempt, 409, randomUUID());
  const paymentRow = async (id, status) =>
    (await call('admin/manage/payments?q=' + id + '&status=' + status, viewer)).rows[0];
  const waiting = await paymentRow(orderId, 'AWAITING_CONFIRMATION');
  assert.equal(waiting.provider_status, 'PROCESSING');
  assert.ok(waiting.payment_checked_at >= waiting.created_at);
  assert.equal(waiting.voucher_stage, 'WAITING');
  await ageOrder(orderId);
  assert.equal(await paymentRow(orderId, 'AWAITING_CONFIRMATION'), undefined);
  assert.equal((await paymentRow(orderId, 'CONFIRMATION_DELAYED')).state, 'AWAITING_VERIFICATION');
  await call(retryPath, secret(), attempt, 404, randomUUID());
  await call(retryPath, access, { orderId }, 400, randomUUID());
  await call(retryPath, access, { ...attempt, customerPhone: '0781234567' }, 400, randomUUID());
  await call('orders', secret(), { ...order, customerPhone: '0780123456' }, 409, randomUUID());
  assert.equal(charges, initial);
  assert.equal((await call('orders/current', access)).retryAfterMs, 0);
  const retryKeys = [retryKey, randomUUID()];
  const attempts = await Promise.all(
    retryKeys.map((k) => call(retryPath, access, attempt, [201, 409], k)),
  );
  const child = attempts.find((a) => a.id);
  assert.equal(child.retryOf, orderId);
  assert.equal(child.lastFour, '3456');
  assert.equal((await call('orders/current', access)).id, child.id);
  assert.equal((await call('orders/' + orderId, access)).state, 'AWAITING_VERIFICATION');
  assert.equal(
    (await call(retryPath, access, attempt, 200, retryKeys[attempts.indexOf(child)])).id,
    child.id,
  );
  await call(retryPath, access, attempt, 409, randomUUID());
  assert.equal(charges, initial + 1);
  // The abandoned prompt can still settle. The paid attempt takes precedence.
  await waitUntilProcessing(child.id);
  scenario = 'success';
  await db.prepare('UPDATE orders SET due=1 WHERE id=?').bind(orderId).run();
  await call('orders/' + orderId, access);
  await waitForSms(access, 'SUBMITTED');
  assert.equal((await call('orders/current', access)).id, orderId);
  assert.equal((await call('orders/' + orderId + '/voucher', access)).code, 'SAMPLE1');
  assert.equal(messages.at(-1).destination, '263780123456');
  const late = await pendingOrder('0780123457');
  await ageOrder(late.orderId);
  scenario = 'success';
  await call(
    retryPath,
    late.access,
    { orderId: late.orderId, notDebited: true },
    409,
    randomUUID(),
  );
  await waitForSms(late.access, 'SUBMITTED');
  assert.equal(charges, initial + 2);
  const partial = await pendingOrder('0780123458');
  await ageOrder(partial.orderId);
  scenario = 'PARTIALLY_PAID';
  await call(
    retryPath,
    partial.access,
    { orderId: partial.orderId, notDebited: true },
    409,
    randomUUID(),
  );
  assert.equal((await call('orders/current', partial.access)).retryAfterMs, null);
  assert.equal((await call('orders/current', partial.access)).partialPayment, true);
  assert.equal((await paymentRow(partial.orderId, 'NEEDS_REVIEW')).voucher_stage, 'ON_HOLD');
  assert.equal(charges, initial + 3);
  const buyer = await pendingOrder('0780123459');
  await ageOrder(buyer.orderId);
  const second = await call(
    retryPath,
    buyer.access,
    { orderId: buyer.orderId, notDebited: true },
    201,
    randomUUID(),
  );
  await waitUntilProcessing(second.id);
  await db.prepare('UPDATE orders SET due=1 WHERE id=?').bind(buyer.orderId).run();
  scenario = 'TIME_OUT';
  assert.equal((await call('orders/' + buyer.orderId, buyer.access)).state, 'FAILED');
  scenario = 'success';
  await db.prepare('UPDATE orders SET due=1 WHERE id=?').bind(second.id).run();
  await waitForSms(buyer.access, 'SUBMITTED');
  assert.equal((await call('orders/current', buyer.access)).id, second.id);
  assert.equal(messages.at(-1).destination, '263780123459');
  assert.equal(charges, initial + 5);
  for (const path of [
    'orders',
    'payments',
    'customers',
    'vouchers',
    'vouchers/inventory',
    'ruijie',
    'ruijie/issuance',
    'sms',
    'audit',
    'reports',
    'packages',
  ])
    await call('admin/' + path, admin);
  // Real alarm, local D1 and stubbed providers. No browser polling to cause the retry.
  const worker = await mf.getWorker('billing');
  const tick = () => worker.scheduled({ scheduledTime: 60000, cron: '* * * * *' });
  await db.prepare('UPDATE orders SET due=NULL WHERE due IS NOT NULL').run();
  const smsPhone = '0781111122';
  const smsAuth = secret();
  const baseline = messages.length;
  scenario = 'sms-dns';
  const dnsOrder = await call(
    'orders',
    smsAuth,
    { ...order, customerPhone: smsPhone },
    201,
    randomUUID(),
  );
  await settled(dnsOrder.id, smsAuth);
  const smsRow = async (kind, state, limit = 50) => {
    for (let i = 0; i < limit; i++) {
      const row = await db
        .prepare('SELECT * FROM notifications WHERE order_id=? AND kind=?')
        .bind(dnsOrder.id, kind)
        .first();
      if (row?.state === state) return row;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error('Missing ' + kind + ' state ' + state);
  };
  const queued = await smsRow('PURCHASE', 'RETRY');
  const counts = [charges, issued];
  const firstLog = JSON.parse(queued.attempt_log)[0];
  assert.equal(firstLog.cloudflareCode, 1016);
  assert.equal(firstLog.ray, '0123456789abcdef-JNB');
  assert.ok(queued.retry_at >= queued.started_at + 15000);
  assert.equal((await call('orders/current', smsAuth)).smsStatus, 'QUEUED');
  await checkBlocked(smsPhone, 'PENDING', '192.0.2.207');
  await view(viewKey(messages.at(-1)), 410);
  await tick();
  assert.equal(messages.length, baseline + 1);
  scenario = 'success';
  const accepted = await smsRow('PURCHASE', 'SUBMITTED', 230);
  assert.equal(accepted.attempts, 2);
  assert.equal(accepted.reference, 'sample-ref');
  assert.equal(accepted.retry_at, null);
  assert.deepEqual(
    JSON.parse(accepted.attempt_log).map((x) => x.status),
    ['HTTP_530', 'QUEUED_FOR_SENDING'],
  );
  assert.equal((await view(viewKey(messages.at(-1)))).id, dnsOrder.id);
  assert.equal(messages.length, baseline + 2);

  // Competing cron invocations take over due retries, then stop after three attempts.
  scenario = 'sms-dns';
  const retryJob = await anotherCopy(smsPhone, '192.0.2.207');
  assert.equal(retryJob.state, 'RETRY');
  for (let attempt = 2; attempt <= 3; attempt++) {
    await db.prepare('UPDATE notifications SET retry_at=1 WHERE id=?').bind(retryJob.id).run();
    await Promise.all([tick(), tick()]);
    const row = await smsRow('RECOVERY', attempt === 3 ? 'REVIEW' : 'RETRY');
    assert.equal(row.attempts, attempt);
    assert.equal(row.provider_status, 'HTTP_530');
    if (attempt === 2) assert.ok(row.retry_at >= row.started_at + 60000);
    else assert.equal(row.retry_at, null);
    assert.equal(JSON.parse(row.attempt_log).length, attempt);
    for (const value of [
      smsPhone,
      '263781111122',
      'SAMPLE1',
      viewKey(messages.at(-1)),
      env.INBOXIQ_API_KEY,
    ])
      assert.ok(!row.attempt_log.includes(value));
  }
  await tick();
  assert.equal(messages.length, baseline + 5);
  assert.deepEqual([charges, issued], counts);
  assert.equal(
    (
      await db
        .prepare('SELECT count(*) n FROM notifications WHERE order_id=?')
        .bind(dnsOrder.id)
        .first()
    ).n,
    2,
  );
  scenario = 'success';
  // A Worker may have stopped after InboxIQ accepted a request. Keep it in review.
  const abandoned = await db
    .prepare(
      "INSERT INTO notifications(order_id,kind,state,started_at,attempts,created_at) VALUES(?,'RECOVERY','SENDING',1,1,1) RETURNING id",
    )
    .bind(dnsOrder.id)
    .first();
  await tick();
  await tick();
  const stale = await db
    .prepare('SELECT * FROM notifications WHERE id=?')
    .bind(abandoned.id)
    .first();
  assert.equal(stale.state, 'REVIEW');
  assert.equal(stale.provider_status, 'STALE_SENDING');
  assert.equal(JSON.parse(stale.attempt_log).length, 1);
  const ambiguous = await db
    .prepare("SELECT * FROM notifications WHERE order_id=? AND kind='PURCHASE'")
    .bind(last.id)
    .first();
  assert.equal(ambiguous.state, 'REVIEW');
  assert.equal(ambiguous.attempts, 1);
  assert.equal(ambiguous.retry_at, null);
  assert.equal(messages.length, baseline + 5);
  // Existing checkout fixtures exercise actual order transitions and repeated reads.
  // Verify the outbox without connecting to an external email service.
  const mailRows = async () => (await db.prepare('SELECT * FROM payment_emails').all()).results;
  const queuedEmails = await mailRows();
  const countWhere = async (condition) =>
    (
      await db
        .prepare("SELECT count(*) n FROM orders WHERE source='checkout' AND " + condition)
        .first()
    ).n;
  for (const [kind, where] of [
    ['PAID', "state='PAID'"],
    ['FAILED', "state='FAILED'"],
    ['ISSUANCE_REVIEW', "state='PAID' AND voucher_status='REVIEW'"],
  ]) {
    const expected = await countWhere(where);
    assert.ok(expected > 0);
    assert.equal(queuedEmails.filter((x) => x.kind === kind).length, expected);
  }
  assert.ok(queuedEmails.every((row) => row.state === 'QUEUED' && row.order_id !== pilot.id));
  const mail = [];
  const emailEnv = {
    DB: db,
    BILLING_KEY: env.BILLING_KEY,
    PAYMENT_NOTIFICATION_EMAIL: 'owner@example.invalid',
    PAYMENT_EMAIL: {
      async send(payload) {
        mail.push(payload);
        return { messageId: 'test-' + mail.length };
      },
    },
  };
  await processPaymentEmails({ ...emailEnv, PAYMENT_NOTIFICATION_EMAIL: undefined });
  assert.equal(mail.length, 0);
  for (let i = 0; i < queuedEmails.length; i += 10)
    await Promise.all([processPaymentEmails(emailEnv), processPaymentEmails(emailEnv)]);
  await processPaymentEmails(emailEnv);
  assert.equal(mail.length, queuedEmails.length);
  assert.equal(
    new Set(mail.map((x) => x.subject + x.text.split('#payments/')[1])).size,
    mail.length,
  );
  assert.ok((await mailRows()).every((row) => row.state === 'ACCEPTED' && row.attempts === 1));
  for (const message of mail) {
    assert.equal(message.to, emailEnv.PAYMENT_NOTIFICATION_EMAIL);
    assert.ok(message.text.includes(' CAT'));
    assert.ok(message.html.includes('https://admin.bitwifi.co.zw/#payments/'));
    const phone = message.text.match(/Customer number: (\+2637\d{8})\n/)?.[1];
    assert.ok(phone && message.html.includes(phone));
    assert.ok(!message.subject.includes(phone) && !message.subject.includes(phone.slice(4)));
    assert.doesNotMatch(message.text + message.html, /SAMPLE1|#v=|owner@example/);
  }
  assert.ok(mail.some((x) => x.text.includes('Customer number: +263781234567')));
  assert.doesNotMatch(JSON.stringify(await mailRows()), /0781234567|263781234567/);
  assert.ok(mail.some((x) => x.text.includes('Payment declined')));
  assert.ok(mail.some((x) => x.text.includes('Check Ruijie')));
  assert.ok(mail.some((x) => x.text.includes('Payment successful')));
  // Simulate rejection, an ambiguous result and a crash after claiming separate jobs.
  const resetMail = (job, state) =>
    db
      .prepare(
        'UPDATE payment_emails SET state=?,message_id=NULL,attempts=0,due=1,started_at=1 WHERE kind=? AND order_id=?',
      )
      .bind(state, job.kind, job.order_id)
      .run();
  await resetMail(queuedEmails[0], 'QUEUED');
  let calls = 0;
  const failMail = async (code) => {
    await processPaymentEmails({
      ...emailEnv,
      PAYMENT_EMAIL: {
        async send() {
          calls++;
          throw Object.assign(Error('private'), { code });
        },
      },
    });
  };
  await failMail('E_RATE_LIMIT_EXCEEDED');
  await failMail('E_RATE_LIMIT_EXCEEDED');
  assert.equal(calls, 1);
  await db.prepare("UPDATE payment_emails SET due=1 WHERE state='QUEUED'").run();
  await processPaymentEmails(emailEnv);
  assert.equal(mail.length, queuedEmails.length + 1);
  await resetMail(queuedEmails[1], 'QUEUED');
  await resetMail(queuedEmails[2], 'SENDING');
  await failMail('TIMEOUT');
  await processPaymentEmails(emailEnv);
  const reviewed = (await mailRows()).filter((x) => x.state === 'REVIEW');
  assert.deepEqual(reviewed.map((x) => x.diagnostic).sort(), ['INTERRUPTED', 'UNKNOWN_RESULT']);
  assert.equal(mail.length, queuedEmails.length + 1);
  assert.equal(calls, 2);
  const secondSession = await login('admin');
  const change = 'admin/auth/password';
  const update = { currentPassword: env.ADMIN_PASS, newPassword: secret() };
  await call(change, null, update, 401);
  await call(change, viewer, update, 403);
  await call(change, admin, { ...update, newPassword: 'short' }, 400);
  await call(change, admin, { ...update, newPassword: env.ADMIN_PASS }, 400);
  assert.ok((await call(change, admin, update)).changed);
  await call('admin/session', secondSession, undefined, 401);
  await call('admin/session', viewer);
  await call('admin/auth/login', null, { username: 'admin', password: env.ADMIN_PASS }, 401);
  const fresh = (
    await call('admin/auth/login', null, { username: 'admin', password: update.newPassword })
  ).token;
  assert.equal((await call('admin/session', fresh)).role, 'admin');
  await call(change, fresh, update, 403);
  const audit = await call('admin/audit', fresh);
  assert.equal(audit.filter((r) => r.action === 'CHANGE_PASSWORD').length, 1);
  assert.ok(!JSON.stringify(audit).includes(update.newPassword));
  await call('admin/auth/logout', fresh, {});
  await call('admin/reports', admin, undefined, 401);
  console.log('Worker + D1 checks passed with simulated providers.');
} finally {
  await mf.dispose();
}
