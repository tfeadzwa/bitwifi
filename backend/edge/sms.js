import { InboxIQ, SmsSubmissionError } from '../src/services/sms.js';
import {
  digest,
  first,
  run,
  all,
  unseal,
  phoneHash,
  body,
  fail,
  ok,
  json,
  statement,
} from './shared.js';
import { normalizePhone } from '../src/services/orders.js';
import { voucherSms } from './voucher.js';
import { voucherViewKey, selectRecovery } from './recovery.js';

export const smsEnabled = (e) =>
  [e.INBOXIQ_USERNAME, e.INBOXIQ_PASSWORD, e.INBOXIQ_API_KEY].every(
    (s) => typeof s === 'string' && s.trim().length > 0,
  );

export function recoveryWait(reason, retryAt = Date.now() + 60000) {
  const retryAfter = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
  const response = json({ success: false, reason, retryAt, retryAfter }, 429);
  response.headers.set('Retry-After', String(retryAfter));
  return response;
}

// Apply the same request limits even when a wallet has no matching order.
// A repeat request must not disclose whether this number has purchased a voucher.
const recoveryWindow = `WITH recent AS (
  SELECT n.created_at, r.notification_id IS NULL AS counted
  FROM orders p JOIN notifications n ON p.id=n.order_id
  LEFT JOIN recovery_quota_resets r ON r.notification_id=n.id
  WHERE p.phone_hash=?1 AND n.kind='RECOVERY' AND n.created_at>?2-86400000
  UNION ALL
  SELECT created_at,1 FROM recovery_unmatched_requests WHERE phone_hash=?1 AND created_at>?2-86400000
), limits AS (
  SELECT COALESCE((SELECT MAX(created_at)+60000 FROM recent),0) AS cooldown,
    COALESCE((SELECT created_at+86400000 FROM recent WHERE counted ORDER BY created_at DESC LIMIT 1 OFFSET 2),0) AS daily
), latest AS (
  SELECT id FROM orders WHERE phone_hash=?1 AND phone_cipher IS NOT NULL AND sms_requested=1
  AND state='PAID' AND voucher_status='ISSUED' AND issued_at>=?2-2592000000
  ORDER BY issued_at DESC,id DESC LIMIT 1
)`;
export async function recoverVoucher(req, e, ctx) {
  if (!smsEnabled(e)) fail(503, 'SMS temporarily unavailable.');
  const input = await body(req);
  let phone;
  try {
    phone = normalizePhone(input.customerPhone);
  } catch {
    fail(400, 'Invalid mobile number.');
  }
  if (!/^07[789]/.test(phone) || Object.keys(input).length !== 1)
    fail(400, 'Enter only your EcoCash number.');
  const hash = phoneHash(e, phone);
  const now = Date.now();
  // A D1 batch serializes the two mutually exclusive inserts, including concurrent
  // requests at different edge locations. Blocked attempts never extend the wait.
  const query = (sql) => statement(e, recoveryWindow + sql, hash, now);
  const [queued, unmatched] = await e.DB.batch([
    query(`INSERT INTO notifications(order_id,kind,state,created_at)
    SELECT latest.id,'RECOVERY','QUEUED',?2 FROM latest,limits
    WHERE MAX(cooldown,daily)<=?2 AND NOT EXISTS (
      SELECT 1 FROM notifications n JOIN orders o ON o.id=n.order_id
      WHERE o.phone_hash=?1 AND n.state IN ('QUEUED','SENDING','RETRY')
    ) RETURNING id,order_id`),
    query(`INSERT INTO recovery_unmatched_requests(phone_hash,created_at)
      SELECT ?1,?2 FROM limits WHERE NOT EXISTS (SELECT 1 FROM latest)
      AND MAX(cooldown,daily)<=?2 RETURNING created_at`),
  ]);
  const job = queued.results[0];
  if (job) ctx.waitUntil(sendVoucher(e, job.order_id, job.id));
  else if (!unmatched.results.length) {
    const { cooldown, daily } = await query('SELECT cooldown,daily FROM limits').first();
    if (daily >= cooldown && daily > now) return recoveryWait('DAILY', daily);
    if (cooldown > now) return recoveryWait('COOLDOWN', cooldown);
    return recoveryWait('PENDING');
  }
  return ok({ accepted: true }, 202);
}

const retryDelays = [15000, 60000];

// Alarm delivery and cron can race. Only the winner for this exact attempt can send.
export async function sendVoucher(e, id, notificationId = null, previous = 0) {
  if (!smsEnabled(e)) return;
  const started = Date.now();
  const claimed = await first(
    e,
    `UPDATE notifications SET state='SENDING',started_at=?1,attempts=attempts+1,retry_at=NULL
      WHERE order_id=?2 AND ((?3 IS NULL AND kind='PURCHASE') OR id=?3)
      AND reference IS NULL AND attempts=?4 AND (
        (state='QUEUED' AND attempts=0) OR
        (state='RETRY' AND attempts BETWEEN 1 AND ?5 AND retry_at<=?1)
      ) RETURNING id,kind,attempts`,
    started,
    id,
    notificationId,
    previous,
    retryDelays.length,
  );
  if (!claimed) return;
  let state = 'REVIEW',
    reference = null,
    status = 'INVALID_RECEIPT',
    retryAt = null,
    key = null,
    notSubmitted = false;
  const log = { attempt: claimed.attempts, started };
  try {
    // Recovery can select an older usable order. Keep that exact order on retries.
    if (claimed.kind === 'RECOVERY' && previous === 0) {
      id = await selectRecovery(e, id, claimed.id);
      if (!id) return;
    }
    const order = await first(
      e,
      `SELECT id,phone_cipher,voucher_cipher,amount_cents,minutes,paid_at FROM orders
       WHERE id=? AND (source='checkout' OR ?='RECOVERY') AND phone_hash IS NOT NULL
       AND sms_requested=1 AND state='PAID' AND voucher_status='ISSUED'
       AND (recovery_state IS NULL OR recovery_state='USABLE')
       AND (recovery_expiry IS NULL OR recovery_expiry>?)`,
      id,
      claimed.kind,
      Date.now(),
    );
    if (!order) throw new SmsSubmissionError('INELIGIBLE_ORDER');
    const phone = unseal(e, order.phone_cipher, 'phone:' + id);
    const code = unseal(e, order.voucher_cipher, 'voucher:' + id);
    key = await voucherViewKey(e, id).catch(() => null);
    const text = voucherSms(order, code, claimed.kind, key);
    log.characters = text.length;
    log.hasLink = Boolean(key);
    const sender = new InboxIQ({
      username: e.INBOXIQ_USERNAME,
      password: e.INBOXIQ_PASSWORD,
      apiKey: e.INBOXIQ_API_KEY,
      fetcher: (url, options) => fetch(url, options),
    });
    const receipt = await sender.sendSMS(phone, text);
    if (/^[a-zA-Z0-9_-]{1,100}$/.test(receipt.reference)) {
      reference = receipt.reference;
      status = 'UNKNOWN_STATUS';
      if (receipt.state === 'DELIVERED') state = 'DELIVERED';
      if (['SENT_AND_PENDING_DELIVERY', 'QUEUED_FOR_SENDING'].includes(receipt.state))
        state = 'SUBMITTED';
      if (['FAILED_TO_SEND', 'SENT_AND_DELIVERY_FAILED'].includes(receipt.state)) state = 'FAILED';
      if (state !== 'REVIEW') status = receipt.state;
    }
  } catch (error) {
    status = 'PREPARATION_ERROR';
    if (error instanceof SmsSubmissionError) {
      status = error.status;
      Object.assign(log, error.diagnostic);
      notSubmitted = error.notSubmitted;
      if (notSubmitted && previous < retryDelays.length) {
        retryAt = Date.now() + retryDelays[previous];
        state = 'RETRY';
      }
    }
  }
  const result = statement(
    e,
    `UPDATE notifications SET state=?,reference=?,provider_status=?,retry_at=?,
       attempt_log=json_insert(attempt_log,'$[#]',json(?))
     WHERE id=? AND state='SENDING' AND attempts=? RETURNING id`,
    state,
    reference,
    status,
    retryAt,
    JSON.stringify({ ...log, elapsedMs: Date.now() - started, status, state, retryAt }),
    claimed.id,
    claimed.attempts,
  );
  // Revoke only a link we know was never sent. Each retry gets a fresh ten minutes.
  const writes = [result];
  if (key && notSubmitted)
    writes.push(statement(e, 'DELETE FROM recovery_links WHERE token_hash=?', digest(key)));
  const [saved] = await e.DB.batch(writes);
  if (retryAt && saved.results.length) {
    try {
      const alarm = e.SMS_RETRY.getByName(claimed.id + ':' + claimed.attempts);
      await alarm.schedule({ orderId: id, id: claimed.id, attempt: claimed.attempts }, retryAt);
    } catch {
      // The deadline is already durable. Cron can still claim it.
      await run(
        e,
        `UPDATE notifications SET attempt_log=json_set(attempt_log,'$[#-1].scheduler','CRON')
        WHERE id=? AND state='RETRY' AND attempts=?`,
        claimed.id,
        claimed.attempts,
      );
    }
  }
}

export async function processMessages(e) {
  await run(
    e,
    `UPDATE notifications SET state='REVIEW',provider_status='STALE_SENDING',
       attempt_log=json_insert(attempt_log,'$[#]',json_object('attempt',attempts,'started',started_at,
         'status','STALE_SENDING','state','REVIEW'))
       WHERE state='SENDING' AND started_at<?`,
    Date.now() - 120000,
  );
  if (!smsEnabled(e)) return;
  const rows = await all(
    e,
    `SELECT id,order_id,attempts FROM notifications WHERE kind IN ('PURCHASE','RECOVERY')
       AND (state='QUEUED' OR (state='RETRY' AND retry_at<=?)) ORDER BY created_at LIMIT 5`,
    Date.now(),
  );
  await Promise.all(rows.map((r) => sendVoucher(e, r.order_id, r.id, r.attempts)));
}
