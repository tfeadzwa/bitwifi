// Loaded only by the operator server. Keep the actual portal's plan, checkout and polling logic.
window.bitWifiOperator = {
  init() {
    document.title = 'BIT-WiFi | Live EcoCash test'
    $('language').hidden = true
    $('login_form').hidden = true
    const banner = el('div', 'live-banner')
    banner.append(
      el('strong', '', 'Live checkout · Real charges'),
      el(
        'p',
        'note',
        'Your voucher will appear here. We’ll also send it by SMS to the EcoCash number you use to pay.',
      ),
    )
    $('panel').before(banner)
    copy.title[0] = 'Buy a '
    copy.accent[0] = 'Wi-Fi voucher.'
    copy.intro[0] =
      'Test EcoCash and SMS on this computer. Your current Wi-Fi connection will stay unchanged.'
    copy.receive[0] =
      'Enter your own wallet number. Review the voucher and price before requesting a real EcoCash payment.'
    copy.confirm[0] = 'Confirm live payment'
    copy.send[0] = 'Pay now'
    copy.secure[0] =
      'Live checkout needs SMS, a working billing service and browser session storage. Check these and reload.'
    copy.unavailable[0] = 'Couldn’t reach the live catalogue. Check your connection and reload.'
    copy.paused[0] = 'No vouchers are currently available for live purchase.'
  },
  async guide() {
    if (!issuedCode) return
    const copied = await copyVoucher()
    $('receipt').textContent =
      (copied ? 'Code copied. ' : 'Copy the selected code. ') +
      'Join BIT-WiFi in Wi-Fi settings, open the network sign-in prompt and paste your code.'
    $('receipt').scrollIntoView({ block: 'nearest' })
  },
  receipt(order) {
    document.querySelector('.live-banner').hidden = true
    $('receipt').textContent = ''
    $('voucher_code').setAttribute('aria-label', 'Paid voucher')
    $('login_form').append(el('small', 'order-ref', 'Order ' + order.id))
  },
}
