import test from 'node:test';
import assert from 'node:assert/strict';
import { seal } from '../edge/shared.js';
import { paymentEmail } from '../edge/payment-email.js';

const env = { BILLING_KEY: '12'.repeat(32) };
const job = {
  order_id: '11111111-1111-1111-1111-111111111111',
  created_at: Date.UTC(2026, 11, 31, 22, 15),
  paid_at: Date.UTC(2026, 11, 31, 22, 14),
  last_four: '0100',
  amount_cents: 25,
  plan: '30 minutes <example>',
  voucher_status: 'ISSUED',
  sms_state: 'SUBMITTED',
  voucher_cipher: 'PRIVATE',
};

test('payment emails display local time, escaped plan, full customer number and authenticated dashboard route', () => {
  for (const kind of ['PAID', 'FAILED', 'ISSUANCE_REVIEW']) {
    const failed = kind === 'FAILED';
    const review = kind === 'ISSUANCE_REVIEW';
    const message = paymentEmail(
      'owner@example.invalid',
      {
        ...job,
        phone_cipher: seal(env, '0770000100', 'phone:' + job.order_id),
        kind,
        paid_at: failed ? null : job.paid_at,
        voucher_status: failed ? 'CANCELLED' : review ? 'REVIEW' : 'ISSUED',
        provider_status: failed ? 'INSUFFICIENT_FUNDS' : 'SUCCESS',
        sms_state: failed || review ? null : 'SUBMITTED',
      },
      env,
    );
    assert.doesNotMatch(message.subject, /770000100/);
    assert.equal(message.from.name, 'BIT-WiFi');
    assert.match(
      message.subject,
      failed ? /Payment failed/ : review ? /Action required/ : /Payment received/,
    );
    for (const part of [message.html, message.text]) {
      assert.ok(part.includes('https://admin.bitwifi.co.zw/#payments/' + job.order_id));
      assert.ok(part.includes(failed ? '00:15 CAT' : '00:14 CAT'));
      assert.ok(part.includes('1 January 2027'));
      assert.ok(part.includes('+263770000100'));
      assert.ok(part.includes('$0.25'));
      assert.ok(
        part.includes(failed ? 'Insufficient funds' : review ? 'Check Ruijie' : 'SUBMITTED'),
      );
      assert.doesNotMatch(part, /PRIVATE|owner@example|#v=/);
    }
    assert.match(message.html, /&lt;example&gt;/);
    assert.doesNotMatch(message.html, /<example>/);
  }
});

test('missing or unreadable phone data does not block the owner notification', () => {
  for (const phone_cipher of [null, 'invalid', seal(env, '0770000100', 'phone:another-order')]) {
    const message = paymentEmail(
      'owner@example.invalid',
      { ...job, kind: 'PAID', phone_cipher },
      env,
    );
    assert.match(message.text, /Customer number: Ending in 0100/);
    assert.doesNotMatch(message.text + message.html, /770000100|invalid|PRIVATE/);
  }
});
