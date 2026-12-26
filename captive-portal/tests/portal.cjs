// All network requests are intercepted. No live order, SMS or Wi-Fi login.
const { chromium } = require('../../frontend/node_modules/playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const portal = 'https://portal-eu.ruijienetworks.com'
const billing = 'https://bitwifi.co.zw'
const out = path.resolve(__dirname, '../../.local/portal-preview')
fs.mkdirSync(out, { recursive: true })
const root = fs.mkdtempSync(path.join(out, 'zip-'))
execFileSync('python', ['-m', 'zipfile', '-e', path.resolve(__dirname, '../customHtml.zip'), root])
const passes = ['30 minutes', '1 hour', '1 day', '2 days', '1 week', '2 weeks', '3 weeks', '1 month']
const packages = passes.map((name, i) => ({
  id: name.replace(' ', '-'),
  name,
  durationMinutes: [30, 60, 1440, 2880, 10080, 20160, 30240, 43200][i],
  priceCents: [25, 35, 50, 100, 300, 500, 700, 1000][i],
  currency: 'USD',
  ecocashUsdEligible: true,
}))
const id = '11111111-1111-1111-1111-111111111111'
async function run(browser) {
  const p = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
  p.setDefaultTimeout(4500)
  const errors = [],
    charges = [],
    logins = [],
    recoveries = []
  let state = 'AWAITING_VERIFICATION',
    direct = true,
    offline = false,
    lose = true,
    loginOk = false
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      u = url.pathname
    if (url.origin === portal) {
      if (u === '/api/auth/general') {
        logins.push(req.postDataJSON())
        return route.fulfill({
          json: loginOk
            ? { success: true, result: { logonUrl: '/success' } }
            : { success: false, message: 'Try this code again' },
        })
      }
      if (u === '/success') return route.fulfill({ body: 'Logged in' })
      const file = path.resolve(root, '.' + u)
      if (file.startsWith(root + path.sep) && fs.existsSync(file))
        return route.fulfill({
          path: file,
          contentType: u.endsWith('json') ? 'application/javascript' : undefined,
        })
    }
    if (url.origin === billing) {
      const headers = {
        'Access-Control-Allow-Origin': portal,
        'Access-Control-Allow-Headers': 'authorization,content-type,idempotency-key',
      }
      const json = (data) => route.fulfill({ headers, json: { success: true, data } })
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      if (req.headers().referer || req.url().includes('mock-session'))
        errors.push('Leaked session/referrer')
      if (u === '/api/v1/packages')
        return offline
          ? route.abort()
          : route.fulfill({
              headers,
              json: { packages, checkoutEnabled: true, smsEnabled: true, portalCheckout: direct },
            })
      if (u === '/api/v1/vouchers/recover') {
        recoveries.push(req.postDataJSON())
        return json({ accepted: true })
      }
      if (u === '/api/v1/orders') {
        charges.push({ data: req.postDataJSON(), headers: req.headers() })
        if (lose) return route.abort()
        return json({ id, state })
      }
      if (
        u.startsWith('/api/v1/orders/') &&
        req.headers().authorization !== charges.at(-1)?.headers.authorization
      )
        errors.push('Mismatched token')
      if (u === '/api/v1/orders/current')
        return json({ id, state, voucherStatus: state === 'PAID' ? 'ISSUED' : 'PENDING' })
      if (u === '/api/v1/orders/' + id + '/voucher' && state === 'PAID') return json({ code: 'SAMPLE1' })
    }
    errors.push(req.url())
    return route.abort()
  })
  const start = () => p.goto(portal + '/index.html?sessionId=mock-session')
  const click = (sel) => p.locator(sel).click()
  const wait = (sel) => p.locator(sel).waitFor()
  const shot = async (name) => {
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: path.join(out, name + '.png'), fullPage: true })
  }
  await start()
  await wait('#continue')
  assert.equal(await p.locator('.pass').count(), 8)
  for (const width of [1440, 920, 390, 320]) {
    await p.setViewportSize({ width, height: width > 900 ? 880 : 844 })
    await shot('portal-' + width)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await click('#theme')
  await click('#language')
  await shot('spanish-dark')
  await click('#language')
  await click('#theme')
  await click('#recover')
  await p.fill('#wallet', '0781234567')
  await click('#step .primary')
  await p.getByText('Request received').waitFor()
  assert.deepEqual(recoveries, [{ customerPhone: '0781234567' }])
  await click('#buy')
  await click('.pass:first-child')
  await click('#continue')
  await p.fill('#wallet', '123')
  await click('#step .primary')
  await wait('#step [role=alert]')
  assert.equal(charges.length, 0)
  await p.fill('#wallet', '+263 78 123 4567')
  await click('#step .primary')
  await shot('confirm')
  assert.equal(charges.length, 0)
  await click('#step .primary')
  await p.getByText(/can’t confirm/).waitFor()
  assert.equal(charges.length, 1)
  assert.deepEqual(charges[0].data, {
    packageId: '30-minutes',
    priceCents: 25,
    customerPhone: '0781234567',
  })
  assert.match(charges[0].headers.authorization, /^Bearer [a-f0-9]{64}$/)
  assert.match(charges[0].headers['idempotency-key'], /^[a-f0-9-]{36}$/)
  await p.reload()
  await p.getByText('Check your phone').waitFor()
  assert.equal(logins.length, 0)
  state = 'PAID'
  await click('#step .primary')
  await p.getByText('Try this code again').waitFor()
  assert.equal(await p.inputValue('#voucher_code'), 'SAMPLE1')
  assert.deepEqual(logins, [
    { sessionId: 'mock-session', account: 'SAMPLE1', lang: 'en_US', authType: 'voucher' },
  ])
  assert.equal(charges.length, 1)
  loginOk = true
  await click('#login_btn')
  await p.waitForURL('**/success')
  await start()
  await wait('#continue')
  lose = false
  state = 'FAILED'
  await click('#continue')
  await p.fill('#wallet', '0781234567')
  await click('#step .primary')
  await click('#step .primary')
  await p.getByText('Payment unsuccessful').waitFor()
  assert.equal(logins.length, 2)
  await click('#step .primary')
  direct = false
  await start()
  await wait('#continue')
  await click('#continue')
  assert.equal(await p.getAttribute('#step a', 'href'), billing + '/?plan=1-day#plans')
  await click('#use')
  await click('#recover')
  assert.equal(await p.getAttribute('#step a', 'href'), billing + '/#recover')
  offline = true
  await start()
  await wait('#website')
  await click('#use')
  await shot('voucher')
  await p.fill('#voucher_code', '  TEST-CODE  ')
  await click('#login_btn')
  await p.waitForURL('**/success')
  assert.equal(logins.at(-1).account, 'TEST-CODE')
  assert.equal(charges.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'ZIP passed: four widths, theme, languages, SMS recovery, phone validation, quote, dropped POST, reload, payment verification, auto-login, retry, decline, hosted checkout and offline voucher login.',
  )
}
;(async () => {
  const b = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' })
  try {
    await run(b)
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
