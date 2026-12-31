import './payment-ui.css'
import { renderPayment, paymentClock, paymentTiming } from './payment-ui.js'
import './checkout.css'
import { voucherPdf } from './voucher-pdf.js'
import { playSmsConfirmation } from './motion.js'
import {
  createElement,
  Smartphone,
  Ticket,
  Clock3,
  CircleCheck,
  CircleAlert,
  MessageSquareText,
  Copy,
  Check,
  RefreshCw,
  Download,
} from 'lucide'

const wallet = /^07[789]\d{7}$/
const storageKey = 'bitwifi-active-order'
const amount = (cents) => 'USD $' + (cents / 100).toFixed(2)
const normalize = (value) => value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
const valid = (phone) => wallet.test(phone) && !['0777777777', '0770000000'].includes(phone)
export function setupCheckout(dialog, viewFragment = '') {
  const heading = dialog.querySelector('h2')
  const terms = dialog.querySelector('#terms')
  const badge = document.createElement('div')
  badge.className = 'checkout-badge'
  badge.setAttribute('aria-hidden', 'true')
  heading.before(badge)
  const recover = document.createElement('button')
  recover.className = 'retrieve-code'
  recover.append(createElement(MessageSquareText), 'Recover my voucher')
  document.querySelector('#plans .section-heading').append(recover)
  const content = document.createElement('section')
  content.className = 'checkout'
  heading.setAttribute('aria-live', 'polite')
  dialog.setAttribute('aria-describedby', 'terms')
  dialog.append(content)
  const open = document.createElement('button')
  open.className = 'btn primary resume-order'
  open.textContent = 'View my order'
  recover.before(open)
  let checkoutPhone = '',
    planName = '',
    token = '',
    voucherShown = false,
    timer,
    clock,
    lastOrder,
    offlineCount = 0,
    checking = false,
    version = 0,
    started = 0
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey))
    if (saved?.expires > Date.now() && /^[a-f0-9]{64}$/.test(saved.token)) {
      token = saved.token
      voucherShown = saved.voucherShown === true
      started = saved.expires - 86400000
    } else sessionStorage.removeItem(storageKey)
  } catch {
    /* Storage is checked before submitting. */
  }
  open.hidden = !token

  // Keep a displayed receipt available on demand. Only unresolved orders block checkout.
  const needsResume = () => token && !voucherShown
  function markVoucherShown() {
    if (voucherShown) return
    voucherShown = true
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey))
      if (saved?.token === token) {
        sessionStorage.setItem(storageKey, JSON.stringify({ ...saved, voucherShown: true }))
      }
    } catch {
      // A storage failure must never hide an issued voucher.
    }
  }

  let stopConfirmation
  function clearConfirmation() {
    stopConfirmation?.()
    stopConfirmation = undefined
    dialog.classList.remove('sms-confirmation')
  }
  function screen(title, text, icon = Ticket, mode = '') {
    clearConfirmation()
    dialog.classList.remove('in-payment')
    heading.id = 'plan-heading'
    clearInterval(clock)
    badge.className = 'checkout-badge ' + mode
    badge.replaceChildren(createElement(icon))
    heading.textContent = title
    terms.textContent = text
    content.replaceChildren()
    dialog.classList.add('buying')
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
  }
  function button(label, click, secondary = false) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = secondary ? 'btn alternative' : 'btn primary'
    b.textContent = label
    b.onclick = click
    content.append(b)
    return b
  }
  function forget() {
    checkoutPhone = planName = token = ''
    voucherShown = false
    lastOrder = undefined
    offlineCount = 0
    open.hidden = true
    try {
      sessionStorage.removeItem(storageKey)
    } catch {
      // The customer can still close this receipt if tab storage is unavailable.
    }
  }
  function finish() {
    forget()
    dialog.close()
  }
  function support(id, recoveryOnly = false) {
    const ref = document.createElement('small')
    ref.textContent = id ? 'Order ' + id : 'If debited, contact BIT-WiFi before paying again.'
    const contact = document.createElement('a')
    const url = new URL(document.querySelector('#whatsapp').href)
    if (id) url.searchParams.set('text', 'Hi BIT-WiFi, please check my order ' + id + '.')
    contact.href = url.href
    contact.target = '_blank'
    contact.rel = 'noopener noreferrer'
    contact.textContent = 'Get help on WhatsApp'
    if (!recoveryOnly) content.append(ref)
    content.append(contact)
  }
  async function request(path, data) {
    const res = await fetch('/api/v1/orders' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + token,
        ...(data
          ? { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() }
          : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(data ? 45000 : 12000),
    })
    const response = await res.json()
    if (!res.ok || !response.success) {
      const error = Error(response.message || 'Payment status unavailable.')
      error.rejected = data && [400, 403, 409, 429].includes(res.status)
      error.missing = path === '/current' && res.status === 404
      throw error
    }
    return response.data
  }
  function elapsed() {
    return Math.max(0, Math.floor((Date.now() - started) / 1000))
  }
  function statusButton() {
    const feedback = document.createElement('div')
    feedback.className = 'payment-feedback'
    const message = document.createElement('span')
    message.className = 'last-update'
    const refresh = button('Check status', () => check(undefined, true), true)
    refresh.classList.add('refresh-payment')
    refresh.prepend(createElement(RefreshCw))
    feedback.append(message, refresh)
    content.append(feedback)
  }
  function feedback(busy = false) {
    const control = content.querySelector('[data-go=check]')
    if (control) {
      control.disabled = busy
      control.setAttribute('aria-busy', String(busy))
      const retry = content.querySelector('[data-go=retry]')
      if (retry) retry.disabled = busy
      return
    }
    const label = content.querySelector('.last-update')
    if (!label) return
    const refresh = content.querySelector('.refresh-payment')
    refresh.disabled = busy
    label.textContent = busy
      ? 'Checking…'
      : 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour12: false })
  }
  function flow(stage, order, overrides = {}, phone = checkoutPhone) {
    screen('', '')
    dialog.classList.add('in-payment')
    heading.removeAttribute('id')
    const help = () => {
      const url = new URL(document.querySelector('#whatsapp').href)
      url.searchParams.set('text', 'Hi BIT-WiFi, please check my order ' + order.id + '.')
      window.open(url.href, '_blank', 'noopener,noreferrer')
    }
    const root = document.createElement('div')
    content.append(root)
    renderPayment(
      root,
      stage,
      { ...order, duration: order.duration || planName },
      {
        phone,
        auto: !voucherShown,
        download: () => downloadVoucher(order),
        actions: {
          support: help,
          whatsapp: help,
          finish,
          plans: finish,
          check: () => check(undefined, true),
          retry: () => {
            if (checking || lastOrder?.id !== order.id || order.retryAfterMs !== 0) return
            clearTimeout(timer)
            flow('retry', order)
          },
          delay: resume,
          again: () => {
            if (checking || lastOrder?.id !== order.id || order.retryAfterMs !== 0) return
            screen(
              'Checking your payment…',
              'We’ll check the original payment before requesting a new EcoCash prompt. Approve only one prompt.',
              Smartphone,
              'waiting',
            )
            check({ orderId: order.id, notDebited: true })
          },
          ...overrides,
        },
      },
    )
    const title = root.querySelector('h2')
    title.id = 'plan-heading'
    title.focus({ preventScroll: true })
    return root
  }
  function waitForPayment(order) {
    const { stage, interval, left } = paymentTiming(order, elapsed() * 1000)
    let root = content.querySelector('.pay-ui')
    const key = [stage, order.id, order.state, left !== null].join(':')
    if (root?.dataset.key !== key) {
      root = flow(stage, order)
      root.dataset.key = key
    }
    clearInterval(clock)
    clock = paymentClock(root, left)
    feedback()
    timer = setTimeout(() => check(), interval)
  }
  function showSmsStatus(el, id, status, active, until = Date.now() + 16000) {
    if (!active() || !el.isConnected) return
    const number =
      lastOrder?.lastFour && checkoutPhone.endsWith(lastOrder.lastFour)
        ? checkoutPhone.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3')
        : lastOrder?.lastFour
          ? '••• ••• ' + lastOrder.lastFour
          : 'your EcoCash number'
    const pending = ['WAITING', 'QUEUED', 'SENDING'].includes(status)
    el.textContent =
      pending && Date.now() < until
        ? "We're sending your voucher by SMS."
        : {
            DELIVERED: 'Your voucher has also been sent to ' + number + ' by SMS.',
            SUBMITTED: 'Voucher submitted for SMS delivery to ' + number + '.',
            DISABLED: 'SMS is unavailable. Download your voucher before closing.',
            FAILED: 'SMS failed. Save your code now or use Recover my voucher.',
          }[status] || 'SMS delivery is unconfirmed. Save your code now or use Recover my voucher.'
    if (!pending || Date.now() >= until) return
    timer = setTimeout(async () => {
      if (!active()) return
      try {
        const update = await request('/' + id + '/status')
        showSmsStatus(el, id, update.smsStatus, active, until)
      } catch {
        showSmsStatus(el, id, 'REVIEW', active, until)
      }
    }, 2000)
  }

  function downloadVoucher(voucher) {
    const link = document.createElement('a')
    const url = URL.createObjectURL(voucherPdf(voucher))
    link.href = url
    link.download = 'BIT-WiFi-voucher-' + voucher.id.slice(0, 8) + '.pdf'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  function voucherField(code) {
    const field = document.createElement('div')
    field.className = 'voucher-field'
    const output = document.createElement('output')
    output.setAttribute('aria-label', 'Voucher code')
    output.textContent = code
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'copy-voucher'
    copy.setAttribute('aria-live', 'polite')
    const hint = document.createElement('p')
    hint.className = 'copy-hint'
    hint.setAttribute('role', 'status')
    const reset = () => copy.replaceChildren(createElement(Copy), 'Copy')
    reset()
    let resetTimer
    copy.onclick = async () => {
      clearTimeout(resetTimer)
      hint.textContent = ''
      try {
        await navigator.clipboard.writeText(code)
        copy.replaceChildren(createElement(Check), 'Copied')
        resetTimer = setTimeout(reset, 2000)
      } catch {
        if (!field.isConnected) return
        reset()
        window.getSelection()?.selectAllChildren(output)
        hint.textContent = 'Use your device’s Copy option to copy the selected code.'
      }
    }
    field.append(createElement(Ticket), output, copy)
    content.append(field, hint)
  }
  function displayVoucher({ code, duration, id, amountCents, smsStatus }, active) {
    screen(
      'Your Wi-Fi voucher',
      (duration ? duration + ' · ' + amount(amountCents) + ' paid. ' : '') +
        'Join BIT-WiFi and enter this code on the sign-in page. Keep it private.',
      CircleCheck,
      'complete',
    )
    voucherField(code)
    const sms = document.createElement('p')
    sms.setAttribute('role', 'status')
    content.append(sms)
    if (active) showSmsStatus(sms, id, smsStatus, active)
    else sms.textContent = 'This link has been used. Save your voucher as a PDF before closing.'
    const download = button('Download voucher', () => {
      try {
        downloadVoucher({ code, duration, id, amountCents })
      } catch {
        download.textContent = 'Download unavailable. Copy the code above.'
      }
    })
    download.prepend(createElement(Download))
    download.classList.add('voucher-download')
    const done = button('I saved my code · Finish', active ? finish : () => dialog.close())
    done.classList.add('voucher-finish')
    done.prepend(createElement(Check))
  }
  async function check(data, manual = false) {
    if (checking || !token || !dialog.open) return
    checking = true
    const current = ++version
    clearTimeout(timer)
    const active = () => current === version && dialog.open
    feedback(true)
    try {
      const order = await request(
        data?.notDebited ? '/current/retry' : data ? '' : '/current',
        data,
      )
      // Keep a manual check visible even when D1 answers immediately.
      if (manual && order.state === 'AWAITING_VERIFICATION')
        await new Promise((resolve) => setTimeout(resolve, 450))
      if (!active()) return
      lastOrder = order
      offlineCount = 0
      if (order.createdAt) started = order.createdAt
      const { state, voucherStatus, smsStatus, id } = order
      if (state === 'PAID' && voucherStatus === 'ISSUED') {
        const { code, duration } = await request('/' + id + '/voucher')
        if (!active()) return
        if (typeof code !== 'string' || !code.trim()) throw Error('Voucher unavailable')
        const root = flow('success', { ...order, code, duration })
        markVoucherShown()
        showSmsStatus(root.querySelector('.checkrow span'), id, smsStatus, active)
      } else if (state === 'FAILED') {
        flow('failed', order)
      } else if (state === 'REVIEW_REQUIRED' || voucherStatus === 'REVIEW') {
        flow('help', order)
      } else {
        waitForPayment(order)
      }
    } catch (error) {
      if (!active()) return
      if (data?.notDebited) {
        screen(
          'Checking your order',
          error.rejected
            ? error.message
            : 'We couldn’t confirm the new prompt. We’ll check your existing orders. Do not pay again.',
          Clock3,
          'slow',
        )
        statusButton()
        feedback()
        support(data.orderId)
        timer = setTimeout(() => check(), 2000)
      } else if (error.rejected) {
        forget()
        screen('Checkout unavailable', error.message, CircleAlert, 'failed')
        button('Back to plans', () => dialog.close())
      } else if (error.missing && elapsed() > 120) {
        screen(
          'No order found',
          'If debited, contact BIT-WiFi before paying again. Otherwise you can return to the plans.',
          CircleAlert,
          'slow',
        )
        statusButton()
        feedback()
        button('Back to plans', finish, true)
        support()
      } else {
        const retry = ++offlineCount <= 5
        screen(
          'Check your payment',
          'We couldn’t confirm the result. Do not pay again. ' +
            (retry
              ? 'We’ll retry automatically.'
              : 'Check your connection and try checking the status again.'),
          Clock3,
          'slow',
        )
        statusButton()
        content.querySelector('.last-update').textContent = 'Connection interrupted'
        support(lastOrder?.id)
        if (retry) timer = setTimeout(() => check(), Math.min(30000, offlineCount * 5000))
      }
    } finally {
      if (current === version) checking = false
    }
  }
  function resume() {
    screen('Checking your order…', 'No new payment will be requested.', Clock3, 'waiting')
    check()
  }
  open.onclick = resume
  dialog.addEventListener('close', () => {
    // A second SMS link can reopen the dialog before the previous close event fires.
    if (dialog.open) return
    clearConfirmation()
    dialog.classList.remove('in-payment')
    heading.id = 'plan-heading'
    clearTimeout(timer)
    clearInterval(clock)
    checking = false
    version++
    content.replaceChildren()
    dialog.classList.remove('buying')
  })
  document.addEventListener('visibilitychange', () => {
    if (
      !document.hidden &&
      dialog.open &&
      content.querySelector('.payment-feedback, [data-go=check]')
    )
      check()
  })
  function recovery() {
    if (location.hostname === 'www.bitwifi.co.zw') {
      location.assign('https://bitwifi.co.zw/#recover')
      return
    }
    document.querySelector('#support').close()
    screen(
      'Recover my voucher',
      'Enter the EcoCash number you paid with. We’ll send your latest valid voucher from the past 30 days by SMS.',
      MessageSquareText,
    )
    content.innerHTML =
      '<label for="recover-phone">EcoCash number</label><input type="tel" id="recover-phone" maxlength="20" placeholder="077 123 4567" autocomplete="tel"><p role="alert"></p>'
    const input = content.querySelector('input')
    const warning = content.querySelector('[role=alert]')
    const sendLabel = 'Send voucher by SMS'
    const defaultTerms = terms.textContent
    const panel = document.createElement('div')
    panel.className = 'sms-wait'
    panel.hidden = true
    panel.setAttribute('role', 'status')
    content.append(panel)
    let limit
    function updateWait() {
      clearInterval(clock)
      const applies = limit && (limit.network || limit.phone === normalize(input.value))
      const remaining = () => Math.max(0, Math.ceil((limit.until - Date.now()) / 1000))
      const waiting = applies && remaining() > 0
      panel.hidden = !waiting
      note.hidden = waiting
      send.disabled = waiting
      if (!waiting) {
        heading.textContent = 'Recover my voucher'
        terms.textContent = defaultTerms
        badge.className = 'checkout-badge'
        badge.replaceChildren(createElement(MessageSquareText))
        send.textContent = sendLabel
        if (applies) {
          limit = null
          panel.textContent = 'You can request another SMS now.'
          panel.hidden = false
          panel.classList.add('ready')
        }
        return
      }
      heading.textContent = limit.reason === 'DAILY' ? 'SMS limit reached' : 'Please wait'
      badge.className = 'checkout-badge slow'
      badge.replaceChildren(createElement(Clock3))
      terms.textContent = {
        DAILY: 'You can request your voucher by SMS up to 3 times in 24 hours.',
        COOLDOWN: 'Please wait one minute between voucher requests.',
        PENDING: 'An SMS is already being processed. Check your inbox before trying again.',
        NETWORK: 'Too many requests from this network. Please wait before trying again.',
      }[limit.reason]
      panel.classList.remove('ready')
      const date = document.createElement('strong')
      date.textContent = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Harare',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      }).format(Math.ceil(limit.retryAt / 1000) * 1000)
      panel.replaceChildren('Next request (Zimbabwe time)', date)
      const tick = () => {
        const seconds = remaining()
        if (!seconds) return updateWait()
        const h = Math.floor(seconds / 3600),
          m = Math.floor(seconds / 60) % 60,
          s = seconds % 60
        send.textContent =
          'Try again in ' + (h ? h + 'h ' : '') + (h || m ? m + 'm ' : '') + s + 's'
      }
      tick()
      if (limit) clock = setInterval(tick, 1000)
    }
    input.addEventListener('input', () => {
      warning.textContent = ''
      if (limit) updateWait()
      else panel.hidden = true
    })
    const send = button(sendLabel, async () => {
      if (send.disabled) return
      const customerPhone = normalize(input.value)
      if (!valid(customerPhone)) {
        warning.textContent = 'Enter a valid EcoCash number.'
        input.focus()
        return
      }
      const current = ++version
      send.disabled = true
      input.disabled = true
      send.textContent = 'Requesting SMS…'
      panel.hidden = true
      warning.textContent = ''
      try {
        const res = await fetch('/api/v1/vouchers/recover', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ customerPhone }),
          signal: AbortSignal.timeout(12000),
          cache: 'no-store',
          redirect: 'error',
        })
        if (current !== version || !dialog.open) return
        if (res.status === 429) {
          const info = await res.json().catch(() => ({}))
          if (current !== version || !dialog.open) return
          const seconds = Number(res.headers.get('Retry-After')) || info?.retryAfter || 60
          const reason = ['DAILY', 'COOLDOWN', 'PENDING'].includes(info?.reason)
            ? info.reason
            : 'NETWORK'
          const until = Date.now() + seconds * 1000
          limit = {
            phone: customerPhone,
            reason,
            network: reason === 'NETWORK',
            until,
            retryAt: info?.retryAt || until,
          }
          updateWait()
          dialog.scrollTop = 0
          return
        }
        if (!res.ok || !(await res.json()).data?.accepted) throw Error()
        if (current !== version || !dialog.open) return
        screen(
          'Request received!',
          'If you have a valid voucher, we’ll send the code by SMS to the number ending in ' +
            customerPhone.slice(-4) +
            '. To save a PDF, open the private link in the SMS within 10 minutes.',
          CircleCheck,
          'complete',
        )
        dialog.classList.add('sms-confirmation')
        stopConfirmation = playSmsConfirmation(badge)
        button('Done', () => dialog.close()).focus({ preventScroll: true })
      } catch {
        warning.textContent =
          'We couldn’t confirm the SMS request. Check your SMS inbox or contact BIT-WiFi below.'
      } finally {
        input.disabled = false
        if (panel.hidden) {
          send.disabled = false
          send.textContent = sendLabel
        }
      }
    })
    input.onkeydown = (e) => {
      if (e.key === 'Enter') send.click()
    }
    const note = document.createElement('small')
    note.textContent = 'No PIN or payment needed. One request per minute, up to three in 24 hours.'
    content.append(note)
    support(null, true)
  }
  recover.onclick = recovery
  document.querySelector('.recover-help').onclick = (e) => {
    e.preventDefault()
    recovery()
  }
  function showRecoveryLink(fragment) {
    clearTimeout(timer)
    checking = false
    const current = ++version
    const key = fragment.slice(3)
    const unavailable = () => {
      screen(
        'Link unavailable',
        'This link may have expired or already been used. Use the code in your SMS or request another copy.',
        Clock3,
        'slow',
      )
      button('Recover my voucher', recovery)
      support(null, true)
    }
    if (!/^[A-Za-z0-9_-]{22}$/.test(key)) return unavailable()
    screen(
      'Your private voucher',
      'You can use this link once within 10 minutes of the SMS. View your code, then download your voucher as a PDF. No payment needed.',
      Ticket,
    )
    const show = button('View voucher', async () => {
      if (show.disabled) return
      show.disabled = true
      show.textContent = 'Opening voucher…'
      try {
        const response = await fetch('/api/v1/vouchers/view', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ key }),
          signal: AbortSignal.timeout(12000),
          cache: 'no-store',
          redirect: 'error',
        })
        if (current !== version || !dialog.open) return
        if (response.status === 410) return unavailable()
        if (!response.ok) throw Error()
        const result = await response.json()
        if (!result.data?.code || !result.data?.id) throw Error()
        if (current !== version || !dialog.open) return
        displayVoucher(result.data)
        support(result.data.id)
      } catch {
        if (current !== version || !dialog.open) return
        terms.textContent =
          'We couldn’t open your voucher. Check your connection and try again, or use the code in your SMS.'
        show.textContent = 'Try again'
        show.disabled = false
      }
    })
    support(null, true)
  }
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#v=')) return
    const fragment = location.hash
    history.replaceState(null, '', '/#plans')
    showRecoveryLink(fragment)
  })
  if (viewFragment) showRecoveryLink(viewFragment)
  else if (location.hash === '#recover') {
    history.replaceState(null, '', '/#plans')
    recovery()
  } else if (needsResume()) resume()

  return function choose(plan, value = '') {
    if (needsResume()) return resume()
    const price = amount(plan.cents)
    screen(
      plan.time + ' · ' + price,
      (plan.sms
        ? 'Pay with EcoCash USD. Your voucher will appear here and be sent by SMS to the same number.'
        : 'Pay with EcoCash USD. Save your voucher on this screen. SMS is unavailable.') +
        ' We save this number with your voucher in Ruijie Cloud for support and recovery.',
    )
    content.innerHTML =
      '<label for="wallet">EcoCash number</label><input type="tel" id="wallet" placeholder="077 123 4567" maxlength="20" autocomplete="tel"><p role="alert"></p>'
    const input = content.querySelector('input')
    input.value = value
    const review = button('Review payment', () => {
      const customerPhone = normalize(input.value)
      if (!valid(customerPhone)) {
        content.querySelector('[role=alert]').textContent = 'Enter a valid EcoCash mobile number.'
        input.focus()
        return
      }
      const root = flow(
        'review',
        { duration: plan.time, amountCents: plan.cents, lastFour: customerPhone.slice(-4) },
        {
          edit: () => choose(plan, customerPhone),
          prompt: () => {
            if (needsResume()) return
            try {
              const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
                n.toString(16).padStart(2, '0'),
              ).join('')
              started = Date.now()
              sessionStorage.setItem(
                storageKey,
                JSON.stringify({ token: key, expires: started + 86400000 }),
              )
              checkoutPhone = customerPhone
              planName = plan.time
              token = key
              voucherShown = false
              lastOrder = undefined
              offlineCount = 0
              open.hidden = false
            } catch {
              screen(
                'Checkout unavailable',
                'Please enable browser storage so you can recover your voucher.',
              )
              return
            }
            flow('prompt', { state: 'SUBMITTING', amountCents: plan.cents })
            check({ packageId: plan.id, priceCents: plan.cents, customerPhone })
          },
        },
        customerPhone,
      )
      if (voucherShown) {
        const reminder = document.createElement('p')
        reminder.className = 'payment-tip'
        reminder.textContent =
          'Save your previous voucher before paying. View my order will switch to this purchase.'
        root.after(reminder)
        button('View previous voucher', resume, true)
      }
    })
    input.onkeydown = (e) => {
      if (e.key === 'Enter') review.click()
    }
    const manual = dialog.querySelector('#request-plan').cloneNode(true)
    manual.removeAttribute('id')
    manual.className = 'btn alternative'
    manual.textContent = 'Or ask on WhatsApp'
    content.append(manual)
  }
}
