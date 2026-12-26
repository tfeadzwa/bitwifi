import { matchProfile } from './ruijie-policy.js';
// Ruijie Cloud API Reference Manual 2.0.3 sections 2.1, 2.2, 2.3 and 2.13.
// The login query value is a public protocol constant from section 2.1.1.
const login = 'oauth20/client/access_token?token=d63dss0a81e4415a889ac5b78fsc904a';
const base = 'https://cloud-eu.ruijienetworks.com/service/api/';

export class CloudError extends Error {}
export class NotSubmitted extends CloudError {}
function valid(condition, message = 'Unexpected Ruijie response') {
  if (!condition) throw new CloudError(message);
}
function number(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function groupId(value) {
  const id = number(value);
  valid(id > 0, 'Invalid Ruijie project ID');
  return id;
}
function check(data) {
  valid(data && typeof data === 'object' && number(data.code) !== null);
  if (Number(data.code) !== 0 || data.success === false)
    throw new CloudError('Ruijie rejected request (code ' + number(data.code) + ')');
}

export function createRuijie({
  appid,
  secret,
  charge,
  fetcher = fetch,
  now = Date.now,
  issuanceGroup,
}) {
  valid(appid && secret && typeof charge === 'function', 'Missing Ruijie backend configuration');
  let current,
    expires = 0,
    authenticating;
  async function send(path, params, body) {
    const url = new URL(path, base);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    try {
      await charge();
    } catch {
      throw new NotSubmitted('Request budget unavailable');
    }
    try {
      const response = await fetcher(url, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      valid(response.status === 200, 'Ruijie HTTP ' + response.status);
      return await response.json();
    } catch (e) {
      if (e instanceof CloudError) throw e;
      throw new CloudError('Ruijie unreachable or invalid JSON');
    }
  }
  async function token() {
    if (current && now() < expires) return current;
    if (!authenticating)
      authenticating = send(login, {}, { appid, secret })
        .then((data) => {
          check(data);
          valid(typeof data.accessToken === 'string' && data.accessToken.length > 0);
          current = data.accessToken;
          expires = now() + 25 * 60000;
          return current;
        })
        .finally(() => {
          authenticating = null;
        });
    return authenticating;
  }
  async function read(path, params = {}) {
    const access = await token();
    let response = await send(path, { ...params, access_token: access });
    if (number(response?.code) === 4) {
      if (current === access) current = null;
      response = await send(path, { ...params, access_token: await token() });
    }
    check(response);
    return response;
  }
  return {
    async projects() {
      const { groups } = await read('group/single/tree', { depth: 'BUILDING' });
      const projects = [];
      function visit(group) {
        valid(group && typeof group === 'object');
        if (group.type === 'BUILDING') {
          valid(typeof group.name === 'string');
          projects.push({ id: groupId(group.groupId), name: group.name });
        }
        if (group.subGroups != null) {
          valid(Array.isArray(group.subGroups));
          group.subGroups.forEach(visit);
        }
      }
      (Array.isArray(groups) ? groups : [groups]).forEach(visit);
      return projects;
    },
    async profiles(id) {
      const { data } = await read('open/auth/profile/list/' + groupId(id));
      valid(Array.isArray(data), 'Unexpected profile list');
      return data.map((p) => {
        const name = p.userGroupName || p.name;
        valid(
          typeof name === 'string' &&
            typeof p.authProfileId === 'string' &&
            p.authProfileId.length > 0,
          'Invalid user group',
        );
        return {
          id: groupId(p.id),
          profileId: p.authProfileId,
          name,
          minutes: number(p.timePeriod),
          durationMode: number(p.durationCtrlType),
          quotaMB: number(p.quota),
          devices: number(p.limitClients ?? p.noOfDevice),
          ssid: number(p.isBindSsid) === 1 ? p.bindSsid : null,
        };
      });
    },
    // Section 2.3.1. Never use read() for a creation request. Even a failed
    // response may mean a voucher exists, so replaying a POST is unsafe.
    async createVoucher(job) {
      valid(
        issuanceGroup &&
          job.mode === 'live' &&
          job.state === 'SENDING' &&
          groupId(job.group_id) === groupId(issuanceGroup),
        'Live issuance disabled or wrong project',
      );
      const id = groupId(issuanceGroup);
      let access, profiles;
      try {
        profiles = await this.profiles(id);
        access = await token();
      } catch {
        throw new NotSubmitted('Profile check unavailable');
      }
      const { profile } = matchProfile(
        { duration_minutes: job.minutes, reyee_group: job.profile_id },
        profiles,
      );
      valid(profile && profile.id === groupId(job.user_group_id), 'Ruijie policy changed');
      const response = await send(
        'open/auth/voucher/create/' + id,
        { access_token: access },
        {
          quantity: 1,
          profile: profile.profileId,
          userGroupId: profile.id,
          comment: job.order_id,
        },
      );
      check(response);
      const data = response.voucherData;
      check(data);
      valid(number(data.count) === 1 && Array.isArray(data.list) && data.list.length === 1);
      const voucher = data.list[0];
      const code = voucher?.codeNo ?? voucher?.voucherCode;
      valid(
        typeof voucher?.uuid === 'string' &&
          voucher.uuid.trim() &&
          voucher.profileId === profile.profileId &&
          number(voucher.status) === 1 &&
          (!voucher.comment || voucher.comment === job.order_id) &&
          typeof code === 'string' &&
          /^[A-Za-z0-9_-]{1,48}$/.test(code) &&
          !code.startsWith('TEST-'),
        'Unconfirmed Ruijie voucher',
      );
      return { uuid: voucher.uuid, code };
    },
    async inventory(id, profiles) {
      const summary = {
        total: 0,
        unused: 0,
        inUse: 0,
        expired: 0,
        unknown: 0,
        unmatched: 0,
        byProfile: [],
      };
      const seen = new Set();
      const counts = profiles.map(({ profileId }) => ({
        profileId,
        unused: 0,
        inUse: 0,
        expired: 0,
        unknown: 0,
      }));
      let start = 0;
      do {
        const { voucherData } = await read('open/auth/voucher/getList/' + groupId(id), {
          start,
          pageSize: 200,
        });
        check(voucherData);
        const { list, count } = voucherData;
        valid(
          number(count) !== null && Array.isArray(list) && list.length <= 200,
          'Invalid voucher list',
        );
        if (!start) summary.total = Number(count);
        valid(summary.total <= 10000, 'Inventory exceeds 10,000 voucher sync limit');
        valid(
          summary.total === Number(count) &&
            start + list.length <= summary.total &&
            (list.length || !summary.total),
          'Inventory changed during sync',
        );
        for (const v of list) {
          valid(
            typeof v.uuid === 'string' && v.uuid && !seen.has(v.uuid),
            'Duplicate or missing voucher ID',
          );
          seen.add(v.uuid);
          const state = { 1: 'unused', 2: 'inUse', 3: 'expired' }[number(v.status)] ?? 'unknown';
          summary[state]++;
          const profile = profiles.filter((p) =>
            v.profileId ? p.profileId === v.profileId : p.name === v.packageName,
          );
          if (profile.length === 1) counts[profiles.indexOf(profile[0])][state]++;
          else summary.unmatched++;
        }
        start += list.length;
      } while (start < summary.total);
      summary.byProfile = counts;
      return summary;
    },
  };
}
