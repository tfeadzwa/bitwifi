import './pilot.css'

// Only loaded at /pilot/. The normal catalogue keeps its WhatsApp flow.
export function startPilot(dialog, plans) {
  const heading = dialog.querySelector('h2')
  const terms = dialog.querySelector('#terms')
  const panel = document.createElement('section')
  let version = 0
  panel.className = 'pilot'
  panel.setAttribute('aria-live', 'polite')
  dialog.append(panel)
  let token = sessionStorage.getItem('pilot-key') || ''
  let timer
  const money = cents => (cents / 100).toFixed(2)
  function display(title, subtitle, markup) {
    heading.textContent = title
    terms.textContent = subtitle
    panel.innerHTML = markup
    if (!dialog.open) dialog.showModal()
  }
  function button(label, action) {
    const b = document.createElement('button')
    b.className = 'btn primary'
    b.textContent = label
    b.onclick = action
    panel.append(b)
  }
  async function request(action, data = {}) {
    const current = ++version
    const r = await fetch('/pilot/api/' + action, {
      method: 'POST', cache: 'no-store', redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(data), signal: AbortSignal.timeout(45000),
    })
    if (version !== current) return
    if (r.status === 401) return unlock('Check your private access code.')
    if (!r.ok || !r.headers.get('content-type')?.includes('application/json')) throw Error()
    const order = await r.json()
    if (version !== current) return
    sessionStorage.setItem('pilot-key', token)
    render(order)
  }
  function check() {
    clearTimeout(timer)
    request('status').catch(recover)
  }
  function recover() {
    if (!dialog.classList.contains('pilot-active')) return
    display('Check payment status', 'We could not reach checkout. If you already requested a payment, check its status before doing anything else.', '')
    button('Check status', check)
  }
  function unlock(message) {
    sessionStorage.removeItem('pilot-key')
    display('EcoCash checkout', message || 'Private BIT-WiFi test · One real purchase in USD.',
      '<label for="access">Private access code</label><input id="access" type="password" maxlength="80" autocomplete="off" spellcheck="false">')
    button('View Wi-Fi plans', () => {
      token = panel.querySelector('input').value.trim()
      if (!token) return unlock('Enter your private access code.')
      display('Checking access…', 'Connecting to BIT-WiFi.', '')
      check()
    })
  }
  function render(order) {
    clearTimeout(timer)
    if (order.state === 'READY') {
      display('Choose a pass', 'One live EcoCash payment · USD', '<div class="pilot-options"></div>')
      const options = panel.firstElementChild
      for (const offer of order.plans) {
        const plan = plans.find(p => p.time === offer.time && p.cents === offer.cents)
        if (!plan) continue
        const b = document.createElement('button')
        b.textContent = plan.time
        const price = document.createElement('strong')
        price.textContent = '$' + money(plan.cents)
        b.append(price)
        b.onclick = () => choose(offer)
        options.append(b)
      }
      if (!options.children.length) terms.textContent = 'No matching Wi-Fi passes available right now.'
      return
    }
    if (order.state === 'ISSUED') {
      display('Your Wi-Fi voucher', 'Use this code on the BIT-WiFi sign-in page. Keep it private.', '<output></output>')
      panel.firstElementChild.textContent = order.code
      button('Copy voucher', async e => {
        try {
          await navigator.clipboard.writeText(order.code)
          e.target.textContent = 'Copied'
        } catch { e.target.textContent = 'Select the code to copy' }
      })
    } else if (['PENDING', 'SUBMITTING', 'ISSUING'].includes(order.state)) {
      const paid = order.state === 'ISSUING'
      display(paid ? 'Payment verified' : 'Check your phone', paid ? 'Creating your Wi-Fi voucher…' :
        'Approve only the expected EcoCash request on your phone. We’ll check your payment automatically.', '')
      timer = setTimeout(check, 4000)
    } else {
      display(order.state === 'FAILED' ? 'Payment unsuccessful' : 'Payment needs review',
        'No further charge will be requested. Contact BIT-WiFi with your order number if you were debited.', '')
      button('Check status', check)
    }
    if (order.id) {
      const ref = document.createElement('small')
      ref.textContent = 'Order ' + order.id
      panel.append(ref)
    }
  }
  function choose(plan) {
    const amount = money(plan.cents)
    display(plan.time + ' · $' + amount, 'Real EcoCash payment in USD. Enter your PIN only on your phone.',
      '<label for="mobile">EcoCash number</label><input type="tel" id="mobile" placeholder="07X XXX XXXX" maxlength="20" autocomplete="tel"><p role="alert"></p>')
    button('Review payment', () => {
      const phone = panel.querySelector('input').value.replace(/[\s-]/g, '').replace(/^\+?263/, '0')
      if (!/^07[789]\d{7}$/.test(phone) || ['0777777777', '0770000000'].includes(phone)) {
        panel.querySelector('[role=alert]').textContent = 'Enter a valid EcoCash mobile number.'
        return
      }
      display('Confirm purchase', plan.time + ' of BIT-WiFi for USD $' + amount +
        ' using EcoCash ' + phone + '. Check any fees on your phone.', '')
      button('Pay USD $' + amount, () => {
        display('Requesting payment…', 'Wait for the prompt on your phone. Do not send another payment.', '')
        request('purchase', { id: plan.id, phone, cents: plan.cents }).catch(recover)
      })
      button('Edit details', () => choose(plan))
    })
    button('Change plan', check)
  }
  const reopen = document.createElement('button')
  reopen.className = 'btn primary pilot-open'
  reopen.textContent = 'Open private checkout'
  document.querySelector('#plans .section-heading').append(reopen)
  function open() {
    dialog.classList.add('pilot-active')
    if (token) {
      display('Checking payment…', 'Connecting to BIT-WiFi.', '')
      check()
    } else unlock()
  }
  dialog.addEventListener('close', () => {
    version++
    clearTimeout(timer)
    dialog.classList.remove('pilot-active')
  })
  reopen.onclick = open
  open()
}
