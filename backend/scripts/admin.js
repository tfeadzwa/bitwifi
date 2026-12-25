import { pool } from '../src/db/pool.js';
import { createAdmin } from '../src/services/admin.js';
try {
  await createAdmin(
    pool,
    process.argv[2] ?? 'admin',
    process.env.BITWIFI_ADMIN_PASSWORD,
    process.argv[3] ?? 'admin',
  );
  console.log('Local administrator created.');
} catch {
  console.error(
    'Creation failed. Check migrations, unique username, role and 14-128 character password.',
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
