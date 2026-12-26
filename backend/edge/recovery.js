import { CloudUnavailable } from '../src/services/ruijie.js';
import { normalizePhone } from '../src/services/orders.js';
import { randomBytes } from 'node:crypto';
import { all, body, cloud, digest, fail, first, ok, run, statement, unseal } from './shared.js';
import { duration, voucherTicket } from './voucher.js';

// Only the SMS recipient gets this credential. Keep the order access token private.
export async function voucherViewKey(e, id) {
  const key = randomBytes(16).toString('base64url');
  await run(
    e,
    'INSERT INTO recovery_links(token_hash,order_id,expires_at) VALUES(?,?,?)',
    digest(key),
    id,
    Date.now() + 600000,
  );
  return key;
}

export async function redeemRecovery(req, e) {
  const { key } = await body(req);
  const invalid = () => fail(410, 'Request a new voucher link.');
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(key)) invalid();
  const now = Date.now();
  // Consume atomically so simultaneous opens cannot both reveal the voucher.
  const link = await first(
    e,
    'DELETE FROM recovery_links WHERE token_hash=? AND expires_at>? RETURNING order_id',
    digest(key),
    now,
  );
  if (!link) invalid();
  const row = await first(
    e,
    `SELECT id,voucher_cipher,minutes,amount_cents,issued_at FROM orders
    WHERE id=? AND state='PAID' AND voucher_status='ISSUED' AND sms_requested=1
    AND phone_hash IS NOT NULL AND phone_cipher IS NOT NULL AND issued_at IS NOT NULL
    AND (recovery_state IS NULL OR recovery_state='USABLE')
    AND (recovery_expiry IS NULL OR recovery_expiry>?)`,
    link.order_id,
    now,
  );
  if (!row) invalid();
  const code = unseal(e, row.voucher_cipher, 'voucher:' + row.id);
  return ok({
    id: row.id,
    code,
    duration: duration(row.minutes),
    amountCents: row.amount_cents,
    ticket: voucherTicket(row, code),
  });
}

// D1 owns the payment, delivery address and code. A Ruijie record may only
// confirm or disqualify that exact voucher, never supply a new recipient.
export function inspectVoucher(row, remote, now) {
  const blocked = (state) => ({ state, expiry: null });
  if (
    row.voucher_id !== remote.uuid ||
    row.profile_id !== remote.profileId ||
    (remote.voucherCode ?? remote.codeNo) !== row.code
  )
    return blocked('MISMATCH');
  if (remote.phone) {
    try {
      if (normalizePhone(remote.phone) !== row.phone) return blocked('MISMATCH');
    } catch {
      return blocked('MISMATCH');
    }
  }
  if (Number(remote.disableStatus ?? 0) !== 0) return blocked('DISABLED');
  const expiry = Number(remote.expiryTime ?? 0);
  if (!Number.isSafeInteger(expiry) || expiry < 0) return blocked('UNKNOWN');
  if (
    String(remote.status) === '3' ||
    (expiry && expiry <= now) ||
    (Number(remote.timePeriod) > 0 && Number(remote.usedTime) >= Number(remote.timePeriod))
  )
    return blocked('EXPIRED');
  if (!['1', '2'].includes(String(remote.status))) return blocked('UNKNOWN');
  return { state: 'USABLE', expiry: expiry || null };
}

export async function selectRecovery(e, id, jobId) {
  const now = Date.now();
  const rows = await all(
    e,
    `SELECT id,phone_cipher,voucher_cipher,profile_id,voucher_id,recovery_state,recovery_expiry
    FROM orders WHERE phone_hash=(SELECT phone_hash FROM orders WHERE id=?)
    AND group_id=? AND phone_cipher IS NOT NULL AND sms_requested=1 AND state='PAID'
    AND voucher_status='ISSUED' AND issued_at>=? AND issued_at<=
      (SELECT issued_at FROM orders WHERE id=?)
    ORDER BY issued_at DESC,id DESC`,
    id,
    String(e.RUIJIE_GROUP_ID),
    now - 30 * 86400000,
    id,
  );
  if (!rows.length) throw Error('Missing recovery order');
  const targets = new Map(rows.map((row) => [row.voucher_id, row]));
  const checks = new Map();
  let source = 'RUIJIE';
  try {
    // Bound the entire read, including sign-in and pagination. Leave time for InboxIQ.
    await cloud(e, AbortSignal.timeout(6000)).checkVouchers(
      e.RUIJIE_GROUP_ID,
      [...targets.keys()],
      (v) => {
        const row = targets.get(v.uuid);
        const code = unseal(e, row.voucher_cipher, 'voucher:' + row.id);
        const phone = unseal(e, row.phone_cipher, 'phone:' + row.id);
        checks.set(row.id, inspectVoucher({ ...row, code, phone }, v, Date.now()));
      },
    );
    for (const row of rows)
      if (!checks.has(row.id)) checks.set(row.id, { state: 'MISSING', expiry: null });
  } catch (error) {
    if (!(error instanceof CloudUnavailable)) throw error;
    source = 'D1_FALLBACK';
  }
  if (checks.size)
    await e.DB.batch(
      [...checks].map(([orderId, check]) =>
        statement(
          e,
          'UPDATE orders SET recovery_state=?,recovery_expiry=? WHERE id=?',
          check.state,
          check.expiry,
          orderId,
        ),
      ),
    );
  const chosen = rows.find((row) => {
    const result = checks.get(row.id) ?? { state: row.recovery_state, expiry: row.recovery_expiry };
    return (
      (!result.state || result.state === 'USABLE') && (!result.expiry || result.expiry > Date.now())
    );
  });
  // Move the single claimed recovery to the actual order, keeping the cooldown on this wallet.
  const updated = await first(
    e,
    `UPDATE notifications SET order_id=?, recovery_source=?, state=?, provider_status=?
    WHERE id=? AND order_id=? AND kind='RECOVERY' AND state='SENDING' RETURNING order_id`,
    chosen?.id ?? id,
    source,
    chosen ? 'SENDING' : 'SKIPPED',
    chosen ? null : 'NO_USABLE_VOUCHER',
    jobId,
    id,
  );
  return chosen && updated ? updated.order_id : null;
}
