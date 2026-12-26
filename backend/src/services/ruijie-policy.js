// BIT-WiFi standard passes are single-device, total-duration profiles.
// The operator sets quotas in Ruijie. They do not determine package eligibility.
export function matchProfile(pkg, profiles) {
  const sameDuration = profiles.filter(
    (p) => p.minutes === pkg.duration_minutes && p.durationMode === 0,
  );
  const candidates = sameDuration.filter(
    (p) => p.devices === 1 && (!p.ssid || p.ssid === 'BIT-WiFi'),
  );
  const selected = pkg.reyee_group
    ? candidates.filter((p) => p.profileId === pkg.reyee_group)
    : candidates;
  let status = 'MATCHED';
  if (!sameDuration.length) status = 'NO_DURATION_MATCH';
  else if (!candidates.length) status = 'DEVICE_OR_SSID_MISMATCH';
  else if (!selected.length) status = 'REVIEW_MAPPING';
  else if (selected.length !== 1) status = 'AMBIGUOUS';
  return {
    status,
    profile: status === 'MATCHED' ? selected[0] : null,
    candidates: candidates.map((p) => p.profileId),
    durationMatches: sameDuration.map(({ name, quotaMB, devices }) => ({ name, quotaMB, devices })),
  };
}
