import { one, transaction } from '../db/transaction.js';
import { HttpError } from './orders.js';
import { matchProfile } from './ruijie-policy.js';
import { NotSubmitted } from './ruijie.js';

export function simulatedIssuer() {
  return {
    live: false,
    async createVoucher(job) {
      // Non-redeemable marker. Never sent to a network controller.
      return { uuid: 'test-' + job.order_id, code: 'TEST-' + job.order_id };
    },
  };
}

export async function planFor(db, pkg, issuer) {
  const snapshot = await one(
    db,
    `SELECT group_id,profiles,synced_at>now()-interval '24 hours' fresh FROM ruijie_snapshot`,
  );
  if (
    !snapshot ||
    (issuer.live && (!snapshot.fresh || String(issuer.groupId) !== snapshot.group_id))
  )
    return null;
  const { profile } = matchProfile(pkg, snapshot.profiles);
  return profile ? { group: snapshot.group_id, profile } : null;
}

export async function pinProfile(c, order, pkg, issuer) {
  const plan = await planFor(c, pkg, issuer);
  if (!plan) {
    const error = new HttpError(409, 'No current Ruijie profile for this package.');
    error.code = 'RUIJIE_PROFILE_UNAVAILABLE';
    throw error;
  }
  await c.query(
    `INSERT INTO ruijie_issuance(order_id,mode,group_id,user_group_id,profile_id,minutes)
 VALUES($1,$2,$3,$4,$5,$6)`,
    [
      order.id,
      order.mode,
      plan.group,
      plan.profile.id,
      plan.profile.profileId,
      pkg.duration_minutes,
    ],
  );
}

export async function queueVerified(c, order) {
  const job = await one(
    c,
    `UPDATE ruijie_issuance SET state='QUEUED',due=now(),updated_at=now()
 WHERE order_id=$1 AND state='WAITING' RETURNING order_id`,
    [order.id],
  );
  if (job)
    await c.query("INSERT INTO payment_events(order_id,event) VALUES($1,'VOUCHER_QUEUED')", [
      order.id,
    ]);
  if (!job && order.mode === 'live') throw Error('Missing live voucher plan');
  return Boolean(job);
}

async function finish(db, job, result, failure) {
  await transaction(db, async (c) => {
    const order = await one(c, 'SELECT state FROM orders WHERE id=$1 FOR UPDATE', [job.order_id]);
    const retry = failure instanceof NotSubmitted && job.attempts < 4;
    const next =
      order.state !== 'PAID' ? 'REVIEW' : result ? 'ISSUED' : retry ? 'QUEUED' : 'REVIEW';
    const changed = await one(
      c,
      `UPDATE ruijie_issuance SET state=$2,remote_uuid=$3,code=$4,
 due=now()+$5::int*interval '1 second',updated_at=now()
 WHERE order_id=$1 AND state='SENDING' AND attempts=$6 RETURNING order_id`,
      [
        job.order_id,
        next,
        next === 'ISSUED' ? result.uuid : null,
        next === 'ISSUED' ? result.code : null,
        30 * 2 ** (job.attempts - 1),
        job.attempts,
      ],
    );
    if (!changed) return;
    if (next === 'ISSUED')
      await c.query("INSERT INTO notifications(order_id,kind) VALUES($1,'PURCHASE')", [
        job.order_id,
      ]);
    await c.query('INSERT INTO payment_events(order_id,event) VALUES($1,$2)', [
      job.order_id,
      'VOUCHER_' + next,
    ]);
  });
}

export async function issueNext(db, mode, issuer, orderId = null) {
  if (!issuer || issuer.live !== (mode === 'live')) throw Error('Voucher issuer mode mismatch');
  // Commit the claim before crossing the network. Expired claims go to review, never back to queued.
  const job = await one(
    db,
    `UPDATE ruijie_issuance SET state='SENDING',attempts=attempts+1,updated_at=now()
 WHERE order_id=(SELECT r.order_id FROM ruijie_issuance r JOIN orders o ON o.id=r.order_id
 WHERE r.mode=$1 AND r.state='QUEUED' AND r.due<=now() AND o.state='PAID'
 AND o.paid_at IS NOT NULL AND o.provider_status='SUCCESS' AND o.provider_reference IS NOT NULL
 AND ($2::uuid IS NULL OR r.order_id=$2)
 ORDER BY r.due LIMIT 1 FOR UPDATE OF r SKIP LOCKED) RETURNING *`,
    [mode, orderId],
  );
  if (!job) return false;
  let result;
  try {
    result = await issuer.createVoucher(job);
    if (!result?.uuid || !result?.code) throw Error('Invalid issuance receipt');
  } catch (e) {
    await finish(db, job, null, e);
    return true;
  }
  try {
    await finish(db, job, result);
  } catch {
    // A failed commit may follow successful remote creation. Do not retry the POST.
    await finish(db, job, null);
  }
  return true;
}
