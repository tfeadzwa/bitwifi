// Read-only production checks. Never submit an order, a voucher, or a phone number.
const assert = require('node:assert/strict')
const api = 'https://bitwifi.co.zw/api/v1/'
const origin = 'https://portal-eu.ruijienetworks.com'

async function verify() {
  const options = { redirect: 'error', signal: AbortSignal.timeout(30000) }
  const res = await fetch(api + 'packages', { ...options, headers: { origin } })
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('access-control-allow-origin'), origin)
  const body = await res.json()
  const data = body.data || body
  assert.equal(data.portalCheckout, true, 'Portal checkout unavailable')
  assert.equal(data.checkoutEnabled, true, 'Sales paused')
  const eligible = data.packages.filter((p) => p.ecocashUsdEligible && p.currency === 'USD')
  assert.ok(eligible.length)
  console.log(
    'Live catalogue:',
    eligible.map((p) => p.name + ' $' + (p.priceCents / 100).toFixed(2)).join(', '),
  )
  console.log('Portal checkout enabled. SMS enabled:', data.smsEnabled)
  for (const [path, method, headers] of [
    ['orders', 'POST', ['authorization', 'content-type', 'idempotency-key']],
    ['orders/current/retry', 'POST', ['authorization', 'content-type', 'idempotency-key']],
    ['orders/current', 'GET', ['authorization']],
    ['orders/00000000-0000-4000-8000-000000000000/voucher', 'GET', ['authorization']],
    ['vouchers/recover', 'POST', ['content-type']],
  ]) {
    const preflight = await fetch(api + path, {
      ...options,
      method: 'OPTIONS',
      headers: {
        origin,
        'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': headers.join(', '),
      },
    })
    assert.equal(preflight.status, 204, path)
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin)
    assert.ok(preflight.headers.get('access-control-allow-methods').split(/,\s*/).includes(method))
    const allowed = preflight.headers.get('access-control-allow-headers').toLowerCase().split(/,\s*/)
    for (const header of headers) assert.ok(allowed.includes(header), header)
    console.log('Preflight OK', path)
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
