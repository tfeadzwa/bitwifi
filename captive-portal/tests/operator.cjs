// The only upstream transport available in this suite is the fake below.
const { createServer } = require('../production-test/server.cjs')
const { chromium } = require('../../frontend/node_modules/playwright')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const path = require('node:path')
const fs = require('node:fs')
const out = path.resolve(__dirname, '../../.local/portal-preview')
const id = '11111111-1111-4111-8111-111111111111'
const packages = [
  { id: '1-day', durationMinutes: 1440, priceCents: 50, name: '1 day' },
  { id: '30-minutes', durationMinutes: 30, priceCents: 25, name: '30 minutes' },
].map((p) => ({ ...p, currency: 'USD', ecocashUsdEligible: true }))
const errors = []
let enabled = false,
  smsStatus = 'QUEUED',
  token,
  charges = 0,
  paid = false
const server = createServer(async (url, options) => {
  const path = new URL(url).pathname
  const ok = (data) => Response.json({ success: true, data })
  if (path === '/api/v1/packages')
    return Response.json({
      packages,
      checkoutEnabled: true,
      smsEnabled: true,
      portalCheckout: false,
    })
  if (path === '/api/v1/config')
    return ok({
      paymentMode: enabled ? 'live' : 'mock',
      checkoutEnabled: true,
      voucherMode: 'ruijie',
      smsMode: 'inboxiq',
    })
  if (path === '/api/v1/orders') {
    charges++
    token = options.headers.Authorization
    assert.match(token, /^Bearer [0-9a-f]{64}$/)
    assert.equal(options.method, 'POST')
    assert.deepEqual(JSON.parse(options.body), {
      customerPhone: '0781234567',
      packageId: '30-minutes',
      priceCents: 25,
    })
    return ok({ id, state: 'AWAITING_VERIFICATION' })
  }
  if (token && token === options.headers.Authorization && paid) {
    if (path === '/api/v1/orders/current')
      return ok({
        id,
        state: 'PAID',
        voucherStatus: 'ISSUED',
        smsStatus,
        lastFour: '4567',
        amountCents: 25,
      })
    if (path === '/api/v1/orders/' + id + '/voucher')
      return ok({ code: 'TEST-ONLY', duration: '30 min' })
  }
  errors.push(path)
  throw Error('Unexpected API call')
})
async function test() {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    assert.equal((await fetch(url + '/api/v1/admin')).status, 404)
    assert.equal((await fetch(url + '/api/v1/orders', { method: 'POST' })).status, 403)
    const p = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    })
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.route('**/*', (route) => {
      const target = new URL(route.request().url())
      if (target.pathname.startsWith('/api/auth') || target.hostname === 'bitwifi.co.zw')
        errors.push(target.pathname)
      return target.origin === url ? route.continue() : route.abort()
    })
    await p.goto(url)
    await p.waitForSelector('#refresh')
    enabled = true
    await p.click('#refresh')
    await p.click('#continue')
    await p.fill('#wallet', '0781234567')
    await p.click('#step .primary')
    await p.getByText('Pay now USD $0.25').waitFor()
    assert.equal(charges, 0)
    await p.click('#step .primary')
    await p.getByText('Check payment status').waitFor()
    assert.equal(charges, 1)
    paid = true
    await p.getByText('Check payment status').click()
    await p.getByText('Your voucher downloads automatically').waitFor()
    await p.getByText('Your WiFi voucher is ready!').waitFor()
    const sms = p.locator('.checkrow')
    assert.match(await sms.innerText(), /We’re sending your voucher by SMS to 078 123 4567/)
    assert.ok(await p.evaluate(() => !JSON.stringify(sessionStorage).includes('0781234567')))
    smsStatus = 'SUBMITTED'
    await p.getByText(/We’ve sent your voucher by SMS to 078 123 4567/).waitFor({ timeout: 10000 })
    assert.doesNotMatch(await p.locator('body').innerText(), /InboxIQ/i)
    assert.equal(await p.getByLabel('Paid voucher').inputValue(), 'TEST-ONLY')
    fs.mkdirSync(out, { recursive: true })
    await p.screenshot({ path: path.join(out, 'receipt.png'), fullPage: true })
    await p.reload()
    await p.getByText(/We’ve sent your voucher by SMS to ••• ••• 4567/).waitFor()
    await p.click('#home img')
    await p.waitForSelector('#plans')
    await p.waitForSelector('.live-banner')
    await p.click('#view_voucher')
    assert.equal(await p.getByLabel('Paid voucher').inputValue(), 'TEST-ONLY')
    assert.equal(charges, 1)
    assert.doesNotMatch(await sms.innerText(), /078 123/)
    const copy = p.locator('[data-go=copy]')
    assert.equal(await p.locator('[data-go=download]').count(), 1)
    for (const width of [390, 320, 1200]) {
      await p.setViewportSize({ width, height: 844 })
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (width === 1200) {
        await p.click('#theme')
        await p.screenshot({ path: path.join(out, 'receipt-dark.png'), fullPage: true })
        await p.click('#theme')
      }
      const button = await copy.boundingBox()
      const code = await p.getByLabel('Paid voucher').boundingBox()
      assert.ok(code.y + code.height <= button.y + 1)
      assert.ok(Math.abs(code.x + code.width / 2 - button.x - button.width / 2) < 2)
    }
    await p.setViewportSize({ width: 320, height: 700 })
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (v) => {
            window.sampleCopy = v
          },
        },
      })
    })
    await copy.click()
    await p.getByRole('button', { name: 'Copied' }).waitFor()
    assert.equal(await p.evaluate(() => window.sampleCopy), 'TEST-ONLY')
    await p.screenshot({ path: path.join(out, 'receipt-copied.png'), fullPage: true })
    await copy.waitFor()
    const downloaded = p.waitForEvent('download')
    await p.getByRole('button', { name: 'Download again', exact: true }).click()
    const pdf = await downloaded
    assert.equal(pdf.suggestedFilename(), 'BIT-WiFi-voucher-11111111.pdf')
    const file = path.join(out, 'sample-voucher.pdf')
    await pdf.saveAs(file)
    const contents = fs.readFileSync(file, 'ascii')
    for (const s of ['%PDF-1.4', 'TEST-ONLY', 'USD 0.25', '30 min', id])
      assert.ok(contents.includes(s))
    for (const s of ['0781234567', token.slice(7)]) assert.ok(!contents.includes(s))
    await p.getByRole('button', { name: 'Connect to Wi-Fi' }).click()
    await p.getByText('Copying voucher…').waitFor()
    assert.ok(await p.locator('#login_btn').isDisabled())
    await p.getByRole('button', { name: 'Connect to Wi-Fi' }).waitFor()
    await p.getByText(/open the network sign-in prompt/).waitFor()
    await p.setViewportSize({ width: 320, height: 700 })
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const [value, expected] of [
      ['FAILED', /couldn’t send the SMS/],
      ['DISABLED', /SMS is unavailable/],
      ['REVIEW', /SMS may take/],
    ]) {
      smsStatus = value
      await p.reload()
      await p.getByText(expected).waitFor()
      assert.equal(await p.getByLabel('Paid voucher').inputValue(), 'TEST-ONLY')
      assert.equal(await p.getByText(/We’ve sent your voucher/).count(), 0)
    }
    assert.equal(charges, 1)
    assert.deepEqual(errors, [])
    console.log(
      'Operator checks passed with a fake billing service. One purchase, reload, voucher and SMS status. No Wi-Fi login.',
    )
  } finally {
    await browser.close()
  }
}
test()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => server.close())
