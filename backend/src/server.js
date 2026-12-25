import { loadConfig } from './config/env.js';
import { pool } from './db/pool.js';
import { createApp } from './app.js';
import { PesepaySandbox } from './services/pesepay.js';

const config = loadConfig();
const provider = config.enableSandboxPayments ? new PesepaySandbox(config.pesepay) : null;
const app = createApp({ db: pool, config, provider });
const server = app.listen(config.port, config.host, () => {
  console.log('BIT-WiFi API listening locally on port ' + config.port);
  console.log(
    'Sandbox payment endpoints: ' + (config.enableSandboxPayments ? 'enabled' : 'disabled'),
  );
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () =>
    server.close(async () => {
      await pool.end();
    }),
  );
}
