import test from 'node:test';
import assert from 'node:assert/strict';
import { destination, InboxIQ, mockSms } from '../src/services/sms.js';
import { loadConfig } from '../src/config/env.js';
import { createApp } from '../src/app.js';
import { voucherSms } from '../edge/voucher.js';

test('purchase and recovery fit one SMS even with the longest voucher', () => {
  for (const kind of ['PURCHASE', 'RECOVERY']) {
    for (const minutes of [30, 60, 1440, 30240, 999999, 1000000]) {
      const code = 'X'.repeat(48);
      const key = 'a-Z_12' + 'x'.repeat(16);
      const text = voucherSms(
        { id: 'abcd1234-1234', minutes, amount_cents: 1000000 },
        code,
        kind,
        key,
      );
      assert.match(text, /^[a-zA-Z0-9 .,:_()/#=-]{1,160}$/);
      assert.ok(text.includes(code));
      if (kind === 'RECOVERY') assert.ok(text.endsWith('https://bitwifi.co.zw/#v=' + key));
      else assert.ok(text.includes('Order abcd1234') && text.includes('Join BIT-WiFi'));
    }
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
      assert.deepEqual(JSON.parse(opts.body), { destination: '263770000000', messageText: 'Test' });
      return Response.json({ deliveryStatus: 'QUEUED_FOR_SENDING', smsReference: 'sample' });
    },
  });
  assert.deepEqual(await sms.sendSMS('0770000000', 'Test'), {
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
