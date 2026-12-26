import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { ecocashLimits, PesepayLive, productionSettings } from '../src/services/pesepay.js';
import { classifyVerification, verifiedLivePayment } from '../src/services/verification.js';
import { createRuijie } from '../src/services/ruijie.js';
import { matchProfile } from '../src/services/ruijie-policy.js';

const origin = 'https://bitwifi.co.zw';
const prefix = '/pilot/api/';
const offers = [
  { id: '30-minutes', time: '30 minutes', minutes: 30, cents: 25 },
  { id: '1-day', time: '1 day', minutes: 1440, cents: 50 },
  { id: '2-days', time: '2 days', minutes: 2880, cents: 100 },
  { id: '1-week', time: '1 week', minutes: 10080, cents: 300 },
  { id: '2-weeks', time: '2 weeks', minutes: 20160, cents: 500 },
  { id: '3-weeks', time: '3 weeks', minutes: 30240, cents: 700 },
];
function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
  });
}
function authorized(header, key) {
  if (!header || !key) return false;
  const a = Buffer.from(header),
    b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}
function summary(order) {
  const { id, state, code } = order;
  return { id, state, ...(state === 'ISSUED' ? { code } : {}) };
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const action = url.pathname.slice(prefix.length);
      if (
        url.origin !== origin ||
        !url.pathname.startsWith(prefix) ||
        !['status', 'purchase', 'callback', 'recover'].includes(action) ||
        request.method !== 'POST'
      )
        return json({}, 404);
      const auth = request.headers.get('authorization');
      if (action === 'callback') {
        if (!authorized(auth, env.PESEPAY_INTEGRATION_KEY)) return json({}, 401);
      } else if (
        request.headers.get('origin') !== origin ||
        !(env.PILOT_ACCESS?.length >= 24) ||
        !authorized(auth, 'Bearer ' + env.PILOT_ACCESS)
      )
        return json({}, 401);
      if (
        !request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
        +(request.headers.get('content-length') ?? Infinity) > 16384
      )
        return json({}, 400);
      // A single, stable storage identity across redeployments and concurrent browsers.
      const actor = env.CHECKOUT.get(env.CHECKOUT.idFromName('single-purchase-v1'));
      return await actor.fetch(request);
    } catch {
      return json({}, 503);
    }
  },
};

export class PilotCheckout {
  constructor(ctx, env) {
    this.store = ctx.storage;
    this.env = env;
    // Workerd requires the global fetch receiver even when an adapter calls it as a method.
    this.keys = { ...productionSettings(env), fetcher: (url, init) => fetch(url, init) };
    this.cloud = createRuijie({
      appid: env.RUIJIE_APP_ID,
      secret: env.RUIJIE_SECRET,
      issuanceGroup: env.RUIJIE_GROUP_ID,
      charge: async () => {},
    });
  }
  async available() {
    if (!(Date.now() < Date.parse(this.env.PILOT_EXPIRES))) return [];
    const [limits, profiles] = await Promise.all([
      ecocashLimits(),
      this.cloud.profiles(this.env.RUIJIE_GROUP_ID),
    ]);
    return offers.flatMap((plan) => {
      const { profile } = matchProfile({ duration_minutes: plan.minutes }, profiles);
      return profile && plan.cents >= limits.min && plan.cents <= limits.max
        ? [{ plan, profile, limits }]
        : [];
    });
  }
  async fetch(request) {
    const action = new URL(request.url).pathname.slice(prefix.length);
    const order = await this.store.get('order');
    if (action === 'callback') {
      // A notification does not prove settlement. The durable alarm always checks PesePay.
      if (
        order?.state === 'PENDING' &&
        (await request.json())?.referenceNumber === order.provider_reference &&
        (await this.store.getAlarm()) === null
      )
        await this.store.setAlarm(Date.now() + 1000);
      return json({}, 202);
    }
    if (action === 'recover') {
      const { id } = await request.json();
      const accepted = await this.store.transaction(async (tx) => {
        const current = await tx.get('order');
        if (
          !current ||
          current.id !== id ||
          current.state !== 'REVIEW' ||
          current.paidAt ||
          current.claimedUntil ||
          current.code ||
          current.voucherId ||
          current.recheckedAt ||
          !current.provider_reference ||
          current.packageId !== '30-minutes' ||
          current.amount_cents !== 25 ||
          current.minutes !== 30 ||
          current.currency !== 'USD'
        )
          return false;
        await tx.put('order', { ...current, state: 'PENDING', recheckedAt: Date.now() });
        await tx.setAlarm(Date.now() + 500);
        return true;
      });
      return json({ accepted }, accepted ? 202 : 409);
    }
    if (order) return json(summary(order));
    if (action === 'status')
      return json({ state: 'READY', plans: (await this.available()).map((p) => p.plan) });
    if (action !== 'purchase') return json({}, 404);
    const { id, cents, phone } = await request.json();
    if (
      typeof phone !== 'string' ||
      !/^07[789]\d{7}$/.test(phone) ||
      ['0777777777', '0770000000'].includes(phone)
    )
      return json({}, 400);
    const selected = (await this.available()).find(
      (s) => s.plan.id === id && s.plan.cents === cents,
    );
    if (!selected) return json({}, 409);
    const { plan, profile, limits } = selected;
    const payment = new PesepayLive({
      ...this.keys,
      limits,
      resultUrl: origin + prefix + 'callback',
      approval: { phone, cents },
    });
    const fresh = {
      id: crypto.randomUUID(),
      state: 'SUBMITTING',
      created: Date.now(),
      amount_cents: cents,
      currency: 'USD',
      packageId: plan.id,
      minutes: plan.minutes,
      group_id: this.env.RUIJIE_GROUP_ID,
      profile_id: profile.profileId,
      user_group_id: profile.id,
    };
    // Recheck after network I/O. Claim before POST and never repeat an uncertain submission.
    const existing = await this.store.transaction(async (tx) => {
      const other = await tx.get('order');
      if (other) return other;
      await tx.put('order', fresh);
      await tx.setAlarm(Date.now() + 120000);
      return null;
    });
    if (existing) return json(summary(existing));
    try {
      const result = await payment.makeEcocashPayment({
        id: fresh.id,
        customerPhone: phone,
        priceCents: cents,
        currency: 'USD',
      });
      if (typeof result?.referenceNumber !== 'string' || !result.referenceNumber.trim())
        throw Error();
      fresh.provider_reference = result.referenceNumber;
      fresh.state = 'PENDING';
    } catch {
      fresh.state = 'REVIEW';
    }
    await this.store.put('order', fresh);
    if (fresh.state === 'PENDING') await this.store.setAlarm(Date.now() + 3000);
    return json(summary(fresh));
  }
  async alarm() {
    const order = await this.store.get('order');
    if (!order) return;
    if (['SUBMITTING', 'ISSUING'].includes(order.state)) {
      // A stopped process may already have crossed the network.
      if (Date.now() < order.claimedUntil) return this.store.setAlarm(order.claimedUntil);
      return this.store.put('order', { ...order, state: 'REVIEW' });
    }
    if (order.state !== 'PENDING') return;
    const payment = new PesepayLive(this.keys);
    let result;
    try {
      result = await payment.checkPayment(order.provider_reference);
    } catch {
      /* retry reads only */
    }
    const status = result ? classifyVerification(order, result) : 'AWAITING_VERIFICATION';
    if (status === 'AWAITING_VERIFICATION' || result?.transactionStatus === 'TIME_OUT') {
      const elapsed = Date.now() - order.created;
      if (elapsed >= 24 * 3600000) return this.store.put('order', { ...order, state: 'REVIEW' });
      return this.store.setAlarm(Date.now() + (elapsed < 300000 ? 8000 : 300000));
    }
    if (status !== 'PAID' || !verifiedLivePayment(order, result, origin + prefix + 'callback')) {
      return this.store.put('order', {
        ...order,
        state: status === 'FAILED' ? 'FAILED' : 'REVIEW',
        reviewStage: 'verification',
      });
    }
    order.paidAt = Date.now();
    order.state = 'ISSUING';
    order.claimedUntil = Date.now() + 120000;
    await this.store.setAlarm(order.claimedUntil);
    await this.store.put('order', order);
    try {
      const voucher = await this.cloud.createVoucher({
        ...order,
        mode: 'live',
        state: 'SENDING',
        order_id: order.id,
      });
      order.state = 'ISSUED';
      order.code = voucher.code;
      order.voucherId = voucher.uuid;
    } catch (error) {
      order.state = 'REVIEW';
      order.reviewStage = 'issuance';
      order.issuanceError =
        /^(Ruijie rejected request \(code \d+\)|Ruijie HTTP \d+|Unconfirmed Ruijie voucher|Ruijie policy changed|Profile check unavailable)$/.test(
          error.message,
        )
          ? error.message
          : 'Unconfirmed response';
    }
    await this.store.put('order', order);
  }
}
