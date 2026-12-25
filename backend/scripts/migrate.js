import { readdir, readFile } from 'node:fs/promises';
import { pool } from '../src/db/pool.js';

const dir = new URL('../database/migrations/', import.meta.url);
let client;
try {
  client = await pool.connect();
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(420018)');
  await client.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const applied = new Set(
    (await client.query('SELECT name FROM schema_migrations')).rows.map((row) => row.name),
  );
  for (const name of (await readdir(dir)).filter((name) => /^\d+.*\.sql$/.test(name)).sort()) {
    if (applied.has(name)) continue;
    await client.query(await readFile(new URL(name, dir), 'utf8'));
    await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
    console.log('Applied:', name);
  }
  await client.query('COMMIT');
  console.log('Database migrations complete.');
} catch (error) {
  if (client) await client.query('ROLLBACK').catch(() => {});
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  client?.release();
  await pool.end();
}
