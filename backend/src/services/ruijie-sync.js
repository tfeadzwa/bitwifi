import { one, transaction } from '../db/transaction.js';
import { CloudError, createRuijie } from './ruijie.js';
import { matchProfile } from './ruijie-policy.js';

// Count each outbound attempt, including authentication and errors, across CLI runs.
export function budget(db, maxAttempts = 60) {
  let attempts = 0;
  return async () => {
    if (++attempts > maxAttempts) throw new CloudError('Ruijie sync request limit reached');
    await transaction(db, async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(420019)');
      await c.query(
        "DELETE FROM ruijie_requests WHERE requested_at<clock_timestamp()-interval '24 hours'",
      );
      const { daily, recent } = await one(
        c,
        `SELECT count(*)::int daily,count(*) FILTER (WHERE requested_at>clock_timestamp()-interval '1 second')::int recent FROM ruijie_requests`,
      );
      if (daily >= 4500 || recent >= 40)
        throw new CloudError('Local Ruijie request budget exhausted');
      await c.query('INSERT INTO ruijie_requests DEFAULT VALUES');
    });
  };
}
export function liveIssuer(db, env) {
  const groupId = env.RUIJIE_GROUP_ID;
  if (!/^[1-9]\d*$/.test(groupId)) throw Error('Missing Ruijie project');
  const cloud = createRuijie({
    appid: env.RUIJIE_APP_ID,
    secret: env.RUIJIE_SECRET,
    issuanceGroup: groupId,
    charge: budget(db, Infinity),
  });
  return { live: true, groupId, createVoucher: (job) => cloud.createVoucher(job) };
}
export async function sync(db, cloud, id) {
  const profiles = await cloud.profiles(id);
  const inventory = await cloud.inventory(id, profiles);
  await db.query(
    `INSERT INTO ruijie_snapshot(group_id,profiles,inventory) VALUES($1,$2,$3)
 ON CONFLICT(singleton) DO UPDATE SET group_id=excluded.group_id,profiles=excluded.profiles,inventory=excluded.inventory,synced_at=now()`,
    [id, JSON.stringify(profiles), JSON.stringify(inventory)],
  );
  return { profiles, inventory };
}
export async function report(db) {
  const snapshot = await one(
    db,
    'SELECT group_id,synced_at,profiles,inventory FROM ruijie_snapshot',
  );
  if (!snapshot) return { syncedAt: null, packages: [] };
  const { rows } = await db.query(
    'SELECT id,duration_minutes,reyee_group,active FROM wifi_packages WHERE active ORDER BY duration_minutes',
  );
  return {
    syncedAt: snapshot.synced_at,
    groupId: snapshot.group_id,
    inventory: snapshot.inventory,
    profiles: snapshot.profiles,
    packages: rows.map((pkg) => {
      const { status, candidates, durationMatches } = matchProfile(pkg, snapshot.profiles);
      return {
        id: pkg.id,
        active: pkg.active,
        configured: pkg.reyee_group,
        status,
        durationMatches,
        candidates,
      };
    }),
  };
}
