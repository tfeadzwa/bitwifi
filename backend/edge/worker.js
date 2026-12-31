import { all, first, ok, fail, json, origin } from './shared.js';
import { matchProfile } from '../src/services/ruijie-policy.js';
export { PilotCheckout } from './legacy.js';
export { SmsRetry } from './sms-retry.js';
import { admin, snapshot, refresh, adminOrigin } from './admin.js';
import { purchase, retrieve, scheduled, signal } from './orders.js';
import { smsEnabled, recoverVoucher, recoveryWait } from './sms.js';
import { processPaymentEmails } from './payment-email.js';
import { redeemRecovery } from './recovery.js';

// Only these checkout operations are available to the HTTPS Ruijie portal.
// The origin is shared by multiple networks. Private reads still need the
// unpredictable per-order bearer token, and no cookies are accepted via CORS.
const portalOrigin = 'https://portal-eu.ruijienetworks.com';
function portalAccess(req) {
  const url = new URL(req.url);
  if (url.origin !== origin || req.headers.get('origin') !== portalOrigin) return false;
  const method =
    req.method === 'OPTIONS' ? req.headers.get('access-control-request-method') : req.method;
  if (method === 'POST')
    return ['/api/v1/orders', '/api/v1/orders/current/retry', '/api/v1/vouchers/recover'].includes(
      url.pathname,
    );
  return (
    method === 'GET' &&
    (['/api/v1/packages', '/api/v1/orders/current'].includes(url.pathname) ||
      /^\/api\/v1\/orders\/[a-f0-9-]{36}\/voucher$/.test(url.pathname))
  );
}

async function route(req, e, ctx, portal) {
  const url = new URL(req.url),
    method = req.method;
  const dashboard = url.origin === adminOrigin;
  if (!dashboard && url.origin !== origin) fail(404, 'Unknown origin.');
  if (dashboard && !url.pathname.startsWith('/api/v1/admin/')) {
    if (!['GET', 'HEAD'].includes(method) || url.pathname.startsWith('/api/'))
      fail(404, 'Not found.');
    const file = await e.DASHBOARD.fetch(req);
    const res = new Response(file.body, file);
    res.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
    );
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set(
      'Cache-Control',
      url.pathname.startsWith('/assets/') ? 'public,max-age=31536000,immutable' : 'no-store',
    );
    return res;
  }
  if (
    dashboard &&
    (req.headers.has('origin') || method !== 'GET') &&
    req.headers.get('origin') !== adminOrigin
  )
    fail(403, 'Origin denied.');
  if (
    dashboard &&
    req.headers.has('sec-fetch-site') &&
    req.headers.get('sec-fetch-site') !== 'same-origin'
  )
    fail(403, 'Origin denied.');
  const key = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (!url.pathname.endsWith('/webhooks/pesepay') && !(await e.API_LIMIT.limit({ key })).success) {
    if (url.pathname === '/api/v1/vouchers/recover') return recoveryWait('NETWORK');
    fail(429, 'Try later.');
  }
  if (!url.pathname.startsWith('/api/v1/')) fail(404, 'Not found.');
  const path = url.pathname.slice(8);
  if (path === 'webhooks/pesepay' && method === 'POST') return signal(req, e, ctx);
  const publicPrices = path === 'packages' && method === 'GET';
  if (
    !dashboard &&
    !publicPrices &&
    !portal &&
    req.headers.has('origin') &&
    req.headers.get('origin') !== origin
  )
    fail(403, 'Origin denied.');
  if (path.startsWith('admin/')) {
    if (
      ['admin/auth/login', 'admin/auth/password'].includes(path) &&
      !(await e.LOGIN_LIMIT.limit({ key: key + ':' + path })).success
    )
      fail(429, 'Try later.');
    return admin(req, e, path.slice(6), url);
  }
  const enabled = e.CHECKOUT_ENABLED === 'true';
  if (path === 'vouchers/view' && method === 'POST') {
    if (req.headers.get('origin') !== origin) fail(403, 'Origin denied.');
    return redeemRecovery(req, e);
  }
  if (path === 'vouchers/recover' && method === 'POST') {
    if (!portal && req.headers.get('origin') !== origin) fail(403, 'Origin denied.');
    if (!(await e.RECOVERY_LIMIT.limit({ key })).success) return recoveryWait('NETWORK');
    return recoverVoucher(req, e, ctx);
  }
  if (method === 'GET') {
    if (path === 'health') return json({ status: 'ok', service: 'bitwifi-api' });
    if (path === 'ready') {
      await first(e, 'SELECT id FROM wifi_packages LIMIT 1');
      return json({ status: 'ready', database: 'D1' });
    }
    if (path === 'config')
      return ok({
        paymentMode: 'live',
        checkoutEnabled: enabled,
        voucherMode: 'ruijie',
        smsMode: smsEnabled(e) ? 'inboxiq' : 'disabled',
        pollSeconds: 5,
      });
    if (path === 'packages' || path.startsWith('packages/') || path === 'payment-methods') {
      const s = await snapshot(e);
      const current = s && Date.now() - s.syncedAt < 86400000 && s.groupId === e.RUIJIE_GROUP_ID;
      const rows = await all(
        e,
        'SELECT * FROM wifi_packages WHERE active AND visible ORDER BY duration_minutes',
      );
      const packages = rows.map((p) => ({
        id: p.id,
        name: p.name,
        durationMinutes: p.duration_minutes,
        priceCents: p.price_cents,
        currency: p.currency,
        ecocashUsdEligible: !!(
          current &&
          p.price_cents >= s.limits.min &&
          p.price_cents <= s.limits.max &&
          matchProfile(p, s.profiles).profile
        ),
      }));
      if (path === 'packages') {
        const res = json({
          packages,
          checkoutEnabled: enabled,
          smsEnabled: smsEnabled(e),
          portalCheckout: portal,
        });
        // Public prices only, including the HTTP captive browser and ZIP preview.
        res.headers.set('Access-Control-Allow-Origin', '*');
        res.headers.set('Vary', 'Origin');
        return res;
      }
      const item = packages.find(
        (p) =>
          p.id === (path === 'payment-methods' ? url.searchParams.get('packageId') : path.slice(9)),
      );
      if (!item) fail(404, 'Unknown package.');
      return path === 'payment-methods'
        ? ok([
            {
              name: 'EcoCash USD',
              code: 'PZW211',
              enabled: enabled && item.ecocashUsdEligible,
              mode: 'live',
            },
          ])
        : ok(item);
    }
  }
  if ((path === 'orders' || path === 'orders/current/retry') && method === 'POST') {
    if (!(await e.ORDER_LIMIT.limit({ key })).success) fail(429, 'Try later.');
    return purchase(req, e, ctx, path === 'orders/current/retry');
  }
  const match =
    /^orders\/(current|[a-f0-9-]{36})(?:\/(status|voucher|voucher\/download|voucher\/resend))?$/.exec(
      path,
    );
  if (match && method === (match[2] === 'voucher/resend' ? 'POST' : 'GET'))
    return retrieve(req, e, ctx, match[1], match[2]);
  fail(404, 'Unknown route.');
}
export default {
  async fetch(req, e, ctx) {
    const portal = portalAccess(req);
    let response;
    try {
      if (portal && req.method === 'OPTIONS') {
        response = new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Methods': 'GET, POST',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type, Idempotency-Key',
            'Access-Control-Max-Age': '600',
          },
        });
      } else response = await route(req, e, ctx, portal);
    } catch (err) {
      response =
        err instanceof Response
          ? err
          : json(
              {
                success: false,
                message: 'Service unavailable. Check your existing order before retrying.',
              },
              503,
            );
    }
    if (portal) {
      response.headers.set('Access-Control-Allow-Origin', portalOrigin);
      response.headers.set(
        'Vary',
        'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
      );
    }
    return response;
  },
  async scheduled(event, e) {
    await Promise.all([scheduled(e), processPaymentEmails(e)]);
    if (Math.floor(event.scheduledTime / 60000) % 360 === 0) await refresh(e);
  },
};
