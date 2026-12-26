import { randomBytes } from 'node:crypto';
import {
  all,
  first,
  run,
  statement,
  cloud,
  fail,
  token,
  digest,
  body,
  ok,
  json,
} from './shared.js';
import { management } from './management.js';
import { authenticate, changePassword } from './passwords.js';
export const adminOrigin = 'https://admin.bitwifi.co.zw';
const cookie = (value, seconds) =>
  '__Host-bitwifi=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds;
function browserSession(data, key = '') {
  const response = json({ success: true, data });
  response.headers.set('Set-Cookie', cookie(key, key ? 3600 : 0));
  return response;
}
import { matchProfile } from '../src/services/ruijie-policy.js';
import { ecocashLimits } from '../src/services/pesepay.js';
import { migratePilot } from './legacy.js';
const lists = {
  packages: 'SELECT * FROM wifi_packages ORDER BY duration_minutes',
  orders:
    'SELECT id,source,package_id,state,amount_cents,currency,created_at,paid_at,voucher_status,review_stage FROM orders ORDER BY created_at DESC',
  payments: 'SELECT * FROM payment_events ORDER BY id DESC',
  customers:
    'SELECT last_four,count(*) AS orders,max(created_at) AS latest FROM orders WHERE phone_hash IS NOT NULL GROUP BY phone_hash ORDER BY latest DESC',
  vouchers:
    "SELECT id AS order_id,package_id,issued_at FROM orders WHERE voucher_status='ISSUED' ORDER BY issued_at DESC",
  'ruijie/issuance':
    'SELECT id AS order_id,group_id,user_group_id,voucher_status AS state,attempts,issued_at,review_stage FROM orders ORDER BY created_at DESC',
  sms: 'SELECT * FROM notifications ORDER BY id DESC',
  audit: 'SELECT * FROM audit_log ORDER BY id DESC',
  reports: `SELECT 'live' AS mode,currency,count(*) AS orders,count(*) FILTER(WHERE state='PAID') AS paid,
 coalesce(sum(amount_cents) FILTER(WHERE state='PAID'),0) AS live_total_cents,
 coalesce(sum(amount_cents) FILTER(WHERE paid_at>=unixepoch('now','start of day')*1000),0) AS today_cents,
 coalesce(sum(amount_cents) FILTER(WHERE paid_at>=unixepoch('now','start of day','-6 days','weekday 1')*1000),0) AS week_cents,
 coalesce(sum(amount_cents) FILTER(WHERE paid_at>=unixepoch('now','start of month')*1000),0) AS month_cents
 FROM orders GROUP BY currency`,
};
export async function snapshot(e) {
  const row = await first(e, 'SELECT * FROM snapshots WHERE id=1');
  return row ? { ...JSON.parse(row.data), syncedAt: row.synced_at } : null;
}
export async function refresh(e) {
  const c = cloud(e),
    groupId = e.RUIJIE_GROUP_ID;
  const [profiles, limits] = await Promise.all([c.profiles(groupId), ecocashLimits()]);
  const inventory = await c.inventory(groupId, profiles);
  const data = { groupId, profiles, limits, inventory };
  await run(
    e,
    'INSERT OR REPLACE INTO snapshots(id,data,synced_at) VALUES(1,?,?)',
    JSON.stringify(data),
    Date.now(),
  );
  return data;
}
export async function admin(req, e, path, url) {
  const method = req.method;
  const browser = url.origin === adminOrigin;
  if (path === 'auth/login' && method === 'POST') {
    const { username, password } = await body(req);
    const account = await authenticate(e, username, password);
    if (!account) fail(401, 'Login failed.');
    const key = randomBytes(32).toString('hex');
    const saved = await run(
      e,
      'INSERT INTO admin_sessions SELECT ?,username,? FROM account_passwords WHERE username=? AND revision=?',
      digest(key),
      Date.now() + 3600000,
      username,
      account.revision,
    );
    if (!saved.meta.changes) fail(401, 'Login failed.');
    return browser ? browserSession({ role: username }, key) : ok({ token: key, role: username });
  }
  const value = req.headers
    .get('cookie')
    ?.match(/(?:^|;\s*)__Host-bitwifi=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (browser && !value) fail(401, 'Login required.');
  const hash = browser ? digest(value) : token(req);
  const actor = await first(
    e,
    'SELECT username FROM admin_sessions WHERE token_hash=? AND expires_at>?',
    hash,
    Date.now(),
  );
  if (!actor) fail(401, 'Login required.');
  if (path === 'auth/password' && method === 'POST') {
    await changePassword(req, e, actor.username, hash);
    return browser ? browserSession({ changed: true }) : ok({ changed: true });
  }
  if (path === 'auth/logout' && method === 'POST') {
    await run(e, 'DELETE FROM admin_sessions WHERE token_hash=?', hash);
    return browser ? browserSession({ loggedOut: true }) : ok({ loggedOut: true });
  }
  if (path === 'session' && method === 'GET')
    return ok({ role: actor.username, checkout: e.CHECKOUT_ENABLED === 'true' });
  if (method !== 'GET' && actor.username !== 'admin') fail(403, 'Admin only.');
  if (path.startsWith('manage/')) return management(req, e, path.slice(7), url, actor.username);
  if (method === 'GET' && Object.hasOwn(lists, path)) {
    const page = Number(url.searchParams.get('page') ?? 1);
    if (!Number.isInteger(page) || page < 1 || page > 100000) fail(400, 'Invalid page.');
    return ok(await all(e, lists[path] + ' LIMIT 50 OFFSET ?', (page - 1) * 50));
  }
  if (path === 'pilot/import' && method === 'POST') return ok(await migratePilot(e));
  if (path === 'ruijie/sync' && method === 'POST') {
    await refresh(e);
    await run(
      e,
      "INSERT INTO audit_log(actor,action,subject,created_at) VALUES('admin','SYNC','Ruijie',?)",
      Date.now(),
    );
    return ok({ synced: true });
  }
  if (method === 'GET' && ['ruijie', 'vouchers/inventory'].includes(path)) {
    const s = await snapshot(e);
    if (!s) fail(503, 'Refresh profiles.');
    const packages = (
      await all(e, 'SELECT * FROM wifi_packages WHERE active ORDER BY duration_minutes')
    ).map((p) => {
      const { status, profile } = matchProfile(p, s.profiles);
      const stock = s.inventory.byProfile.find((v) => v.profileId === profile?.profileId);
      return {
        id: p.id,
        status,
        ...(browser
          ? {
              name: p.name,
              profile: profile?.name ?? null,
              visible: !!p.visible,
              inUse: stock?.inUse ?? null,
              expired: stock?.expired ?? null,
              priceEligible: p.price_cents >= s.limits.min && p.price_cents <= s.limits.max,
            }
          : {}),
        unused: stock?.unused ?? null,
        lowStock: stock ? stock.unused <= p.low_stock : null,
      };
    });
    if (path === 'ruijie') return ok({ ...s, packages });
    if (!browser) return ok(packages);
    const { total, unused, inUse, expired, unknown, unmatched } = s.inventory;
    return ok({
      packages,
      syncedAt: s.syncedAt,
      current: s.groupId === e.RUIJIE_GROUP_ID && Date.now() - s.syncedAt < 86400000,
      totals: { total, unused, inUse, expired, unknown, unmatched },
    });
  }
  if (path === 'network' && method === 'GET') {
    try {
      const devices = await cloud(e, AbortSignal.timeout(10000)).accessPoints(e.RUIJIE_GROUP_ID);
      return ok({ devices, checkedAt: Date.now() });
    } catch {
      fail(503, 'Unable to read access points from Reyee. Refresh to try again.');
    }
  }
  const updating = path.startsWith('packages/') && method === 'PATCH';
  if (updating || (path === 'packages' && method === 'POST')) {
    const b = await body(req),
      id = updating ? path.slice(9) : b.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id)) fail(400, 'Invalid package ID.');
    const old = await first(e, 'SELECT * FROM wifi_packages WHERE id=?', id);
    if (updating ? !old : old) fail(409, 'Package conflict.');
    if (updating && b.revision !== undefined && b.revision !== old.revision)
      fail(409, 'Package changed. Refresh before saving.');
    const {
      name = old?.name,
      priceCents = old?.price_cents,
      durationMinutes = old?.duration_minutes,
      lowStock = old?.low_stock ?? 5,
      active = old ? !!old.active : true,
      visible = old ? !!old.visible : false,
      reyeeGroup = old?.reyee_group ?? null,
    } = b;
    if (
      typeof name !== 'string' ||
      !/^[a-zA-Z0-9 -]{1,32}$/.test(name) ||
      typeof active !== 'boolean' ||
      typeof visible !== 'boolean' ||
      ![priceCents, durationMinutes, lowStock].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 1000000,
      ) ||
      !priceCents ||
      !durationMinutes ||
      (reyeeGroup !== null && (typeof reyeeGroup !== 'string' || reyeeGroup.length > 100)) ||
      (visible && ['5-days', '2-hours'].includes(id))
    )
      fail(400, 'Invalid package.');
    const args = [name, priceCents, durationMinutes, lowStock, +active, +visible, reyeeGroup, id];
    const save = updating
      ? statement(
          e,
          'UPDATE wifi_packages SET name=?,price_cents=?,duration_minutes=?,low_stock=?,active=?,visible=?,reyee_group=?,revision=revision+1 WHERE id=? AND revision=? RETURNING *',
          ...args,
          old.revision,
        )
      : statement(
          e,
          'INSERT INTO wifi_packages(name,price_cents,duration_minutes,low_stock,active,visible,reyee_group,id) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING *',
          ...args,
        );
    const [saved] = await e.DB.batch([
      save,
      statement(
        e,
        "INSERT INTO audit_log(actor,action,subject,created_at) SELECT 'admin','SAVE_PACKAGE',?,? WHERE changes()>0",
        id,
        Date.now(),
      ),
    ]);
    if (!saved.results.length) fail(409, 'Package conflict.');
    return ok(saved.results[0], updating ? 200 : 201);
  }
  if (path === 'vouchers/import' || path === 'vouchers/batches')
    fail(409, 'Test inventory is local only. Live vouchers come from Ruijie.');
  fail(404, 'Unknown route.');
}
