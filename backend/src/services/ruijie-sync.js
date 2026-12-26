import { one, transaction } from '../db/transaction.js';
import { CloudError } from './ruijie.js';

// Count each outbound attempt, including authentication and errors, across CLI runs.
export function budget(db) {
  let attempts = 0;
  return async () => {
    if (++attempts > 60) throw new CloudError('Ruijie sync request limit reached');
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
    'SELECT id,duration_minutes,reyee_group,active FROM wifi_packages ORDER BY duration_minutes',
  );
  return {
    syncedAt: snapshot.synced_at,
    groupId: snapshot.group_id,
    inventory: snapshot.inventory,
    profiles: snapshot.profiles,
    packages: rows.map((pkg) => {
      const sameDuration = snapshot.profiles.filter(
        (p) => p.minutes === pkg.duration_minutes && p.durationMode === 0,
      );
      const candidates = sameDuration.filter((p) => p.quotaMB === 0);
      const matches = candidates.filter((p) => p.profileId === pkg.reyee_group);
      let status = 'UNMAPPED';
      if (!sameDuration.length) status = 'NO_DURATION_MATCH';
      else if (!candidates.length) status = 'QUOTA_MISMATCH';
      else if (pkg.reyee_group)
        status = matches.length === 1 ? 'DURATION_AND_QUOTA_MATCH' : 'REVIEW_MAPPING';
      else if (candidates.length > 1) status = 'AMBIGUOUS';
      return {
        id: pkg.id,
        active: pkg.active,
        configured: pkg.reyee_group,
        status,
        durationMatches: sameDuration.map((p) => ({
          name: p.name,
          quotaMB: p.quotaMB,
          devices: p.devices,
        })),
        candidates: candidates.map((p) => p.profileId),
      };
    }),
  };
}
