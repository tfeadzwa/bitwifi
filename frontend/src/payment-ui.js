// Shared with Ruijie's classic-script portal by captive-portal/package.py.
export function paymentTiming(order, age) {
  const left =
    order.state === 'AWAITING_VERIFICATION' && Number.isFinite(order.retryAfterMs)
      ? order.retryAfterMs
      : null
  const interval = age >= 600000 ? 60000 : age >= 90000 ? 15000 : 4000
  return {
    stage:
      order.state === 'PAID'
        ? 'paid'
        : order.partialPayment
          ? 'help'
          : left === 0
            ? 'delay'
            : 'prompt',
    interval: left > 0 ? Math.min(left, interval) : interval,
    left,
  }
}

export function renderPayment(root, stage, order, options) {
  const { portal, phone, actions, spanish, download, pause, auto, autoConnect } = options
  const tr = (english, es) => (spanish ? es : english)
  const copy = spanish
    ? {
        review: {
          Heading: 'Revisa tu pago',
          Description: 'Confirma tu número de EcoCash y el importe antes de continuar.',
          Information: 'Enviaremos una solicitud de pago a este número. Apruébala en tu teléfono.',
          'Primary button': 'Pagar con EcoCash',
          'Secondary button': 'Cambiar número',
          Security: 'Introduce tu PIN de EcoCash solo en tu teléfono. Nunca lo compartas.',
        },
        prompt: {
          Heading: 'Confirma el pago en tu teléfono',
          Description:
            'Hemos enviado una solicitud a tu teléfono. Introduce tu PIN de EcoCash en tu teléfono para aprobar el pago.',
          Progress: 'Esperando confirmación…',
          Countdown: 'Puedes reintentar en {time}',
          'Primary button': 'Consultar pago',
          Security: 'Introduce tu PIN de EcoCash solo en tu teléfono. Nunca lo compartas.',
        },
        delay: {
          Heading: 'Confirmando tu pago',
          Description:
            'Revisa tu teléfono e introduce tu PIN de EcoCash para aprobar el pago. Si ya lo aprobaste, espera la confirmación.',
          Information:
            'Al confirmar el pago, prepararemos tu código y lo enviaremos a este número por SMS.',
          'Primary button': 'Consultar pago',
          'Secondary button': 'Reintentar si no hubo cobro',
        },
        retry: {
          Heading: '¿Intentar pagar de nuevo?',
          Description: 'Revisa tu saldo y mensajes de EcoCash para confirmar que no hubo cobro.',
          Warning:
            'Si ya te cobraron, espera la confirmación o contacta con soporte para evitar pagar dos veces.',
          Checkbox: 'No aprobé el pago anterior y no se descontó dinero de mi cuenta.',
          'Primary button': 'Enviar nueva solicitud',
          'Secondary button': 'Seguir esperando',
        },
        paid: {
          Heading: '¡Pago confirmado!',
          Description: 'Recibimos tu pago y estamos preparando tu código WiFi.',
          Information: 'Enviaremos tu código al {phone_number} por SMS en cuanto esté listo.',
          'Primary button': 'Consultar código',
        },
        success: {
          Heading: '¡Tu código WiFi está listo!',
          Description: 'Tu pago se ha realizado. Conéctate a BIT-WiFi con tu código.',
          'Voucher label': 'Tu código WiFi',
          'Copy button': 'Copiar código',
          'SMS confirmation': 'También enviamos tu código al {phone_number} por SMS.',
          'Primary button': 'Descargar código',
          'Secondary button': 'Listo',
        },
        failed: {
          Heading: 'No se completó el pago',
          Description: 'No pudimos completar el pago de EcoCash. No se ha emitido un código WiFi.',
          Warning: 'Si te cobraron, contacta con soporte antes de volver a intentarlo.',
          'Primary button': 'Volver a los planes',
        },
        help: {
          Heading: 'Necesitamos verificar tu pago',
          Description:
            'Todavía no podemos confirmar tu pago. Si te cobraron, no vuelvas a pagar hasta que lo revisemos.',
          Information:
            'Contacta con BIT-WiFi con tu pedido ({order_number}) y la referencia de EcoCash si la tienes. Nunca compartas tu PIN.',
          'Primary button': 'Contactar por WhatsApp',
          'Secondary button': 'Consultar pago',
        },
      }
    : {
        review: {
          Heading: 'Review your payment',
          Description: 'Please confirm your EcoCash number and payment amount before continuing.',
          Information:
            "We'll send an EcoCash payment request to this number. You'll need to approve the payment on your phone.",
          'Primary button': 'Pay with EcoCash',
          'Secondary button': 'Change number',
          Security:
            'For your security, enter your EcoCash PIN only on your phone. Never share it with anyone.',
        },
        prompt: {
          Heading: 'Confirm payment on your phone',
          Description:
            "We've sent an EcoCash payment request to your phone. Check your phone and enter your EcoCash PIN to approve the payment.",
          Progress: 'Waiting for payment confirmation...',
          Countdown: 'Retry available in {time}',
          'Primary button': 'Check payment status',
          Security:
            'For your security, only enter your EcoCash PIN on your phone. Never share it with anyone.',
        },
        delay: {
          Heading: 'Your payment is being confirmed',
          Description:
            "Please check your phone and enter your EcoCash PIN to approve the payment. If you've approved it, please wait while we confirm.",
          Information:
            "Once payment is confirmed, we'll prepare your voucher and send it to this number by SMS.",
          'Primary button': 'Check payment status',
          'Secondary button': "Try again if you weren't charged",
        },
        retry: {
          Heading: 'Try your payment again?',
          Description:
            "Before trying again, please check your EcoCash balance and messages to make sure you weren't charged.",
          Warning:
            "If you've already been charged, please wait for confirmation or contact support to avoid paying twice.",
          Checkbox:
            "I didn't approve the previous payment, and no money was deducted from my account.",
          'Primary button': 'Send new payment request',
          'Secondary button': 'Keep waiting',
        },
        paid: {
          Heading: 'Payment successful!',
          Description: "We've received your payment and are preparing your WiFi voucher.",
          Information: "Your voucher will be sent to {phone_number} by SMS as soon as it's ready.",
          'Primary button': 'Check voucher status',
        },
        success: {
          Heading: 'Your WiFi voucher is ready!',
          Description:
            'Your payment was successful. You can now use your voucher to connect to BIT-WiFi.',
          'Voucher label': 'Your WiFi voucher code',
          'Copy button': 'Copy voucher code',
          'SMS confirmation': 'Your voucher has also been sent to {phone_number} by SMS.',
          'Primary button': 'Download voucher',
          'Secondary button': 'Done',
        },
        failed: {
          Heading: 'Payment was unsuccessful',
          Description:
            "We couldn't complete your EcoCash payment, so your WiFi voucher hasn't been issued.",
          Warning:
            'If money was deducted from your EcoCash account, please contact our support team before trying again.',
          'Primary button': 'Back to WiFi plans',
        },
        help: {
          Heading: 'We need to verify your payment',
          Description:
            "We haven't been able to confirm your EcoCash payment yet. If money was deducted from your account, please don't make another payment until we've checked it.",
          Information:
            'Please contact BIT-WiFi Support with your order number ({order_number}) and EcoCash transaction reference, if available. For your security, never share your EcoCash PIN.',
          'Primary button': 'Contact Support on WhatsApp',
          'Secondary button': 'Check payment status',
        },
      }
  const t = copy[stage]
  const escape = (value) =>
    String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const number =
    phone && (!order.lastFour || phone.endsWith(order.lastFour))
      ? phone.replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3')
      : order.lastFour
        ? '••• ••• ' + order.lastFour
        : tr('Your phone', 'Tu teléfono')
  const wallet = escape(number),
    price = Number.isInteger(order.amountCents)
      ? 'US$' + (order.amountCents / 100).toFixed(2)
      : 'USD'
  const plan = escape(order.duration || order.packageId?.replaceAll('-', ' ') || 'BIT-WiFi')
  const reference = '#' + escape(order.id?.slice(0, 8) || '')
  const symbol = {
    Check: 'M5 12l4 4 10-10',
    Phone: 'M6 3h4l1 5-3 2q1 4 6 6l2-3 5 1v5q0 3-5 1Q4 17 3 6q0-3 3-3Z',
    MessageCircle: 'M4 17A9 9 0 1 1 8 20l-5 1Z',
    ArrowRight: 'M4 12h16m-7-7 7 7-7 7',
    ArrowLeft: 'M20 12H4m7-7-7 7 7 7',
    ShieldCheck: 'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8 12l3 3 5-6',
    LockKeyhole: 'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
    RefreshCw: 'M3 11a9 9 0 0 1 16-4l2 2m0-6v6h-6m6 4a9 9 0 0 1-16 4l-2-2m0 6v-6h6',
    Clock3: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 4v5h4',
    Smartphone: 'M6 2h12v20H6zm6 17h.01',
    CircleX: 'M6 6l12 12M6 18 18 6',
    Headset: 'M3 15v-4a9 9 0 0 1 18 0v6q0 4-5 4h-4M3 12h4v6H3Zm18 0h-4v6h4Z',
    Download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    Copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
    Wifi: 'M2 8q10-9 20 0M5 12q7-6 14 0M9 16q3-3 6 0m-3 4h.01',
  }
  const i = (name) =>
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="' +
    symbol[name] +
    '"/></svg>'
  const button = (label, go, cls = 'cta', icon = '') =>
    '<button type="button" class="' +
    cls +
    '" data-go="' +
    go +
    '">' +
    (icon ? i(icon) : '') +
    label +
    '</button>'
  const summary =
    '<div class="summary"><div><small>' +
    tr('EcoCash number', 'Número de EcoCash') +
    '</small><b>' +
    wallet +
    '</b></div><div><small>' +
    plan +
    '</small><b>' +
    price +
    '</b></div></div>'
  const intro = (text) => '<p class="pay-intro">' + text + '</p>',
    box = (text, c = 'info') => '<div class="' + c + '">' + text + '</div>'
  const buttons = (...items) => '<div class="actions">' + items.join('') + '</div>'
  function journey(symbol, style) {
    const current = stage === 'review' ? 0 : ['paid', 'success'].includes(stage) ? 2 : 1
    return (
      '<ol class="journey" aria-label="' +
      tr('Your progress', 'Tu progreso') +
      '">' +
      tr(['Review', 'Pay', 'Voucher'], ['Revisar', 'Pagar', 'Código'])
        .map((name, index) => {
          const done = index < current || stage === 'success'
          const here = index === current
          const state = done
            ? 'done'
            : !here
              ? ''
              : stage === 'failed'
                ? 'stop'
                : ['help', 'delay', 'retry'].includes(stage)
                  ? 'hold'
                  : 'current'
          const circle = done
            ? i('Check')
            : here && ['failed', 'help', 'retry', 'delay'].includes(stage)
              ? i(symbol)
              : String(index + 1)
          return (
            '<li class="' +
            state +
            (style === 'spin' && here ? ' moving' : '') +
            '" ' +
            (here ? 'aria-current="step"' : '') +
            '><em aria-hidden="true">' +
            circle +
            '</em>' +
            name +
            '</li>'
          )
        })
        .join('') +
      '</ol>'
    )
  }

  const next = (text, icon = 'ArrowRight') =>
    '<div class="next">' +
    i(icon) +
    '<span><b>' +
    tr('Next', 'Siguiente') +
    '</b> · ' +
    text +
    '</span></div>'
  const primary = t['Primary button'],
    secondary = t['Secondary button']
  const support =
    '<div class="support"><span>' +
    tr('Order ', 'Pedido ') +
    reference +
    '</span>' +
    button(
      portal ? tr('Call support', 'Llamar') : 'WhatsApp help',
      'support',
      '',
      portal ? 'Phone' : 'MessageCircle',
    ) +
    '</div>'
  const heading = (icon, style = '') =>
    journey(icon, style) + '<h2 tabindex="-1">' + t.Heading + '</h2>'
  const info = () =>
    box(
      t.Information.replace('{phone_number}', '<b>' + wallet + '</b>').replace(
        '{order_number}',
        '<b>' + reference + '</b>',
      ),
    )
  const security = (icon) =>
    '<div class="guide">' + i(icon) + '<span>' + t.Security + '</span></div>'
  const checking = () =>
    button(stage === 'help' ? secondary : primary, 'check', 'secondary', 'RefreshCw')
  const noSms = order.smsStatus === 'DISABLED'
  const delivery = () =>
    noSms
      ? box(
          tr(
            'SMS is unavailable. Save your voucher here when it’s ready.',
            'SMS no disponible. Guarda tu código aquí.',
          ),
        )
      : info()
  let out = ''
  switch (stage) {
    case 'review':
      out =
        heading('Smartphone') +
        intro(t.Description) +
        summary +
        info() +
        buttons(
          button(primary, 'prompt', 'cta', 'ArrowRight'),
          button(secondary, 'edit', 'linkBtn'),
        ) +
        security('ShieldCheck')
      break
    case 'prompt':
      if (order.state === 'SUBMITTING')
        t.Heading = tr('Requesting payment…', 'Solicitando el pago…')
      out =
        heading('Smartphone', 'spin') +
        summary +
        intro(
          order.state === 'SUBMITTING'
            ? tr(
                'Watch for the EcoCash prompt on this number. Please wait and do not pay again.',
                'Solicitando el pago. Espera y no vuelvas a pagar.',
              )
            : t.Description.replace('enter your EcoCash PIN', '<b>enter your EcoCash PIN</b>'),
        ) +
        '<div class="line"><i></i></div><div class="track"><span><i></i> ' +
        t.Progress +
        '</span>' +
        (Number.isFinite(order.retryAfterMs)
          ? '<span class="timebox">' +
            t.Countdown.replace('{time}', '<strong class="timer"></strong>') +
            '</span>'
          : '') +
        '</div>' +
        (order.id ? buttons(checking()) : '') +
        security('LockKeyhole')
      break
    case 'delay':
      out =
        heading('Clock3') +
        summary +
        intro(t.Description) +
        delivery() +
        next(
          tr(
            'Your voucher will download automatically when it’s ready if you keep this page open.',
            'Mantén esta página abierta para descargar tu código automáticamente.',
          ),
          'Download',
        ) +
        buttons(checking(), button(secondary, 'retry', 'linkBtn'))
      break
    case 'retry':
      out =
        heading('RefreshCw') +
        summary +
        intro(t.Description) +
        box(t.Warning, 'caution') +
        '<label class="consent"><input type="checkbox">' +
        t.Checkbox +
        '</label>' +
        buttons(
          button(primary, 'again', 'cta', 'Smartphone').replace('<button', '<button disabled'),
          button(secondary, 'delay', 'linkBtn'),
        )
      break
    case 'paid':
      out =
        heading('Ticket', 'spin') +
        summary +
        intro(t.Description) +
        delivery() +
        buttons(checking())
      break
    case 'success': {
      const pass =
        '<div class="passcard"><div class="passhead"><div class="passbrand"><img class="mark" alt="" src="' +
        (portal ? './img/' : '/') +
        'bit-mark.png">BIT-WiFi</div><strong>' +
        plan +
        ' · ' +
        price +
        '</strong></div><div class="passbody"><small>' +
        t['Voucher label'] +
        '</small><output aria-label="' +
        t['Voucher label'] +
        '" class="passcode">' +
        escape(order.code) +
        '</output>' +
        button(t['Copy button'], 'copy', '', 'Copy') +
        '</div></div>'
      const how = portal
        ? autoConnect
          ? tr(
              'Connecting in <b class="connectTime">8 seconds</b>. Copy or download again to pause.',
              'Conexión en <b class="connectTime">8 segundos</b>. Copia o descarga para pausar.',
            )
          : tr(
              'Use your voucher to connect to BIT-WiFi.',
              'Usa tu código para conectarte a BIT-WiFi.',
            )
        : 'Join the <b>BIT-WiFi</b> network and enter your voucher code on the sign-in page.'
      out =
        heading('Check') +
        intro(t.Description) +
        pass +
        '<div class="saving" role="status"></div><div class="checkrow">' +
        i('MessageCircle') +
        '<span role="status"></span></div><div class="howto"><b>' +
        tr('Next', 'Siguiente') +
        '</b> · ' +
        how +
        '</div>' +
        buttons(
          ...(portal
            ? [
                button(tr('Connect to Wi-Fi', 'Conectar a Wi-Fi'), 'connect', 'cta', 'Wifi'),
                button(secondary, 'finish', 'linkBtn'),
              ]
            : [button(secondary, 'finish', 'cta', 'Check')]),
        )
      break
    }
    case 'failed':
      out =
        heading('CircleX') +
        summary +
        intro(t.Description) +
        box(t.Warning, 'caution') +
        next(
          tr(
            'If you weren’t charged, choose a WiFi plan to try again.',
            'Si no hubo cobro, elige un plan para volver a intentarlo.',
          ),
        ) +
        buttons(button(primary, 'plans', 'cta', 'ArrowLeft'))
      break
    case 'help':
      if (order.state === 'PAID') {
        t.Heading = tr('Your voucher needs review', 'Revisión del código')
        t.Description = tr(
          'We received your payment. Please contact us for your voucher. Do not pay again.',
          'Recibimos tu pago. Contacta con soporte para obtener tu código. No vuelvas a pagar.',
        )
      }
      out =
        heading('Headset') +
        summary +
        intro(t.Description) +
        info() +
        buttons(button(primary, 'whatsapp', 'cta', 'MessageCircle'), checking())
      break
  }
  root.className = 'pay-ui' + (portal ? ' portal' : '')
  root.dataset.stage = stage
  root.innerHTML = out + (stage === 'review' || !order.id ? '' : support)
  for (const control of root.querySelectorAll('[data-go]')) {
    const fn = actions[control.dataset.go]
    if (typeof fn === 'function') control.onclick = fn
  }
  const consent = root.querySelector('.consent input')
  if (consent) {
    const submit = root.querySelector('[data-go=again]')
    consent.onchange = () => {
      submit.disabled = !consent.checked
    }
    submit.onclick = () => {
      if (consent.checked && !submit.disabled) {
        submit.disabled = true
        actions.again()
      }
    }
  }
  if (stage === 'success') {
    const notice = root.querySelector('.saving')
    const save = (run = true) => {
      let blocked = false
      if (run)
        try {
          if (!('download' in document.createElement('a'))) throw Error()
          download()
        } catch {
          blocked = true
          pause?.()
        }
      notice.classList.toggle('blocked', blocked)
      const title = blocked
        ? tr('Download didn’t start', 'La descarga no se inició')
        : tr('Your voucher downloads automatically', 'Tu código se descarga automáticamente')
      const detail = blocked
        ? tr(
            'Tap below to save your voucher or copy the code above.',
            'Descarga de nuevo o copia el código.',
          )
        : tr('Look for the PDF in your Downloads folder.', 'Busca el PDF en Descargas.')
      notice.innerHTML =
        i('Download') +
        '<div><b>' +
        title +
        '</b>' +
        detail +
        '<br>' +
        button(
          blocked ? t['Primary button'] : tr('Download again', 'Descargar de nuevo'),
          'download',
          '',
          'Download',
        ) +
        '</div>'
      notice.querySelector('button').onclick = () => {
        pause?.()
        save()
      }
    }
    save(auto)
    const b = root.querySelector('[data-go=copy]')
    b.setAttribute('aria-live', 'polite')
    b.onclick = async () => {
      pause?.()
      try {
        await navigator.clipboard.writeText(order.code)
        b.innerHTML = i('Check') + tr('Copied', 'Copiado')
      } catch {
        const code = root.querySelector('.passcode')
        if (code.select) {
          code.focus()
          code.select()
        } else window.getSelection()?.selectAllChildren(code)
        b.textContent = tr('Select Copy on your device', 'Selecciona Copiar')
      }
      setTimeout(() => (b.innerHTML = i('Copy') + t['Copy button']), 2500)
    }
  }
  return root
}

export function paymentClock(root, left) {
  const timer = root.querySelector('.timer')
  if (!timer) return
  const end = Date.now() + left
  function tick() {
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000))
    timer.textContent = [Math.floor(seconds / 60), seconds % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':')
    root.querySelector('.line i').style.width = Math.min(100, (seconds / 120) * 100) + '%'
  }
  tick()
  return setInterval(tick, 1000)
}
