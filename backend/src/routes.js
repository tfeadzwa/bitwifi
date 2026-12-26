import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { adminRouter, bearer, ok } from './services/admin.js';
import { limit } from './middleware/http.js';
import { one } from './db/transaction.js';
import { summary, eligible } from './services/checkout.js';
import { HttpError } from './services/orders.js';
import { planFor } from './services/issuance.js';

export function routes(db, checkout, config) {
  const router = Router();
  router.use('/admin', adminRouter(db));
  router.get('/config', (_req, res) =>
    ok(res, {
      paymentMode: checkout.mode,
      smsMode: config.smsMode,
      voucherMode: config.voucherMode,
      pollSeconds: 5,
    }),
  );
  router.get('/packages/:id', async (req, res) => {
    const p = await one(
      db,
      'SELECT id,name,duration_minutes,price_cents,currency FROM wifi_packages WHERE id=$1 AND active',
      [req.params.id],
    );
    if (!p) throw new HttpError(404, 'Unknown package');
    ok(res, {
      id: p.id,
      name: p.name,
      priceCents: p.price_cents,
      durationMinutes: p.duration_minutes,
      currency: p.currency,
      ecocashUsdEligible: eligible(p.price_cents),
    });
  });
  router.get('/payment-methods', async (req, res) => {
    if (typeof req.query.packageId !== 'string') throw new HttpError(400, 'Supply packageId.');
    const pkg = await one(
      db,
      'SELECT price_cents,duration_minutes,reyee_group FROM wifi_packages WHERE id=$1 AND active',
      [req.query.packageId],
    );
    if (!pkg) throw new HttpError(404, 'Unknown package');
    ok(res, [
      {
        name: 'EcoCash USD',
        code: 'PZW211',
        enabled:
          eligible(pkg.price_cents) &&
          (!checkout.issuer || Boolean(await planFor(db, pkg, checkout.issuer))),
        mode: checkout.mode,
      },
    ]);
  });
  router.post('/orders', limit(15), async (req, res) => {
    const { created, row } = await checkout.create(
      req.body,
      req.get('Idempotency-Key'),
      bearer(req),
    );
    ok(res, summary(row), created ? 201 : 200);
  });
  const order = (req) => checkout.read(req.params.id, bearer(req));
  router.get(['/orders/:id', '/orders/:id/status'], async (req, res) =>
    ok(res, summary(await order(req))),
  );
  router.get('/orders/:id/voucher', async (req, res) =>
    ok(res, await checkout.voucher(await order(req))),
  );
  router.get('/orders/:id/voucher/download', async (req, res) => {
    const { code } = await checkout.voucher(await order(req));
    res
      .attachment(checkout.mode === 'live' ? 'bitwifi.txt' : 'bitwifi-test.txt')
      .type('text/plain')
      .send(
        (checkout.mode === 'live' ? 'BIT-WiFi voucher - ' : 'BIT-WiFi simulation only - ') +
          code +
          '\n',
      );
  });
  router.post('/orders/:id/voucher/resend', limit(4), async (req, res) => {
    await checkout.resend(await order(req));
    ok(res, { queued: true }, 202);
  });
  if (checkout.mode === 'sandbox')
    router.post('/webhooks/pesepay', async (req, res) => {
      const actual = Buffer.from(req.get('authorization') ?? '');
      const expected = Buffer.from(config.pesepay.integrationKey);
      if (
        !expected.length ||
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
      )
        throw new HttpError(401, 'Unauthorized callback.');
      const ref = req.body?.referenceNumber;
      if (typeof ref !== 'string' || !ref) throw new HttpError(400, 'Missing reference.');
      await checkout.signal(ref);
      ok(res, { accepted: true }, 202);
    });
  return router;
}
