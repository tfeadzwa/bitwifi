import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentEmail } from '../edge/payment-email.js';

const job = {
  order_id: '11111111-1111-1111-1111-111111111111',
  created_at: Date.UTC(2026, 11, 31, 22, 15),
  paid_at: Date.UTC(2026, 11, 31, 22, 14),
  last_four: '0100',
  amount_cents: 25,
  plan: '30 minutes <example>',
  voucher_status: 'ISSUED',
  sms_state: 'SUBMITTED',
  phone_cipher: 'PRIVATE',
  voucher_cipher: 'PRIVATE',
};

test('payment emails display local time, escaped plan, masked phone and authenticated dashboard route', () => {
  for (const kind of ['PAID', 'FAILED', 'ISSUANCE_REVIEW']) {
    const failed = kind === 'FAILED';
    const review = kind === 'ISSUANCE_REVIEW';
    const message = paymentEmail('owner@example.invalid', {
      ...job,
      kind,
      paid_at: failed ? null : job.paid_at,
      voucher_status: failed ? 'CANCELLED' : review ? 'REVIEW' : 'ISSUED',
      provider_status: failed ? 'INSUFFICIENT_FUNDS' : 'SUCCESS',
      sms_state: failed || review ? null : 'SUBMITTED',
    });
    assert.equal(message.from.name, 'BIT-WiFi');
    assert.match(
      message.subject,
      failed ? /Payment failed/ : review ? /Action required/ : /Payment received/,
    );
    for (const part of [message.html, message.text]) {
      assert.ok(part.includes('https://admin.bitwifi.co.zw/#payments/' + job.order_id));
      assert.ok(part.includes(failed ? '00:15 CAT' : '00:14 CAT'));
      assert.ok(part.includes('1 January 2027'));
      assert.ok(part.includes('Ending in 0100'));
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
