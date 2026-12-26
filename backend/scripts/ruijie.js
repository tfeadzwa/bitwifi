import { pool } from '../src/db/pool.js';
import { createRuijie, CloudError } from '../src/services/ruijie.js';
import { budget, sync, report } from '../src/services/ruijie-sync.js';

try {
  const { RUIJIE_APP_ID: appid, RUIJIE_SECRET: secret, RUIJIE_GROUP_ID: group } = process.env;
  const cloud = createRuijie({ appid, secret, charge: budget(pool) });
  const projects = await cloud.projects();
  if (!group) {
    console.table(projects);
    console.log('Set RUIJIE_GROUP_ID in .env.ruijie to select the BIT-WiFi project.');
  } else {
    const project = projects.find((p) => String(p.id) === group);
    if (!project) throw new CloudError('Configured group not found in account');
    const { profiles, inventory } = await sync(pool, cloud, project.id);
    console.table(
      profiles.map(({ name, minutes, durationMode, quotaMB, devices }) => ({
        name,
        minutes,
        durationMode,
        quotaMB,
        devices,
      })),
    );
    const { byProfile, ...totals } = inventory;
    console.log('Voucher counts', totals, 'Profiles', byProfile.length);
    console.table(
      (await report(pool)).packages.map((p) => ({
        plan: p.id,
        profiles: p.durationMatches.map((m) => m.name).join(', '),
        status: p.status,
      })),
    );
  }
} catch (error) {
  console.error(
    error instanceof CloudError
      ? error.message
      : 'Local sync failed. Check migrations and database access.',
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
