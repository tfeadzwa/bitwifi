import './checkout.css'
import {
  createElement,
  Smartphone,
  Ticket,
  Clock3,
  CircleCheck,
  CircleAlert,
  MessageSquareText,
  Check,
  RefreshCw,
} from 'lucide'

const wallet = /^07[789]\d{7}$/
const storageKey = 'bitwifi-active-order'
const amount = (cents) => 'USD $' + (cents / 100).toFixed(2)
const normalize = (value) => value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
const valid = (phone) => wallet.test(phone) && !['0777777777', '0770000000'].includes(phone)
const failureText = {
  TIME_OUT: 'The EcoCash prompt expired.',
  INSUFFICIENT_FUNDS: 'EcoCash reported insufficient funds.',
  CANCELLED: 'The EcoCash request was cancelled.',
  DECLINED: 'EcoCash declined the request.',
  AUTHORIZATION_FAILED: 'EcoCash could not authorise the payment.',
  SERVICE_UNAVAILABLE: 'EcoCash was unavailable.',
  REVERSED: 'The payment was reversed.',
  CLOSED: 'The payment request has closed.',
  CLOSED_PERIOD_ELAPSED: 'The payment window expired.',
}

export function setupCheckout(dialog) {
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
  let token = '',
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
      started = saved.expires - 86400000
    } else sessionStorage.removeItem(storageKey)
  } catch {
    /* Storage is checked before submitting. */
  }
  open.hidden = !token

  function screen(title, text, icon = Ticket, mode = '') {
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
    token = ''
    lastOrder = undefined
    offlineCount = 0
    open.hidden = true
    sessionStorage.removeItem(storageKey)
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
  function progress(index) {
    const steps = document.createElement('ol')
    steps.className = 'pay-steps'
    const labels = ['Request EcoCash payment', 'Confirm payment', 'Get your voucher']
    labels.forEach((text, i) => {
      const li = document.createElement('li'),
        marker = document.createElement('span')
      li.className = i < index ? 'done' : i === index ? 'current' : ''
      if (i < index) marker.append(createElement(Check))
      else marker.textContent = i + 1
      if (i === index) li.setAttribute('aria-current', 'step')
      li.append(marker, text)
      steps.append(li)
    })
    content.append(steps)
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
    const label = content.querySelector('.last-update')
    if (!label) return
    const refresh = content.querySelector('.refresh-payment')
    refresh.disabled = busy
    label.textContent = busy
      ? 'Checking…'
      : 'Updated ' + new Date().toLocaleTimeString('en-GB', { hour12: false })
  }
  function waitForPayment(order) {
    const paid = order.state === 'PAID'
    const seconds = elapsed()
    const delayed = seconds >= 90
    const stage = delayed
      ? paid
        ? 'slow-voucher'
        : 'slow-payment'
      : paid
        ? 'voucher'
        : seconds >= 30
          ? 'verifying'
          : 'prompt'
    if (content.querySelector('.pay-steps')?.dataset.stage !== stage) {
      const price = amount(order.amountCents)
      if (delayed) {
        screen(
          paid ? 'Payment received' : 'Still waiting for EcoCash',
          paid
            ? 'Your voucher is taking longer than usual. Please contact us with your order number. Do not pay again.'
            : 'EcoCash has not confirmed your ' +
                price +
                ' payment. Do not pay again. We’ll keep checking even if you close this window.',
          Clock3,
          'slow',
        )
      } else if (paid) {
        screen(
          'Payment verified',
          price + ' received. We’re creating your Wi-Fi voucher now.',
          Ticket,
          'waiting',
        )
      } else if (seconds >= 30) {
        screen(
          'Waiting for confirmation',
          'If you approved ' +
            price +
            ', no further action is needed. If the prompt is still open, enter your PIN only on your phone.',
          Clock3,
          'waiting',
        )
      } else {
        screen(
          'Check your phone',
          'Approve ' +
            price +
            ' in the EcoCash prompt. Enter your PIN on your phone only. We’ll check your payment automatically.',
          Smartphone,
          'waiting',
        )
      }
      progress(paid ? 2 : 1)
      const steps = content.querySelector('.pay-steps')
      steps.dataset.stage = stage
      const info = document.createElement('p')
      info.className = 'payment-tip'
      if (delayed) {
        info.textContent =
          order.smsStatus === 'DISABLED'
            ? 'Return to View my order in this tab to check again.'
            : 'We’ll text your code once it’s ready. If you were debited, contact us with the order below.'
      } else {
        const tick = () => {
          info.textContent = 'Checking automatically · ' + elapsed() + 's elapsed'
        }
        tick()
        clock = setInterval(tick, 1000)
      }
      content.append(info)
      statusButton()
      if (delayed) button('Close and check later', () => dialog.close(), true)
      support(order.id)
    }
    feedback()
    timer = setTimeout(() => check(), seconds >= 600 ? 60000 : delayed ? 15000 : 4000)
  }
  async function check(data, manual = false) {
    if (checking || !token || !dialog.open) return
    checking = true
    const current = ++version
    clearTimeout(timer)
    const active = () => current === version && dialog.open
    feedback(true)
    try {
      const order = await request(data ? '' : '/current', data)
      // Keep a manual check visible even when D1 answers immediately.
      if (manual && order.state === 'AWAITING_VERIFICATION')
        await new Promise((resolve) => setTimeout(resolve, 450))
      if (!active()) return
      lastOrder = order
      offlineCount = 0
      if (order.createdAt) started = order.createdAt
      const { state, voucherStatus, smsStatus, id } = order
      if (state === 'PAID' && voucherStatus === 'ISSUED') {
        const { code } = await request('/' + id + '/voucher')
        if (!active()) return
        screen(
          'Your Wi-Fi voucher',
          'Enter this code on the BIT-WiFi sign-in page. Keep it private.',
          CircleCheck,
          'complete',
        )
        const output = document.createElement('output')
        output.textContent = code
        const sms = document.createElement('p')
        sms.textContent =
          {
            DELIVERED: 'Voucher delivered by SMS.',
            SUBMITTED: 'Voucher submitted for SMS delivery to your EcoCash number.',
            QUEUED: 'SMS queued. You can use the code now.',
            SENDING: 'Sending your SMS. You can use the code now.',
            DISABLED: 'Save this code before closing. SMS is unavailable.',
          }[smsStatus] || 'SMS delivery is unconfirmed. Save this code now.'
        content.append(output, sms)
        button('Copy voucher', async (e) => {
          try {
            await navigator.clipboard.writeText(code)
            e.target.textContent = 'Copied'
          } catch {
            e.target.textContent = 'Select the code to copy'
          }
        })
        button('I saved my code · Finish', finish, true)
        if (['SENDING', 'QUEUED'].includes(smsStatus))
          button(
            'Check SMS status',
            (e) => {
              e.currentTarget.textContent = 'Checking SMS…'
              check()
            },
            true,
          )
      } else if (state === 'FAILED') {
        screen(
          'Payment unsuccessful',
          (failureText[order.failure] || 'EcoCash did not complete the payment.') +
            ' If you were debited, contact BIT-WiFi before trying again.',
          CircleAlert,
          'failed',
        )
        button('Back to plans', finish)
      } else if (state === 'REVIEW_REQUIRED' || voucherStatus === 'REVIEW') {
        screen(
          state === 'PAID' ? 'Paid · voucher needs review' : 'Payment needs review',
          'Please contact BIT-WiFi with the order number below. Do not pay again.',
          CircleAlert,
          'slow',
        )
        statusButton()
        feedback()
      } else {
        waitForPayment(order)
        return
      }
      support(id)
    } catch (error) {
      if (!active()) return
      if (error.rejected) {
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
    clearTimeout(timer)
    clearInterval(clock)
    checking = false
    version++
    content.replaceChildren()
    dialog.classList.remove('buying')
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && dialog.open && content.querySelector('.payment-feedback')) check()
  })
  function recovery() {
    if (location.hostname === 'www.bitwifi.co.zw') {
      location.assign('https://bitwifi.co.zw/#recover')
      return
    }
    document.querySelector('#support').close()
    screen(
      'Recover my voucher',
      'Enter the EcoCash number used to pay. We’ll text the latest voucher issued in the past 30 days to that same number.',
      MessageSquareText,
    )
    content.innerHTML =
      '<label for="recover-phone">EcoCash number</label><input type="tel" id="recover-phone" maxlength="20" placeholder="077 123 4567" autocomplete="tel"><p role="alert"></p>'
    const input = content.querySelector('input')
    const warning = content.querySelector('[role=alert]')
    const send = button('Text my voucher', async () => {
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
          warning.textContent = 'Too many requests. Please wait a minute.'
          return
        }
        if (!res.ok || !(await res.json()).data?.accepted) throw Error()
        if (current !== version || !dialog.open) return
        screen(
          'Check your messages',
          'If we found a recent voucher, we’ll text it to the original number ending in ' +
            customerPhone.slice(-4) +
            '. The original expiry still applies.',
          MessageSquareText,
          'complete',
        )
        const note = document.createElement('p')
        note.textContent =
          'Please allow five minutes before requesting another copy. For an older voucher, contact support.'
        content.append(note)
        button('Done', () => dialog.close())
        support(null, true)
      } catch {
        warning.textContent =
          'We couldn’t confirm the SMS request. Please wait five minutes or contact BIT-WiFi.'
      } finally {
        send.disabled = false
        input.disabled = false
        send.textContent = 'Text my voucher'
      }
    })
    input.onkeydown = (e) => {
      if (e.key === 'Enter') send.click()
    }
    const note = document.createElement('small')
    note.textContent = 'No payment or PIN required. Up to three copies per day.'
    content.append(note)
    support(null, true)
  }
  recover.onclick = recovery
  document.querySelector('.recover-help').onclick = (e) => {
    e.preventDefault()
    recovery()
  }
  if (location.hash === '#recover') {
    history.replaceState(null, '', '/#plans')
    recovery()
  } else if (token) resume()

  return function choose(plan, value = '') {
    if (token) return resume()
    const price = amount(plan.cents)
    screen(
      plan.time + ' · ' + price,
      plan.sms
        ? 'Pay with EcoCash USD. Your voucher will appear here and be sent by SMS to the same number.'
        : 'Pay with EcoCash USD. Save your voucher on this screen. SMS is unavailable.',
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
      screen(
        'Confirm purchase',
        plan.time +
          ' of BIT-WiFi for ' +
          price +
          ' using EcoCash ' +
          customerPhone +
          '. Check fees and enter your PIN only on your phone.',
      )
      button('Pay ' + price, () => {
        if (token) return
        try {
          const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) =>
            n.toString(16).padStart(2, '0'),
          ).join('')
          started = Date.now()
          sessionStorage.setItem(
            storageKey,
            JSON.stringify({ token: key, expires: started + 86400000 }),
          )
          token = key
          open.hidden = false
        } catch {
          screen(
            'Checkout unavailable',
            'Please enable browser storage so you can recover your voucher.',
          )
          return
        }
        screen(
          'Requesting payment…',
          'Watch your phone for the EcoCash prompt. Enter your PIN only on your phone. Do not pay again.',
          Smartphone,
          'waiting',
        )
        progress(0)
        check({ packageId: plan.id, priceCents: plan.cents, customerPhone })
      })
      button('Edit details', () => choose(plan, customerPhone), true)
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
