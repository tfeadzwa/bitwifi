import pg from 'pg';
const { PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD } = process.env;
if (
  !['localhost', '127.0.0.1', '::1'].includes(PGHOST) ||
  !Number.isInteger(+PGPORT) ||
  +PGPORT < 1 ||
  +PGPORT > 65535 ||
  !PGUSER ||
  !PGPASSWORD ||
  !PGDATABASE
) {
  throw Error('Configure local PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD in .env');
}
if (process.env.NODE_ENV === 'test' && PGDATABASE !== 'bitwifi_test')
  throw Error('Tests require bitwifi_test');
export const pool = new pg.Pool({
  host: PGHOST,
  port: +PGPORT,
  database: PGDATABASE,
  user: PGUSER,
  password: PGPASSWORD,
  connectionTimeoutMillis: 3000,
  idleTimeoutMillis: 30000,
  statement_timeout: 10000,
  max: 10,
});
pool.on('error', () => console.error('An idle database connection failed.'));
