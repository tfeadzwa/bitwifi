import { readFile } from 'node:fs/promises';
import { readReceipt, reserveReceipt } from './purchase-receipt.js';
import { parseEnv } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pool } from '../src/db/pool.js';
import { one } from '../src/db/transaction.js';
import { normalizePhone } from '../src/services/orders.js';
import { createCheckout } from '../src/services/checkout.js';
import { PesepayLive, productionSettings, ecocashLimits } from '../src/services/pesepay.js';
import { budget, sync } from '../src/services/ruijie-sync.js';
import { createRuijie } from '../src/services/ruijie.js';
import { matchProfile } from '../src/services/ruijie-policy.js';
import { checkTunnelBinary, openTestCallback } from '../src/services/test-callback.js';

const usd = (cents) => (cents / 100).toFixed(2);
let prompt, callback;
let stage = 'reading local settings';
const cleanup = () => {
  callback?.close();
  prompt?.close();
};
async function settings(path) {
  return parseEnv(await readFile(path, 'utf8'));
}

async function follow(checkout, id, token) {
  console.log(
    'Order',
    id,
    'Keep this window open. Only enter your PIN on the EcoCash prompt on your phone.',
  );
  let previous;
  const deadline = Date.now() + 5 * 60000;
  while (Date.now() < deadline) {
    await checkout.reconcile(id);
    await checkout.fulfill(id);
    const row = await checkout.read(id, token);
    const status = row.state + ' / ' + row.voucher_status;
    if (status !== previous) console.log(status);
    previous = status;
    if (row.state === 'PAID' && row.voucher_status === 'ISSUED') {
      console.log('Private BIT-WiFi voucher:', (await checkout.voucher(row)).code);
      return;
    }
    if (['FAILED', 'CANCELLED', 'REVERSED', 'REFUNDED'].includes(row.state)) return;
    if (
      ['SUBMITTING', 'PAYMENT_UNKNOWN', 'REVIEW_REQUIRED'].includes(row.state) ||
      row.voucher_status === 'REVIEW'
    ) {
      console.log('Check this order in the merchant and Ruijie dashboards. Do not pay again.');
      return;
    }
    await delay(1500);
  }
  console.log(
    'Still pending. Run npm.cmd run pesepay:live again to resume this order without a new payment.',
  );
}

async function main() {
  const action = process.argv[2];
  if (
    !['check', 'live'].includes(action) ||
    process.env.NODE_ENV !== 'development' ||
    process.env.PGDATABASE !== 'bitwifi'
  )
    throw Error();
  const credentials = productionSettings(await settings('.env.pesepay'));
  const ruijie = await settings('.env.ruijie');
  const config = { nodeEnv: 'production', voucherMode: 'ruijie', ruijie };
  const connect = (options) =>
    createCheckout(pool, new PesepayLive({ ...credentials, ...options }), config);
  const saved = await readReceipt();
  if (action === 'live') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error();
    prompt = createInterface({ input: process.stdin, output: process.stdout });
    prompt.on('SIGINT', () => {
      cleanup();
      process.exit(130);
    });
    if (saved) {
      stage = 'resuming the saved order';
      const order = await one(
        pool,
        "SELECT id FROM orders WHERE mode='live' AND idempotency_key=$1",
        [saved.key],
      );
      if (!order) {
        console.error(
          'Receipt has no matching order here. Check the original database and PesePay dashboard.',
        );
        throw Error();
      }
      const checkout = connect({});
      await checkout.read(order.id, saved.token);
      console.log('Resuming existing order. No new charge.');
      return follow(checkout, order.id, saved.token);
    }
  }
  stage = 'checking the callback utility';
  await checkTunnelBinary();
  stage = 'checking current PesePay limits';
  const limits = await ecocashLimits();
  console.log(
    'Production key formats valid. PZW211 USD limits:',
    usd(limits.min),
    '-',
    usd(limits.max),
  );
  stage = 'refreshing Ruijie profiles';
  const cloud = createRuijie({
    appid: ruijie.RUIJIE_APP_ID,
    secret: ruijie.RUIJIE_SECRET,
    charge: budget(pool),
  });
  const project = (await cloud.projects()).find((p) => String(p.id) === ruijie.RUIJIE_GROUP_ID);
  if (!project) throw Error();
  const { profiles } = await sync(pool, cloud, project.id);
  const { rows } = await pool.query(
    "SELECT * FROM wifi_packages WHERE active AND currency='USD' AND id<>'2-hours' ORDER BY price_cents",
  );
  const plans = rows.filter(
    (p) =>
      p.price_cents >= limits.min &&
      p.price_cents <= limits.max &&
      matchProfile(p, profiles).profile,
  );
  console.table(plans.map((p) => ({ plan: p.id, USD: usd(p.price_cents) })));
  if (!plans.length) throw Error();
  if (action === 'check') {
    console.log(
      'Read-only checks complete. Merchant authentication requires a transaction. No charge or tunnel started.',
    );
    if (saved) console.log('An existing local receipt will be resumed.');
    return;
  }
  console.log(
    'REAL purchase. Successful payment creates one usable Ruijie voucher. No SMS will be sent.',
  );
  const selection = (await prompt.question('Choose the plan ID [2-days]: ')).trim() || '2-days';
  const plan = plans.find((p) => p.id === selection);
  if (!plan) {
    console.log('Unavailable plan. Cancelled.');
    return;
  }
  stage = 'validating the phone number';
  const phone = normalizePhone(
    await prompt.question('Your EcoCash mobile number (never enter a PIN here): '),
  );
  if (!/^07[789]/.test(phone) || ['0770000000', '0777777777'].includes(phone)) throw Error();
  const amount = usd(plan.price_cents);
  console.log(
    'A temporary Cloudflare Quick Tunnel will carry only the PesePay callback, including its authorization header. No DNS changes.',
  );
  if ((await prompt.question('Type OPEN to start the temporary callback: ')) !== 'OPEN') return;
  stage = 'validating public callback reachability';
  let checkout, orderId;
  callback = await openTestCallback(credentials.integrationKey, async (ref) => {
    if (!orderId) return;
    const order = await one(
      pool,
      "SELECT id FROM orders WHERE id=$1 AND mode='live' AND provider_reference=$2",
      [orderId, ref],
    );
    if (order) await checkout.signal(ref);
  });
  console.log(
    'BIT-WiFi',
    plan.name,
    'via EcoCash ending',
    phone.slice(-4),
    '- real USD',
    amount,
    'once. Check fees on your phone.',
  );
  const confirmation = 'PAY ' + amount;
  if (
    (await prompt.question(
      'Type ' + confirmation + ' to request the charge, or Enter to cancel: ',
    )) !== confirmation
  )
    return;
  if (!(await callback.ready())) throw Error();
  stage = 'refreshing payment limits';
  const latest = await ecocashLimits();
  if (plan.price_cents < latest.min || plan.price_cents > latest.max) throw Error();
  checkout = connect({
    limits: latest,
    resultUrl: callback.url,
    approval: { phone, cents: plan.price_cents },
  });
  // An exclusive receipt also prevents two terminal windows from submitting concurrently.
  stage = 'saving the single-use receipt';
  const { key, token } = await reserveReceipt();
  stage = 'submitting or checking the saved order';
  const { row } = await checkout.create({ packageId: plan.id, customerPhone: phone }, key, token, {
    id: plan.id,
    cents: plan.price_cents,
    currency: 'USD',
    minutes: plan.duration_minutes,
  });
  orderId = row.id;
  await follow(checkout, orderId, token);
}
try {
  await main();
} catch {
  console.error('Stopped while ' + stage + '.');
  console.error(
    'If a receipt exists, keep it and check the same order. Never repeat an uncertain charge.',
  );
  process.exitCode = 1;
} finally {
  cleanup();
  await pool.end();
}
