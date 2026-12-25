import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parseEnv } from 'node:util';
import { resolve } from 'node:path';

const data = resolve('.local/pgdata');
const run = (name, args, env = {}) =>
  execFileSync(name, args, {
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
const control = (...args) => run('pg_ctl', ['-D', data, ...args]);
if (process.argv[2] === 'stop') {
  control('stop', '-m', 'fast');
  process.exit(0);
}
mkdirSync('.local', { recursive: true });
const fresh = !existsSync(resolve(data, 'PG_VERSION'));
if (fresh) {
  if (existsSync('.env'))
    throw Error('Existing .env preserved. Use db:migrate with your configured server.');
  const password = randomBytes(32).toString('hex');
  writeFileSync('.local/bootstrap', password + '\n', { flag: 'wx', mode: 0o600 });
  try {
    run('initdb', [
      '-D',
      data,
      '-U',
      'cluster_owner',
      '--encoding=UTF8',
      '--locale=C',
      '--auth=scram-sha-256',
      '--pwfile=.local/bootstrap',
    ]);
  } finally {
    unlinkSync('.local/bootstrap');
  }
  writeFileSync('.local/owner', password, { flag: 'wx', mode: 0o600 });
}
if (!existsSync(resolve(data, 'postmaster.pid'))) {
  control(
    '-l',
    resolve('.local/server.log'),
    '-o',
    '-h 127.0.0.1 -p 55432 -c timezone=UTC',
    '-w',
    'start',
  );
}
if (!existsSync('.env')) {
  const env = {
    PGHOST: '127.0.0.1',
    PGPORT: '55432',
    PGUSER: 'cluster_owner',
    PGPASSWORD: readFileSync('.local/owner', 'utf8'),
    PGDATABASE: 'postgres',
  };
  const appPassword = randomBytes(32).toString('hex');
  execFileSync('psql', ['-X', '-w', '-v', 'ON_ERROR_STOP=1'], {
    windowsHide: true,
    env: { ...process.env, ...env },
    input: `CREATE ROLE bitwifi LOGIN PASSWORD '${appPassword}';
 CREATE DATABASE bitwifi OWNER bitwifi;
 CREATE DATABASE bitwifi_test OWNER bitwifi;`,
  });
  const template = readFileSync('.env.example', 'utf8')
    .replace(/^PGHOST=.*$/m, 'PGHOST=127.0.0.1')
    .replace(/^PGPORT=.*$/m, 'PGPORT=55432')
    .replace(/^PGUSER=.*$/m, 'PGUSER=bitwifi')
    .replace(/^PGPASSWORD=.*$/m, 'PGPASSWORD=' + appPassword);
  writeFileSync('.env', template, { flag: 'wx', mode: 0o600 });
}
const local = parseEnv(readFileSync('.env', 'utf8'));
run('psql', ['-X', '-w', '-c', 'select current_database(),current_user,inet_server_port()'], local);
