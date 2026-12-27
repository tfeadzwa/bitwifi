import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, InboxIQ, mockSms } from '../src/services/sms.js';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { voucherSms } from '../edge/voucher.js';

const paid_at = Date.parse('2026-12-27T16:51:00Z');
const key = 'a-Z_12' + 'x'.repeat(16);

test('purchase and recovery show the original payment details and a separate voucher line', () => {
  const order = { minutes: 30, amount_cents: 25, paid_at };
  const details = `

Voucher: 0abC12

Package: 30 Minutes
Amount Paid: $0.25
Purchased: 27 Dec 2026, 18:51

View or download your voucher
(Link expires in 10 minutes)
https://bitwifi.co.zw/#v=${key}

Thank you for choosing BIT-WiFi!`;
  const purchase = voucherSms(order, '0abC12', 'PURCHASE', key);
  const recovery = voucherSms(order, '0abC12', 'RECOVERY', key);
  assert.equal(purchase, 'Your BIT-WiFi voucher payment was successful!' + details);
  assert.equal(recovery, 'Your BIT-WiFi voucher was successfully recovered!' + details);
  assert.ok(purchase.length <= 306 && recovery.length <= 306);
  assert.throws(() => voucherSms(order, '0abC12', 'RECOVERY', 'bad'), /Invalid voucher key/);
  assert.throws(
    () => voucherSms({ ...order, paid_at: null }, '0abC12', 'PURCHASE', key),
    /payment time/,
  );
});

test('long vouchers preserve the full code, price and link within the sender limit', () => {
  for (const kind of ['PURCHASE', 'RECOVERY']) {
    for (const minutes of [30, 60, 1440, 30240, 999960, 999999, 1000000]) {
      const code = 'X'.repeat(48);
      const text = voucherSms({ paid_at, minutes, amount_cents: 1000000 }, code, kind, key);
      assert.match(text, /^[a-zA-Z0-9 .,:_()/#=$!\n-]{1,340}$/);
      assert.ok(text.split('\n').includes('Voucher: ' + code));
      assert.ok(text.split('\n').includes('https://bitwifi.co.zw/#v=' + key));
      assert.ok(text.includes('Amount Paid: $10000.00'));
    }
  }
});

test('code and plan remain available when optional voucher link storage fails', () => {
  const order = { minutes: 10080, amount_cents: 300, paid_at: Date.parse('2026-12-31T22:05:00Z') };
  for (const kind of ['PURCHASE', 'RECOVERY']) {
    const text = voucherSms(order, '000123', kind, null);
    assert.ok(text.includes('\n\nVoucher: 000123\n\nPackage: 1 Week\nAmount Paid: $3.00'));
    assert.doesNotMatch(text, /https|expires|download/);
    assert.ok(text.endsWith('Purchased: 1 Jan 2027, 00:05\n\nThank you for choosing BIT-WiFi!'));
  }
});

test('InboxIQ contract uses international destination and records queued receipt', async () => {
  for (const phone of ['+263 77 000 0000', '077-000-0000', '00263770000000', '263770000000'])
    assert.equal(destination(phone), '263770000000');
  assert.throws(() => destination('0700000000'));
  const sms = new InboxIQ({
    username: 'user',
    password: 'fixture',
    apiKey: 'test',
    fetcher: async (url, opts) => {
      assert.equal(url, 'https://api.inboxiq.co.zw/api/v1/send-sms');
      assert.equal(
        opts.headers.authorization,
        'Basic ' + Buffer.from('user:fixture').toString('base64'),
      );
      assert.equal(opts.headers.key, 'test');
      assert.deepEqual(JSON.parse(opts.body), {
        destination: '263770000000',
        messageText: 'Test\n\nVoucher: 000123',
      });
      return Response.json({ deliveryStatus: 'QUEUED_FOR_SENDING', smsReference: 'sample' });
    },
  });
  for (const bad of ['Test\r\nInvalid', 'Test\tInvalid', 'a'.repeat(341), '', '🔥'])
    await assert.rejects(sms.sendSMS('0770000000', bad), /plain text/);
  assert.deepEqual(await sms.sendSMS('0770000000', 'Test\n\nVoucher: 000123'), {
    reference: 'sample',
    state: 'QUEUED_FOR_SENDING',
  });
  assert.equal((await mockSms('dry-run').sendSMS()).state, 'DRY_RUN');
  assert.throws(() => loadConfig({ SMS_MODE: 'live' }));
  assert.throws(() => loadConfig({ PAYMENT_MODE: 'live' }));
});
test('unready and denied origins fail without leaking errors or credentials', async (t) => {
  const server = createApp({
    config: loadConfig({}),
    db: {
      query() {
        throw Error('private');
      },
    },
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port;
  const ready = await fetch(url + '/ready');
  assert.equal(ready.status, 503);
  assert.doesNotMatch(await ready.text(), /private/);
  const denied = await fetch(url + '/health', { headers: { origin: 'https://invalid.example' } });
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('access-control-allow-origin'), null);
});
