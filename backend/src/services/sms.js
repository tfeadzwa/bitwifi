import { one } from '../db/transaction.js';
import { Buffer } from 'node:buffer';

export function destination(phone) {
  if (typeof phone !== 'string') throw Error('Invalid SMS destination');
  const normalized = phone.replace(/[ -]/g, '').replace(/^(?:\+|00)?263/, '0');
  if (!/^07[13789]\d{7}$/.test(normalized)) throw Error('Invalid SMS destination');
  return '263' + normalized.slice(1);
}

// Transport is injected deliberately. No live sender is wired into the local server.
export class InboxIQ {
  constructor({ username, password, apiKey, fetcher }) {
    if (!username || !password || !apiKey || typeof fetcher !== 'function')
      throw Error('Missing InboxIQ configuration');
    this.headers = {
      authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64'),
      key: apiKey,
      'content-type': 'application/json',
    };
    this.fetcher = fetcher;
  }
  async sendSMS(phone, messageText) {
    // Limit to single-unit GSM characters so one voucher costs at most one SMS credit.
    if (typeof messageText !== 'string' || !/^[a-zA-Z0-9 .,:_()/#=$!\n-]{1,159}$/.test(messageText))
      throw Error('Use a plain text SMS of fewer than 160 characters.');
    const response = await this.fetcher('https://api.inboxiq.co.zw/api/v1/send-sms', {
      method: 'POST',
      headers: this.headers,
      body: JSON.stringify({ destination: destination(phone), messageText }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      // Never log the provider response, which may include the message or destination.
      const error = Error('SMS submission not confirmed');
      error.httpStatus = response.status;
      throw error;
    }
    const { smsReference, deliveryStatus } = await response.json();
    if (!smsReference || !deliveryStatus) throw Error('Missing SMS receipt');
    return { reference: String(smsReference), state: deliveryStatus };
  }
}
export function mockSms(mode) {
  if (!['mock', 'dry-run'].includes(mode)) throw Error('Live SMS disabled');
  return {
    async sendSMS() {
      return { state: mode === 'mock' ? 'MOCK' : 'DRY_RUN' };
    },
  };
}
export async function deliver(db, sender, mode = 'sandbox') {
  const job = await one(
    db,
    `WITH claimed AS (
 UPDATE notifications SET state='SENDING',attempts=attempts+1,due=now()+interval '2 minutes'
 WHERE id=(SELECT id FROM notifications WHERE state IN ('QUEUED','RETRY') AND due<=now()
 AND EXISTS (SELECT FROM orders o WHERE o.id=notifications.order_id AND o.mode=$1 AND o.state='PAID')
 ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *)
 SELECT c.id,c.attempts,o.customer_phone,o.amount_cents,o.package_name,v.code
 FROM claimed c JOIN orders o ON o.id=c.order_id JOIN fulfilled_vouchers v ON v.order_id=o.id
 WHERE o.state='PAID'`,
    [mode],
  );
  if (!job) return false;
  const text = `BIT-WiFi: USD ${(job.amount_cents / 100).toFixed(2)} received. ${job.package_name} voucher: ${job.code}. Connect to BIT-WiFi and enter your code.`;
  let receipt;
  try {
    receipt = await sender.sendSMS(job.customer_phone, text);
  } catch (e) {
    // Only an explicit non-submission may be retried. Unknown outcomes can cost twice.
    receipt = {
      state: e.notSubmitted === true ? (job.attempts >= 4 ? 'FAILED' : 'RETRY') : 'REVIEW',
    };
  }
  await db.query(
    `UPDATE notifications SET state=$2,reference=$3,due=now()+$4::int*interval '1 second'
 WHERE id=$1 AND state='SENDING'`,
    [job.id, receipt.state, receipt.reference ?? null, 30 * 2 ** (job.attempts - 1)],
  );
  return true;
}
