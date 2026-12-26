import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Router } from 'express';
import { one, transaction } from '../db/transaction.js';
import { digest } from './checkout.js';
import { HttpError } from './orders.js';
import { importBatch, inventorySql } from './inventory.js';
import { limit } from '../middleware/http.js';
import { report } from './ruijie-sync.js';

const derive = (password, salt) =>
  promisify(scrypt)(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
export async function createAdmin(db, username, password, role = 'admin') {
  if (
    !/^[a-zA-Z0-9_-]{3,40}$/.test(username) ||
    !password ||
    password.length < 14 ||
    password.length > 128
  )
    throw Error('Use a username (3-40 characters) and a 14-128 character password.');
  const salt = randomBytes(16).toString('hex');
  const hash = await derive(password, salt);
  await db.query('INSERT INTO administrators(username,password_hash,role) VALUES($1,$2,$3)', [
    username,
    salt + ':' + hash.toString('hex'),
    role,
  ]);
}
export const bearer = (req) => req.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const lists = {
  packages: 'SELECT * FROM wifi_packages ORDER BY duration_minutes',
  orders:
    'SELECT o.id,o.mode,o.package_id,o.state,o.amount_cents,o.currency,o.created_at,r.state AS voucher_status FROM orders o LEFT JOIN ruijie_issuance r ON r.order_id=o.id ORDER BY o.created_at DESC',
  'ruijie/issuance':
    'SELECT order_id,mode,group_id,user_group_id,state,attempts,updated_at FROM ruijie_issuance ORDER BY updated_at DESC',
  payments: 'SELECT order_id,event,created_at FROM payment_events ORDER BY id DESC',
  customers:
    'SELECT right(customer_phone,4) AS last_four,count(*)::int AS orders,max(created_at) AS latest FROM orders GROUP BY customer_phone ORDER BY latest DESC',
  vouchers:
    'SELECT id,batch_id,package_id,state,allocated_at,order_id FROM vouchers ORDER BY id DESC',
  'vouchers/batches': 'SELECT * FROM voucher_batches ORDER BY created_at DESC',
  'vouchers/inventory': inventorySql,
  sms: 'SELECT id,order_id,state,kind,attempts,reference,created_at FROM notifications ORDER BY id DESC',
  audit: 'SELECT * FROM audit_log ORDER BY id DESC',
  reports: `SELECT mode,currency,count(*)::int AS orders,count(*) FILTER(WHERE state='PAID')::int AS paid,
 sum(amount_cents) FILTER(WHERE state='PAID' AND mode<>'live') AS simulated_total_cents,
 sum(amount_cents) FILTER(WHERE state='PAID' AND mode='live') AS live_total_cents,
 sum(amount_cents) FILTER(WHERE state='PAID' AND paid_at>=date_trunc('day',now(),'UTC')) AS today_cents,
 sum(amount_cents) FILTER(WHERE state='PAID' AND paid_at>=date_trunc('week',now(),'UTC')) AS week_cents,
 sum(amount_cents) FILTER(WHERE state='PAID' AND paid_at>=date_trunc('month',now(),'UTC')) AS month_cents
 FROM orders GROUP BY mode,currency ORDER BY mode`,
};
export function adminRouter(db) {
  const router = Router();
  router.post('/auth/login', limit(5), async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128)
      throw new HttpError(400, 'Invalid input');
    const admin = await one(db, 'SELECT * FROM administrators WHERE username=$1', [username]);
    const [salt, hash] = admin?.password_hash.split(':') ?? ['missing', ''];
    const result = await derive(password, salt);
    if (!admin || !timingSafeEqual(result, Buffer.from(hash, 'hex')))
      throw new HttpError(401, 'Login failed');
    const token = randomBytes(32).toString('hex');
    await db.query('INSERT INTO admin_sessions(token_hash,username) VALUES($1,$2)', [
      digest(token),
      username,
    ]);
    ok(res, { token, role: admin.role });
  });
  router.use(async (req, res, next) => {
    const hash = digest(bearer(req));
    const admin = await one(
      db,
      'SELECT username,role FROM admin_sessions JOIN administrators USING(username) WHERE token_hash=$1 AND expires_at>now()',
      [hash],
    );
    if (!admin) throw new HttpError(401, 'Sign in required.');
    if (req.path === '/auth/logout' && req.method === 'POST') {
      await db.query('DELETE FROM admin_sessions WHERE token_hash=$1', [hash]);
      return ok(res, { loggedOut: true });
    }
    if (req.method !== 'GET' && admin.role !== 'admin')
      throw new HttpError(403, 'Administrator role required.');
    req.actor = admin.username;
    next();
  });
  router.get('/ruijie', async (_req, res) => ok(res, await report(db)));
  for (const [path, sql] of Object.entries(lists))
    router.get('/' + path, async (req, res) => {
      const page = Number(req.query.page ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > 100000)
        throw new HttpError(400, 'Invalid page');
      ok(res, (await db.query(sql + ' LIMIT 50 OFFSET $1', [(page - 1) * 50])).rows);
    });
  router.post('/vouchers/import', async (req, res) =>
    ok(res, await importBatch(db, req.body ?? {}, req.actor), 201),
  );
  async function savePackage(req, res) {
    const id = req.params.id ?? req.body?.id;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(id))
      throw new HttpError(400, 'Invalid package ID');
    const result = await transaction(db, async (c) => {
      let pkg = { active: true, low_stock: 5 };
      if (req.params.id) {
        pkg = await one(c, 'SELECT * FROM wifi_packages WHERE id=$1 FOR UPDATE', [id]);
        if (!pkg) throw new HttpError(404, 'Unknown package');
      }
      const {
        name = pkg.name,
        durationMinutes = pkg.duration_minutes,
        priceCents = pkg.price_cents,
        active = pkg.active,
        lowStock = pkg.low_stock,
        reyeeGroup = pkg.reyee_group,
      } = req.body ?? {};
      if (
        typeof name !== 'string' ||
        !/^[a-zA-Z0-9 -]{1,32}$/.test(name) ||
        typeof active !== 'boolean' ||
        ![durationMinutes, priceCents, lowStock].every(
          (x) => Number.isInteger(x) && x >= 0 && x <= 1000000,
        ) ||
        !priceCents ||
        !durationMinutes ||
        (reyeeGroup != null && (typeof reyeeGroup !== 'string' || reyeeGroup.length > 100))
      )
        throw new HttpError(400, 'Invalid package fields.');
      if (
        req.params.id &&
        (durationMinutes !== pkg.duration_minutes || reyeeGroup !== pkg.reyee_group) &&
        (await one(c, 'SELECT 1 FROM vouchers WHERE package_id=$1', [id]))
      )
        throw new HttpError(409, 'Create a new package for a different voucher policy.');
      const sql = req.params.id
        ? 'UPDATE wifi_packages SET name=$2,duration_minutes=$3,price_cents=$4,active=$5,low_stock=$6,reyee_group=$7 WHERE id=$1 RETURNING *'
        : 'INSERT INTO wifi_packages(id,name,duration_minutes,price_cents,active,low_stock,reyee_group) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING *';
      const saved = await one(c, sql, [
        id,
        name,
        durationMinutes,
        priceCents,
        active,
        lowStock,
        reyeeGroup,
      ]);
      if (!saved) throw new HttpError(409, 'Package already exists.');
      await c.query("INSERT INTO audit_log(actor,action,subject) VALUES($1,'SAVE_PACKAGE',$2)", [
        req.actor,
        id,
      ]);
      return saved;
    });
    ok(res, result, req.params.id ? 200 : 201);
  }
  router.post('/packages', savePackage);
  router.patch('/packages/:id', savePackage);
  return router;
}
