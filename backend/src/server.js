import { loadConfig } from './config/env.js';
import { pool } from './db/pool.js';
import { createApp } from './app.js';
import { PesepaySandbox } from './services/pesepay.js';
import { Checkout, MockPayments } from './services/checkout.js';
import { mockSms } from './services/sms.js';
import { startWorkers } from './jobs/worker.js';

const config = loadConfig();
const provider = config.enableSandboxPayments
  ? new PesepaySandbox(config.pesepay)
  : new MockPayments();
const checkout = new Checkout(pool, provider, config.enableSandboxPayments ? 'sandbox' : 'mock');
const app = createApp({ db: pool, config, provider, checkout });
let stopWorkers;
const server = app.listen(config.port, config.host, () => {
  console.log('Local BIT-WiFi API', config.host, config.port, checkout.mode, config.smsMode);
  stopWorkers = startWorkers(pool, checkout, mockSms(config.smsMode));
});
function shutdown() {
  const draining = stopWorkers?.();
  server.close(async () => {
    await draining;
    await pool.end();
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, shutdown);
