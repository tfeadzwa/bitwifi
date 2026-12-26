import './checkout.css'

const wallet = /^07[789]\d{7}$/
const storageKey = 'bitwifi-active-order'
const amount = (cents) => 'USD $' + (cents / 100).toFixed(2)

export function setupCheckout(dialog) {
  const heading = dialog.querySelector('h2')
  const terms = dialog.querySelector('#terms')
  const content = document.createElement('section')
  content.className = 'checkout'
  content.setAttribute('aria-live', 'polite')
  dialog.append(content)
  const open = document.createElement('button')
  open.className = 'btn primary resume-order'
  open.textContent = 'View my order'
  document.querySelector('#plans .section-heading').append(open)
  let token = '',
    timer,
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

  function screen(title, text) {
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
    open.hidden = true
    sessionStorage.removeItem(storageKey)
  }
  function finish() {
    forget()
    dialog.close()
  }
  function support(id) {
    const ref = document.createElement('small')
    ref.textContent = id ? 'Order ' + id : 'If debited, contact BIT-WiFi before paying again.'
    const contact = document.createElement('a')
    contact.href = document.querySelector('#whatsapp').href
    contact.target = '_blank'
    contact.rel = 'noopener noreferrer'
    contact.textContent = 'Get help on WhatsApp'
    content.append(ref, contact)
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
      signal: AbortSignal.timeout(45000),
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
  async function check(data) {
    const current = ++version
    clearTimeout(timer)
    const active = () => current === version && dialog.open
    try {
      // Recovery only reads the existing order, even if the original response was lost.
      const order = await request(data ? '' : '/current', data)
      if (!active()) return
      const { state, voucherStatus, smsStatus, id } = order
      if (state === 'PAID' && voucherStatus === 'ISSUED') {
        const { code } = await request('/' + id + '/voucher')
        if (!active()) return
        screen(
          'Your Wi-Fi voucher',
          'Enter this code on the BIT-WiFi sign-in page. Keep it private.',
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
          button('Check SMS status', () => check(), true)
      } else if (state === 'FAILED') {
        screen(
          'Payment unsuccessful',
          'If you were debited, contact BIT-WiFi with your order number before trying again.',
        )
        button('Back to plans', finish)
      } else if (state === 'REVIEW_REQUIRED' || voucherStatus === 'REVIEW') {
        screen(
          state === 'PAID' ? 'Paid · voucher needs review' : 'Payment needs review',
          'Please contact BIT-WiFi with the order number below. Do not pay again.',
        )
        button('Check status', () => check())
      } else {
        const paid = state === 'PAID'
        screen(
          paid ? 'Payment verified' : 'Check your phone',
          paid
            ? 'Creating your voucher…'
            : 'Approve only the ' +
                amount(order.amountCents) +
                ' EcoCash request on your phone. We’ll check automatically.',
        )
        button('Check status', () => check(), true)
        timer = setTimeout(() => check(), 5000)
      }
      support(id)
    } catch (error) {
      if (!active()) return
      if (error.rejected) {
        forget()
        screen('Checkout unavailable', error.message)
        button('Back to plans', () => dialog.close())
      } else if (error.missing && Date.now() - started > 120000) {
        screen(
          'No order found',
          'If debited, contact BIT-WiFi before paying again. Otherwise you can return to the plans.',
        )
        button('Check again', () => check())
        button('Back to plans', finish, true)
        support()
      } else {
        screen(
          'Check your payment',
          'We couldn’t confirm the result. Check this order before trying another payment.',
        )
        button('Check status', () => check())
        support()
      }
    }
  }
  function resume() {
    screen('Checking your order…', 'No new payment will be requested.')
    check()
  }
  open.onclick = resume
  dialog.addEventListener('close', () => {
    clearTimeout(timer)
    version++
    content.replaceChildren()
    dialog.classList.remove('buying')
  })
  if (token) resume()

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
      const customerPhone = input.value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
      if (!wallet.test(customerPhone) || ['0777777777', '0770000000'].includes(customerPhone)) {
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
        screen('Requesting payment…', 'Wait for the EcoCash prompt. Do not pay again.')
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
