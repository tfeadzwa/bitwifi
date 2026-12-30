import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, InboxIQ, mockSms, SmsSubmissionError } from '../src/services/sms.js';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { voucherSms } from '../edge/voucher.js';

const paid_at = Date.parse('2026-12-27T16:51:00Z');
const key = 'a-Z_12' + 'x'.repeat(16);

test('30-minute voucher uses 157 payment and 156 recovery characters with the full URL', () => {
  const order = { minutes: 30, amount_cents: 25, paid_at };
  const details = `

Voucher: 0abC12
30 min - $0.25
27 Dec 2026, 18:51

Download voucher (link valid 10 min):
https://bitwifi.co.zw/#v=${key}`;
  const purchase = voucherSms(order, '0abC12', 'PURCHASE', key);
  const recovery = voucherSms(order, '0abC12', 'RECOVERY', key);
  assert.equal(purchase, 'Payment successful!' + details);
  assert.equal(recovery, 'Voucher recovered!' + details);
  assert.equal(purchase.length, 157);
  assert.equal(recovery.length, 156);
  assert.throws(() => voucherSms(order, '0abC12', 'RECOVERY', 'bad'), /Invalid voucher key/);
  assert.throws(
    () => voucherSms({ ...order, paid_at: null }, '0abC12', 'PURCHASE', key),
    /payment time/,
  );
});

test('all public plans retain purchase details within one SMS, including September dates', () => {
  const plans = [
    [30, 25],
    [60, 35],
    [1440, 50],
    [2880, 100],
    [10080, 300],
    [20160, 500],
    [30240, 700],
    [43200, 1000],
  ];
  for (const [minutes, amount_cents] of plans) {
    for (const kind of ['PURCHASE', 'RECOVERY']) {
      for (let month = 0; month < 12; month++) {
        const order = { minutes, amount_cents, paid_at: Date.UTC(2026, month, 27, 18, 12) };
        const text = voucherSms(order, 'TEST01', kind, key);
        assert.ok(text.length < 160);
        if (month === 8) assert.ok(text.includes('27 Sep 2026, 20:12'));
        assert.ok(text.includes(' - $' + (amount_cents / 100).toFixed(2)));
        assert.ok(
          text.includes(
            '2026, 20:12\n\nDownload voucher (link valid 10 min):\nhttps://bitwifi.co.zw/#v=' + key,
          ),
        );
      }
    }
  }
});

test('long vouchers preserve the full code, price and link within the sender limit', () => {
  for (const kind of ['PURCHASE', 'RECOVERY']) {
    for (const minutes of [30, 60, 1440, 30240, 999960, 999999, 1000000]) {
      for (const size of [12, 48]) {
        const code = 'X'.repeat(size);
        const text = voucherSms({ paid_at, minutes, amount_cents: 1000000 }, code, kind, key);
        assert.match(text, /^[a-zA-Z0-9 .,:_()/#=$!\n-]{1,159}$/);
        assert.equal(
          text.split('\n')[0],
          kind === 'PURCHASE' ? 'Payment successful!' : 'Voucher recovered!',
        );
        assert.ok(text.includes(code + '\n'));
        assert.ok(text.endsWith('\nhttps://bitwifi.co.zw/#v=' + key));
        assert.ok(text.includes(' - $10000.00'));
      }
    }
  }
});

test('code and plan remain available when optional voucher link storage fails', () => {
  const order = { minutes: 10080, amount_cents: 300, paid_at: Date.parse('2026-12-31T22:05:00Z') };
  for (const kind of ['PURCHASE', 'RECOVERY']) {
    const text = voucherSms(order, '000123', kind, null);
    assert.ok(text.includes('\n\nVoucher: 000123\n1 week - $3.00'));
    assert.doesNotMatch(text, /https|10 min|download/i);
    assert.ok(text.endsWith('1 Jan 2027, 00:05'));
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
  for (const bad of ['Test\r\nInvalid', 'Test\tInvalid', 'a'.repeat(160), '^'.repeat(90), '', '🔥'])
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

test('InboxIQ retries require evidence that the request never reached the provider', async () => {
  const cases = [
    [() => new Response('error code: 1016', { status: 530 }), 'HTTP_530', true],
    [
      () => new Response('<title>Origin DNS error | Cloudflare</title>Error 1016', { status: 530 }),
      'HTTP_530',
      true,
    ],
    [() => new Response('private', { status: 530 }), 'HTTP_530', false],
    [
      () =>
        Response.json(
          { smsReference: 'private', deliveryStatus: 'QUEUED_FOR_SENDING' },
          { status: 530 },
        ),
      'HTTP_530',
      false,
    ],
    ...[401, 429, 500, 502, 503, 504].map((status) => [
      () => new Response('private', { status, headers: { 'cf-ray': 'private' } }),
      'HTTP_' + status,
      false,
    ]),
    [() => new Response('invalid JSON'), 'NO_RECEIPT', false],
    [() => Response.json({ smsReference: 'private' }), 'NO_RECEIPT', false],
    [
      () => {
        throw Object.assign(Error('private'), { name: 'TimeoutError' });
      },
      'TIMEOUT',
      false,
    ],
    [
      () => {
        throw Object.assign(Error('private'), { notSubmitted: true });
      },
      'NETWORK_UNKNOWN',
      false,
    ],
    ...['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'ECONNRESET'].map((code) => [
      () => {
        throw Error('private', { cause: { code } });
      },
      code === 'ECONNRESET' ? 'NETWORK_UNKNOWN' : code,
      code !== 'ECONNRESET',
    ]),
  ];
  for (const [fetcher, status, canRetry] of cases) {
    const sender = new InboxIQ({
      username: 'user',
      password: 'private',
      apiKey: 'private',
      fetcher,
    });
    await assert.rejects(sender.sendSMS('0770000000', 'Test'), (e) => {
      assert.ok(e instanceof SmsSubmissionError);
      assert.equal(e.status, status);
      assert.equal(e.notSubmitted, canRetry);
      assert.doesNotMatch(JSON.stringify(e), /private|770000000/);
      return true;
    });
  }
});
