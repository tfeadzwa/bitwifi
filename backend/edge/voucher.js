export function duration(minutes) {
  if (minutes % 1440 === 0) return minutes / 1440 + (minutes === 1440 ? ' day' : ' days');
  if (minutes % 60 === 0) return minutes / 60 + (minutes === 60 ? ' hour' : ' hours');
  return minutes + ' min';
}

export function voucherSms(order, code, kind) {
  const payment =
    kind === 'RECOVERY'
      ? 'Copy, no new payment'
      : 'Paid USD ' + (order.amount_cents / 100).toFixed(2);
  const text = `BIT-WiFi: ${duration(order.minutes)}. ${payment}. Order ${order.id.slice(0, 8)}. Voucher: ${code}. Join BIT-WiFi and enter code.`;
  const help = ' Help: 0783948647';
  return text.length + help.length <= 160 ? text + help : text;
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
