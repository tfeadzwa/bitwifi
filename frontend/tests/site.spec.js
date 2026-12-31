import { expect, test as base } from '@playwright/test'
import { preview } from 'vite'
import { readFileSync } from 'node:fs'

const headers = readFileSync('public/_headers', 'utf8')
const policy = headers.match(/Content-Security-Policy: (.+)/)[1]

async function checkVoucherPdf(file, code, id) {
  expect(file.suggestedFilename()).toBe('BIT-WiFi-voucher-' + id.slice(0, 8) + '.pdf')
  const pdf = readFileSync(await file.path(), 'ascii')
  expect(pdf).toMatch(/^%PDF-1\.4/)
  for (const field of [code, id, '30 min', 'USD 0.25', 'How to connect', 'Keep this voucher private.'])
    expect(pdf).toContain(field)
  expect(pdf).not.toContain('0781234567')
  expect(pdf).not.toContain('#v=')
  const offset = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1])
  expect(pdf.slice(offset)).toMatch(/^xref\n/)
}

const test = base.extend({
  baseURL: async ({}, use) => {
    const server = await preview({
      preview: { host: '127.0.0.1', port: 4193, headers: { 'Content-Security-Policy': policy } }
    })
    try {
      await use(server.resolvedUrls.local[0])
    } finally {
      await server.close()
    }
  },
})

test('mobile EcoCash recovers a lost payment response without a second charge', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const payments = []
  let paid = false
  let smsStatus = 'SENDING'
  const ticket = 'BIT-WiFi\nVoucher code: SAMPLE1\nPlan: 30 min\nPaid: USD 0.25'
  const order = { id: '11111111-1111-1111-1111-111111111111', amountCents: 25 }
  await page.route('**/api/v1/packages', route => route.fulfill({ json: {
    checkoutEnabled: true, smsEnabled: true,
    packages: [
      { id: '30-minutes', name: '30 minutes', priceCents: 25, ecocashUsdEligible: true },
      { id: '1-hour', name: '1 hour', priceCents: 35, ecocashUsdEligible: false },
    ]
  } }))
  await page.route('**/api/v1/orders**', route => {
    const req = route.request()
    if (req.method() === 'POST') {
      payments.push(req)
      return route.abort()
    }
    expect(req.headers().authorization).toBe(payments[0].headers().authorization)
    const data = req.url().endsWith('/voucher') ? { code: 'SAMPLE1', ticket, duration: '30 min' }
      : { ...order, state: paid ? 'PAID' : 'AWAITING_VERIFICATION', voucherStatus: paid ? 'ISSUED' : 'WAITING', smsStatus }
    return route.fulfill({ json: { success: true, data } })
  })
  await page.goto('/#plans')
  await page.getByRole('button', { name: /1 hour/ }).click()
  await expect(page.locator('#request-plan')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /30 minutes/ }).click()
  await expect(page.locator('#terms')).toContainText('Ruijie Cloud')
  await expect(page.locator('#terms')).toContainText('SMS')
  await expect(page.locator('#request-plan')).toBeHidden()
  await page.locator('#wallet').fill('1234')
  await page.getByText('Review payment').click()
  await expect(page.locator('.checkout [role=alert]')).toBeVisible()
  await page.locator('#wallet').fill('+263 78 123 4567')
  await page.getByText('Review payment').click()
  await expect(page.locator('.summary')).toContainText('078 123 4567')
  expect(payments).toHaveLength(0)
  await page.getByRole('button',{name:'Pay with EcoCash',exact:true}).click()
  await expect(page.locator('#plan-heading')).toHaveText('Check your payment')
  expect(payments[0].postDataJSON()).toEqual({ packageId: '30-minutes', priceCents: 25, customerPhone: '0781234567' })
  expect(payments[0].headers().authorization).toMatch(/^Bearer [a-f0-9]{64}$/)
  expect(payments[0].headers()['idempotency-key']).toHaveLength(36)
  await page.getByText('Check payment status').click()
  await expect(page.locator('#plan-heading')).toHaveText('Confirm payment on your phone')
  paid = true
  const downloads=[]
  page.on('download',file=>downloads.push(file))
  const automatic=page.waitForEvent('download')
  await page.reload()
  await checkVoucherPdf(await automatic,'SAMPLE1',order.id)
  await expect(page.locator('.checkout output')).toHaveText('SAMPLE1')
  await expect(page.locator('.checkout')).toContainText('sending your voucher by SMS')
  await expect(page.locator('.passhead')).toContainText('30 min')
  smsStatus = 'SUBMITTED'
  await expect(page.locator('.checkout')).toContainText('submitted for SMS')
  if(process.env.CHECKOUT_PREVIEW) await page.screenshot({path:'../backend/.local/voucher-phone.png',animations:'disabled'})
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { window.copiedVoucher = value } },
    })
  })
  const copy = page.locator('[data-go=copy]')
  await expect(copy).toHaveAccessibleName('Copy voucher code')
  await expect(page.getByRole('button', { name: 'Copy',exact:true })).toHaveCount(0)
  const bounds = await copy.boundingBox()
  await copy.locator('svg').click()
  await expect(copy).toHaveAccessibleName('Copied')
  expect(await page.evaluate(() => window.copiedVoucher)).toBe('SAMPLE1')
  expect(await copy.boundingBox()).toEqual(bounds)
  await expect(copy).toHaveAccessibleName('Copy voucher code')
  await page.keyboard.press('Escape')
  smsStatus = 'REVIEW'
  await page.getByRole('button', { name: 'View my order' }).click()
  await expect(page.locator('.checkout output')).toHaveText('SAMPLE1')
  await expect(page.locator('.checkout')).toContainText('unconfirmed')
  await expect(page.locator('.howto')).toContainText('Join the BIT-WiFi network')
  await expect(page.locator('#terms')).not.toContainText('Ignore further payment prompts')
  expect(downloads).toHaveLength(1)
  await page.context().setOffline(true)
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download again' }).click()
  const file = await saved
  await checkVoucherPdf(file, 'SAMPLE1', order.id)
  await page.context().setOffline(false)
  expect(await page.locator('#plan').evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
  await page.getByText('Done').click()
  await expect(page.locator('.resume-order')).toBeHidden()
  expect(payments).toHaveLength(1)
})

test('a displayed voucher stays available without blocking the next package or a reload', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const payments = []
  let reads = 0
  const first = { id: 'first', state: 'PAID', voucherStatus: 'ISSUED', amountCents: 25, smsStatus: 'SUBMITTED' }
  const pending = { id: 'second', state: 'AWAITING_VERIFICATION', amountCents: 50 }
  await page.route('**/api/v1/packages', route => route.fulfill({ json: {
    checkoutEnabled: true, smsEnabled: true,
    packages: [
      { id: '30-minutes', name: '30 minutes', priceCents: 25, ecocashUsdEligible: true },
      { id: '1-day', name: '1 day', priceCents: 50, ecocashUsdEligible: true },
    ],
  } }))
  await page.route('**/api/v1/orders**', route => {
    const req = route.request()
    if (req.method() === 'POST') payments.push(req)
    else reads++
    const data = req.url().endsWith('/voucher') ? { code: 'SAMPLE1', duration: '30 min' }
      : payments.length === 1 ? first : pending
    return route.fulfill({ json: { success: true, data } })
  })
  const plan = page.locator('#plan')
  const close = page.getByRole('button', { name: 'Close plan' })
  const choose = async name => {
    await page.getByRole('button', { name }).click()
    await page.locator('#wallet').fill('0781234567')
    await page.getByText('Review payment').click()
  }
  await page.goto('/#plans')
  await choose(/30 minutes/)
  await page.getByRole('button',{name:'Pay with EcoCash',exact:true}).click()
  await expect(plan.locator('output')).toHaveText('SAMPLE1')
  await expect(plan.locator('[data-go=finish]')).toBeVisible()
  await expect(plan.locator('.journey .done')).toHaveCount(3)
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('SAMPLE1')
  await page.reload()
  await expect(page.locator('.resume-order')).toBeVisible()
  await expect(plan).toBeHidden()
  expect(reads).toBe(1)
  await choose(/1 day/)
  await page.getByText('View previous voucher').click()
  await expect(plan.locator('output')).toHaveText('SAMPLE1')
  await close.click()
  await choose(/1 day/)
  expect(payments).toHaveLength(1)
  await page.getByRole('button',{name:'Pay with EcoCash',exact:true}).click()
  await expect(page.locator('#plan-heading')).toHaveText('Confirm payment on your phone')
  expect(payments[1].postDataJSON().packageId).toBe('1-day')
  expect(payments[1].headers().authorization).not.toBe(payments[0].headers().authorization)
  await close.click()
  await page.getByRole('button', { name: /30 minutes/ }).click()
  await expect(page.locator('#plan-heading')).toHaveText('Confirm payment on your phone')
  await page.reload()
  await expect(page.locator('#plan-heading')).toHaveText('Confirm payment on your phone')
  expect(payments).toHaveLength(2)
})

test('EcoCash waits visibly, checks automatically, handles delays and shows a terminal outcome', async ({ page }) => {
  await page.setViewportSize({width: 375,height: 765})
  const now = Date.now()
  let checks = 0, delay = false, finish = false, release
  const pending = new Promise(resolve => {release=resolve})
  await page.addInitScript(() => {
    sessionStorage.setItem('bitwifi-active-order', JSON.stringify({ token:'f'.repeat(64),expires: Date.now()+86400000 }))
  })
  await page.route('**/api/v1/orders/current',async route=>{
    expect(route.request().method()).toBe('GET')
    checks++
    if(checks===2) await pending
    return route.fulfill({ json:{success:true,data:{id:'11111111-1111-1111-1111-111111111111',createdAt:now-(delay?120000:0),retryAfterMs:delay?0:120000,
      amountCents:25,state:finish?'FAILED':'AWAITING_VERIFICATION',failure:finish?'TIME_OUT':null}} })
  })
  await page.goto('/#plans')
  await expect(page.locator('.guide')).toContainText('PIN on your phone')
  await expect(page.locator('.journey .current')).toHaveText(/Pay/)
  await expect(page.locator('.journey .moving')).toBeVisible()
  await expect(page.locator('.timebox')).toContainText('Retry available in')
  if (process.env.CHECKOUT_PREVIEW) await page.screenshot({ path: '../backend/.local/checkout-phone.png', animations:'disabled' })
  await page.getByRole('button',{name:'Check payment status'}).click()
  await expect(page.locator('[data-go=check]')).toHaveAttribute('aria-busy','true')
  await expect(page.locator('[data-go=check]')).toBeDisabled()
  delay=true
  release()
  await expect(page.locator('#plan-heading')).toHaveText('Your payment is being confirmed')
  await expect(page.locator('.info')).toContainText('send it to this number by SMS')
  await expect(page.locator('.support')).toContainText('#11111111')
  finish=true
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'View my order'}).click()
  await expect(page.locator('#plan-heading')).toHaveText('Payment was unsuccessful')
  await expect(page.locator('.next')).toContainText('If you weren’t charged')
  await expect(page.locator('[data-go=check]')).toHaveCount(0)
  await page.getByText('Back to WiFi plans').click()
  await expect(page.locator('.resume-order')).toBeHidden()
})

test('wallet retry needs 120 seconds and explicit confirmation, then recovers both attempts', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 })
  await page.addInitScript(() => sessionStorage.setItem('bitwifi-active-order', JSON.stringify({token:'d'.repeat(64),expires:Date.now()+86400000})))
  const original={ id:'11111111-1111-1111-1111-111111111111',lastFour:'4567',state:'AWAITING_VERIFICATION',amountCents:25,createdAt:Date.now()-119000 }
  const submissions=[]
  let reads=0, paid=false
  await page.route('**/api/v1/orders/**', route=>{
    const req=route.request()
    expect(req.headers().authorization).toBe('Bearer '+'d'.repeat(64))
    if(req.method()==='POST'){
      submissions.push(req)
      return route.abort()
    }
    if(req.url().endsWith('/voucher')) return route.fulfill({json:{success:true,data:{code:'LATECODE'}}})
    const data=paid?{...original,state:'PAID',voucherStatus:'ISSUED',smsStatus:'SUBMITTED'}:
      submissions.length?{...original,id:'22222222-2222-2222-2222-222222222222',createdAt:Date.now(),retryOf:original.id,retryAfterMs:120000}:
      {...original,retryAfterMs:reads++===0?1500:0}
    return route.fulfill({json:{success:true,data}})
  })
  await page.goto('/#plans')
  const retry=page.getByRole('button',{name:'Try again if you weren\'t charged'})
  await expect(page.locator('.timebox')).toContainText('Retry available in')
  await expect(retry).toHaveCount(0)
  await expect(retry).toBeVisible()
  if (process.env.CHECKOUT_PREVIEW) await page.screenshot({ path:'../backend/.local/retry-offer.png',animations:'disabled' })
  await retry.click()
  const send=page.getByRole('button',{name:'Send new payment request'})
  await expect(send).toBeDisabled()
  await expect(page.locator('.summary')).toContainText('4567')
  await page.getByText('Keep waiting').click()
  await retry.click()
  expect(submissions.length).toBe(0)
  await page.getByRole('checkbox').check()
  if (process.env.CHECKOUT_PREVIEW) await page.screenshot({ path:'../backend/.local/retry-review.png',animations:'disabled' })
  await send.click()
  await expect(page.locator('#plan-heading')).toHaveText('Checking your order')
  await page.reload()
  await expect(page.locator('#plan-heading')).toHaveText('Confirm payment on your phone')
  await expect(retry).toHaveCount(0)
  expect(submissions[0].url()).toMatch(/\/orders\/current\/retry$/)
  expect(submissions[0].postDataJSON()).toEqual({orderId:original.id,notDebited:true})
  expect(submissions[0].headers()['idempotency-key']).toHaveLength(36)
  paid=true
  await page.getByRole('button',{name:'Check payment status'}).click()
  await expect(page.locator('output')).toHaveText('LATECODE')
  await expect(retry).toHaveCount(0)
  expect(submissions.length).toBe(1)
})

test('automatic status checks reveal a verified voucher without tapping refresh', async ({page})=>{
  let reads=0
  await page.addInitScript(() => sessionStorage.setItem('bitwifi-active-order', JSON.stringify({token:'a'.repeat(64),expires:Date.now()+86400000})))
  await page.route('**/api/v1/orders/**', route=>{
    expect(route.request().method()).toBe('GET')
    const data=route.request().url().endsWith('/voucher')?{code:'AUTOCODE'}:(
      ++reads===1?{state:'AWAITING_VERIFICATION',amountCents:25}:{id:'order',state:'PAID',voucherStatus:'ISSUED',smsStatus:'SUBMITTED'})
    return route.fulfill({json:{success:true,data}})
  })
  await page.goto('/#plans')
  await expect(page.locator('.checkout output')).toHaveText('AUTOCODE',{timeout:10000})
  expect(reads).toBe(2)
})

test('partial payments cannot retry and blocked PDF downloads leave the voucher available', async ({page})=>{
  await page.addInitScript(()=>{
    sessionStorage.setItem('bitwifi-active-order',JSON.stringify({token:'b'.repeat(64),expires:Date.now()+86400000}))
    const create=URL.createObjectURL.bind(URL)
    URL.createObjectURL=blob=>{
      if(blob.type==='application/pdf')throw new Error('blocked')
      return create(blob)
    }
  })
  const order={id:'aaaaaaaa-bbbb-cccc-dddd-111111111111',amountCents:25,createdAt:Date.now()-720000,lastFour:'4567',packageId:'30-minutes'}
  let paid=false
  await page.route('**/api/v1/orders/**',route=>{
    expect(route.request().method()).toBe('GET')
    const data=route.request().url().endsWith('/voucher')?{code:'SAVE1',duration:'30 min'}:
      paid?{...order,state:'PAID',voucherStatus:'ISSUED',smsStatus:'FAILED'}:
      {...order,state:'AWAITING_VERIFICATION',partialPayment:true,retryAfterMs:null}
    return route.fulfill({json:{success:true,data}})
  })
  await page.goto('/#plans')
  await expect(page.locator('#plan-heading')).toHaveText('We need to verify your payment')
  await expect(page.locator('[data-go=retry],.timer,.next')).toHaveCount(0)
  paid=true
  await page.locator('[data-go=check]').click()
  await expect(page.locator('.saving.blocked')).toContainText('Download didn’t start')
  await expect(page.locator('.checkrow')).toContainText('SMS failed')
  await page.locator('[data-go=download]').click()
  await expect(page.locator('.passcode')).toHaveText('SAVE1')
})

test('forgotten voucher recovery takes only the original number and never shows a code', async ({page})=>{
  const requests=[]
  await page.setViewportSize({width:320,height:620})
  await page.route('**/api/v1/**',route=>{
    if(route.request().url().endsWith('/packages'))return route.fulfill({json:{packages:[]}})
    requests.push(route.request())
    return route.fulfill({status:202,json:{success:true,data:{accepted:true}}})
  })
  await page.goto('/#plans')
  await page.locator('.retrieve-code').click()
  if (process.env.CHECKOUT_PREVIEW) await page.screenshot({ path: '../backend/.local/recovery-phone.png', animations:'disabled' })
  await page.locator('#recover-phone').fill('0')
  await page.getByRole('button',{name:'Send voucher by SMS'}).click()
  await expect(page.locator('.checkout [role=alert]')).toBeVisible()
  await page.locator('#recover-phone').fill('+263781234567')
  await page.getByRole('button',{name:'Send voucher by SMS'}).click()
  await expect(page.locator('#terms')).toContainText('4567')
  await expect(page.locator('#terms')).not.toContainText('0781234567')
  await expect(page.locator('#plan-heading')).toHaveText('Request received!')
  await expect(page.locator('#terms')).toContainText('by SMS')
  await expect(page.locator('#terms')).toContainText('within 10 minutes')
  await expect(page.locator('.sms-confirmation .checkout-badge > svg')).toBeVisible()
  await expect(page.locator('.sms-animation')).toHaveCount(0)
  await expect(page.locator('.checkout')).toHaveText('Done')
  await expect(page.locator('.checkout output')).toHaveCount(0)
  expect(requests).toHaveLength(1)
  expect(requests[0].url()).toMatch(/\/vouchers\/recover$/)
  expect(requests[0].postDataJSON()).toEqual({customerPhone:'0781234567'})
  await page.getByRole('button',{name:'Done'}).click()
  await page.getByRole('button',{name:'Get help'}).click()
  await page.getByText('I need help with my voucher').click()
  await page.locator('.recover-help').click()
  await expect(page.locator('#recover-phone')).toBeVisible()
  expect(await page.locator('#plan').evaluate(d=>d.scrollWidth<=d.clientWidth)).toBe(true)
})

test('SMS waits show Zimbabwe time, block early retries and never auto-send', async ({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.clock.install({time:new Date('2026-12-26T14:30:00Z')})
  await page.route('**/api/v1/packages',r=>r.fulfill({json:{packages:[]}}))
  let requests=0
  await page.route('**/api/v1/vouchers/recover',r=>{
    requests++
    if(requests===3) return r.fulfill({status:202,json:{data:{accepted:true}}})
    const daily=requests===1
    return r.fulfill({status:429,headers:{'Retry-After':daily?'86400':'5'},json:{
      success:false,reason:daily?'DAILY':'COOLDOWN',retryAt:Date.parse(daily?'2026-12-27T14:30:00Z':'2026-12-27T14:30:05Z')
    }})
  })
  await page.goto('/#recover')
  const input=page.locator('#recover-phone')
  const send=page.locator('.sms-wait + button')
  await input.fill('0781234567')
  await send.click()
  await expect(page.locator('#plan-heading')).toHaveText('SMS limit reached')
  await expect(page.locator('.sms-wait')).toContainText(/27 Dec.*04:30:00 pm/i)
  await expect(send).toBeDisabled()
  await expect(page.locator('.sms-confirmation')).toHaveCount(0)
  await page.clock.fastForward(3600000)
  await input.press('Enter')
  expect(requests).toBe(1)
  if(process.env.CHECKOUT_PREVIEW)await page.screenshot({path:'../backend/.local/sms-limit-phone.png'})
  await input.fill('0781234568')
  await expect(send).toBeEnabled()
  await input.fill('+263781234567')
  await expect(send).toBeDisabled()
  await page.clock.fastForward(23*3600000+1000)
  await expect(send).toBeEnabled()
  await expect(page.locator('.sms-wait')).toContainText('another SMS now')
  expect(requests).toBe(1)
  await send.click()
  await expect(page.locator('#plan-heading')).toHaveText('Please wait')
  await expect(send).toBeDisabled()
  await page.clock.fastForward(6000)
  await expect(send).toHaveText('Send voucher by SMS')
  expect(requests).toBe(2)
  await send.click()
  await expect(page.locator('#plan-heading')).toHaveText('Request received!')
  expect(requests).toBe(3)
})

test('SMS network rate limit applies across numbers and has no success animation',async({page})=>{
  await page.route('**/api/v1/packages',r=>r.fulfill({json:{packages:[]}}))
  await page.route('**/api/v1/vouchers/recover',r=>r.fulfill({status:429,json:{message:'Please wait a minute.'}}))
  await page.goto('/#recover')
  await page.locator('#recover-phone').fill('0781234567')
  await page.getByText('Send voucher by SMS').click()
  await expect(page.locator('#terms')).toContainText('network')
  await page.locator('#recover-phone').fill('0781234568')
  await expect(page.locator('.sms-wait + button')).toBeDisabled()
  await expect(page.locator('.sms-confirmation')).toHaveCount(0)
})

test('SMS confirmation plays Email Sent only for accepted requests and cleans up on close', async ({page})=>{
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.emulateMedia({reducedMotion:'no-preference'})
  await page.setViewportSize({width:360,height:740})
  let accepted=false
  await page.route('**/api/v1/packages',r=>r.fulfill({json:{packages:[]}}))
  await page.route('**/api/v1/vouchers/recover',r=>r.fulfill({status:accepted?202:503,json:{data:{accepted}}}))
  await page.goto('/#recover')
  const send=page.getByRole('button',{name:'Send voucher by SMS'})
  await page.locator('#recover-phone').fill('0781234567')
  await send.click()
  await expect(page.locator('.checkout [role=alert]')).toContainText('SMS request')
  await expect(page.locator('.sms-confirmation')).toHaveCount(0)
  accepted=true
  await send.click()
  const animation=page.locator('.sms-animation svg')
  await expect(animation).toBeVisible()
  await expect(page.getByRole('button',{name:'Done'})).toBeFocused()
  if(process.env.CHECKOUT_PREVIEW){
    await page.waitForTimeout(2800)
    await page.screenshot({path:'../backend/.local/sms-success-phone.png'})
  }
  await page.getByRole('button',{name:'Done'}).click()
  await expect(animation).toHaveCount(0)
  await expect(page.locator('#plan')).not.toHaveClass(/sms-confirmation/)
  expect(errors).toEqual([])
  await page.locator('.retrieve-code').evaluate(button=>button.scrollIntoView({behavior:'instant',block:'center'}))
  await page.locator('.retrieve-code').click()
  expect(errors).toEqual([])
  await expect(send).toBeVisible()
  await page.route('**/animations/email-sent.json',r=>r.abort())
  await page.locator('#recover-phone').fill('0781234567')
  await send.click()
  await expect(page.locator('.sms-confirmation .checkout-badge > svg')).toBeVisible()
  await expect(page.locator('.sms-animation')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Done'})).toBeVisible()
})

test('private SMS link opens once on demand, then downloads offline without a payment', async ({page})=>{
  const key='A1_3-a'+'B'.repeat(16)
  const ticket='BIT-WiFi voucher: PRIVATE1'
  const id='22222222-2222-2222-2222-222222222222'
  const calls=[]
  await page.setViewportSize({width:360,height:740})
  await page.route('**/api/v1/**',route=>{
    const req=route.request()
    if(req.url().endsWith('/packages'))return route.fulfill({json:{packages:[]}})
    calls.push(req)
    if(calls.length>1)return route.fulfill({status:410,json:{success:false}})
    return route.fulfill({json:{success:true,data:{code:'PRIVATE1',duration:'30 min',amountCents:25,id,ticket}}})
  })
  await page.goto('/#v='+key)
  const view=page.getByRole('button',{name:'View voucher'})
  await expect(view).toBeVisible()
  expect(page.url()).not.toContain(key)
  expect(calls).toHaveLength(0)
  await view.click()
  await expect(page.locator('.checkout output')).toHaveText('PRIVATE1')
  expect(calls).toHaveLength(1)
  expect(calls[0].url()).toMatch(/\/api\/v1\/vouchers\/view$/)
  expect(calls[0].postDataJSON()).toEqual({key})
  expect(await page.evaluate(()=>JSON.stringify(sessionStorage)+JSON.stringify(localStorage))).not.toContain(key)
  if(process.env.CHECKOUT_PREVIEW) await page.screenshot({path:'../backend/.local/recovered-phone.png',animations:'disabled'})
  await page.setViewportSize({width:320,height:680})
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await page.locator('.voucher-field button').click()
  await expect(page.locator('.copy-hint')).toContainText('selected code')
  expect(await page.evaluate(() => window.getSelection().toString())).toBe('PRIVATE1')
  expect(await page.locator('#plan').evaluate(d => d.scrollWidth <= d.clientWidth)).toBe(true)
  await page.context().setOffline(true)
  const saved=page.waitForEvent('download')
  await page.getByRole('button',{name:'Download voucher'}).click()
  const file=await saved
  await checkVoucherPdf(file, 'PRIVATE1', id)
  await page.context().setOffline(false)
  await page.getByText('I saved my code · Finish').click()
  await page.goto('/#v='+key)
  await view.click()
  await expect(page.locator('#plan-heading')).toHaveText('Link unavailable')
  await expect(page.locator('.checkout output')).toHaveCount(0)
  await page.locator('.checkout').getByText('Recover my voucher').click()
  await expect(page.locator('#recover-phone')).toBeVisible()
  expect(calls).toHaveLength(2)
})

test('retired pilot paths only load the public site without private API requests', async ({ page }) => {
  const redirects = readFileSync('dist/_redirects', 'utf8').trim().split(/\r?\n/)
  expect(redirects).toContain('/pilot / 301')
  expect(redirects).toContain('/pilot/* / 301')
  const requests = []
  page.on('request', request => {
    if (request.url().includes('/pilot/api/')) requests.push(request.url())
  })
  await page.addInitScript(() => sessionStorage.setItem('pilot-key', 'retired-test-key'))
  await page.setViewportSize({ width: 375, height: 750 })
  // Vite preview serves the SPA fallback without applying Pages redirects.
  for (const path of ['/pilot', '/pilot/']) {
    await page.goto(path)
    await expect(page.locator('.retrieve-code')).toBeVisible()
    await expect(page.locator('.pilot, .pilot-open, #access')).toHaveCount(0)
    await expect(page.locator('#plan')).not.toBeVisible()
  }
  expect(requests).toEqual([])
})

test('welcome, on-demand illustrations, and motion', async ({ page }) => {
  const images = []
  page.on('request', req => {
    if (req.url().endsWith('.webp')) images.push(req.url())
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await expect(page.locator('.splash')).toBeVisible()
  const ring = page.locator('.splash-wave svg path[stroke]').first()
  await expect(ring).toBeVisible()
  const start = await ring.getAttribute('d')
  await expect.poll(() => ring.getAttribute('d')).not.toBe(start)
  // Sample every frame so a slower polling interval cannot miss the 450 ms fade.
  await page.waitForFunction(() => document.querySelector('.splash.leaving') !== null, undefined, { polling: 'raf', timeout: 5000 })
  await expect(page.locator('.splash')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('You’re online.')
  expect(images).toHaveLength(1)
  await expect(page.getByRole('link', { name: /Speed test/ })).toHaveAttribute('href', 'https://speed.cloudflare.com/')
  const next = page.getByRole('button', { name: 'Next image' })
  const selected = page.locator('#scenery img:last-child')
  await next.click()
  await expect(selected).toHaveAttribute('src', '/images/stars.webp')
  await next.click()
  await expect(selected).toHaveAttribute('src', '/images/globe.webp')
  await next.click()
  await expect(selected).toHaveAttribute('src', '/images/orbit.webp')
  await page.getByRole('button', { name: 'Previous image' }).click()
  await expect(selected).toHaveAttribute('src', '/images/globe.webp')
  await page.getByRole('button', { name: 'The Milky Way' }).click()
  await expect(selected).toHaveAttribute('src', '/images/stars.webp')
  await expect(page.locator('.dots [aria-current]')).toHaveAccessibleName('The Milky Way')
  await page.getByText('Explore plans').click()
  await expect(page.locator('article').first()).toHaveCSS('opacity', '1')
  await expect(page.locator('nav [aria-current]')).toHaveText('Wi-Fi plans')
})

test('welcome skips on interaction and deep links', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#home')
  await expect(page.locator('.splash')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.locator('.splash')).toHaveCount(0, { timeout: 500 })
  await page.goto('/?test#plans')
  await expect(page.locator('.splash')).toHaveCount(0)
})

test('mobile hero centers the message, actions and gallery on ordinary visits', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Connected')
  await page.evaluate(() => document.fonts.ready)
  for (const [width, height] of [[320, 568], [375, 667], [390, 844], [430, 932], [768, 1024]]) {
    await page.setViewportSize({ width, height })
    const message = await page.locator('.message').boundingBox()
    expect(message.y + message.height / 2).toBeCloseTo(height / 2, 0)
    for (const selector of ['.status', 'h1', '.message p', '.actions', '.gallery']) {
      const box = await page.locator(selector).boundingBox()
      expect(box.x + box.width / 2).toBeCloseTo(width / 2, 0)
    }
    const left = await page.locator('.actions .primary').boundingBox()
    const right = await page.locator('.actions a.glass').boundingBox()
    expect(left.width).toBeCloseTo(right.width, 0)
    expect(left.x).toBeCloseTo(width - right.x - right.width, 0)
    expect(left.y + left.height).toBeLessThan((await page.locator('.gallery').boundingBox()).y)
  }
})

test('mobile hero moves up only while the holiday celebration is visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-12-31T22:00:00Z')) // 1 January in Harare
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const centerY = async () => {
    const box = await page.locator('.message').boundingBox()
    return box.y + box.height / 2
  }
  await expect(page.locator('.rocket svg')).toBeVisible()
  await expect.poll(centerY).toBeLessThan(260)
  await expect(page.locator('.celebration')).toHaveCount(0, { timeout: 7500 })
  await expect.poll(centerY).toBeCloseTo(422, 0)
})

test('a tap on Explore plans during the celebration still opens the plans', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.clock.setFixedTime(new Date('2026-12-25T10:00:00Z'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/?login=success')
  // Slow the real transition so the press reliably starts while the link is moving.
  await page.waitForFunction(() => {
    const slide = document.querySelector('.hero-inner').getAnimations()
      .find(animation => animation.transitionProperty === 'grid-template-rows')
    if (!slide) return false
    slide.playbackRate = .25
    return true
  }, undefined, { timeout: 6500 })
  await expect(page.locator('.rocket svg')).toBeVisible()
  await page.getByText('Explore plans').click({ force: true, delay: 350 })
  await expect(page).toHaveURL('/#plans')
  await expect(page.locator('.celebration')).toHaveCount(0)
})

test('the homepage celebrates from 24 December through the last second of 31 January in Harare', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-23T22:00:00Z'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const requests = []
  page.on('request', request => {
    if (/\/(confetti|rocket)\.json/.test(request.url())) requests.push(request.url())
  })
  await page.goto('/')
  await expect(page.locator('.rocket svg')).toBeVisible()
  await expect(page.locator('.confetti svg')).toBeVisible()
  await expect(page.locator('.celebration')).toHaveCount(0, { timeout: 7500 })
  expect(requests).toHaveLength(2)
  await page.clock.setFixedTime(new Date('2027-01-31T21:59:59Z'))
  await page.reload()
  await expect(page.locator('.rocket svg')).toBeVisible()
  await expect(page.locator('.confetti svg')).toBeVisible()
  expect(requests).toHaveLength(4)
  await page.getByRole('link', { name: 'FAQs' }).click()
  await expect(page.locator('#faq .chatbot svg')).toBeVisible()
})

test('FAQ chatbot keeps moving after its first cycle', async ({ page }) => {
  const { ip, op, fr } = JSON.parse(readFileSync('public/animations/chatbot.json', 'utf8'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/#faq')
  const robot = page.locator('#faq .chatbot svg')
  await expect(robot).toBeInViewport()
  await page.waitForTimeout((op - ip) * 1000 / fr + 500)
  const frame = () => robot.evaluate(svg => svg.innerHTML)
  const initial = await frame()
  await expect.poll(async () => (await frame()) !== initial).toBe(true)
})

test('ordinary dates and reduced motion skip holiday assets', async ({ page }) => {
  const requests = []
  page.on('request', request => {
    if (/\/(confetti|rocket)\.json/.test(request.url())) requests.push(request.url())
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const time of ['2026-12-23T21:59:59Z', '2027-01-31T22:00:00Z']) {
    await page.clock.setFixedTime(new Date(time))
    await page.goto('/?login=success')
    await expect(page).toHaveURL('/')
    await expect(page.locator('.splash')).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveText('Connected')
  }
  await page.clock.setFixedTime(new Date('2027-12-25T09:00:00Z'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/?login=success')
  await expect(page.getByRole('status')).toHaveText('Connected')
  expect(requests).toHaveLength(0)
})

test('all public prices match the package migrations and WhatsApp voucher details', async ({ page }) => {
  const catalog = new Map()
  const sql = readFileSync('../backend/database/migrations/004_package_prices.sql', 'utf8')
  for (const [, id, duration, cents] of sql.matchAll(/\('([^']+)', '([^']+)', \d+, (\d+)\)/g)) {
    catalog.set(id, { duration, cents })
  }
  const retirement = readFileSync('../backend/database/migrations/007_retire_five_day_pass.sql', 'utf8')
  for (const [, id] of retirement.matchAll(/SET active = false WHERE id = '([^']+)'/g)) {
    catalog.delete(id)
  }
  expect(catalog.size).toBe(8)
  await page.goto('/#plans')
  await expect(page.locator('#passes')).not.toContainText('2 hours')
  await expect(page.locator('#passes')).not.toContainText('5 days')
  await expect(page.locator('#passes button')).toHaveCount(catalog.size)
  for (const { duration, cents } of catalog.values()) {
    const card = page.locator('article').filter({ hasText: duration })
    await expect(card.locator('.pass-name')).toHaveText(duration)
    const price = '$' + (Number(cents) / 100).toFixed(2)
    await expect(card.locator('strong')).toHaveText(price)
    await card.getByRole('button').click()
    await expect(page.getByRole('dialog')).toHaveAccessibleName(duration + ' · ' + price)
    const request = new URL(await page.locator('#request-plan').getAttribute('href'))
    expect(request.origin + request.pathname).toBe('https://wa.me/263783948647')
    expect(request.searchParams.get('text')).toContain(`${duration} (${price} USD)`)
    await expect(page.locator('#plan .plan-call')).toHaveAttribute('href', 'tel:+263783948647')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
})

test('location, coverage and contact links are accessible from the main menu', async ({ page }) => {
  await page.goto('/')
  await page.locator('nav').getByText('About').click()
  await expect(page.locator('#about-title')).toBeInViewport()
  const map = new URL(await page.locator('.location').getAttribute('href'))
  expect(map.origin + map.pathname).toBe('https://www.google.com/maps/search/')
  expect(map.searchParams.get('query')).toBe('Hillside Extension, Masvingo, Zimbabwe')
  await expect(page.locator('#about .text-link')).toHaveAttribute('href', /^https:\/\/wa\.me\/263783948647\?text=.*coverage/)
  await expect(page.locator('.family a')).toHaveAttribute('href', /^https:\/\/wa\.me\/263783948647\?text=.*Family/)
  await page.getByText('How do I pay for a voucher?').click()
  await expect(page.locator('#faq details[open]')).toContainText('EcoCash')
  await page.locator('#faq details[open] a').click()
  await expect(page.locator('#contact address')).toBeInViewport()
  await page.setViewportSize({ width: 320, height: 568 })
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.locator('nav').getByText('Contact').click()
  await expect(page.locator('#contact address')).toBeInViewport()
  await page.getByRole('button', { name: 'Get help' }).click()
  for (const section of ['#contact', '#support']) {
    await expect(page.locator(section + ' a[href="tel:+263783948647"]')).toContainText('+263 78 394 8647')
    await expect(page.locator(section + ' a[href="https://wa.me/263783948647"]')).toHaveText('Chat on WhatsApp', { ignoreCase: true })
  }
})

test('captive HTML response, retry and loss of network', async ({ page, context }) => {
  await page.route('**/online.txt', route => route.fulfill({ contentType: 'text/html', body: '<p>Sign in</p>' }), { times: 1 })
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Connection unconfirmed')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('status')).toHaveText('Connected')
  await context.setOffline(true)
  await expect(page.getByRole('status')).toHaveText('Offline')
  await context.setOffline(false)
  await expect(page.getByRole('status')).toHaveText('Connected')
})

test('mobile navigation, FAQ, help and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.splash')).toHaveCount(0)
  await expect(page.locator('h1')).toHaveCSS('animation-name', 'none')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('link', { name: 'FAQs' }).click()
  await expect(page.getByRole('navigation')).toBeHidden()
  await page.locator('#faq summary').first().click()
  await expect(page.locator('#faq details p').first()).toBeVisible()
  await page.getByText('Get connection help').click()
  await page.locator('#support summary').first().click()
  await expect(page.locator('#support details p').first()).toBeVisible()
  await page.getByLabel('Close help').click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  for (const width of [320, 350, 390, 700, 768, 820, 821, 920, 961, 1041, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    const sizes = await page.locator('.pass').evaluateAll(cards => cards.map(card => card.offsetHeight))
    expect(Math.max(...sizes) - Math.min(...sizes), `Card height variation at ${width}px`).toBeLessThan(2)
  }
})
