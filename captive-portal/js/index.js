// The sign-in URL and session stay on Ruijie. The only external origin is BIT-WiFi.
// Only the operator's loopback server supplies the live test adapter. It isn't packaged for Ruijie.
const operatorTest = location.hostname === '127.0.0.1' && window.bitWifiOperator
const site = operatorTest ? location.origin : 'https://bitwifi.co.zw'
const $ = (id) => document.getElementById(id)
const paths = {
  infinity: 'M12 12C9 8 8 7 6 7a5 5 0 0 0 0 10c4 0 8-10 12-10a5 5 0 0 1 0 10c-2 0-3-1-6-5Z',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  moon: 'M21 14A9.5 9.5 0 0 1 10 3a9.5 9.5 0 1 0 11 11Z',
  headset: 'M3 16v-5a9 9 0 0 1 18 0v7q0 4-4 4h-4M3 12h4v6H4q-1 0-1-2m18-4h-4v6h4',
  wifi: 'M2 8q10-9 20 0M5 12q7-6 14 0m-11 4q4-4 8 0m-4 4h.01',
  wifiOff:
    'M3 3l18 18M2 8q1.7-1.5 3.8-2.5M10 4q6-1 12 4M5 12q2-2 4.5-2.5M15 10q2 0.5 4 2M8 16q4-4 8 0M12 20h.01',
  retry: 'M3 4v6h6M3.5 10A9 9 0 1 1 5 18',
  ticket: 'M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  check: 'm4 12 5 5L20 6',
  shield: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM9 12l2 2 4-5',
  spark: 'M12 0Q13 11 24 12Q13 13 12 24Q11 13 0 12Q11 11 12 0Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M8 8h12v13H8zM16 5V3H4v13h1',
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
  if (name === 'loading') {
    const track = document.createElementNS(svg.namespaceURI, 'circle')
    track.setAttribute('cx', '12')
    track.setAttribute('cy', '12')
    track.setAttribute('r', '10')
    track.setAttribute('opacity', '0.22')
    svg.append(track)
  }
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
        .replace(/^1 month$/, '30 días')
    : p.name === '1 month'
      ? '30 days'
      : p.name
const sessionId = session()
const preview = location.protocol === 'file:'
const securePortal =
  !!sessionId &&
  location.origin === 'https://portal-eu.ruijienetworks.com' &&
  window.isSecureContext

function theme() {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  $('theme').setAttribute('aria-label', t(dark ? 'light' : 'dark'))
  $('theme').replaceChildren(icon(dark ? 'sun' : 'moon'))
}
function renderCopy(node) {
  const [before, after] = t(node.dataset.copy).split('{phone}')
  node.textContent = before
  if (after !== undefined) node.append(el('strong', '', node.dataset.phone), after)
}
function translate() {
  document.documentElement.lang = lang ? 'es' : 'en'
  $('home').setAttribute('aria-label', t('home'))
  $('language').textContent = lang ? 'EN' : 'ES'
  $('language').setAttribute('aria-label', lang ? 'English' : 'Español')
  $('voucher_code').placeholder = t('placeholder')
  document.querySelectorAll('[data-copy]').forEach(renderCopy)
  $('login_btn').firstElementChild.textContent = t(loginLabel())
  if (preview) {
    const notice = document.querySelector('.intro p')
    notice.classList.add('test-mode')
    notice.textContent = t('test')
  }
  document.querySelector('.help').setAttribute('aria-label', t('help'))
  theme()
}
let payClock, translateFlow
function show(panel) {
  clearInterval(payClock)
  translateFlow = undefined
  document.body.classList.remove('checkout-open')
  clearTimeout(timer)
  if ($('step').classList.contains('sms-recovery')) {
    $('step').classList.remove('sms-recovery')
    homeForm.closest('.card').classList.remove('sms-card')
    homeForm.hidden = false
    $('view_voucher').hidden = !savedReceipt
    setIntro('title', 'accent', 'intro')
    translate()
  }
  if (panel !== 'connected') resetLoginFailure()
  $('plans').hidden = panel !== 'plans'
  $('step').hidden = panel !== 'step'
  $('panel').hidden = panel === 'connected'
  $('recover').hidden = !!activeOrder
  $('login_msg').textContent = ''
  if (panel !== 'step') $('step').replaceChildren()
}
function step(title, note, symbol) {
  show('step')
  delete $('step').dataset.status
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
  for (const id of [
    'language',
    'login_btn',
    'voucher_code',
    'recover',
    'continue',
    'refresh',
    'view_voucher',
  ])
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
      referrerPolicy: operatorTest ? 'same-origin' : 'no-referrer',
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
      throw Object.assign(new Error('Request failed'), {
        status: res.status,
        retry: json.retryAfter,
        reason: json.reason,
      })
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
  $('continue').hidden = $('refresh').hidden = $('buy_help').hidden = true
  $('availability').textContent = ''
  if (loading) {
    $('availability').textContent = t('loading')
    return
  }
  if (!plans.length || (!preview && !direct)) {
    $('availability').textContent = t(
      unreachable ? 'unavailable' : !plans.length ? 'paused' : 'secure',
    )
    $('refresh').hidden = false
    return
  }
  if (!plans.includes(selected))
    selected = operatorTest
      ? plans.reduce((a, b) => (a.priceCents <= b.priceCents ? a : b))
      : plans.find((p) => p.id === '1-day') || plans[0]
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
  if (!operatorTest) {
    $('after_payment').textContent = t(sms ? 'receive' : 'noSms')
    $('buy_help').hidden = false
  }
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
    direct = operatorTest
      ? result.liveTest === true && sms && !!storageKey
      : securePortal && result.portalCheckout === true && (!!storageKey || sms)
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
// Swap the two forms in place. A page reload could lose the Ruijie session or a pending order.
let homeForm, savedReceipt
function portalHome() {
  const scroll = () =>
    window.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    })
  if (loggingIn || checking || $('language').disabled) return scroll()
  resetLoginFailure()
  if (issuedCode) {
    cancelAutoLogin()
    savedReceipt = { form: $('login_form'), code: issuedCode, order: activeOrder }
    savedReceipt.form.replaceWith(homeForm)
    $('voucher_code').value = issuedCode
    issuedCode = ''
    activeOrder = undefined
    checkoutPhone = ''
    $('view_voucher').hidden = false
    homeForm.closest('.card').classList.remove('paid-card')
    if (operatorTest) document.querySelector('.live-banner').hidden = false
    setIntro('title', 'accent', 'intro')
    translate()
  }
  if (
    activeOrder &&
    document.body.classList.contains('checkout-open') &&
    $('step').dataset.status !== 'failed'
  ) {
    if ($('step').dataset.status === 'retry') resume()
    document.body.classList.remove('checkout-open')
  }
  if (activeOrder && $('step').dataset.status === 'failed') restart()
  else if (!activeOrder) backToPlans()
  // Leave unresolved payments visible below the voucher field and keep polling.
  scroll()
}
function openReceipt() {
  if (!savedReceipt) return
  resetLoginFailure()
  const { form, code, order } = savedReceipt
  savedReceipt = undefined
  homeForm.replaceWith(form)
  issuedCode = code
  activeOrder = order
  $('view_voucher').hidden = true
  if (operatorTest) document.querySelector('.live-banner').hidden = true
  form.closest('.card').classList.add('paid-card')
  setIntro('passTitle', 'passAccent', 'passIntro')
  show('connected')
  translate()
  if (!operatorTest) form.translateVoucher()
  $('receipt').textContent = operatorTest ? '' : t('ready')
  $('voucher_feedback').textContent = ''
  form.scrollIntoView({ block: 'nearest' })
}
function backToPlans() {
  if (issuedCode) return show('connected')
  if (activeOrder) return resume()
  if (preview && $('voucher_code').value === 'TEST-PASS') $('voucher_code').value = ''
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
let handoffTimer
function setIntro(title, accent, intro) {
  const nodes = document.querySelectorAll('.intro h1 [data-copy], .intro p[data-copy]')
  const keys = [title, accent, intro]
  nodes.forEach((node, index) => {
    node.dataset.copy = keys[index]
    renderCopy(node)
  })
}
function loginLabel() {
  if (!$('login_failure').hidden) return 'retry'
  return issuedCode ? 'usePaid' : 'connect'
}
function resetLoginFailure() {
  if ($('login_failure').hidden) return
  $('login_failure').hidden = true
  $('login_form').classList.remove('recovering')
  setIntro('title', 'accent', 'intro')
  const support = $('support')
  document.querySelector('footer').append(support)
  const label = support.querySelector('[data-copy]')
  label.dataset.copy = 'cash'
  renderCopy(label)
  loginProgress()
}
function showLoginFailure(reason) {
  if (savedReceipt && $('voucher_code').value.trim() === savedReceipt.code) openReceipt()
  const form = $('login_form')
  const failure = $('login_failure')
  const title = failure.querySelector('h2')
  const detail = failure.querySelector('p')
  title.dataset.copy = reason === 'handoffError' ? 'checkConnection' : 'connectionFailed'
  detail.dataset.copy = issuedCode && reason !== 'handoffError' ? 'paidFailure' : reason
  renderCopy(title)
  renderCopy(detail)
  $('receipt').textContent = ''
  if ($('voucher_feedback')) $('voucher_feedback').textContent = ''
  form.classList.add('recovering')
  if (!issuedCode) setIntro('signInTitle', 'signInAccent', 'signInIntro')
  failure.hidden = false
  const support = $('support')
  const label = support.querySelector('[data-copy]')
  label.dataset.copy = 'contact'
  renderCopy(label)
  form.after(support)
  failure.scrollIntoView({ block: 'nearest' })
}
function loginProgress(status) {
  const button = $('login_btn')
  loggingIn = !!status
  button.disabled = loggingIn
  button.classList.toggle('loading', loggingIn)
  button.setAttribute('aria-busy', String(loggingIn))
  button.firstElementChild.textContent = t(status || loginLabel())
  button.lastElementChild.replaceWith(
    icon(loggingIn ? 'loading' : loginLabel() === 'retry' ? 'retry' : 'wifi'),
  )
}
function finishLogin() {
  clearTimeout(handoffTimer)
  handoffTimer = undefined
  lock(false)
  loginProgress()
  if (canResume()) timer = setTimeout(resume, 5000)
}
// Retry only transport failures and temporary gateway responses. This never calls billing.
async function authenticateVoucher(account) {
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
    if ([408, 502, 503, 504].includes(res.status)) return { temporary: true }
    if (!res.ok) return {}
    const result = await res.json()
    return result?.success === true ? { url: result.result?.logonUrl } : {}
  } catch (error) {
    return { temporary: controller.signal.aborted || error instanceof TypeError }
  } finally {
    clearTimeout(timeout)
  }
}
// Keep the Ruijie Cloud Auth request on the portal origin. Never send a session to checkout.
async function login(event) {
  if (event) event.preventDefault()
  if (loggingIn || checking) return
  if (operatorTest) {
    if (!issuedCode) return
    loginProgress('copying')
    try {
      // Give instant clipboard operations a visible acknowledgement on the test computer.
      await Promise.all([operatorTest.guide(), new Promise((resolve) => setTimeout(resolve, 550))])
    } finally {
      loginProgress()
    }
    return
  }
  cancelAutoLogin()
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
    msg.textContent = t('joinNetwork')
    return
  }
  clearTimeout(timer)
  loginProgress('connecting')
  if (issuedCode) $('receipt').textContent = ''
  if (activeOrder && issuedCode === account && !activeOrder.attempted) {
    activeOrder.attempted = true
    try {
      if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(activeOrder))
    } catch {
      /* Manual login remains available */
    }
  }
  lock(true)
  msg.textContent = ''
  try {
    let result = await authenticateVoucher(account)
    if (result.temporary) {
      loginProgress('retrying')
      await new Promise((resolve) => setTimeout(resolve, 2000))
      result = await authenticateVoucher(account)
    }
    if (result.temporary) return showLoginFailure('networkFailure')
    if (typeof result.url !== 'string' || !result.url.trim()) return showLoginFailure('loginError')
    const url = new URL(result.url, location.href)
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw Error()
    location.assign(url.href)
    // The captive browser may still be waiting for the access point to finish sign-in.
    loginProgress('finishing')
    handoffTimer = setTimeout(() => {
      showLoginFailure('handoffError')
      finishLogin()
    }, 12000)
  } catch {
    showLoginFailure('loginError')
  } finally {
    if (!handoffTimer) finishLogin()
  }
}
// The local file can fetch prices only. A sample approval runs entirely in this window.
async function previewApproval() {
  if (!preview || checking) return
  checking = true
  lock(true)
  step(t('test'), t('demoPreparing'), 'loading')
  await new Promise((resolve) => setTimeout(resolve, 1100))
  $('voucher_code').value = 'TEST-PASS'
  loginProgress('connecting')
  step(t('test'), t('demoVoucher') + ' · TEST-PASS', 'loading')
  await new Promise((resolve) => setTimeout(resolve, 1100))
  loginProgress()
  checking = false
  lock(false)
  step(t('demoTitle'), t('demoResult'), 'check')
  action(t('demoAgain'), backToPlans)
  revealPanel()
}
function paymentPanel(stage, order, phone, actions) {
  show('step')
  const panel = $('step')
  document.body.classList.add('checkout-open')
  const root = el('div', '')
  panel.replaceChildren(root)
  const whatsapp = () =>
    window.open(
      'https://wa.me/263783948647?text=' +
        encodeURIComponent('Please check my BIT-WiFi order ' + order.id),
      '_blank',
      'noopener,noreferrer',
    )
  const end = Date.now() + order.retryAfterMs
  translateFlow = () => {
    clearInterval(payClock)
    renderPayment(root, stage, order, {
      phone,
      portal: true,
      spanish: lang,
      actions: { support: () => (location.href = 'tel:+263783948647'), whatsapp, ...actions },
    })
    payClock = paymentClock(root, end - Date.now())
  }
  translateFlow()
  panel.dataset.status = stage
  root.querySelector('h2').focus({ preventScroll: true })
  window.scrollTo(0, 0)
  return root
}
function reviewPayment(p, phone) {
  if (!preview && !operatorTest) {
    paymentPanel('review', { duration: duration(p), amountCents: p.priceCents }, phone, {
      prompt: () => pay(p, phone),
      edit: () => phoneForm(false, phone),
    })
    return
  }
  step(t('confirm'), t(preview ? 'demo' : 'details'), 'ticket')
  const summary = el('div', 'summary')
  for (const [name, value] of [
    [duration(p), 'USD ' + money(p)],
    [t('phone'), phone],
  ]) {
    const row = el('div', 'row')
    row.append(el('span', '', name), el('strong', '', value))
    summary.append(row)
  }
  $('step').querySelector('.note').before(summary)
  if (preview) action(t('demoButton'), previewApproval)
  else action(t('send') + ' USD ' + money(p), () => pay(p, phone))
  action(t(preview ? 'back' : 'edit'), preview ? backToPlans : () => phoneForm(false, phone), true)
  revealPanel()
}
function voucherMark(symbol) {
  const badge = el('span', 'success-mark')
  if (symbol === 'check') badge.classList.add('confirmed')
  badge.setAttribute('aria-hidden', 'true')
  badge.append(icon(symbol), icon('spark'), icon('spark'))
  return badge
}
function recoveryScreen(phone = '') {
  show('step')
  const panel = $('step')
  delete panel.dataset.status
  panel.classList.add('sms-recovery')
  homeForm.closest('.card').classList.add('sms-card')
  homeForm.hidden = $('view_voucher').hidden = true
  setIntro('recoveryTitle', 'recoveryAccent', 'recoveryIntro')
  const heading = el('div', 'voucher-heading')
  const title = el('h2', '', t(phone ? 'sent' : 'recoveryHeading'))
  title.tabIndex = -1
  const guide = el('p', 'voucher-guide')
  guide.dataset.copy = phone ? 'inbox' : 'recovery'
  if (phone) guide.dataset.phone = '••• ••• ' + phone.slice(-4)
  renderCopy(guide)
  heading.append(voucherMark(phone ? 'check' : 'message'), title, guide)
  panel.replaceChildren(heading)
  if (preview) panel.append(el('p', 'preview-label', t(phone ? 'demoRecovery' : 'demo')))
  title.focus({ preventScroll: true })
  window.scrollTo(0, 0)
  return panel
}
function recoveryFooter(panel, key) {
  const safety = el('p', 'voucher-safety')
  safety.append(icon('shield'), t(key))
  panel.append(safety)
}
function recoveryResult(phone) {
  const panel = recoveryScreen(phone)
  const info = el('div', 'voucher-sms')
  const note = el('p', '')
  note.append(el('strong', '', t('downloadTip')), t('downloadGuide'))
  info.append(icon('download'), note)
  panel.append(info)
  action(t('placeholder'), focusCode).append(icon('ticket'))
  recoveryFooter(panel, 'smsPrivate')
}
function phoneForm(recovery = false, initial = '') {
  if (!preview && (!direct || (recovery && !sms))) {
    step(t(recovery ? 'recover' : 'next'), t(recovery ? 'noRecovery' : 'secure'), 'alert')
    action(t(recovery ? 'signInBack' : 'back'), recovery ? focusCode : backToPlans, true)
    return
  }
  const p = selected
  if (recovery) recoveryScreen()
  else
    step(duration(p) + ' · ' + money(p), t(preview ? 'demo' : sms ? 'receive' : 'noSms'), 'mobile')
  const form = el('form', '')
  const label = el('label', '', t('phone'))
  label.htmlFor = 'wallet'
  const input = el('input', '')
  input.id = 'wallet'
  input.type = 'tel'
  input.autocomplete = preview ? 'off' : 'tel'
  input.readOnly = preview
  input.placeholder = '077 123 4567'
  input.maxLength = 20
  input.value = initial || (preview ? '0781234567' : '')
  const error = el('p', '')
  error.setAttribute('role', 'alert')
  const submit = el('button', 'primary', t(recovery ? (preview ? 'demoSms' : 'sms') : 'review'))
  if (recovery) submit.append(icon('message'))
  form.append(label, input, error, submit)
  $('step').append(form)
  if (recovery) recoveryFooter($('step'), 'noPayment')
  const back = action(t(recovery ? 'signInBack' : 'back'), recovery ? focusCode : backToPlans, true)
  if (!recovery) revealPanel()
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (submit.disabled || loggingIn || checking) return
    const phone = input.value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
    if (!/^07[789]\d{7}$/.test(phone) || ['0770000000', '0777777777'].includes(phone)) {
      error.textContent = t('invalid')
      input.focus()
      return
    }
    if (!recovery) return reviewPayment(p, phone)
    if (preview) return recoveryResult(phone)
    lock(true)
    back.hidden = true
    submit.disabled = input.disabled = true
    error.textContent = ''
    submit.classList.add('loading')
    submit.setAttribute('aria-busy', 'true')
    submit.replaceChildren(t('requesting'), icon('loading'))
    try {
      const result = await request('vouchers/recover', { customerPhone: phone })
      if (result.accepted !== true) throw Error('SMS request not confirmed')
    } catch (e) {
      error.textContent =
        e.status !== 429
          ? t('smsError')
          : e.reason === 'DAILY'
            ? t('dailySms')
            : t('waitSms') + (Number.isInteger(e.retry) ? ' (' + e.retry + 's)' : '')
      submit.disabled = input.disabled = back.hidden = false
      submit.classList.remove('loading')
      submit.removeAttribute('aria-busy')
      submit.replaceChildren(t('sms'), icon('message'))
      return
    } finally {
      lock(false)
    }
    recoveryResult(phone)
  }
}
let issuedCode = '',
  autoLogin
function cancelAutoLogin() {
  if (!autoLogin) return
  clearInterval(autoLogin)
  autoLogin = undefined
  $('receipt').textContent = t('manual')
}
async function copyVoucher() {
  try {
    await navigator.clipboard.writeText(issuedCode)
    return true
  } catch {
    $('voucher_code').focus()
    $('voucher_code').select()
    return false
  }
}
// Keep the wallet number out of the saved order. Restored receipts have only the last four digits.
let checkoutPhone = ''
function showVoucherSms(form, order) {
  const text = form.querySelector('.checkrow span')
  if (/^\d{4}$/.test(order.lastFour)) {
    text.dataset.phone = checkoutPhone.endsWith(order.lastFour)
      ? checkoutPhone.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3')
      : '••• ••• ' + order.lastFour
  }
  const current = activeOrder
  function update(state, remaining) {
    if (!form.contains(text) || (activeOrder !== current && savedReceipt?.order !== current)) return
    const pending = ['WAITING', 'QUEUED', 'SENDING'].includes(state) && remaining > 0
    let key = 'smsDelayed'
    if (state === 'SUBMITTED' || state === 'DELIVERED')
      key = text.dataset.phone ? 'smsSentTo' : 'smsSent'
    else if (state === 'FAILED') key = 'smsFailed'
    else if (state === 'DISABLED') key = 'smsOff'
    else if (pending) key = text.dataset.phone ? 'smsSendingTo' : 'smsSending'
    if (text.dataset.copy !== key) {
      text.dataset.copy = key
      renderCopy(text)
    }
    if (pending) {
      setTimeout(async () => {
        if (!form.contains(text) || (activeOrder !== current && savedReceipt?.order !== current))
          return
        try {
          const latest = await request('orders/current', null, current.token)
          update(latest.smsStatus, remaining - 1)
        } catch {
          update(null, 0)
        }
      }, 5000)
    }
  }
  update(order.smsStatus, 6)
}
function showVoucher(pass, order) {
  resetLoginFailure()
  setIntro('passTitle', 'passAccent', 'passIntro')
  issuedCode = pass.code
  show('connected')
  const form = homeForm.cloneNode(true)
  form.onsubmit = login
  homeForm.replaceWith(form)
  form.hidden = false
  $('recover').hidden = true
  const field = $('voucher_code')
  $('login_hint').remove()
  field.removeAttribute('aria-describedby')
  field.value = issuedCode
  field.readOnly = true
  field.onclick = () => {
    cancelAutoLogin()
    field.select()
  }
  const current = activeOrder
  const autoConnect = !operatorTest && !current.attempted
  const auto = !current.downloadRequested
  current.downloadRequested = true
  try {
    if (storageKey) sessionStorage.setItem(storageKey, JSON.stringify(current))
  } catch {
    /* Saving the voucher is still possible in memory. */
  }
  form.closest('.card').classList.add('paid-card')
  const root = el('div', '')
  const receipt = $('receipt'),
    connect = $('login_btn'),
    recover = $('recover')
  const feedback = el('p', 'note')
  feedback.id = 'voucher_feedback'
  feedback.setAttribute('role', 'status')
  form.replaceChildren($('login_failure'), recover, root, feedback, $('login_msg'))
  let seconds = 8
  function draw() {
    if (root.childElementCount) seconds = 0
    renderPayment(
      root,
      'success',
      { ...order, code: issuedCode, duration: pass.duration },
      {
        portal: true,
        spanish: lang,
        phone: checkoutPhone,
        autoConnect: autoConnect && seconds > 0,
        auto: auto && !root.childElementCount,
        pause: cancelAutoLogin,
        download: () => {
          const link = el('a', '')
          link.href = URL.createObjectURL(
            voucherPdf({ ...order, code: issuedCode, duration: pass.duration }),
          )
          link.download = 'BIT-WiFi-voucher-' + order.id.slice(0, 8) + '.pdf'
          form.append(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(link.href), 60000)
        },
        actions: { finish: portalHome, support: () => (location.href = 'tel:+263783948647') },
      },
    )
    field.className = 'passcode'
    field.setAttribute('aria-label', t('voucherTitle'))
    root.querySelector('.passcode').replaceWith(field)
    root.querySelector('[data-go=connect]').replaceWith(connect)
    connect.firstElementChild.textContent = t(loginLabel())
    receipt.className = 'howto'
    const guide = root.querySelector('.howto')
    receipt.replaceChildren(...guide.childNodes)
    guide.replaceWith(receipt)
    showVoucherSms(form, order)
  }
  form.translateVoucher = draw
  draw()
  if (operatorTest) operatorTest.receipt(order)
  else if (autoConnect && root.querySelector('.saving.blocked')) {
    receipt.textContent = t('manual')
  } else if (autoConnect) {
    autoLogin = setInterval(() => {
      if (--seconds <= 0) {
        login()
        return
      }
      const label = receipt.querySelector('.connectTime')
      if (label)
        label.textContent = seconds + (lang ? ' segundos' : seconds === 1 ? ' second' : ' seconds')
    }, 1000)
  }
  form.scrollIntoView({ block: 'nearest' })
}
function forgetSavedOrder() {
  try {
    if (storageKey) sessionStorage.removeItem(storageKey)
  } catch {
    /* Storage unavailable */
  }
}
function clearOrder() {
  activeOrder = undefined
  checkoutPhone = ''
  issuedCode = ''
  forgetSavedOrder()
  $('recover').hidden = false
}
async function setupStorage() {
  if ((!securePortal && !operatorTest) || !crypto.subtle) return
  try {
    // Only restore a purchase for the same Ruijie sign-in session in the same tab.
    const scope = operatorTest ? 'operator-live' : sessionId
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope))
    const key = 'bitwifi-order-' + hex(new Uint8Array(digest))
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (saved && /^[0-9a-f]{64}$/.test(saved.token) && saved.expires > Date.now())
      activeOrder = saved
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
    if (!sms || operatorTest) {
      step(t('next'), t('secure'), 'alert')
      action(t('back'), backToPlans, true)
      return
    }
  }
  savedReceipt = undefined
  $('view_voucher').hidden = true
  activeOrder = order
  checkoutPhone = phone
  check({ packageId: p.id, priceCents: p.priceCents, customerPhone: phone })
}
function resume() {
  if (activeOrder && !issuedCode && !checking) check()
}
function canResume() {
  return (
    activeOrder &&
    !issuedCode &&
    ['wait', 'prompt', 'delay', 'paid', 'checking'].includes($('step').dataset.status)
  )
}
function resumeWhenVisible() {
  if (!document.hidden && canResume()) resume()
}
function restart() {
  clearOrder()
  misses = 0
  show('plans')
  catalog()
}
function status(title, message, symbol, id, retry = 0) {
  // Avoid replacing the controls and re-announcing the same status on every poll.
  const panel = $('step')
  const ref = id ? t('order') + ' ' + id : ''
  if (
    panel.dataset.status !== title ||
    panel.querySelector('.note')?.textContent !== t(message) ||
    (panel.querySelector('small')?.textContent || '') !== ref
  ) {
    step(t(title), t(message), symbol)
    panel.dataset.status = title
    if (ref) panel.append(el('small', '', ref))
    action(t('resume'), resume)
  }
  if (retry) timer = setTimeout(resume, retry)
}
let misses = 0
async function check(data) {
  if (checking || loggingIn || !activeOrder) return
  checking = true
  lock(true)
  clearTimeout(timer)
  const { token, expires } = activeOrder
  const button = $('step').querySelector('[data-go=check]')
  if (button) button.setAttribute('aria-busy', 'true')
  if (data?.customerPhone) {
    paymentPanel(
      'prompt',
      { state: 'SUBMITTING', amountCents: data.priceCents, duration: duration(selected) },
      checkoutPhone,
      {},
    )
  } else if (data || $('step').hidden || !canResume()) {
    step(t('checking'), t('pending'), 'loading')
  }
  let pass, order
  try {
    // A lost response is resolved via the private status endpoint. Never replay a charge.
    order = await request(
      data?.notDebited ? 'orders/current/retry' : data ? 'orders' : 'orders/current',
      data,
      token,
      data ? uuid() : undefined,
    )
    const { state, id, voucherStatus } = order
    if (state === 'PAID' && voucherStatus === 'ISSUED') {
      const result = await request('orders/' + encodeURIComponent(id) + '/voucher', null, token)
      if (typeof result.code !== 'string' || !result.code.trim()) throw Error()
      pass = result
    } else {
      const age = Date.now() - (order.createdAt || expires - 86400000)
      const timing = paymentTiming(order, age)
      const stage =
        state === 'FAILED'
          ? 'failed'
          : state === 'REVIEW_REQUIRED' || voucherStatus === 'REVIEW'
            ? 'help'
            : timing.stage
      const showStage = (name) => {
        const key = [name, order.id, state, timing.left !== null].join(':')
        const old = $('step').querySelector('.pay-ui')
        if (old?.dataset.key === key) {
          clearInterval(payClock)
          payClock = paymentClock(old, timing.left)
          return
        }
        const root = paymentPanel(name, order, checkoutPhone, {
          plans: restart,
          check: resume,
          delay: resume,
          retry: () => {
            if (!checking && timing.left === 0) showStage('retry')
          },
          again: () => {
            if (!checking && timing.left === 0) check({ orderId: id, notDebited: true })
          },
        })
        root.dataset.key = key
      }
      showStage(stage)
      if (stage === timing.stage) timer = setTimeout(resume, timing.interval)
    }
    misses = 0
  } catch (e) {
    if (data?.notDebited) {
      status('checking', 'delayed', 'alert', data.orderId, 2000)
    } else if (data && [400, 403, 409, 429].includes(e.status)) {
      step(t('failed'), t('rejected'), 'alert')
      $('step').dataset.status = 'failed'
      action(t('back'), restart)
    } else if (e.status === 404 && Date.now() - (expires - 86400000) > 120000) {
      status('missing', 'saved', 'alert')
      action(t('back'), restart, true)
    } else {
      misses++
      status('checking', 'delayed', 'alert', '', misses <= 5 ? misses * 5000 : 0)
    }
  } finally {
    button?.removeAttribute('aria-busy')
    checking = false
    lock(false)
  }
  if (pass) showVoucher(pass, order)
}
async function start(data) {
  if (config) return
  config = data
  if (operatorTest) operatorTest.init()
  homeForm = $('login_form')
  $('home').onclick = portalHome
  $('view_voucher').onclick = openReceipt
  document
    .querySelectorAll('[data-icon]')
    .forEach((node) => node.replaceWith(icon(node.dataset.icon)))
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
    if (translateFlow) return translateFlow()
    if ($('step').classList.contains('sms-recovery')) {
      const hint = $('step').querySelector('[data-phone]')
      if (hint) recoveryResult(hint.dataset.phone)
      else phoneForm(true, $('wallet').value)
      translate()
      return
    }
    if (issuedCode) {
      cancelAutoLogin()
      $('login_form').translateVoucher()
      return
    }
    if (!$('login_failure').hidden) return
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
  document.addEventListener('visibilitychange', resumeWhenVisible)
  window.addEventListener('online', resumeWhenVisible)
  window.addEventListener('pagehide', () => {
    if (handoffTimer && (issuedCode || savedReceipt?.code === $('voucher_code').value.trim()))
      forgetSavedOrder()
  })
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    if (handoffTimer) finishLogin()
    resumeWhenVisible()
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
