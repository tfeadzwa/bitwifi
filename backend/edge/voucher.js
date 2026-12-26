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

export function voucherSms(order, code, kind, key) {
  const purchase = kind === 'PURCHASE';
  const title = purchase ? 'Payment successful!' : 'Voucher recovered!';
  const price = purchase ? '\nPaid: $' + (order.amount_cents / 100).toFixed(2) : '';
  const voucher = 'Voucher: ' + code;
  const body = `BIT-WiFi\n${title}\n\n${voucher}\nPackage: ${smsPackage(order.minutes)}${price}`;
  if (!key) return body;
  if (!/^[A-Za-z0-9_-]{22}$/.test(key)) throw Error('Invalid voucher key');
  const url = 'https://bitwifi.co.zw/#v=' + key;
  const message = body + '\n\nView or download (10 min):\n' + url;
  if (message.length <= 160) return message;
  // Preserve the entire code and link even for a 48-character Ruijie voucher.
  const compact = purchase ? 'BIT-WiFi' : 'BIT-WiFi recovered';
  return `${compact}\n${voucher}\n${duration(order.minutes)}${price}\n\nView/download:\n${url}`;
}

export function voucherTicket(order, code) {
  const issued = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Harare',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(order.issued_at);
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
