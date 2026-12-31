import { all, first, statement, run, provider, seal, unseal, body, ok, fail } from './shared.js';

import { retryDelay } from './orders.js';

// Labels never change settlement. Use the same projection for filtering and display.
const paymentStatus = `CASE
 WHEN o.state='FAILED' AND o.provider_status IN ('TIME_OUT','CLOSED_PERIOD_ELAPSED') THEN 'TIMED_OUT'
 WHEN o.state='REVIEW_REQUIRED' OR (o.state='AWAITING_VERIFICATION' AND o.provider_status='PARTIALLY_PAID') THEN 'NEEDS_REVIEW'
 WHEN o.state='AWAITING_VERIFICATION' AND o.created_at<=unixepoch('subsec')*1000-${retryDelay} THEN 'CONFIRMATION_DELAYED'
 WHEN o.state='AWAITING_VERIFICATION' THEN 'AWAITING_CONFIRMATION'
 ELSE o.state END`;
const voucherStage = `CASE
 WHEN o.voucher_status='REVIEW' OR o.state='REVIEW_REQUIRED' OR (o.state='AWAITING_VERIFICATION' AND o.provider_status='PARTIALLY_PAID') THEN 'ON_HOLD'
 WHEN o.voucher_status IN ('SENDING','QUEUED') THEN 'ISSUING'
 ELSE o.voucher_status END`;
const fields =
  paymentStatus +
  ' AS payment_status,' +
  voucherStage +
  ' AS voucher_stage,o.provider_status,o.payment_checked_at,' +
  'o.id,o.source,o.package_id,p.name AS plan,o.amount_cents,o.state,o.created_at,o.paid_at,o.voucher_status,o.review_stage,o.last_four,o.issued_at';
const source = ' FROM orders o JOIN wifi_packages p ON p.id=o.package_id ';
function number(value, limit) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > limit) fail(400, 'Invalid range.');
  return n;
}
export async function management(req, e, path, url, actor) {
  const get = req.method === 'GET',
    post = req.method === 'POST';
  const q = url.searchParams;
  if (get && path === 'overview') {
    const days = number(q.get('days') || 30, 365);
    const day = 86400000,
      offset = 7200000;
    const start = Math.floor((Date.now() + offset) / day) * day - offset - (days - 1) * day;
    const [stats, series, plans, recent] = await Promise.all([
      first(
        e,
        `SELECT count(*) orders,count(*) FILTER(WHERE state='PAID') paid,
 coalesce(sum(amount_cents) FILTER(WHERE state='PAID'),0) revenue,count(distinct phone_hash) customers,
 count(*) FILTER(WHERE voucher_status='ISSUED') issued,
 count(*) FILTER(WHERE state='REVIEW_REQUIRED' OR voucher_status='REVIEW') review FROM orders WHERE created_at>=?`,
        start,
      ),
      all(
        e,
        "SELECT date(created_at/1000,'unixepoch','+2 hours') day,sum(amount_cents) cents,count(*) sales FROM orders WHERE state='PAID' AND created_at>=? GROUP BY day ORDER BY day",
        start,
      ),
      all(
        e,
        'SELECT p.name,count(*) sales,sum(o.amount_cents) cents' +
          source +
          "WHERE o.state='PAID' AND o.created_at>=? GROUP BY p.id ORDER BY cents DESC",
        start,
      ),
      all(
        e,
        'SELECT ' + fields + source + 'WHERE o.created_at>=? ORDER BY o.created_at DESC LIMIT 5',
        start,
      ),
    ]);
    return ok({ stats, series, plans, recent, start });
  }
  if (get && ['payments', 'vouchers', 'customers'].includes(path)) {
    const page = number(q.get('page') || 1, 100000);
    const search = '%' + (q.get('q') || '').slice(0, 64).replace(/[%_]/g, '') + '%';
    const state = q.get('status') || '';
    const customer = path === 'customers';
    const column =
      path === 'vouchers'
        ? ['REVIEW', 'SENDING', 'QUEUED'].includes(state)
          ? 'o.voucher_status'
          : voucherStage
        : ['REVIEW_REQUIRED', 'AWAITING_VERIFICATION'].includes(state)
          ? 'o.state'
          : paymentStatus;
    const where =
      " WHERE (o.id LIKE ? OR o.last_four LIKE ? OR p.name LIKE ?) AND (?='' OR " + column + '=?) ';
    const sql = customer
      ? "SELECT min(o.id) id,o.last_four,count(*) orders,sum(CASE WHEN o.state='PAID' THEN o.amount_cents ELSE 0 END) spend,max(o.created_at) latest" +
        source +
        where +
        'AND o.phone_hash IS NOT NULL GROUP BY o.phone_hash ORDER BY latest DESC'
      : 'SELECT ' + fields + source + where + ' ORDER BY o.created_at DESC,o.id';
    const rows = await all(
      e,
      sql + ' LIMIT 21 OFFSET ?',
      search,
      search,
      search,
      state,
      state,
      (page - 1) * 20,
    );
    return ok({ rows: rows.slice(0, 20), more: rows.length > 20 });
  }
  const match = /^(order|customer)\/([a-f0-9-]{36})(?:\/(note|code|check))?$/.exec(path);
  if (!match) fail(404, 'Unknown route.');
  const [, kind, id, action] = match;
  const order = await first(
    e,
    'SELECT ' +
      fields +
      ',o.phone_hash,o.provider_reference,o.voucher_cipher' +
      source +
      'WHERE o.id=?',
    id,
  );
  if (!order || (kind === 'customer' && !order.phone_hash)) fail(404, 'Record unavailable.');
  const ref = kind + ':' + (kind === 'customer' ? order.phone_hash : id);
  if (get && !action) {
    const note = await first(e, 'SELECT * FROM support_notes WHERE subject=?', ref);
    const history =
      kind === 'customer'
        ? await all(
            e,
            'SELECT ' +
              fields +
              source +
              'WHERE o.phone_hash=? ORDER BY o.created_at DESC LIMIT 50',
            order.phone_hash,
          )
        : await all(
            e,
            'SELECT event,created_at FROM payment_events WHERE order_id=? ORDER BY id DESC LIMIT 50',
            id,
          );
    delete order.voucher_cipher;
    delete order.phone_hash;
    delete order.provider_reference;
    if (kind === 'order') {
      order.sms = await first(
        e,
        "SELECT state,reference,provider_status,attempts,retry_at,attempt_log FROM notifications WHERE order_id=? AND kind='PURCHASE'",
        id,
      );
      order.recovery = await first(
        e,
        "SELECT state,reference,provider_status,recovery_source,attempts,retry_at,attempt_log FROM notifications WHERE order_id=? AND kind='RECOVERY' ORDER BY created_at DESC LIMIT 1",
        id,
      );
    }
    return ok({
      order,
      history,
      note: actor === 'admin' && note ? unseal(e, note.cipher, ref) : '',
      revision: note?.revision || 0,
    });
  }
  if (post && action === 'note') {
    const b = await body(req);
    if (typeof b.note !== 'string' || b.note.length > 500 || !Number.isInteger(b.revision))
      fail(400, 'Invalid note.');
    const [res] = await e.DB.batch([
      statement(
        e,
        `INSERT INTO support_notes(subject,cipher,revision) VALUES(?,?,1)
 ON CONFLICT(subject) DO UPDATE SET cipher=excluded.cipher,revision=revision+1 WHERE revision=? RETURNING revision`,
        ref,
        seal(e, b.note.trim(), ref),
        b.revision,
      ),
      statement(
        e,
        "INSERT INTO audit_log(actor,action,subject,created_at) SELECT ?,'NOTE',?,? WHERE changes()>0",
        actor,
        id,
        Date.now(),
      ),
    ]);
    if (!res.results.length) fail(409, 'Reload to see changes.');
    return ok(res.results[0]);
  }
  if (kind === 'order' && post && action === 'code') {
    if (order.state !== 'PAID' || order.voucher_status !== 'ISSUED')
      fail(409, 'No voucher available.');
    await run(
      e,
      "INSERT INTO audit_log(actor,action,subject,created_at) VALUES(?,'VIEW_VOUCHER',?,?)",
      actor,
      id,
      Date.now(),
    );
    return ok({ code: unseal(e, order.voucher_cipher, 'voucher:' + id) });
  }
  if (kind === 'order' && post && action === 'check') {
    if (!order.provider_reference) fail(409, 'No PesePay reference available.');
    const r = await provider(e).checkPayment(order.provider_reference);
    if (r?.referenceNumber !== order.provider_reference) fail(409, 'Reference mismatch.');
    await run(
      e,
      "INSERT INTO audit_log(actor,action,subject,created_at) VALUES(?,'CHECK_PAYMENT',?,?)",
      actor,
      id,
      Date.now(),
    );
    return ok({
      status: r.transactionStatus,
      amount: r.amountDetails?.amount,
      currency: r.amountDetails?.currencyCode,
    });
  }
  fail(404, 'Unknown operation.');
}
