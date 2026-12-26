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
} from './shared.js';
import { classifyVerification, verifiedLivePayment } from '../src/services/verification.js';
import { ecocashLimits } from '../src/services/pesepay.js';
import { matchProfile } from '../src/services/ruijie-policy.js';
import { NotSubmitted } from '../src/services/ruijie.js';
import { normalizePhone, isUuid } from '../src/services/orders.js';
import { sendVoucher, smsEnabled, processMessages } from './sms.js';

export const summary = (o) => ({
  id: o.id,
  mode: 'live',
  packageId: o.package_id,
  amountCents: o.amount_cents,
  currency: o.currency,
  state: o.state,
  createdAt: o.created_at,
  failure: o.state === 'FAILED' ? o.provider_status : null,
  voucherStatus: o.voucher_status,
  smsStatus: o.sms_state || (o.sms_requested ? 'WAITING' : 'DISABLED'),
});
const read = (e, id) => first(e, 'SELECT * FROM orders WHERE id=?', id);
function replay(row, hash, phone, packageId) {
  if (!row || row.token_hash !== hash || row.phone_hash !== phone || row.package_id !== packageId)
    fail(409, 'Conflicting order.');
  return ok(summary(row));
}
export async function purchase(req, e, ctx) {
  if (e.CHECKOUT_ENABLED !== 'true') fail(403, 'New purchases are closed.');
  const hash = token(req),
    key = req.headers.get('idempotency-key')?.toLowerCase();
  const input = await body(req);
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
  const p = await first(
    e,
    'SELECT * FROM wifi_packages WHERE id=? AND active AND visible',
    input.packageId,
  );
  if (!p || input.priceCents !== p.price_cents) fail(409, 'Refresh the plan and price.');
  const [limits, profiles] = await Promise.all([
    ecocashLimits(),
    cloud(e).profiles(e.RUIJIE_GROUP_ID),
  ]).catch(() => fail(409, 'Unable to confirm plan availability. No payment requested.'));
  const { profile } = matchProfile(p, profiles);
  if (!profile || p.price_cents < limits.min || p.price_cents > limits.max)
    fail(409, 'Package unavailable.');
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
 package_id,minutes,amount_cents,group_id,user_group_id,profile_id,created_at,state,voucher_status,due,sms_requested)
 SELECT ?,'checkout',?,?,?,?,?,id,duration_minutes,price_cents,?,?,?,?, 'SUBMITTING','WAITING',?,?
 FROM wifi_packages WHERE id=? AND revision=? AND active AND visible
 AND (SELECT count(*) FROM orders WHERE phone_hash=? AND created_at>?)<5
 AND NOT EXISTS (SELECT 1 FROM orders WHERE phone_hash=? AND created_at>? AND state IN ('SUBMITTING','AWAITING_VERIFICATION'))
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
    p.id,
    p.revision,
    ph,
    now - 300000,
    ph,
    now - 300000,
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

export async function processDue(e, id) {
  const now = Date.now();
  // A stale write is never re-sent. Only status reads are safe to retry.
  const o = await first(
    e,
    `UPDATE orders SET due=?,checks=checks+1 WHERE id=? AND due<=?
 AND state='AWAITING_VERIFICATION' RETURNING *`,
    now + 90000,
    id,
    now,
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
        'UPDATE orders SET ' + sql + " WHERE id=? AND checks=? AND state='AWAITING_VERIFICATION'",
        ...args,
        id,
        o.checks,
      );
    if (state === 'AWAITING_VERIFICATION') {
      const age = now - o.created_at;
      if (age < 86400000) {
        const delay = age < 120000 ? 3000 : age < 900000 ? 12000 : 60000;
        await save('due=?', Date.now() + delay);
      } else await save("state='REVIEW_REQUIRED',due=NULL,review_stage='timeout'");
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
      await save("state='REVIEW_REQUIRED',review_stage='verification',due=NULL");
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
  const o = await first(
    e,
    `SELECT o.*,n.state AS sms_state FROM orders o LEFT JOIN notifications n ON n.order_id=o.id AND n.kind='PURCHASE'
    WHERE o.token_hash=? AND o.source='checkout' AND (?='current' OR o.id=?)`,
    token(req),
    id,
    id,
  );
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
      const fresh = await first(
        e,
        `SELECT o.*,n.state AS sms_state FROM orders o
        LEFT JOIN notifications n ON n.order_id=o.id AND n.kind='PURCHASE' WHERE o.id=?`,
        o.id,
      );
      return ok(summary(fresh));
    }
    return ok(summary(o));
  }
  if (o.state !== 'PAID' || o.voucher_status !== 'ISSUED') fail(409, 'Voucher unavailable.');
  if (action === 'voucher/resend') fail(409, 'Contact support to check your original SMS.');
  const code = unseal(e, o.voucher_cipher, 'voucher:' + o.id);
  return action === 'voucher'
    ? ok({ code })
    : new Response('BIT-WiFi voucher - ' + code + '\n', {
        headers: {
          ...headers,
          'Content-Type': 'text/plain',
          'Content-Disposition': 'attachment; filename="bitwifi.txt"',
        },
      });
}
