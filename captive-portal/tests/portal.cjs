// --live-catalogue allows only the public price GET in the file preview.
// No live order, SMS or Wi-Fi login.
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
const passes = [
  '30 minutes',
  '1 hour',
  '1 day',
  '2 days',
  '1 week',
  '2 weeks',
  '3 weeks',
  '1 month',
]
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
  const retries = []
  let retryAfterMs = 120000
  const details = { amountCents: 25, duration: '30 min', lastFour: '4567' }
  let smsGate,
    releaseSms,
    recoveryStatus = 202
  let state = 'AWAITING_VERIFICATION',
    direct = true,
    offline = false,
    lose = true,
    loginOk = false,
    issued = true,
    preview = false,
    reads = 0
  p.on('pageerror', (e) => {
    console.error(e.stack)
    errors.push(e.message)
  })
  let authGate
  const authFaults = []
  await p.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      u = url.pathname
    if (
      url.protocol === 'file:' &&
      require('node:url')
        .fileURLToPath(url)
        .startsWith(root + path.sep)
    )
      return route.continue()
    if (url.origin === portal) {
      if (u === '/api/auth/general') {
        logins.push(req.postDataJSON())
        await authGate
        const fault = authFaults.shift()
        if (fault === 'drop') return route.abort('connectionreset')
        if (fault) return route.fulfill({ status: fault, body: 'service error' })
        return route.fulfill({
          json: loginOk
            ? { success: true, result: { logonUrl: '/success' } }
            : { success: false, message: 'Try this code again' },
        })
      }
      if (u === '/success') {
        await new Promise((resolve) => setTimeout(resolve, 400))
        return route.fulfill({ body: 'Logged in' })
      }
      const file = path.resolve(root, '.' + u)
      if (file.startsWith(root + path.sep) && fs.existsSync(file))
        return route.fulfill({
          path: file,
          contentType: u.endsWith('json') ? 'application/javascript' : undefined,
        })
    }
    if (url.origin === billing) {
      if (
        preview &&
        req.method() === 'GET' &&
        req.url() === billing + '/api/v1/packages' &&
        process.argv.includes('--live-catalogue')
      ) {
        return route.continue()
      }
      const headers = {
        'Access-Control-Allow-Origin': req.headers().origin === 'null' ? '*' : portal,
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
        await smsGate
        if (recoveryStatus === 429)
          return route.fulfill({
            headers,
            status: 429,
            json: { success: false, reason: 'COOLDOWN', retryAfter: 48 },
          })
        if (recoveryStatus === 503) return route.abort()
        return json({ accepted: true })
      }
      if (u === '/api/v1/orders') {
        charges.push({ data: req.postDataJSON(), headers: req.headers() })
        if (lose) return route.abort()
        return json({ id, state, ...details, retryAfterMs })
      }
      if (
        u.startsWith('/api/v1/orders/') &&
        req.headers().authorization !== charges.at(-1)?.headers.authorization
      )
        errors.push('Mismatched token')
      if (u === '/api/v1/orders/current/retry') {
        retries.push({ data: req.postDataJSON(), key: req.headers()['idempotency-key'] })
        retryAfterMs = 120000
        return route.abort()
      }
      if (u === '/api/v1/orders/current') {
        reads++
        return json({
          id,
          ...details,
          retryAfterMs,
          state,
          voucherStatus: state === 'PAID' && issued ? 'ISSUED' : 'PENDING',
          smsStatus: 'SUBMITTED',
        })
      }
      if (u === '/api/v1/orders/' + id + '/voucher' && state === 'PAID' && issued)
        return json({ code: 'SAMPLE1', duration: '30 min' })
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
  assert.equal(await p.locator('.tabs, [role=tab], a[href^="http"]:not(.whatsapp)').count(), 0)
  const supportLinks = async () => {
    assert.equal(
      await p.locator('#support .whatsapp').getAttribute('href'),
      'https://wa.me/263783948647',
    )
    assert.equal(
      await p.locator('#support a[href^="tel:"]').getAttribute('href'),
      'tel:+263783948647',
    )
  }
  await supportLinks()
  assert.ok(await p.locator('#voucher_code').isVisible())
  assert.ok(await p.locator('#login_btn').isVisible())
  assert.equal(
    await p.locator('#login_hint').innerText(),
    'Enter your code, then tap Connect to Wi-Fi.',
  )
  assert.equal(await p.locator('#plans_title').innerText(), 'Buy a Wi-Fi voucher')
  assert.match(await p.locator('#benefits').innerText(), /Unlimited data on every voucher/)
  assert.match(await p.locator('#benefits').innerText(), /browse, stream and download/)
  assert.match(await p.locator('.pass').last().innerText(), /30 days/)
  for (const width of [1440, 920, 390, 320]) {
    await p.setViewportSize({ width, height: width > 900 ? 880 : 844 })
    await shot('portal-' + width)
    const code = await p.locator('#voucher_code').boundingBox()
    const submit = await p.locator('#login_btn').boundingBox()
    const plans = await p.locator('#plans').boundingBox()
    assert.ok(code.y < submit.y && submit.y < plans.y && submit.y + submit.height < 550)
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await p.setViewportSize({ width: 390, height: 844 })
  await click('#buy_help summary')
  assert.match(await p.locator('#after_payment').innerText(), /connect automatically/)
  assert.match(await p.locator('#after_payment').innerText(), /send your voucher by SMS/)
  await shot('buy-guide')
  await click('#buy_help summary')
  await p.evaluate(() => window.scrollTo(0, 0))
  await click('#theme')
  await click('#language')
  assert.match(await p.locator('#benefits').innerText(), /Datos ilimitados/)
  await shot('spanish-dark')
  await click('#language')
  await click('#theme')
  await click('#recover')
  await wait('.sms-recovery')
  assert.ok(await p.locator('#login_form').isHidden())
  assert.ok(await p.locator('#plans').isHidden())
  await shot('recover-code')
  await click('#step .primary')
  await wait('#step [role=alert]')
  assert.equal(recoveries.length, 0)
  const portalSessionUrl = p.url()
  await click('#home img')
  await wait('#plans')
  assert.equal(p.url(), portalSessionUrl)
  await click('#recover')
  await p.fill('#wallet', '+263 78 123 4567')
  smsGate = new Promise((resolve) => {
    releaseSms = resolve
  })
  await click('#step .primary')
  await p.getByText('Requesting SMS…').waitFor()
  assert.ok(await p.locator('#step .primary').isDisabled())
  await click('#home')
  await p.locator('#step form').evaluate((form) => form.requestSubmit())
  releaseSms()
  await p.getByText('Request received').waitFor()
  assert.deepEqual(recoveries, [{ customerPhone: '0781234567' }])
  const confirmation = await p.locator('#step').innerText()
  assert.match(confirmation, /4567/)
  assert.match(confirmation, /bitwifi\.co\.zw.*10 minutes/)
  assert.doesNotMatch(confirmation, /0781234567|SAMPLE1|#v=/)
  assert.equal(await p.locator('#step input, #step a').count(), 0)
  await shot('recovery-sms')
  await click('#language')
  await click('#theme')
  await p.setViewportSize({ width: 320, height: 680 })
  await shot('recovery-sms-dark')
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await click('#language')
  await click('#theme')
  await p.setViewportSize({ width: 390, height: 844 })
  await click('#step .primary')
  assert.ok(await p.locator('#voucher_code').evaluate((node) => node === document.activeElement))
  await click('#recover')
  await p.fill('#wallet', '0781234567')
  recoveryStatus = 429
  await click('#step .primary')
  await p.getByText(/48s/).waitFor()
  recoveryStatus = 503
  await click('#step .primary')
  await p.getByText(/Check your messages before/).waitFor()
  assert.equal(recoveries.length, 3)
  assert.equal(charges.length, 0)
  await click('#step .link')
  await click('.pass:first-child')
  await click('#continue')
  assert.ok(await p.locator('#voucher_code').isVisible())
  await p.getByRole('button', { name: 'BIT-WiFi home' }).click()
  await wait('#plans')
  assert.equal(p.url(), portalSessionUrl)
  await click('#continue')
  await p.fill('#wallet', '123')
  await click('#step .primary')
  await wait('#step [role=alert]')
  assert.equal(charges.length, 0)
  await p.fill('#wallet', '+263 78 123 4567')
  await click('#step .primary')
  await p.getByText('US$0.25', { exact: true }).waitFor()
  await p.getByText('078 123 4567').waitFor()
  await shot('confirm')
  assert.equal(charges.length, 0)
  await click('[data-go=prompt]')
  await p.getByText(/can’t confirm/).waitFor()
  assert.equal(charges.length, 1)
  assert.deepEqual(charges[0].data, {
    packageId: '30-minutes',
    priceCents: 25,
    customerPhone: '0781234567',
  })
  assert.match(charges[0].headers.authorization, /^Bearer [a-f0-9]{64}$/)
  assert.match(charges[0].headers['idempotency-key'], /^[a-f0-9-]{36}$/)
  const reconnect = () => p.evaluate(() => window.dispatchEvent(new Event('online')))
  await reconnect()
  await p.getByText('Confirm payment on your phone').waitFor()
  assert.equal(reads, 1)
  await shot('prompt')
  assert.equal(await p.locator('[data-go=retry]').count(), 0)
  assert.match(await p.locator('.pay-ui .summary').innerText(), /078 123 4567/)
  retryAfterMs = 0
  await click('[data-go=check]')
  await wait('[data-go=retry]')
  await shot('delayed')
  assert.match(await p.locator('.pay-ui .next').innerText(), /automatically/)
  await click('[data-go=retry]')
  await wait('[data-go=again]')
  assert.ok(await p.locator('[data-go=again]').isDisabled())
  await click('[data-go=delay]')
  await click('[data-go=retry]')
  assert.equal(retries.length, 0)
  await p.locator('.consent input').check()
  await click('[data-go=again]')
  await p.getByText(/can’t confirm/).waitFor()
  assert.equal(retries.length, 1)
  assert.deepEqual(retries[0].data, { orderId: id, notDebited: true })
  assert.notEqual(charges[0].headers['idempotency-key'], retries[0].key)
  await reconnect()
  await wait('.timer')
  await click('#home')
  await p.getByText('Confirm payment on your phone').waitFor()
  assert.ok(await p.locator('#login_form').isVisible())
  assert.equal(charges.length, 1)
  await p.reload()
  await p.getByText('Confirm payment on your phone').waitFor()
  assert.match(await p.locator('.pay-ui .summary').innerText(), /••• ••• 4567/)
  assert.equal(logins.length, 0)
  state = 'PAID'
  issued = false
  await reconnect()
  await p.getByText('Payment successful!').waitFor()
  assert.equal(logins.length, 0)
  issued = true
  const autoDownload = p.waitForEvent('download')
  await click('[data-go=check]')
  await wait('.passcard')
  await shot('paid-voucher')
  assert.match((await autoDownload).suggestedFilename(), /\.pdf$/)
  await p.getByRole('button', { name: 'Connect to Wi-Fi' }).waitFor()
  await p.locator('[data-go=copy]').waitFor()
  await p.getByText(/We’ve sent your voucher by SMS to ••• ••• 4567/).waitFor()
  await p.getByText('Your voucher downloads automatically').waitFor()
  await p.getByText('Your WiFi voucher is ready!').waitFor()
  assert.equal(await p.locator('#login_hint').count(), 0)
  assert.equal(retries.length, 1)
  const download = p.waitForEvent('download')
  await p.getByRole('button', { name: 'Download again', exact: true }).click()
  assert.match((await download).suggestedFilename(), /\.pdf$/)
  await p.getByText(/when you’re ready to connect/).waitFor()
  await click('#home')
  await wait('#plans')
  await wait('#recover')
  assert.equal(await p.inputValue('#voucher_code'), 'SAMPLE1')
  assert.ok(await p.locator('#voucher_code').isEditable())
  assert.equal(await p.locator('#login_btn').innerText(), 'Connect to Wi-Fi')
  await shot('home-paid')
  await click('#view_voucher')
  await wait('.passcard')
  assert.equal(await p.inputValue('#voucher_code'), 'SAMPLE1')
  assert.equal(charges.length, 1)
  assert.equal(logins.length, 0)
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  let releaseAuth
  authGate = new Promise((resolve) => {
    releaseAuth = resolve
  })
  await click('#login_btn')
  await p.getByText('Connecting…').waitFor()
  assert.ok(await p.locator('#login_btn').isDisabled())
  assert.equal(
    await p.locator('#login_btn svg').evaluate((node) => getComputedStyle(node).animationName),
    'spin',
  )
  await p.locator('#login_form').evaluate((form) => form.requestSubmit())
  await p.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect.getComputedTiming().endTime))
        .map((a) => a.finished),
    ),
  )
  await shot('connecting')
  releaseAuth()
  await p.getByText('We couldn’t connect you').waitFor()
  assert.equal(await p.getByText('Try this code again').count(), 0)
  assert.ok(await p.locator('#login_btn').isEnabled())
  assert.equal(await p.inputValue('#voucher_code'), 'SAMPLE1')
  assert.deepEqual(logins, [
    { sessionId: 'mock-session', account: 'SAMPLE1', lang: 'en_US', authType: 'voucher' },
  ])
  assert.equal(charges.length, 1)
  // A temporary failure gets exactly one automatic retry. Both fail here.
  authFaults.push('drop', 503)
  await click('#login_btn')
  await p.getByText('Retrying connection…').waitFor()
  assert.ok(await p.locator('#login_btn').isDisabled())
  await p.locator('#login_form').evaluate((form) => form.requestSubmit())
  await p.getByRole('button', { name: 'Try again' }).waitFor()
  assert.equal(logins.length, 3)
  assert.deepEqual(logins[2], logins[0])
  assert.equal(charges.length, 1)
  await p
    .locator('#login_failure')
    .getByText(/Your payment was successful/)
    .waitFor()
  assert.equal(await p.locator('h1').textContent(), 'Your Wi-Fi voucher.')
  await wait('.card #support')
  await supportLinks()
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await shot('login-recovery')
  await p.setViewportSize({ width: 320, height: 700 })
  await click('#language')
  await click('#theme')
  await p.getByRole('button', { name: 'Volver a intentar' }).waitFor()
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('login-recovery-dark')
  await click('#language')
  await click('#theme')
  await p.setViewportSize({ width: 390, height: 844 })
  const recoveredPdf = p.waitForEvent('download')
  await p.getByRole('button', { name: 'Download again' }).click()
  assert.match((await recoveredPdf).suggestedFilename(), /\.pdf$/)
  assert.equal(await p.inputValue('#voucher_code'), 'SAMPLE1')
  loginOk = true
  // Capture the state inside the document before Playwright waits for navigation.
  await p.evaluate(() => {
    const button = document.getElementById('login_btn')
    const observer = new MutationObserver(() => {
      if (button.textContent !== 'Finishing sign-in…') return
      observer.disconnect()
      button.form.requestSubmit()
      sessionStorage.setItem(
        'test-handoff',
        JSON.stringify({
          disabled: button.disabled,
          label: button.textContent,
          busy: button.getAttribute('aria-busy'),
        }),
      )
    })
    observer.observe(button, { childList: true, subtree: true })
  })
  await click('#login_btn')
  await p.waitForURL('**/success')
  const pending = await p.evaluate(() => JSON.parse(sessionStorage.getItem('test-handoff')))
  assert.deepEqual(pending, { disabled: true, label: 'Finishing sign-in…', busy: 'true' })
  assert.equal(logins.length, 4)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await start()
  await wait('#continue')
  lose = false
  state = 'FAILED'
  await click('#continue')
  await p.fill('#wallet', '0781234567')
  await click('#step .primary')
  await click('[data-go=prompt]')
  await p.getByText('Payment was unsuccessful').waitFor()
  assert.equal(logins.length, 4)
  await click('#home')
  await wait('#continue')
  // Approval should lead straight to Ruijie, without a manual status check or voucher entry.
  state = 'AWAITING_VERIFICATION'
  await start()
  await click('#continue')
  await p.fill('#wallet', '0781234567')
  await click('#step .primary')
  await click('[data-go=prompt]')
  await p.getByText('Confirm payment on your phone').waitFor()
  state = 'PAID'
  await p.waitForURL('**/success', { timeout: 18000 })
  assert.equal(logins.at(-1).account, 'SAMPLE1')
  await p.goto(portal + '/index.html')
  await wait('#refresh')
  assert.equal(await p.locator('#continue').isVisible(), false)
  await p.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new Error('Storage blocked')
      },
    })
  })
  await start()
  await click('#continue')
  await p.fill('#wallet', '0781234567')
  await click('#step .primary')
  await click('[data-go=prompt]')
  await p.waitForURL('**/success', { timeout: 18000 })
  assert.equal(logins.at(-1).account, 'SAMPLE1')
  direct = false
  await start()
  await wait('#refresh')
  assert.equal(await p.locator('a[href^="http"]:not(.whatsapp)').count(), 0)
  assert.ok(await p.locator('#voucher_code').isVisible())
  await click('#recover')
  await click('#step .link')
  direct = true
  await start()
  await wait('#continue')
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  await p.fill('#voucher_code', 'TEST-CODE')
  authGate = new Promise((resolve) => {
    releaseAuth = resolve
  })
  authFaults.push(403)
  const homeStart = logins.length
  await click('#login_btn')
  await p.getByText('Connecting…').waitFor()
  assert.equal(
    await p.locator('#login_btn svg').evaluate((node) => getComputedStyle(node).animationName),
    'spin',
  )
  assert.ok(await p.locator('#login_btn').isDisabled())
  await p.locator('#login_form').evaluate((form) => form.requestSubmit())
  await p.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect.getComputedTiming().endTime))
        .map((a) => a.finished),
    ),
  )
  await shot('home-connecting')
  releaseAuth()
  await wait('#login_failure')
  assert.equal(logins.length, homeStart + 1)
  await click('#home')
  await wait('#plans')
  assert.equal(await p.locator('#login_btn').innerText(), 'Connect to Wi-Fi')
  assert.equal(await p.inputValue('#voucher_code'), 'TEST-CODE')
  await p.emulateMedia({ reducedMotion: 'reduce' })
  offline = true
  await start()
  await wait('#refresh')
  await shot('voucher')
  await p.fill('#voucher_code', '  TEST-CODE  ')
  const manualStart = logins.length
  authFaults.push(403)
  await click('#login_btn')
  await p.getByRole('button', { name: 'Try again' }).waitFor()
  assert.equal(logins.length, manualStart + 1)
  assert.equal(await p.locator('h1').textContent(), 'Wi-Fi sign-in')
  assert.doesNotMatch(await p.locator('#login_failure').innerText(), /payment was successful/)
  authFaults.push(504)
  await click('#login_btn')
  await p.getByText('Retrying connection…').waitFor()
  await p.waitForURL('**/success')
  assert.equal(logins.length, manualStart + 3)
  assert.equal(logins.at(-1).account, 'TEST-CODE')
  assert.equal(charges.length, 4)
  offline = false
  preview = true
  const beforePreview = logins.length
  const { pathToFileURL } = require('node:url')
  await p.goto(pathToFileURL(path.join(root, 'index.html')).href)
  await p.locator('#continue').waitFor({ timeout: 15000 })
  console.log('Preview passes:', await p.locator('.pass').count())
  await p.getByText(/Test mode/).waitFor()
  await p.fill('#voucher_code', 'SAMPLE1')
  await click('#login_btn')
  assert.equal(await p.locator('#login_msg').innerText(), 'Please connect to BIT-WiFi to sign in.')
  assert.equal(logins.length, beforePreview)
  await p.fill('#voucher_code', '')
  await click('#recover')
  await click('#step .primary')
  await p.getByText(/No SMS was sent/).waitFor()
  assert.doesNotMatch(await p.locator('#step').innerText(), /TEST-PASS/)
  await click('#step .primary')
  await click('#continue')
  await p.getByText(/Preview only/).waitFor()
  assert.equal(await p.locator('#wallet').isEditable(), false)
  await click('#step .primary')
  await shot('preview-review')
  await click('#step .primary')
  await p.getByText('Connecting…').waitFor()
  await p.getByText('Connection test complete').waitFor()
  assert.equal(await p.inputValue('#voucher_code'), 'TEST-PASS')
  await shot('preview-complete')
  await click('#step .primary')
  await wait('#continue')
  assert.equal(await p.inputValue('#voucher_code'), '')
  assert.equal(logins.length, beforePreview)
  assert.equal(charges.length, 4)
  assert.equal(recoveries.length, 3)
  assert.deepEqual(errors, [])
  console.log(
    'ZIP passed: four widths, theme, languages, SMS recovery, phone validation, quote, dropped POST, reload, payment verification, auto-login, retry, decline, preview without charges and offline voucher login.',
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
