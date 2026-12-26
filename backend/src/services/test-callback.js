import express from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';

// Dedicated receiver for a single operator-run test. This server has no
// checkout, admin, static file or other application routes.
export function callbackReceiver(integrationKey, signal) {
  if (!integrationKey) throw Error('Missing callback key');
  const key = Buffer.from(integrationKey);
  const app = express();
  app.disable('x-powered-by');
  const path = '/result/' + randomBytes(20).toString('hex');
  const proof = randomBytes(24).toString('hex');
  app.get(path, (_req, res) => res.set('Cache-Control', 'no-store').type('text').send(proof));
  app.post(
    path,
    (req, res, next) => {
      const given = Buffer.from(req.get('Authorization') ?? '');
      if (key.length !== given.length || !timingSafeEqual(key, given)) return res.sendStatus(401);
      next();
    },
    express.json({ limit: '16kb', inflate: false }),
    async (req, res) => {
      const ref = req.body?.referenceNumber;
      if (typeof ref !== 'string' || ref.length < 1 || ref.length > 256) return res.sendStatus(400);
      await signal(ref);
      res.sendStatus(202);
    },
  );
  app.use((_req, res) => res.sendStatus(404));
  app.use((_err, _req, res, _next) => res.sendStatus(400));
  return { app, path, proof };
}

const executable = resolve('.local/cloudflared.exe');
export async function checkTunnelBinary() {
  const digest = createHash('sha256')
    .update(await readFile(executable))
    .digest('hex');
  if (digest !== '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264')
    throw Error('Unexpected cloudflared binary');
}

export async function openTestCallback(integrationKey, signal) {
  await checkTunnelBinary();
  const { app, path, proof } = callbackReceiver(integrationKey, signal);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const local = 'http://127.0.0.1:' + server.address().port;
  const child = spawn(executable, ['tunnel', '--no-autoupdate', '--url', local], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      SystemRoot: process.env.SystemRoot,
      USERPROFILE: process.env.USERPROFILE,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
    },
  });
  const close = () => {
    child.kill();
    server.close();
    server.closeAllConnections();
    process.off('exit', close);
  };
  process.once('exit', close);
  let url,
    buffer = '',
    failed = false;
  child.on('error', () => {
    failed = true;
  });
  child.stderr.on('data', (chunk) => {
    buffer = (buffer + chunk.toString()).slice(-8192);
    const match = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|])/);
    if (match && !url) url = match[0] + path;
  });
  const ready = async () => {
    if (!url || failed || child.exitCode !== null) return false;
    try {
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000) });
      return r.ok && (await r.text()) === proof;
    } catch {
      return false;
    }
  };
  const end = Date.now() + 60000;
  while (!failed && child.exitCode === null && Date.now() < end) {
    if (await ready()) return { url, ready, close };
    await delay(800);
  }
  close();
  throw Error('Callback unreachable');
}
