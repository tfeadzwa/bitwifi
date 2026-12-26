import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
  timingSafeEqual,
  createHmac,
} from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createRuijie } from '../src/services/ruijie.js';
import { PesepayLive, productionSettings } from '../src/services/pesepay.js';
export const origin = 'https://bitwifi.co.zw',
  callback = origin + '/api/v1/webhooks/pesepay';
export const statement = (e, sql, ...args) =>
  args.length ? e.DB.prepare(sql).bind(...args) : e.DB.prepare(sql);
export const first = (...args) => statement(...args).first();
export const all = async (...args) => (await statement(...args).all()).results;
export const run = (...args) => statement(...args).run();
export const digest = (v) => createHash('sha256').update(v).digest('hex');
export const same = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  !!b &&
  timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
export const phoneHash = (e, p) =>
  createHmac('sha256', e.BILLING_KEY)
    .update('phone:' + p)
    .digest('hex');
export function seal(e, text, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(e.BILLING_KEY, 'hex'), iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([
    iv,
    cipher.update(text, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}
export function unseal(e, data, context) {
  const bytes = Buffer.from(data, 'base64');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    Buffer.from(e.BILLING_KEY, 'hex'),
    bytes.subarray(0, 12),
  );
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString('utf8');
}
export function cloud(e, signal) {
  return createRuijie({
    signal,
    appid: e.RUIJIE_APP_ID,
    secret: e.RUIJIE_SECRET,
    issuanceGroup: e.RUIJIE_GROUP_ID,
    charge: async () => {},
  });
}
export function provider(e, options = {}) {
  return new PesepayLive({ ...productionSettings(e), fetcher: (u, o) => fetch(u, o), ...options });
}
export const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};
export const json = (value, status = 200) => Response.json(value, { status, headers });
export const ok = (data, status) => json({ success: true, data }, status);
export function fail(status, message) {
  throw new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}
export async function body(req) {
  if (
    !req.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
    Number(req.headers.get('content-length') ?? Infinity) > 65536
  )
    fail(400, 'Expected a small JSON body.');
  const value = await req.json().catch(() => null);
  if (!value || Array.isArray(value) || typeof value !== 'object') fail(400, 'Invalid request.');
  return value;
}
export function token(req) {
  const value = req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!value) fail(401, 'Private token required.');
  return digest(value);
}
