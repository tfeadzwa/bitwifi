import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../services/orders.js';

export function failure(res, status, message, code) {
  return res.status(status).json({ success: false, message, error: { code } });
}
export function limit(count) {
  return rateLimit({
    limit: count,
    windowMs: 60000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => failure(res, 429, 'Please try again later.', 'RATE_LIMITED'),
  });
}
export function accessLog(req, res, next) {
  const start = performance.now();
  const id = randomUUID();
  res.set({ 'X-Request-ID': id, 'Cache-Control': 'no-store' });
  res.once('finish', () =>
    console.log(
      JSON.stringify({
        id,
        method: req.method,
        route: req.route?.path ?? 'unmatched',
        status: res.statusCode,
        ms: Math.round(performance.now() - start),
      }),
    ),
  );
  next();
}
export function errors(err, _req, res, _next) {
  if (err instanceof HttpError)
    return failure(res, err.status, err.message, err.code ?? 'REQUEST_REJECTED');
  if (err.status === 413) return failure(res, 413, 'Request too large', 'TOO_LARGE');
  if (err.status === 400 || err.status === 415)
    return failure(res, err.status, 'Invalid request body', 'INVALID_BODY');
  console.error('Request failed', res.get('X-Request-ID'));
  return failure(res, 500, 'Internal server error', 'INTERNAL_ERROR');
}
