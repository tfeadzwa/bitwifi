import { InboxIQ } from '../src/services/sms.js';
import { first, run, all, unseal, phoneHash, body, fail, ok } from './shared.js';
import { normalizePhone } from '../src/services/orders.js';
import { voucherSms } from './voucher.js';
import { voucherViewKey, selectRecovery } from './recovery.js';

export const smsEnabled = (e) =>
  [e.INBOXIQ_USERNAME, e.INBOXIQ_PASSWORD, e.INBOXIQ_API_KEY].every(
    (s) => typeof s === 'string' && s.trim().length > 0,
  );

// Give the same response for unknown numbers, missing orders and cooldowns.
// No voucher or customer information goes back to the requesting browser.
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
  const day = 86400000;
  // A single conditional insert serializes concurrent requests across edge locations.
  const job = await first(
    e,
    `INSERT INTO notifications(order_id,kind,state,created_at)
    SELECT latest.id,'RECOVERY','QUEUED',? FROM (
    SELECT o.id FROM orders o WHERE o.phone_hash=? AND o.phone_cipher IS NOT NULL AND o.sms_requested=1
    AND o.state='PAID' AND o.voucher_status='ISSUED' AND o.issued_at>=?
    ORDER BY o.issued_at DESC,o.id DESC LIMIT 1) latest
    WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.order_id=latest.id
      AND n.state IN ('QUEUED','SENDING'))
    AND NOT EXISTS (SELECT 1 FROM notifications n JOIN orders p ON p.id=n.order_id
      WHERE p.phone_hash=? AND n.kind='RECOVERY' AND n.created_at>?)
    AND (SELECT count(*) FROM notifications n JOIN orders p ON p.id=n.order_id
      WHERE p.phone_hash=? AND n.kind='RECOVERY' AND n.created_at>?
      AND NOT EXISTS (SELECT 1 FROM recovery_quota_resets r WHERE r.notification_id=n.id))<3
    RETURNING id,order_id`,
    now,
    hash,
    now - day * 30,
    hash,
    now - 60000,
    hash,
    now - day,
  );
  if (job) ctx.waitUntil(sendVoucher(e, job.order_id, job.id));
  return ok({ accepted: true }, 202);
}

// The issuance trigger enqueues one notification in the same transaction as the voucher.
// A submission without a receipt might still cost credit. Never resubmit it automatically.
export async function sendVoucher(e, id, notificationId = null) {
  if (!smsEnabled(e)) return;
  const claimed = await first(
    e,
    "UPDATE notifications SET state='SENDING',started_at=? WHERE order_id=? AND ((? IS NULL AND kind='PURCHASE') OR id=?) AND state='QUEUED' RETURNING id,kind",
    Date.now(),
    id,
    notificationId,
    notificationId,
  );
  if (!claimed) return;
  let state = 'REVIEW',
    reference = null,
    status = null;
  try {
    if (claimed.kind === 'RECOVERY') {
      id = await selectRecovery(e, id, claimed.id);
      if (!id) return;
    }
    const order = await first(
      e,
      "SELECT id,phone_cipher,voucher_cipher,amount_cents,minutes FROM orders WHERE id=? AND (source='checkout' OR ?='RECOVERY') AND phone_hash IS NOT NULL AND sms_requested=1 AND state='PAID' AND voucher_status='ISSUED'",
      id,
      claimed.kind,
    );
    const phone = unseal(e, order.phone_cipher, 'phone:' + id);
    const code = unseal(e, order.voucher_cipher, 'voucher:' + id);
    // A private download is optional. Still text the original code if the link write fails.
    const key = await voucherViewKey(e, id).catch(() => null);
    const text = voucherSms(order, code, claimed.kind, key);
    const sender = new InboxIQ({
      username: e.INBOXIQ_USERNAME,
      password: e.INBOXIQ_PASSWORD,
      apiKey: e.INBOXIQ_API_KEY,
      fetcher: (url, options) => fetch(url, options),
    });
    const receipt = await sender.sendSMS(phone, text);
    if (/^[a-zA-Z0-9_-]{1,100}$/.test(receipt.reference) && /^[A-Z_]{2,50}$/.test(receipt.state)) {
      reference = receipt.reference;
      status = receipt.state;
      if (status === 'DELIVERED') state = 'DELIVERED';
      if (['SENT_AND_PENDING_DELIVERY', 'QUEUED_FOR_SENDING'].includes(status)) state = 'SUBMITTED';
      if (['FAILED_TO_SEND', 'SENT_AND_DELIVERY_FAILED'].includes(status)) state = 'FAILED';
    }
  } catch (error) {
    // Record only a safe diagnostic. A timeout or 5xx can still mean the SMS was sent.
    status = error.httpStatus
      ? 'HTTP_' + error.httpStatus
      : error.name === 'TimeoutError'
        ? 'TIMEOUT'
        : 'NO_RECEIPT';
  }
  await run(
    e,
    "UPDATE notifications SET state=?,reference=?,provider_status=? WHERE id=? AND state='SENDING'",
    state,
    reference,
    status,
    claimed.id,
  );
}

export async function processMessages(e) {
  await run(
    e,
    "UPDATE notifications SET state='REVIEW' WHERE state='SENDING' AND started_at<?",
    Date.now() - 120000,
  );
  if (!smsEnabled(e)) return;
  const rows = await all(
    e,
    "SELECT id,order_id FROM notifications WHERE kind IN ('PURCHASE','RECOVERY') AND state='QUEUED' ORDER BY created_at LIMIT 5",
  );
  await Promise.all(rows.map((r) => sendVoucher(e, r.order_id, r.id)));
}
