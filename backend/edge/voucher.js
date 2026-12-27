export function duration(minutes) {
  if (minutes % 1440 === 0) return minutes / 1440 + (minutes === 1440 ? ' day' : ' days');
  if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? ' hour' : ' hours');
  return minutes + ' min';
}

function smsPackage(minutes) {
  if (minutes % 10080 === 0) return minutes / 10080 + (minutes === 10080 ? ' Week' : ' Weeks');
  if (minutes % 1440 === 0) return minutes / 1440 + (minutes === 1440 ? ' Day' : ' Days');
  if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? ' Hour' : ' Hours');
  return minutes + (minutes === 1 ? ' Minute' : ' Minutes');
}

const harareTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Harare',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function voucherSms(order, code, kind, key) {
  if (!Number.isFinite(order.paid_at)) throw Error('Missing payment time');
  const lines = [
    kind === 'PURCHASE'
      ? 'Your BIT-WiFi voucher payment was successful!'
      : 'Your BIT-WiFi voucher was successfully recovered!',
    '',
    'Voucher: ' + code,
    '',
    'Package: ' + smsPackage(order.minutes),
    'Amount Paid: $' + (order.amount_cents / 100).toFixed(2),
    'Purchased: ' + harareTime.format(order.paid_at),
  ];
  if (key) {
    if (!/^[A-Za-z0-9_-]{22}$/.test(key)) throw Error('Invalid voucher key');
    lines.push(
      '',
      'View or download your voucher',
      '(Link expires in 10 minutes)',
      'https://bitwifi.co.zw/#v=' + key,
    );
  }
  lines.push('', 'Thank you for choosing BIT-WiFi!');
  return lines.join('\n');
}

export function voucherTicket(order, code) {
  const issued = harareTime.format(order.issued_at);
  return [
    'BIT-WiFi  |  Paid voucher',
    '-------------------------',
    'Network: BIT-WiFi',
    'Voucher code: ' + code,
    'Plan: ' + duration(order.minutes),
    'Paid: USD ' + (order.amount_cents / 100).toFixed(2),
    'Issued: ' + issued + ' (Harare)',
    'Order: ' + order.id,
    '',
    '1. Join the BIT-WiFi network.',
    '2. Open the Wi-Fi sign-in page.',
    '3. Enter the voucher code exactly as shown.',
    '',
    'Keep this file private. Saving a copy does not extend validity.',
    'WhatsApp support: +263 78 394 8647',
    'https://bitwifi.co.zw/',
    '',
  ].join('\n');
}
