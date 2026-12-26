import {
  json,
  fail,
  same,
  digest,
  statement,
  first,
  seal,
  unseal,
  provider,
  origin,
} from './shared.js';
import { verifiedLivePayment } from '../src/services/verification.js';

// The original namespace is preserved as a read-only migration source.
// No public route forwards arbitrary requests to this class.
export class PilotCheckout {
  constructor(ctx) {
    this.store = ctx.storage;
  }
  async fetch(req) {
    if (req.url !== 'https://internal/pilot-order' || req.method !== 'GET') return json({}, 404);
    const o = await this.store.get('order');
    if (o?.state !== 'ISSUED' || !o.paidAt || !o.code || !o.voucherId || !o.provider_reference)
      return json({}, 409);
    return json(o);
  }
}
async function original(e) {
  const actor = e.CHECKOUT.get(e.CHECKOUT.idFromName('single-purchase-v1'));
  const response = await actor.fetch('https://internal/pilot-order');
  if (!response.ok) fail(409, 'No completed pilot.');
  return response.json();
}
export async function migratePilot(e) {
  const o = await original(e);
  const existing = await first(e, "SELECT * FROM orders WHERE source='pilot'");
  if (existing) {
    if (existing.id !== o.id || unseal(e, existing.voucher_cipher, 'voucher:' + o.id) !== o.code)
      fail(409, 'Migration conflict.');
    return { imported: false, verified: true };
  }
  if (
    o.group_id !== e.RUIJIE_GROUP_ID ||
    o.packageId !== '30-minutes' ||
    o.amount_cents !== 25 ||
    o.minutes !== 30 ||
    o.currency !== 'USD'
  )
    fail(409, 'Unexpected pilot data.');
  const check = await provider(e).checkPayment(o.provider_reference);
  if (!verifiedLivePayment(o, check, origin + '/pilot/api/callback'))
    fail(409, 'Payment verification required.');
  await e.DB.batch([
    statement(
      e,
      `INSERT INTO orders(id,source,token_hash,idempotency_key,package_id,minutes,amount_cents,
 group_id,user_group_id,profile_id,provider_reference,provider_status,created_at,paid_at,state,voucher_status,
 voucher_id,voucher_cipher,issued_at,attempts)
 VALUES(?,'pilot',?,?,?,?,?,?,?,?,?,'SUCCESS',?,?,'PAID','ISSUED',?,?,?,1)`,
      o.id,
      digest(e.PILOT_ACCESS),
      'pilot:' + o.id,
      o.packageId,
      o.minutes,
      o.amount_cents,
      o.group_id,
      o.user_group_id,
      o.profile_id,
      o.provider_reference,
      o.created,
      o.paidAt,
      o.voucherId,
      seal(e, o.code, 'voucher:' + o.id),
      null, // The pilot did not persist a separate issuance timestamp.
    ),
    statement(
      e,
      "INSERT INTO payment_events(order_id,event,created_at) VALUES(?,'PILOT_VERIFIED_AND_IMPORTED',?)",
      o.id,
      Date.now(),
    ),
    statement(
      e,
      "INSERT INTO audit_log(actor,action,subject,created_at) VALUES('admin','PILOT_IMPORT',?,?)",
      o.id,
      Date.now(),
    ),
  ]);
  return { imported: true, verified: true };
}
export async function pilot(req, e, path) {
  if (req.method !== 'POST' || !['status', 'callback', 'purchase'].includes(path))
    fail(404, 'Unknown route.');
  if (path === 'callback') {
    if (!same(req.headers.get('authorization'), e.PESEPAY_INTEGRATION_KEY))
      fail(401, 'Unauthorized.');
    return json({}, 202);
  }
  if (
    !e.PILOT_ACCESS ||
    req.headers.get('origin') !== origin ||
    !same(req.headers.get('authorization'), 'Bearer ' + e.PILOT_ACCESS)
  )
    fail(401, 'Unauthorized.');
  if (path === 'purchase') fail(403, 'Pilot purchases are closed.');
  const o = await first(
    e,
    "SELECT * FROM orders WHERE source='pilot' AND token_hash=?",
    digest(e.PILOT_ACCESS),
  );
  if (!o) {
    const saved = await original(e);
    return json({ id: saved.id, state: 'ISSUED', code: saved.code });
  }
  if (o.state !== 'PAID' || o.voucher_status !== 'ISSUED') fail(409, 'Order needs review.');
  return json({ id: o.id, state: 'ISSUED', code: unseal(e, o.voucher_cipher, 'voucher:' + o.id) });
}
