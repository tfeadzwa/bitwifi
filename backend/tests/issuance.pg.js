import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { one } from '../src/db/transaction.js';
import { Checkout, MockPayments, summary } from '../src/services/checkout.js';
import { sync } from '../src/services/ruijie-sync.js';
import { createRuijie } from '../src/services/ruijie.js';
import { sweep } from '../src/jobs/worker.js';

export async function issuanceChecks(t, db) {
  // The entire exchange, including the production-shaped flow, uses injected doubles.
  const profile = {
    id: 25,
    authProfileId: '9999999999999999999999999',
    name: '2Days',
    durationCtrlType: 0,
    timePeriod: 2880,
    quota: 512000,
    limitClients: 1,
  };
  let payments = 0,
    scenario = 'SUCCESS',
    creation = 'ok',
    profileDown = false;
  const posts = [];
  const fakeTransport = async (url, options) => {
    if (url.pathname.endsWith('/access_token'))
      return Response.json({ code: 0, accessToken: 'test' });
    if (url.pathname.endsWith('/profile/list/42')) {
      if (profileDown) throw Error('offline');
      return Response.json({ code: 0, count: 1, data: [profile] });
    }
    if (url.pathname !== '/service/api/open/auth/voucher/create/42' || options.method !== 'POST')
      throw Error('Unexpected request');
    const body = JSON.parse(options.body);
    posts.push(body);
    if (creation === 'timeout') throw Error('unknown');
    const item = {
      uuid: 'fixture-' + posts.length,
      codeNo: 'SAMPLE' + posts.length,
      profileId: body.profile,
      status: '1',
      comment: body.comment,
    };
    if (creation === 'wrong-profile') item.profileId = 'wrong';
    if (creation === 'duplicate') item.codeNo = 'SAMPLE1';
    return Response.json({ code: 0, voucherData: { code: 0, count: 1, list: [item] } });
  };
  const cloud = createRuijie({
    appid: 'test',
    secret: 'local-stub',
    issuanceGroup: 42,
    fetcher: fakeTransport,
    charge: async () => {},
  });
  await sync(
    db,
    { profiles: (id) => cloud.profiles(id), inventory: async () => ({ total: 0 }) },
    42,
  );
  const issuer = { live: true, groupId: 42, createVoucher: (job) => cloud.createVoucher(job) };
  const provider = {
    environment: 'live',
    async makeEcocashPayment({ id }) {
      payments++;
      return { referenceNumber: 'ref-' + id, transactionStatus: 'SUCCESS' };
    },
    async checkPayment(referenceNumber) {
      const result = {
        referenceNumber,
        merchantReference: referenceNumber.slice(4),
        transactionStatus: 'SUCCESS',
        amountDetails: { amount: 1, currencyCode: 'USD' },
      };
      if (scenario === 'wrong-amount') result.amountDetails.amount = 2;
      if (scenario === 'no-merchant') delete result.merchantReference;
      if (scenario === 'FAILED') result.transactionStatus = 'FAILED';
      return result;
    },
  };
  const checkout = new Checkout(db, provider, 'live', issuer);
  const buy = async (packageId = '2-days') => {
    const token = randomBytes(32).toString('hex'),
      key = randomUUID();
    const body = { packageId, customerPhone: '07800000' + String(payments).padStart(2, '0') };
    const create = () => checkout.create(body, key, token);
    const { row } = await create();
    return { id: row.id, create, read: () => checkout.read(row.id, token) };
  };
  const verify = async (id) => {
    await db.query('UPDATE orders SET next_check=now() WHERE id=$1', [id]);
    assert.equal(await checkout.reconcile(randomUUID()), false);
    assert.equal(await checkout.reconcile(id), true);
  };
  await t.test('a changed quote blocks submission before any charge', async () => {
    await assert.rejects(
      checkout.create(
        { packageId: '2-days', customerPhone: '0780000019' },
        randomUUID(),
        randomBytes(32).toString('hex'),
        { id: '2-days', cents: 99, currency: 'USD', minutes: 2880 },
      ),
      (error) => error.status === 409,
    );
    assert.equal(payments, 0);
  });
  await t.test('missing profile blocks charges, mixed environments rejected', async () => {
    await assert.rejects(buy('5-days'), (e) => e.status === 404);
    await assert.rejects(buy('3-weeks'), (e) => e.code === 'RUIJIE_PROFILE_UNAVAILABLE');
    assert.equal(payments, 0);
    assert.throws(() => new Checkout(db, new MockPayments(), 'live', issuer));
    for (const mode of ['mock', 'sandbox'])
      assert.throws(() => new Checkout(db, provider, mode, issuer));
  });
  await t.test(
    'one verified payment produces one correctly scoped POST, assignment and purchase SMS',
    async () => {
      const order = await buy();
      assert.equal(await checkout.fulfill(), false);
      await checkout.signal('ref-' + order.id);
      assert.equal(posts.length, 0);
      await verify(order.id);
      const paid = await order.read();
      assert.equal(paid.state, 'PAID');
      assert.equal(paid.voucher_status, 'QUEUED');
      assert.equal(paid.sms_status, null);
      assert.equal(summary((await order.create()).row).voucherStatus, 'QUEUED');
      await assert.rejects(checkout.voucher(paid));
      assert.equal(await checkout.fulfill(randomUUID()), false);
      const claims = await Promise.all([checkout.fulfill(order.id), checkout.fulfill(order.id)]);
      assert.deepEqual(claims.sort(), [false, true]);
      assert.deepEqual(posts, [
        { quantity: 1, profile: profile.authProfileId, userGroupId: 25, comment: order.id },
      ]);
      await checkout.signal('ref-' + order.id);
      assert.equal(await checkout.reconcile(), false);
      assert.equal(await checkout.fulfill(), false);
      assert.equal((await order.read()).voucher_status, 'ISSUED');
      assert.equal((await checkout.voucher(paid)).code, 'SAMPLE1');
      assert.equal((await checkout.voucher(paid)).code, 'SAMPLE1');
      assert.equal(
        (
          await one(db, 'SELECT count(*)::int AS n FROM notifications WHERE order_id=$1', [
            order.id,
          ])
        ).n,
        1,
      );
      assert.equal(payments, 1);
    },
  );
  await t.test('failed, mismatched and unbound payments never issue', async () => {
    for (scenario of ['FAILED', 'wrong-amount', 'no-merchant']) {
      const order = await buy();
      await verify(order.id);
      assert.notEqual((await order.read()).state, 'PAID');
      assert.equal(await checkout.fulfill(), false);
    }
    assert.equal(posts.length, 1);
    scenario = 'SUCCESS';
  });
  await t.test(
    'preflight failure retries safely, unknown creation and conflicting receipts stay paid for review',
    async () => {
      for (creation of ['timeout', 'wrong-profile', 'duplicate']) {
        const order = await buy();
        await verify(order.id);
        const before = posts.length;
        profileDown = true;
        await checkout.fulfill();
        assert.equal(posts.length, before);
        assert.equal((await order.read()).voucher_status, 'QUEUED');
        profileDown = false;
        await db.query('UPDATE ruijie_issuance SET due=now() WHERE order_id=$1', [order.id]);
        await checkout.fulfill();
        const paid = await order.read();
        assert.equal(paid.state, 'PAID');
        assert.equal(paid.voucher_status, 'REVIEW');
        assert.equal(paid.sms_status, null);
        await assert.rejects(checkout.voucher(paid));
        assert.equal(await checkout.fulfill(), false);
        assert.equal(posts.length, before + 1);
      }
    },
  );
  await t.test(
    'stale claim and changed profile cannot create a second or mismatched voucher',
    async () => {
      const before = posts.length;
      const stuck = await buy();
      await verify(stuck.id);
      await db.query(
        "UPDATE ruijie_issuance SET state='SENDING',updated_at=now()-interval '10 minutes' WHERE order_id=$1",
        [stuck.id],
      );
      await sweep(db);
      assert.equal((await stuck.read()).voucher_status, 'REVIEW');
      const other = await buy();
      await verify(other.id);
      profile.limitClients = 6;
      await checkout.fulfill();
      assert.equal((await other.read()).voucher_status, 'REVIEW');
      assert.equal(posts.length, before);
    },
  );
}
