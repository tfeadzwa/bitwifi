// The sign-in URL and session stay on Ruijie. The only external origin is BIT-WiFi.
const site = 'https://bitwifi.co.zw'
const $ = (id) => document.getElementById(id)
const paths = {
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  moon: 'M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z',
  headset: 'M3 16v-5a9 9 0 0 1 18 0v7q0 4-4 4h-4M3 12h4v6H4q-1 0-1-2m18-4h-4v6h4',
  wifi: 'M2 8q10-9 20 0M5 12q7-6 14 0m-11 4q4-4 8 0m-4 4h.01',
  ticket: 'M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  check: 'm4 12 5 5L20 6',
  phone: 'M3 4q0-2 2-2h3l2 6-3 2q2 5 7 7l2-3 6 2v3q0 2-2 2C11 21 3 13 3 4Z',
  message: 'M5 3h14q3 0 3 3v9q0 3-3 3H8l-6 4V6q0-3 3-3ZM7 9h10M7 13h6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  timer: 'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0M10 2h4m4 6 2-2m-8 8 3-4',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  days: 'M3 17h18M6 21h12m0-8a6 6 0 0 0-12 0m6-10v1m-9 2 1 1m16 0 1-1M2 13h1m18 0h1',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M8 15h3m3 0h2',
  mobile: 'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2Zm4 16h2',
  loading: 'M22 12A10 10 0 1 1 12 2',
  alert: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01',
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', paths[name])
  svg.append(path)
  for (const [attr, value] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'stroke-width': 2,
    'aria-hidden': 'true',
  }))
    svg.setAttribute(attr, value)
  return svg
}
function el(tag, cls, text) {
  const node = document.createElement(tag)
  node.className = cls
  if (text) node.textContent = text
  return node
}
function session() {
  let search = location.search
  try {
    search = window.top.location.search || search
  } catch {
    /* Ruijie preview frame */
  }
  for (const [key, value] of new URLSearchParams(search))
    if (key.toLowerCase() === 'sessionid') return value
  return ''
}
let config,
  lang = 0,
  dark = false,
  plans = [],
  selected,
  direct = false,
  sms = false
let timer,
  loading = false,
  checking = false,
  loggingIn = false,
  activeOrder,
  storageKey
const t = (key) => copy[key][lang]
const money = (p) => '$' + (p.priceCents / 100).toFixed(2)
const duration = (p) =>
  lang
    ? p.name
        .replace(/minutes?/, 'min')
        .replace(/hour/, 'hora')
        .replace(/day/, 'día')
        .replace(/week/, 'semana')
        .replace(/month/, 'mes')
    : p.name
const sessionId = session()
const preview = location.protocol === 'file:'
const securePortal = !!sessionId && location.protocol === 'https:' && window.isSecureContext

function theme() {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  $('theme').setAttribute('aria-label', t(dark ? 'light' : 'dark'))
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'))
}
function translate() {
  document.documentElement.lang = lang ? 'es' : 'en'
  $('language').textContent = lang ? 'EN' : 'ES'
  $('language').setAttribute('aria-label', lang ? 'English' : 'Español')
  $('voucher_code').placeholder = t('placeholder')
  document.querySelectorAll('[data-copy]').forEach((node) => (node.textContent = t(node.dataset.copy)))
  document.querySelector('.help').setAttribute('aria-label', t('help'))
  theme()
}
function show(panel) {
  clearTimeout(timer)
  $('plans').hidden = panel !== 'plans'
  $('step').hidden = panel !== 'step'
  $('panel').hidden = panel === 'connected'
  $('recover').hidden = !!activeOrder && !issuedCode
  $('login_msg').textContent = ''
  if (panel !== 'step') $('step').replaceChildren()
}
function step(title, note, symbol) {
  show('step')
  const circle = el('div', 'symbol large ' + symbol)
  circle.append(icon(symbol))
  $('step').replaceChildren(circle, el('h2', '', title), el('p', 'note', note))
}
function action(label, fn, secondary = false) {
  const b = el('button', secondary ? 'link' : 'primary', label)
  b.type = 'button'
  b.onclick = fn
  $('step').append(b)
  return b
}
function lock(value) {
  for (const id of ['language', 'login_btn', 'voucher_code', 'recover', 'continue', 'refresh'])
    $(id).disabled = value
  $('step').inert = value
}
async function request(path, data, auth, key) {
  if (preview && path !== 'packages') throw Error('Preview only')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), key ? 45000 : 12000)
  try {
    const res = await fetch(site + '/api/v1/' + path, {
      method: data ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      headers: {
        ...(auth ? { Authorization: 'Bearer ' + auth } : {}),
        ...(data ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: controller.signal,
    })
    const json = await res.json()
    if (!res.ok || json.success === false)
      throw Object.assign(new Error('Request failed'), { status: res.status, retry: json.retryAfter })
    if (path !== 'packages' && json.success !== true) throw Error('Invalid response')
    return json.data || json
  } finally {
    clearTimeout(timeout)
  }
}
function select(plan) {
  selected = plan
  for (const card of $('grid').children)
    card.classList.toggle('selected', card.querySelector('input').checked)
  $('continue').firstElementChild.textContent = t('next')
}
function renderPlans() {
  $('grid').replaceChildren()
  $('continue').hidden = $('refresh').hidden = true
  $('availability').textContent = ''
  if (loading) {
    $('availability').textContent = t('loading')
    return
  }
  if (!plans.length || (!preview && !direct)) {
    $('availability').textContent = t(unreachable ? 'unavailable' : !plans.length ? 'paused' : 'secure')
    $('refresh').hidden = false
    return
  }
  if (!plans.includes(selected)) selected = plans.find((p) => p.id === '1-day') || plans[0]
  for (const p of plans) {
    const label = el('label', 'pass')
    const radio = el('input', '')
    radio.type = 'radio'
    radio.name = 'plan'
    radio.checked = p === selected
    radio.onchange = () => select(p)
    const mark = el('span', 'mark')
    mark.append(icon('check'))
    const badge = el('div', 'symbol')
    const m = p.durationMinutes
    badge.append(
      icon(
        m < 60
          ? 'timer'
          : m < 1440
            ? 'clock'
            : m === 1440
              ? 'sun'
              : m < 10080
                ? 'days'
                : m >= 43200
                  ? 'moon'
                  : 'calendar',
      ),
    )
    label.append(radio, badge, el('span', '', duration(p)), el('strong', '', money(p)), mark)
    $('grid').append(label)
  }
  select(selected)
  $('continue').hidden = false
}
let unreachable = false
async function catalog() {
  if (loading) return
  loading = true
  renderPlans()
  try {
    const result = await request('packages')
    if (!Array.isArray(result.packages)) throw Error()
    unreachable = false
    sms = result.smsEnabled === true
    // A restricted captive browser can keep the token in memory when SMS provides a backup.
    direct = securePortal && result.portalCheckout === true && (!!storageKey || sms)
    plans =
      result.checkoutEnabled === true
        ? result.packages.filter(
            (p) =>
              p.ecocashUsdEligible === true &&
              p.currency === 'USD' &&
              Number.isSafeInteger(p.priceCents) &&
              p.priceCents > 0 &&
              typeof p.name === 'string' &&
              typeof p.id === 'string',
          )
        : []
  } catch {
    unreachable = true
    plans = []
    direct = false
  } finally {
    loading = false
    renderPlans()
  }
}
function backToPlans() {
  if (issuedCode) return show('connected')
  if (activeOrder) return resume()
  show('plans')
  renderPlans()
}
function focusCode() {
  backToPlans()
  $('voucher_code').focus()
}
function revealPanel() {
  const panel = $('panel')
  if (panel.getBoundingClientRect().bottom > window.innerHeight)
    panel.scrollIntoView({ block: 'nearest' })
}
// Keep the Ruijie Cloud Auth request on the portal origin. Never send a session to checkout.
async function login(event) {
  if (event) event.preventDefault()
  if (loggingIn || checking) return
  const account = $('voucher_code').value.trim()
  const msg = $('login_msg')
  if (!account) {
    $('voucher_code').focus()
    return
  }
  if (
    !sessionId ||
    !config.custom_html.login_options.includes('voucher') ||
    !/^https?:$/.test(location.protocol)
  ) {
    msg.textContent = t('preview')
    return
  }
  clearTimeout(timer)
  loggingIn = true
  lock(true)
  msg.textContent = ''
  $('login_btn').firstElementChild.textContent = t('connecting')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 16000)
  try {
    const res = await fetch('/api/auth/general', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lang: lang ? 'es_ES' : 'en_US',
        authType: 'voucher',
        sessionId,
        account,
      }),
      signal: controller.signal,
      redirect: 'error',
    })
    const result = await res.json()
    if (!res.ok || !result.success || !result.result?.logonUrl) {
      msg.textContent = (typeof result.message === 'string' && result.message) || t('loginError')
      return
    }
    const url = new URL(result.result.logonUrl, location.href)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw Error()
    if (issuedCode && issuedCode === account) clearOrder()
    location.assign(url.href)
  } catch {
    msg.textContent = t('loginError')
  } finally {
    clearTimeout(timeout)
    loggingIn = false
    lock(false)
    $('login_btn').firstElementChild.textContent = t('connect')
    if (activeOrder && !issuedCode && $('step').querySelector('.loading'))
      timer = setTimeout(resume, 5000)
  }
}
function phoneForm(recovery = false, initial = '') {
  if (!preview && (!direct || (recovery && !sms))) {
    step(t(recovery ? 'recover' : 'next'), t(recovery ? 'noRecovery' : 'secure'), 'alert')
    action(t('back'), backToPlans, true)
    return
  }
  const p = selected
  step(
    recovery ? t('recover') : duration(p) + ' · ' + money(p),
    preview ? t('demo') : t(recovery ? 'recovery' : sms ? 'receive' : 'noSms'),
    recovery ? 'message' : 'mobile',
  )
  const form = el('form', '')
  const label = el('label', '', t('phone'))
  label.htmlFor = 'wallet'
  const input = el('input', '')
  input.id = 'wallet'
  input.type = 'tel'
  input.autocomplete = 'tel'
  input.placeholder = '077 123 4567'
  input.maxLength = 20
  input.value = initial || (preview ? '0781234567' : '')
  const error = el('p', '')
  error.setAttribute('role', 'alert')
  const submit = el('button', 'primary', t(recovery ? 'sms' : 'review'))
  form.append(label, input, error, submit)
  $('step').append(form)
  const back = action(t('back'), backToPlans, true)
  revealPanel()
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (submit.disabled || loggingIn || checking) return
    if (preview && recovery) return focusCode()
    const phone = input.value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
    if (!/^07[789]\d{7}$/.test(phone) || ['0770000000', '0777777777'].includes(phone)) {
      error.textContent = t('invalid')
      input.focus()
      return
    }
    if (!recovery) {
      step(
        t('confirm'),
        duration(p) + ' · USD ' + money(p) + ' · ' + phone + '. ' + t('details'),
        'ticket',
      )
      if (preview) {
        action(t('demoButton'), () => {
          step(t('demoTitle'), t('demoResult'), 'check')
          action(t('back'), backToPlans)
        })
      } else action(t('send') + ' USD ' + money(p), () => pay(p, phone))
      action(t('edit'), () => phoneForm(false, phone), true)
      return
    }
    lock(true)
    back.hidden = true
    submit.disabled = input.disabled = true
    try {
      await request('vouchers/recover', { customerPhone: phone })
      step(t('sent'), t('inbox'), 'check')
      action(t('use'), focusCode)
    } catch (e) {
      error.textContent =
        e.status === 429 ? t('waitSms') + (e.retry ? ' (' + e.retry + 's)' : '') : t('smsError')
      action(t('use'), focusCode, true)
    } finally {
      lock(false)
    }
  }
}
let issuedCode = ''
function clearOrder() {
  activeOrder = undefined
  issuedCode = ''
  try {
    if (storageKey) sessionStorage.removeItem(storageKey)
  } catch {
    /* Storage unavailable */
  }
  $('recover').hidden = false
}
async function setupStorage() {
  if (!sessionId || location.protocol !== 'https:' || !window.isSecureContext || !crypto.subtle) return
  try {
    // Only restore a purchase for the same Ruijie sign-in session in the same tab.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId))
    const key = 'bitwifi-order-' + hex(new Uint8Array(digest))
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (saved && /^[0-9a-f]{64}$/.test(saved.token) && saved.expires > Date.now()) activeOrder = saved
    else sessionStorage.removeItem(key)
    storageKey = key
  } catch {
    /* Payment can still run in memory with SMS enabled. */
  }
}
function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return hex(bytes).replace(/^(.{8})(.{4})(.{4})(.{4})(.+)$/, '$1-$2-$3-$4-$5')
}
function pay(p, phone) {
  if (preview || !direct || activeOrder || checking || loggingIn) return
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const order = { token, expires: Date.now() + 86400000 }
  try {
    if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(order))
  } catch {
    storageKey = undefined
    if (!sms) {
      step(t('next'), t('secure'), 'alert')
      action(t('back'), backToPlans, true)
      return
    }
  }
  activeOrder = order
  check({ packageId: p.id, priceCents: p.priceCents, customerPhone: phone })
}
function resume() {
  if (activeOrder && !checking) check()
}
function restart() {
  clearOrder()
  misses = 0
  show('plans')
  catalog()
}
function status(title, message, symbol, id, retry = 0) {
  step(t(title), t(message), symbol)
  if (id) $('step').append(el('small', '', t('order') + ' ' + id))
  action(t('resume'), resume)
  if (retry) timer = setTimeout(resume, retry)
}
let misses = 0
async function check(data) {
  if (checking || loggingIn || !activeOrder) return
  checking = true
  lock(true)
  clearTimeout(timer)
  const { token, expires } = activeOrder
  if (data || $('step').hidden || !$('step').querySelector('.loading'))
    step(t(data ? 'wait' : 'checking'), t(data ? 'prompt' : 'pending'), 'loading')
  let code
  try {
    // A lost response is resolved via the private status endpoint. Never replay a charge.
    const order = await request(
      data ? 'orders' : 'orders/current',
      data,
      token,
      data ? uuid() : undefined,
    )
    const { state, id, voucherStatus } = order
    if (state === 'PAID' && voucherStatus === 'ISSUED') {
      const result = await request('orders/' + encodeURIComponent(id) + '/voucher', null, token)
      if (typeof result.code !== 'string' || !result.code.trim()) throw Error()
      code = result.code
    } else if (state === 'FAILED') {
      step(t('failed'), t('rejected'), 'alert')
      action(t('back'), restart)
    } else if (state === 'REVIEW_REQUIRED' || voucherStatus === 'REVIEW') {
      status('reviewOrder', 'checkWithUs', 'alert', id)
    } else {
      const paid = state === 'PAID'
      const age = Date.now() - (expires - 86400000)
      status(
        paid ? 'paid' : age > 120000 ? 'checking' : 'wait',
        paid ? 'issuing' : age > 120000 ? 'pending' : 'prompt',
        'loading',
        id,
        age > 600000 ? 0 : age > 120000 ? 15000 : 5000,
      )
    }
    misses = 0
  } catch (e) {
    if (data && [400, 403, 409, 429].includes(e.status)) {
      step(t('failed'), t('rejected'), 'alert')
      action(t('back'), restart)
    } else if (e.status === 404 && Date.now() - (expires - 86400000) > 120000) {
      status('missing', 'saved', 'alert')
      action(t('back'), restart, true)
    } else {
      misses++
      status('checking', 'delayed', 'alert', '', misses <= 5 ? misses * 5000 : 0)
    }
  } finally {
    checking = false
    lock(false)
  }
  if (code) {
    issuedCode = code
    show('connected')
    $('receipt').textContent = t('ready')
    $('voucher_code').value = code
    $('login_form').scrollIntoView({ block: 'nearest' })
    if (!activeOrder.attempted) {
      activeOrder.attempted = true
      try {
        if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(activeOrder))
      } catch {
        /* Manual login remains available */
      }
      login()
    }
  }
}
async function start(data) {
  if (config) return
  config = data
  document.querySelectorAll('[data-icon]').forEach((node) => node.replaceWith(icon(node.dataset.icon)))
  try {
    dark = localStorage.getItem('bit-wifi-theme') === 'dark'
  } catch {
    /* Optional preference */
  }
  translate()
  $('theme').onclick = () => {
    dark = !dark
    theme()
    try {
      localStorage.setItem('bit-wifi-theme', dark ? 'dark' : 'light')
    } catch {
      /* Optional preference */
    }
  }
  $('language').onclick = () => {
    lang = 1 - lang
    translate()
    if (issuedCode) $('receipt').textContent = t('ready')
    backToPlans()
  }
  $('refresh').onclick = catalog
  $('recover').onclick = () => {
    phoneForm(true)
    revealPanel()
  }
  $('continue').onclick = () => (activeOrder ? resume() : phoneForm())
  $('login_form').onsubmit = login
  $('availability').textContent = t('loading')
  await setupStorage()
  if (activeOrder) resume()
  catalog()
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeOrder && !$('step').hidden && $('step').querySelector('.loading'))
      resume()
  })
}
function loadConfig(data) {
  start(data)
}
// Some hosts serve .json as non-executable content. Read the callback payload as data.
window.addEventListener('load', async () => {
  if (config) return
  try {
    const raw = await (await fetch('./loadConfig.json')).text()
    const match = raw.trim().match(/^loadConfig\(([\s\S]+)\);?$/)
    await start(JSON.parse(match ? match[1] : raw))
  } catch {
    if (!config) start({ custom_html: { login_options: ['voucher'] } })
  }
})
