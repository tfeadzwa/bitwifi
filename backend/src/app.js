import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { timingSafeEqual } from 'node:crypto';
import { HttpError, OrderService, publicOrder } from './services/orders.js';

function equalSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a), right = Buffer.from(b);
  return right.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

export function createApp({ db, config, provider }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      callback(null, !origin || config.corsOrigins.includes(origin));
    },
  }));
  app.use(express.json({ limit: '32kb' }));
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'bitwifi-api', mode: 'local' }));
  app.get('/ready', async (_req, res) => {
    try {
      await db.query('SELECT 1 FROM schema_migrations LIMIT 1');
      res.json({ status: 'ready', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'unavailable', database: 'not ready' });
    }
  });
  app.get('/api/v1/packages', async (_req, res) => {
    const { rows } = await db.query(
      'SELECT id, name, duration_minutes, price_cents, currency FROM wifi_packages WHERE active = true ORDER BY duration_minutes',
    );
    res.json({ packages: rows.map(row => ({
      id: row.id, name: row.name, durationMinutes: row.duration_minutes,
      priceCents: row.price_cents, currency: row.currency,
      ecocashUsdEligible: row.price_cents >= 100 && row.price_cents <= 50000,
    })) });
  });

  if (config.enableSandboxPayments && provider) {
    const service = new OrderService(db, provider);
    app.post('/api/v1/sandbox/orders', async (req, res) => {
      const { order, created } = await service.create({
        packageId: req.body?.packageId,
        customerPhone: req.body?.customerPhone,
        idempotencyKey: req.get('Idempotency-Key'),
      });
      res.status(created ? 201 : 200).json(publicOrder(order));
    });
    app.get('/api/v1/sandbox/orders/:id', async (req, res) => {
      res.json(publicOrder(await service.get(req.params.id)));
    });
    app.post('/api/v1/sandbox/orders/:id/verify', async (req, res) => {
      res.json(publicOrder(await service.verify(req.params.id)));
    });
    app.post('/api/v1/sandbox/pesepay/result', async (req, res) => {
      // Unsigned callback is only a signal; independently check provider status.
      if (!equalSecret(req.get('authorization'), config.pesepay.integrationKey)) {
        throw new HttpError(401, 'Unauthorized callback.');
      }
      if (typeof req.body?.referenceNumber !== 'string' || !req.body.referenceNumber) {
        throw new HttpError(400, 'Missing reference.');
      }
      const order = await service.byReference(req.body.referenceNumber);
      if (order) await service.verify(order.id);
      res.sendStatus(202);
    });
  }
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err instanceof SyntaxError && err.status === 400) return res.status(400).json({ error: 'Invalid JSON' });
    if (err.status === 413) return res.status(413).json({ error: 'Request too large' });
    console.error('Request failed:', err.code ?? err.name);
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}
