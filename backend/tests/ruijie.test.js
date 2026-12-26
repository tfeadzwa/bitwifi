import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuijie } from '../src/services/ruijie.js';
import { inspectVoucher } from '../edge/recovery.js';

test('recovery validates ownership, status, disablement, usage and absolute expiry', () => {
  const order = { voucher_id: 'one', profile_id: 'p', phone: '0781234567', code: 'CODE1' };
  const valid = {
    uuid: 'one',
    voucherCode: 'CODE1',
    profileId: 'p',
    phone: '+263781234567',
    status: '1',
    disableStatus: 0,
  };
  const check = (fields) => inspectVoucher(order, { ...valid, ...fields }, 1000).state;
  assert.equal(check({}), 'USABLE');
  assert.equal(check({ phone: '', status: 2, expiryTime: '1001' }), 'USABLE');
  for (const fields of [
    { phone: '0781234568' },
    { phone: 'invalid' },
    { uuid: 'other' },
    { voucherCode: 'other' },
    { profileId: 'other' },
  ])
    assert.equal(check(fields), 'MISMATCH');
  assert.equal(check({ disableStatus: 1 }), 'DISABLED');
  assert.equal(check({ status: '3' }), 'EXPIRED');
  assert.equal(check({ status: 2, expiryTime: 1000 }), 'EXPIRED');
  assert.equal(check({ status: 2, usedTime: 30, timePeriod: 30 }), 'EXPIRED');
  assert.equal(check({ expiryTime: 'not a timestamp' }), 'UNKNOWN');
  assert.equal(check({ status: 4 }), 'UNKNOWN');
});

function setup(...bodies) {
  const calls = [];
  let charged = 0;
  const cloud = createRuijie({
    appid: 'test',
    secret: 'test-only',
    charge: async () => charged++,
    fetcher: async (url, options) => {
      calls.push({ url, options });
      const body = bodies.shift();
      if (body instanceof Error) throw body;
      return Response.json(body);
    },
  });
  return { calls, cloud, charged: () => charged };
}
const auth = { code: 0, accessToken: 'token-a' };
test('access points use offsets and omit hardware identifiers and offline counts', async () => {
  const ap = {
    serialNumber: 'PRIVATE',
    groupId: 42,
    onlineStatus: 'ON',
    staNums: '4',
    staActiveNums: 2,
    productClass: 'RAP',
    mac: 'PRIVATE',
    localIp: 'PRIVATE',
  };
  const devices = (row) => ({ code: 0, totalCount: 2, deviceList: [row] });
  const { cloud, calls } = setup(
    auth,
    devices(ap),
    devices({ ...ap, serialNumber: 'other', onlineStatus: 'OFF' }),
  );
  const rows = await cloud.accessPoints(42);
  assert.equal(calls[1].url.pathname, '/service/api/maint/devices');
  assert.equal(calls[1].url.searchParams.get('common_type'), 'AP');
  assert.equal(calls[2].url.searchParams.get('page'), '1');
  assert.deepEqual(
    rows.map((d) => [d.status, d.connected, d.active]),
    [
      ['Online', 4, 2],
      ['Offline', null, null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
  await assert.rejects(
    setup(auth, devices(ap), devices(ap)).cloud.accessPoints(42),
    /Invalid access point/,
  );
  await assert.rejects(
    setup(auth, devices({ ...ap, groupId: 43 })).cloud.accessPoints(42),
    /Invalid access point/,
  );
});
const tree = {
  code: 0,
  groups: {
    subGroups: [{ type: 'LOCATION', subGroups: [{ name: 'Test', groupId: 42, type: 'BUILDING' }] }],
  },
};
test('fixed EU origin, documented login, project selection and single token refresh', async () => {
  const { calls, cloud, charged } = setup(
    auth,
    tree,
    { code: 4 },
    { code: 0, accessToken: 'token-b' },
    {
      code: 0,
      count: 1,
      data: [
        {
          id: 12,
          authProfileId: '9999999999999999999999999',
          name: 'Week',
          durationCtrlType: 0,
          timePeriod: 10080,
          quota: 0,
          limitClients: 1,
        },
      ],
    },
  );
  assert.deepEqual(await cloud.projects(), [{ id: 42, name: 'Test' }]);
  const [profile] = await cloud.profiles(42);
  assert.equal(profile.profileId, '9999999999999999999999999');
  assert.equal(profile.minutes, 10080);
  assert.equal(profile.quotaMB, 0);
  assert.equal(charged(), 5);
  assert.equal(calls[0].url.pathname, '/service/api/oauth20/client/access_token');
  assert.deepEqual(JSON.parse(calls[0].options.body), { appid: 'test', secret: 'test-only' });
  assert.equal(calls[1].url.searchParams.get('depth'), 'BUILDING');
  assert.equal(calls[2].url.searchParams.get('access_token'), 'token-a');
  assert.equal(calls[4].url.searchParams.get('access_token'), 'token-b');
  assert.equal(calls[4].url.pathname, '/service/api/open/auth/profile/list/42');
  for (const { url, options } of calls) {
    assert.equal(url.origin, 'https://cloud-eu.ruijienetworks.com');
    assert.equal(options.redirect, 'error');
    assert.equal(options.method, url.pathname.endsWith('/access_token') ? 'POST' : 'GET');
    assert.ok(!url.href.includes('test-only'));
  }
});
const profilePage = (data, count = 11) => ({ code: 0, count, data });
const firstTen = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1,
  authProfileId: 'profile-' + i,
  name: 'Other ' + i,
  timePeriod: 120,
  noOfDevice: 1,
  durationCtrlType: 0,
}));
const hourly = { ...firstTen[0], id: 11, authProfileId: 'hour', name: '1Hour', timePeriod: 60 };
test('profile lookup finds 1Hour when Reyee returns only ten of eleven groups', async () => {
  const { cloud, calls } = setup(auth, profilePage(firstTen), profilePage([hourly], '11'));
  const profiles = await cloud.profiles(42);
  assert.equal(profiles.length, 11);
  assert.equal(profiles[10].minutes, 60);
  assert.equal(profiles[10].devices, 1);
  assert.deepEqual(
    calls.slice(1).map(({ url }) => url.searchParams.get('pageIndex')),
    ['1', '2'],
  );
  assert.equal(calls[1].url.searchParams.get('pageSize'), '50');
});
test('profile lookup rejects missing, repeated or inconsistent pages', async () => {
  for (const last of [
    profilePage([]),
    profilePage([firstTen[0]]),
    profilePage([hourly], 12),
    { code: 0, data: [hourly] },
    profilePage([hourly, hourly]),
  ]) {
    const { cloud } = setup(auth, profilePage(firstTen), last);
    await assert.rejects(cloud.profiles(42), /profile/i);
  }
  assert.deepEqual(await setup(auth, profilePage([], 0)).cloud.profiles(42), []);
});
const page = (list, count = 4) => ({ code: 0, voucherData: { code: 0, count, list } });
test('paginated status summaries exclude codes, personal data and ambiguous profile names', async () => {
  const { cloud, calls } = setup(
    auth,
    page([
      { uuid: 'a', voucherCode: 'PRIVATE', nameRef: 'PRIVATE', status: '1', profileId: 'a' },
      { uuid: 'b', codeNo: 'PRIVATE', status: 2, packageName: 'Day' },
    ]),
    page([
      { uuid: 'c', status: '3', packageName: 'Week' },
      { uuid: 'd', status: 'new' },
    ]),
  );
  const result = await cloud.inventory(42, [
    { profileId: 'a', name: 'Day' },
    { profileId: 'b', name: 'Day' },
    { profileId: 'c', name: 'Week' },
  ]);
  assert.equal(result.total, 4);
  assert.deepEqual(
    [result.unused, result.inUse, result.expired, result.unknown, result.unmatched],
    [1, 1, 1, 1, 2],
  );
  assert.equal(result.byProfile[0].unused, 1);
  assert.equal(result.byProfile[2].expired, 1);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|voucherCode|codeNo|nameRef|uuid/);
  assert.equal(calls[2].url.searchParams.get('start'), '2');
  assert.equal(calls[2].url.searchParams.get('pageSize'), '200');
});
test('incomplete or duplicate inventory fails closed, network errors are redacted', async () => {
  for (const bad of [
    page([]),
    page([{ uuid: 'a' }, { uuid: 'a' }]),
    { code: 0, voucherData: { code: 1, msg: 'PRIVATE' } },
    new Error('PRIVATE'),
  ]) {
    const { cloud } = setup(auth, bad);
    await assert.rejects(cloud.inventory(42, []), (e) => !e.message.includes('PRIVATE'));
  }
  const { cloud, calls } = setup(auth, { code: 4 }, auth, { code: 4 });
  await assert.rejects(cloud.projects(), /code 4/);
  await assert.rejects(cloud.profiles('../secret'), /Invalid/);
  assert.equal(calls.length, 4);
});
test('concurrent reads share one login', async () => {
  const { cloud, calls } = setup(auth, tree, tree);
  await Promise.all([cloud.projects(), cloud.projects()]);
  assert.equal(calls.filter((c) => c.options.method === 'POST').length, 1);
});
