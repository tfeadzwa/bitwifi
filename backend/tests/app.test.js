import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';

test('health, readiness, catalog and disabled payment routes', async () => {
  const db = {
    async query(sql) {
      if (sql.includes('schema_migrations')) return { rows: [{ '?column?': 1 }] };
      if (sql.includes('wifi_packages'))
        return {
          rows: [
            {
              id: '30-minutes',
              name: '30 minutes',
              duration_minutes: 30,
              price_cents: 25,
              currency: 'USD',
            },
            {
              id: '2-days',
              name: '2 days',
              duration_minutes: 2880,
              price_cents: 100,
              currency: 'USD',
            },
          ],
        };
      throw new Error('unexpected SQL');
    },
  };
  const app = createApp({ db, config: loadConfig({}), provider: null });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const health = await fetch(base + '/health');
    assert.equal(health.status, 200);
    assert.equal((await health.json()).status, 'ok');
    assert.equal((await fetch(base + '/ready')).status, 200);
    const { packages } = await (await fetch(base + '/api/v1/packages')).json();
    assert.equal(packages[0].ecocashUsdEligible, false);
    assert.equal(packages[1].ecocashUsdEligible, true);
    assert.equal((await fetch(base + '/api/v1/sandbox/orders', { method: 'POST' })).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
