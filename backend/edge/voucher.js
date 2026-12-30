export function duration(minutes) {
  if (minutes % 1440 === 0) return minutes / 1440 + (minutes === 1440 ? ' day' : ' days');
  if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? ' hour' : ' hours');
  return minutes + ' min';
}

const harareTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Harare',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function voucherSms(order, code, kind, key) {
  if (!Number.isFinite(order.paid_at)) throw Error('Missing payment time');
  if (key && !/^[A-Za-z0-9_-]{22}$/.test(key)) throw Error('Invalid voucher key');
  const purchase = kind === 'PURCHASE';
  const title = purchase ? 'Payment successful!' : 'Voucher recovered!';
  const voucher = 'Voucher: ' + code;
  const weeks = order.minutes / 10080;
  const plan = Number.isInteger(weeks)
    ? weeks + (weeks === 1 ? ' week' : ' weeks')
    : duration(order.minutes);
  const price = plan + ' - $' + (order.amount_cents / 100).toFixed(2);
  // Keep every month to three letters so the monthly plan fits in September.
  const date = harareTime.format(order.paid_at).replace(' Sept ', ' Sep ');
  const details = [title, '', voucher, price, date];
  if (!key) return details.join('\n');
  const url = 'https://bitwifi.co.zw/#v=' + key;
  const message = [...details, '', 'Download voucher (link valid 10 min):', url].join('\n');
  if (message.length < 160) return message;

  // Keep the full Ruijie code and private URL even for unusually long codes.
  const link = 'Link (10 min):';
  const compact = [title, voucher, price, date, link, url].join('\n');
  if (compact.length < 160) return compact;
  return [title, code, price, link, url].join('\n');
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
