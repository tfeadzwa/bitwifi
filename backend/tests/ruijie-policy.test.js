import test from 'node:test';
import assert from 'node:assert/strict';
import { matchProfile } from '../src/services/ruijie-policy.js';
import { loadConfig } from '../src/config/env.js';
import { createCheckout, MockPayments } from '../src/services/checkout.js';
import { createRuijie } from '../src/services/ruijie.js';

test('single-device policy ignores quota and rejects family, ambiguous, wrong SSID and daily profiles', () => {
  const pkg = { duration_minutes: 43200 };
  const standard = { profileId: 'a', minutes: 43200, durationMode: 0, devices: 1, quotaMB: 500 };
  const more = { ...standard, profileId: 'b', quotaMB: 0 };
  for (const p of [standard, more]) assert.equal(matchProfile(pkg, [p]).status, 'MATCHED');
  for (const changes of [{ devices: 6 }, { ssid: 'other' }, { minutes: 0 }, { durationMode: 1 }]) {
    assert.equal(matchProfile(pkg, [{ ...standard, ...changes }]).profile, null);
  }
  assert.equal(matchProfile(pkg, [standard, more]).status, 'AMBIGUOUS');
  assert.equal(matchProfile({ ...pkg, reyee_group: 'b' }, [standard, more]).profile, more);
  assert.equal(matchProfile({ ...pkg, reyee_group: 'missing' }, [standard]).profile, null);
});
test('local and sandbox modes cannot enable live Ruijie writes', async () => {
  assert.throws(() => loadConfig({ VOUCHER_MODE: 'ruijie' }));
  assert.throws(() => createCheckout(null, new MockPayments(), { voucherMode: 'ruijie' }));
  const config = loadConfig({ VOUCHER_MODE: 'ruijie-simulated' });
  assert.equal(createCheckout(null, new MockPayments(), config).issuer.live, false);
  let attempts = 0;
  const cloud = createRuijie({
    appid: 'test',
    secret: 'fixture',
    charge: async () => attempts++,
    fetcher: async () => {
      throw Error('unexpected');
    },
  });
  await assert.rejects(cloud.createVoucher({ mode: 'live', state: 'SENDING', group_id: 42 }));
  assert.equal(attempts, 0);
});
