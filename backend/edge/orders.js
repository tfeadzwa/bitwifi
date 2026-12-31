import {
  all,
  first,
  run,
  cloud,
  provider,
  callback,
  fail,
  token,
  seal,
  unseal,
  phoneHash,
  body,
  ok,
  headers,
  same,
  digest,
} from './shared.js';
import { classifyVerification, verifiedLivePayment } from '../src/services/verification.js';
import { ecocashLimits } from '../src/services/pesepay.js';
import { matchProfile } from '../src/services/ruijie-policy.js';
import { NotSubmitted } from '../src/services/ruijie.js';
import { normalizePhone, isUuid } from '../src/services/orders.js';
import { sendVoucher, smsEnabled, processMessages } from './sms.js';
import { duration, voucherTicket } from './voucher.js';

export const retryDelay = 120000;
export const summary = (o) => ({
  id: o.id,
  mode: 'live',
  packageId: o.package_id,
  duration: duration(o.minutes),
  amountCents: o.amount_cents,
  currency: o.currency,
  state: o.state,
  createdAt: o.created_at,
  lastFour: o.last_four,
  retryOf: o.retry_of,
  partialPayment: o.state === 'AWAITING_VERIFICATION' && o.provider_status === 'PARTIALLY_PAID',
  retryAfterMs:
    o.state === 'AWAITING_VERIFICATION' && o.provider_status !== 'PARTIALLY_PAID'
      ? Math.max(0, o.created_at + retryDelay - Date.now())
      : null,
  failure: o.state === 'FAILED' ? o.provider_status : null,
  voucherStatus: o.voucher_status,
  smsStatus:
    o.sms_state === 'RETRY' ? 'QUEUED' : o.sms_state || (o.sms_requested ? 'WAITING' : 'DISABLED'),
});
const read = (e, id) => first(e, 'SELECT * FROM orders WHERE id=?', id);
function replay(row, hash, phone, packageId) {
  if (!row || row.token_hash !== hash || row.phone_hash !== phone || row.package_id !== packageId)
    fail(409, 'Conflicting order.');
  return ok(summary(row));
}
export async function purchase(req, e, ctx, retry = false) {
  if (e.CHECKOUT_ENABLED !== 'true') fail(403, 'New purchases are closed.');
  const owner = token(req),
    key = req.headers.get('idempotency-key')?.toLowerCase();
  let input = await body(req);
  let parent = null;
  if (retry) {
    if (!isUuid(input.orderId) || input.notDebited !== true || Object.keys(input).length !== 2)
      fail(400, 'Confirm you have not been debited.');
    parent = await first(
      e,
      `SELECT * FROM orders WHERE id=? AND source='checkout'
      AND (token_hash=? OR checkout_hash=?)`,
      input.orderId,
      owner,
      owner,
    );
    if (!parent) fail(404, 'Order unavailable.');
    input = {
      packageId: parent.package_id,
      priceCents: parent.amount_cents,
      customerPhone: unseal(e, parent.phone_cipher, 'phone:' + parent.id),
    };
  }
  // Each attempt has a unique row. Only the original bearer token can read the group.
  const hash = parent ? digest('retry:' + owner + ':' + parent.id) : owner;
  if (
    !isUuid(key) ||
    typeof input.packageId !== 'string' ||
    !Number.isSafeInteger(input.priceCents) ||
    Object.keys(input).some((k) => !['packageId', 'customerPhone', 'priceCents'].includes(k))
  )
    fail(400, 'Supply a unique key and the displayed price.');
  let phone;
  try {
    phone = normalizePhone(input.customerPhone);
  } catch {
    fail(400, 'Invalid mobile number.');
  }
  if (!/^07[789]/.test(phone) || ['0770000000', '0777777777'].includes(phone))
    fail(400, 'Invalid wallet.');
  const ph = phoneHash(e, phone);
  const existing = () => first(e, 'SELECT * FROM orders WHERE idempotency_key=?', key);
  const previous = await existing();
  if (previous) return replay(previous, hash, ph, input.packageId);
  if (parent) {
    if (
      parent.state !== 'AWAITING_VERIFICATION' ||
      parent.created_at + retryDelay > Date.now() ||
      parent.provider_status === 'PARTIALLY_PAID' ||
      (await first(e, 'SELECT id FROM orders WHERE retry_of=?', parent.id))
    )
      fail(409, 'Check your current payment before retrying.');
  }
  const p = await first(
    e,
    'SELECT * FROM wifi_packages WHERE id=? AND active AND visible',
    input.packageId,
  );
  if (!p || input.priceCents !== p.price_cents || (parent && parent.minutes !== p.duration_minutes))
    fail(409, 'Refresh the plan and price.');
  const [limits, profiles] = await Promise.all([
    ecocashLimits(),
    cloud(e).profiles(e.RUIJIE_GROUP_ID),
  ]).catch(() => fail(409, 'Unable to confirm plan availability. No payment requested.'));
  const { profile } = matchProfile(p, profiles);
  if (!profile || p.price_cents < limits.min || p.price_cents > limits.max)
    fail(409, 'Package unavailable.');
  if (parent) {
    const pending = await all(
      e,
      `SELECT id FROM orders WHERE (token_hash=? OR checkout_hash=?)
      AND state='AWAITING_VERIFICATION' ORDER BY created_at DESC`,
      owner,
      owner,
    );
    if (pending[0]?.id !== parent.id) fail(409, 'Check your current order.');
    for (const attempt of pending) {
      if (!(await processDue(e, attempt.id, true)))
        fail(
          409,
          'Payment status changed or could not be verified. Check your order before retrying.',
        );
    }
  }
  const payment = provider(e, {
    limits,
    approval: { phone, cents: p.price_cents },
    resultUrl: callback,
  });
  const id = crypto.randomUUID(),
    now = Date.now();
  // One conditional INSERT is the sole permission to submit a charge.
  const claim = await first(
    e,
    `INSERT INTO orders(id,source,token_hash,idempotency_key,phone_hash,last_four,phone_cipher,
 package_id,minutes,amount_cents,group_id,user_group_id,profile_id,created_at,state,voucher_status,due,sms_requested,retry_of,checkout_hash)
 SELECT ?,'checkout',?,?,?,?,?,id,duration_minutes,price_cents,?,?,?,?, 'SUBMITTING','WAITING',?,?,?,?
 FROM wifi_packages WHERE id=? AND revision=? AND active AND visible
 AND (SELECT count(*) FROM orders WHERE phone_hash=? AND created_at>?)<5
 AND NOT EXISTS (SELECT 1 FROM orders WHERE phone_hash=? AND created_at>? AND state IN ('SUBMITTING','AWAITING_VERIFICATION')
   AND (? IS NULL OR created_at>? OR state='SUBMITTING' OR coalesce(checkout_hash,token_hash)<>?))
 AND (? IS NULL OR (
   EXISTS (SELECT 1 FROM orders WHERE id=? AND state='AWAITING_VERIFICATION' AND created_at<=?)
   AND NOT EXISTS (SELECT 1 FROM orders WHERE (token_hash=? OR checkout_hash=?)
      AND (state IN ('PAID','SUBMITTING','REVIEW_REQUIRED') OR provider_status='PARTIALLY_PAID'))))
 ON CONFLICT DO NOTHING RETURNING id`,
    id,
    hash,
    key,
    ph,
    phone.slice(-4),
    seal(e, phone, 'phone:' + id),
    e.RUIJIE_GROUP_ID,
    profile.id,
    profile.profileId,
    now,
    now + 120000,
    +smsEnabled(e),
    parent?.id ?? null,
    parent ? owner : null,
    p.id,
    p.revision,
    ph,
    now - 300000,
    ph,
    now - 300000,
    parent?.id ?? null,
    now - retryDelay,
    owner,
    parent?.id ?? null,
    parent?.id ?? null,
    now - retryDelay,
    owner,
    owner,
  );
  if (!claim) {
    const prior = await existing();
    if (!prior) fail(409, 'Check for a recent payment before trying again in five minutes.');
    return replay(prior, hash, ph, p.id);
  }
  let ref;
  try {
    const result = await payment.makeEcocashPayment({
      id,
      customerPhone: phone,
      priceCents: p.price_cents,
      currency: 'USD',
    });
    if (typeof result?.referenceNumber === 'string' && result.referenceNumber.trim())
      ref = result.referenceNumber;
  } catch {
    /* never repeat the POST */
  }
  if (ref)
    await run(
      e,
      "UPDATE OR IGNORE orders SET provider_reference=?,state='AWAITING_VERIFICATION',due=? WHERE id=? AND state='SUBMITTING'",
      ref,
      Date.now(),
      id,
    );
  await run(
    e,
    "UPDATE orders SET state='REVIEW_REQUIRED',review_stage='submission',due=NULL WHERE id=? AND state='SUBMITTING'",
    id,
  );
  const row = await read(e, id);
  if (row.state === 'AWAITING_VERIFICATION') ctx.waitUntil(processDue(e, id));
  return ok(summary(row), 201);
}

export async function processDue(e, id, beforeRetry = false) {
  const now = Date.now();
  // A stale write is never re-sent. Only status reads are safe to retry.
  const o = await first(
    e,
    `UPDATE orders SET due=?,checks=checks+1 WHERE id=? AND due<=?
 AND state='AWAITING_VERIFICATION' RETURNING *`,
    now + 120000,
    id,
    beforeRetry ? now + 60000 : now,
  );
  if (o) {
    let result;
    try {
      result = await provider(e).checkPayment(o.provider_reference);
    } catch {
      /* scheduled reconciliation */
    }
    const state = result ? classifyVerification(o, result) : 'AWAITING_VERIFICATION';
    const save = (sql, ...args) =>
      run(
        e,
        'UPDATE orders SET payment_checked_at=?, ' +
          sql +
          " WHERE id=? AND checks=? AND state='AWAITING_VERIFICATION'",
        Date.now(),
        ...args,
        id,
        o.checks,
      );
    if (state === 'AWAITING_VERIFICATION') {
      const age = now - o.created_at;
      const partial =
        result?.transactionStatus === 'PARTIALLY_PAID' || o.provider_status === 'PARTIALLY_PAID';
      const pending = ['INITIATED', 'PROCESSING', 'PENDING'].includes(result?.transactionStatus);
      const status = partial ? 'PARTIALLY_PAID' : pending ? result.transactionStatus : null;
      if (age < 86400000) {
        const delay = age < 120000 ? 3000 : age < 900000 ? 12000 : 60000;
        const updated = await save('due=?,provider_status=?', Date.now() + delay, status);
        return beforeRetry && updated.meta.changes === 1 && !partial && pending;
      } else
        await save(
          "state='REVIEW_REQUIRED',provider_status=?,due=NULL,review_stage='timeout'",
          status,
        );
      return;
    }
    if (state === 'FAILED') {
      await save(
        "state='FAILED',voucher_status='CANCELLED',provider_status=?,due=NULL",
        result.transactionStatus,
      );
      return;
    }
    if (!verifiedLivePayment(o, result, callback)) {
      await save(
        "state='REVIEW_REQUIRED',provider_status=NULL,review_stage='verification',due=NULL",
      );
      return;
    }
    await save(
      "state='PAID',provider_status='SUCCESS',paid_at=?,voucher_status='QUEUED',due=?",
      Date.now(),
      now,
    );
  }
  const job = await first(
    e,
    `UPDATE orders SET voucher_status='SENDING',attempts=attempts+1,due=?
 WHERE id=? AND state='PAID' AND voucher_status='QUEUED' AND due<=? RETURNING *`,
    Date.now() + 180000,
    id,
    Date.now(),
  );
  if (!job) return;
  try {
    const v = await cloud(e).createVoucher({
      ...job,
      customerPhone: unseal(e, job.phone_cipher, 'phone:' + id),
      mode: 'live',
      order_id: id,
      state: 'SENDING',
    });
    await run(
      e,
      `UPDATE orders SET voucher_status='ISSUED',voucher_id=?,voucher_cipher=?,issued_at=?,due=NULL
 WHERE id=? AND voucher_status='SENDING' AND state='PAID'`,
      v.uuid,
      seal(e, v.code, 'voucher:' + id),
      Date.now(),
      id,
    );
  } catch (error) {
    if (error instanceof NotSubmitted && job.attempts < 4)
      await run(
        e,
        "UPDATE orders SET voucher_status='QUEUED',due=? WHERE id=? AND voucher_status='SENDING'",
        Date.now() + 30000 * 2 ** job.attempts,
        id,
      );
    else
      await run(
        e,
        "UPDATE orders SET voucher_status='REVIEW',review_stage='issuance',due=NULL WHERE id=? AND voucher_status='SENDING'",
        id,
      );
    return;
  }
  await sendVoucher(e, id);
}
export async function scheduled(e) {
  const now = Date.now();
  await run(
    e,
    `UPDATE orders SET review_stage=CASE WHEN state='SUBMITTING' THEN 'submission' ELSE 'issuance' END,
 state=CASE WHEN state='SUBMITTING' THEN 'REVIEW_REQUIRED' ELSE state END,voucher_status='REVIEW',due=NULL
 WHERE due<=? AND (state='SUBMITTING' OR voucher_status='SENDING')`,
    now,
  );
  await run(e, 'DELETE FROM admin_sessions WHERE expires_at<=?', now);
  await run(e, 'DELETE FROM recovery_links WHERE expires_at<=?', now);
  await run(e, 'DELETE FROM recovery_unmatched_requests WHERE created_at<=?', now - 86400000);
  await processMessages(e);
  const rows = await all(e, 'SELECT id FROM orders WHERE due<=? ORDER BY due LIMIT 4', now);
  await Promise.all(rows.map((r) => processDue(e, r.id)));
}
export async function signal(req, e, ctx) {
  if (!same(req.headers.get('authorization'), e.PESEPAY_INTEGRATION_KEY))
    fail(401, 'Invalid callback.');
  const ref = (await body(req)).referenceNumber;
  if (typeof ref !== 'string' || !ref) fail(400, 'Invalid reference.');
  const row = await first(
    e,
    `UPDATE orders SET due=? WHERE provider_reference=? AND state='AWAITING_VERIFICATION' AND due<? RETURNING id`,
    Date.now(),
    ref,
    Date.now() + 61000,
  );
  if (row) ctx.waitUntil(processDue(e, row.id));
  return ok({ accepted: true }, 202);
}
export async function retrieve(req, e, ctx, id, action) {
  const owner = token(req);
  const lookup = () =>
    first(
      e,
      `SELECT o.*,n.state AS sms_state FROM orders o LEFT JOIN notifications n ON n.order_id=o.id AND n.kind='PURCHASE'
    WHERE (o.token_hash=? OR o.checkout_hash=?) AND o.source='checkout' AND (?='current' OR o.id=?)
    ORDER BY (o.state='PAID') DESC,o.created_at DESC LIMIT 1`,
      owner,
      owner,
      id,
      id,
    );
  const o = await lookup();
  if (!o) fail(404, 'Order unavailable.');
  if (!action || action === 'status') {
    // "current" is a token lookup alias. Only the resolved order UUID can claim work.
    if (
      o.due &&
      o.due <= Date.now() &&
      o.state !== 'SUBMITTING' &&
      o.voucher_status !== 'SENDING'
    ) {
      const work = processDue(e, o.id);
      ctx.waitUntil(work);
      // Return fast provider outcomes immediately. Issuance and SMS can finish after the response.
      await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 1800))]);
      const fresh = await lookup();
      return ok(summary(fresh));
    }
    return ok(summary(o));
  }
  if (o.state !== 'PAID' || o.voucher_status !== 'ISSUED') fail(409, 'Voucher unavailable.');
  if (action === 'voucher/resend') fail(409, 'Contact support to check your original SMS.');
  const code = unseal(e, o.voucher_cipher, 'voucher:' + o.id);
  const ticket = voucherTicket(o, code);
  return action === 'voucher'
    ? ok({ code, ticket, duration: duration(o.minutes) })
    : new Response(ticket, {
        headers: {
          ...headers,
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="BIT-WiFi-' + o.id.slice(0, 8) + '.txt"',
        },
      });
}
