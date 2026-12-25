import pg from 'pg';
const { Pool } = pg;
export const pool = new Pool({
  // pg reads PGHOST, PGPORT, PGDATABASE, PGUSER and PGPASSWORD from .env.
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  max: 10,
});
pool.on('error', () => console.error('An idle database connection failed.'));
