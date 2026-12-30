import { one } from '../db/transaction.js';
import { Buffer } from 'node:buffer';

export function destination(phone) {
  if (typeof phone !== 'string') throw Error('Invalid SMS destination');
  const normalized = phone.replace(/[ -]/g, '').replace(/^(?:\+|00)?263/, '0');
  if (!/^07[13789]\d{7}$/.test(normalized)) throw Error('Invalid SMS destination');
  return '263' + normalized.slice(1);
}

// Only keep allowlisted diagnostics. Provider bodies can contain phone numbers and vouchers.
export class SmsSubmissionError extends Error {
  constructor(status, notSubmitted = false, diagnostic = {}) {
    super('SMS submission not confirmed');
    this.status = status;
    this.notSubmitted = notSubmitted;
    this.diagnostic = diagnostic;
  }
}

async function httpFailure(response) {
  const diagnostic = { httpStatus: response.status };
  const ray = response.headers.get('cf-ray');
  if (/^[0-9a-f]{16,32}(-[A-Z]{3})?$/i.test(ray)) diagnostic.ray = ray;
  let dnsFailure = false;
  if (response.status === 530) {
    const body = await response.text().catch(() => '');
    // Cloudflare origin DNS errors occur before InboxIQ receives the POST.
    // A generic 5xx or an application response is not proof of non-submission.
    const plain = /^\s*error code:\s*1016\s*$/i.test(body);
    const page =
      /cloudflare/i.test(body) && /\b1016\b/.test(body) && /origin dns error/i.test(body);
    dnsFailure = (plain || page) && !/smsReference|deliveryStatus/i.test(body);
    if (dnsFailure) diagnostic.cloudflareCode = 1016;
  }
  const error = new SmsSubmissionError('HTTP_' + response.status, dnsFailure, diagnostic);
  error.httpStatus = response.status;
  return error;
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
    const body = JSON.stringify({ destination: destination(phone), messageText });
    let response;
    try {
      response = await this.fetcher('https://api.inboxiq.co.zw/api/v1/send-sms', {
        method: 'POST',
        headers: this.headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      const code = error?.cause?.code ?? error?.code;
      if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(code))
        throw new SmsSubmissionError(code, true);
      throw new SmsSubmissionError(error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_UNKNOWN');
    }
    if (!response.ok) throw await httpFailure(response);
    const receipt = await response.json().catch(() => null);
    const { smsReference, deliveryStatus } = receipt ?? {};
    if (!smsReference || typeof deliveryStatus !== 'string')
      throw new SmsSubmissionError('NO_RECEIPT', false, { httpStatus: response.status });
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
