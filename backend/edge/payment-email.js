import { all, first, run, unseal } from './shared.js';

const from = { name: 'BIT-WiFi', email: 'notifications@bitwifi.co.zw' };
const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Harare',
  dateStyle: 'long',
  timeStyle: 'short',
});
const kinds = {
  PAID: {
    title: 'Payment successful',
    subject: '✅ Payment received',
    color: '#08754f',
    tint: '#dcf8ed',
    description: 'A customer paid for a Wi-Fi voucher.',
  },
  FAILED: {
    title: 'Payment failed',
    subject: '❌ Payment failed',
    color: '#b42335',
    tint: '#ffeaee',
    description: 'PesePay reported an unsuccessful payment.',
  },
  ISSUANCE_REVIEW: {
    title: 'Voucher needs attention',
    subject: '⚠️ Action required',
    color: '#914800',
    tint: '#fff0d8',
    description:
      'Payment was received, but voucher issuance is unconfirmed. Check Ruijie for this order before issuing a replacement.',
  },
};
const reasons = {
  DECLINED: 'Payment declined',
  TIME_OUT: 'Payment timed out',
  INSUFFICIENT_FUNDS: 'Insufficient funds',
  SERVICE_UNAVAILABLE: 'Service unavailable',
  CANCELLED: 'Payment cancelled',
  AUTHORIZATION_FAILED: 'Authorization failed',
  CLOSED_PERIOD_ELAPSED: 'Payment window expired',
  REVERSED: 'Payment reversed',
  CLOSED: 'Payment closed',
  TERMINATED: 'Payment terminated',
  ERROR: 'Provider error',
  FAILED: 'Payment failed',
};
const escape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

// Only decrypt for the owner email after this Worker claims the notification.
function customerNumber(e, job) {
  if (job.phone_cipher) {
    try {
      const phone = unseal(e, job.phone_cipher, 'phone:' + job.order_id);
      if (/^07[0-9]{8}$/.test(phone)) return '+263' + phone.slice(1);
    } catch {
      // An unreadable phone must not suppress a payment alert.
    }
  }
  return job.last_four ? 'Ending in ' + job.last_four : 'Unavailable';
}

export function paymentEmail(to, job, e) {
  const style = kinds[job.kind];
  const failed = job.kind === 'FAILED';
  const review = job.kind === 'ISSUANCE_REVIEW';
  const price = '$' + (job.amount_cents / 100).toFixed(2);
  const url = 'https://admin.bitwifi.co.zw/#payments/' + encodeURIComponent(job.order_id);
  const voucher = {
    ISSUED: 'Issued',
    CANCELLED: 'Not issued',
    REVIEW: 'Check Ruijie',
    QUEUED: 'Queued',
    SENDING: 'In progress',
  };
  const rows = [
    ['Package', job.plan],
    ['Payment method', 'EcoCash via PesePay'],
    ['Customer number', customerNumber(e, job)],
    ['Payment status', failed ? 'Failed' : 'Successful'],
    ...(failed ? [['Reason', reasons[job.provider_status] || 'Payment failed']] : []),
    ['Voucher status', voucher[job.voucher_status] || 'Pending'],
    ...(job.sms_state ? [['SMS status', job.sms_state.replaceAll('_', ' ')]] : []),
    [failed ? 'Failed at' : 'Paid at', time.format(job.paid_at ?? job.created_at) + ' CAT'],
    ['Order reference', job.order_id],
  ];
  const subject = review
    ? '⚠️ Action required — Payment received, check voucher | BIT-WiFi'
    : style.subject + ' — ' + price + ' | BIT-WiFi';
  const amount = (failed ? 'Amount attempted' : 'Amount paid') + ' · USD ' + price;
  const footer = 'BIT-WiFi · Hillside Extension, Masvingo';
  const notice = 'Automated payment notification. Please do not reply.';
  const text = [
    style.title,
    amount,
    style.description,
    '',
    ...rows.map(([title, value]) => title + ': ' + value),
    '',
    'View transaction in dashboard',
    url,
    '',
    footer,
    notice,
  ].join('\n');
  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#edf5fc;color:#071c35;font:16px/1.5 Arial,sans-serif">
  <div style="max-width:540px;margin:24px auto;background:white;border-radius:18px;overflow:hidden">
    <div style="background:#071c35;color:white;padding:20px 24px;font-size:22px;font-weight:bold">
      <img src="https://bitwifi.co.zw/bit-mark.png" width="34" height="34" alt="" style="vertical-align:middle;margin-right:6px"> BIT-WiFi
    </div>
    <div style="padding:24px">
      <strong style="display:inline-block;padding:5px 12px;border-radius:16px;background:${style.tint};color:${style.color};font-size:14px">${style.title}</strong>
      <div style="margin-top:18px;font-size:14px;color:#49617b">${failed ? 'Amount attempted' : 'Amount paid'}</div>
      <h1 style="margin:0;font-size:32px">USD ${price}</h1>
      <p>${style.description}</p>
      <table width="100%" style="border-collapse:collapse;font-size:14px;table-layout:fixed">
      ${rows.map(([title, value]) => `<tr style="border-top:1px solid #e0ebf4"><th scope="row" align="left" width="40%" style="padding:10px 4px 10px 0;color:#49617b">${title}</th><td style="word-break:break-word;padding:10px 0">${escape(value)}</td></tr>`).join('')}
      </table>
      <a href="${url}" style="display:block;margin-top:18px;padding:14px 8px;text-align:center;background:#32dbff;color:#071c35;text-decoration:none;border-radius:28px;font-weight:bold">View transaction in dashboard</a>
    </div>
    <div style="padding:16px;background:#f6faff;color:#49617b;text-align:center;font-size:13px">${footer}<br>${notice}</div>
  </div></body></html>`;
  return { from, to, subject, text, html };
}

// Only explicit pre-acceptance rejections can be repeated. Never log provider text.
const retryable = new Set([
  'E_RATE_LIMIT_EXCEEDED',
  'E_EMAIL_SENDING_NOT_READY',
  'E_SENDER_DOMAIN_NOT_CONFIGURED',
  'E_SENDER_DOMAIN_NOT_AVAILABLE',
  'E_RECIPIENT_PLAN_RESTRICTED',
  'E_RECIPIENT_NOT_ALLOWED',
]);
async function dispatch(e, job, to) {
  const claim = await first(
    e,
    `UPDATE payment_emails SET state='SENDING',started_at=?,attempts=attempts+1,due=NULL
    WHERE order_id=? AND kind=? AND state='QUEUED' AND due<=? AND message_id IS NULL RETURNING attempts`,
    Date.now(),
    job.order_id,
    job.kind,
    Date.now(),
  );
  if (!claim) return;
  let state = 'REVIEW',
    diagnostic = null,
    messageId = null,
    due = null;
  if (job.kind === 'ISSUANCE_REVIEW' && job.voucher_status !== 'REVIEW') {
    state = 'SKIPPED';
    diagnostic = 'RESOLVED';
  } else {
    try {
      const result = await e.PAYMENT_EMAIL.send(paymentEmail(to, job, e));
      if (typeof result?.messageId === 'string' && result.messageId) {
        messageId = result.messageId;
        state = 'ACCEPTED';
      } else diagnostic = 'NO_RECEIPT';
    } catch (error) {
      const code = error?.code;
      diagnostic =
        typeof code === 'string' && /^E_[A-Z_]{2,48}$/.test(code) ? code : 'UNKNOWN_RESULT';
      if (retryable.has(diagnostic) && claim.attempts < 3) {
        state = 'QUEUED';
        due = Date.now() + (claim.attempts === 1 ? 60000 : 300000);
      }
    }
  }
  await run(
    e,
    `UPDATE payment_emails SET state=?,diagnostic=?,message_id=?,due=?
    WHERE order_id=? AND kind=? AND state='SENDING' AND attempts=?`,
    state,
    diagnostic,
    messageId,
    due,
    job.order_id,
    job.kind,
    claim.attempts,
  );
}

export async function processPaymentEmails(e) {
  const to = e.PAYMENT_NOTIFICATION_EMAIL?.trim();
  if (!e.PAYMENT_EMAIL || !to || !/^[^\s@,;]+@[^\s@,;]+$/.test(to)) return;
  await run(
    e,
    `UPDATE payment_emails SET state='REVIEW',diagnostic='INTERRUPTED'
    WHERE state='SENDING' AND started_at<?`,
    Date.now() - 300000,
  );
  const jobs = await all(
    e,
    `SELECT m.order_id,m.kind,m.created_at,o.paid_at,o.amount_cents,o.last_four,o.phone_cipher,
      o.voucher_status,o.provider_status,p.name AS plan,n.state AS sms_state
    FROM payment_emails m JOIN orders o ON o.id=m.order_id
    JOIN wifi_packages p ON p.id=o.package_id
    LEFT JOIN notifications n ON n.order_id=o.id AND n.kind='PURCHASE'
    WHERE m.state='QUEUED' AND m.due<=? ORDER BY m.due,m.created_at LIMIT 10`,
    Date.now(),
  );
  for (const job of jobs) await dispatch(e, job, to);
}
