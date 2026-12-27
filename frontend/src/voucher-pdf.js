// One self-contained PDF page. ASCII content keeps xref offsets byte-accurate
// without external libraries, network requests or a copy of the customer's phone.
export function voucherPdf({ code, id, amountCents, duration, packageId }) {
  const navy = '0.025 0.11 0.21',
    blue = '0 0.34 0.8',
    cyan = '0.44 0.91 1'
  const commands = []
  function text(x, y, size, value, font = 'F1', color = navy) {
    const literal = String(value)
      .replace(/[^\x20-\x7e]/g, ' ')
      .replace(/[\\()]/g, '\\$&')
    commands.push(
      color + ' rg BT /' + font + ' ' + size + ' Tf ' + x + ' ' + y + ' Td (' + literal + ') Tj ET',
    )
  }
  commands.push(navy + ' rg 0 398 360 82 re f', cyan + ' rg 0 395 360 3 re f')
  text(24, 440, 23, 'BIT-WiFi', 'F2', '1 1 1')
  text(24, 417, 11, 'Hillside Extension, Masvingo', 'F1', cyan)
  text(244, 442, 10, 'PAID VOUCHER', 'F2', cyan)
  commands.push('0.93 0.97 1 rg 24 288 312 86 re f')
  text(39, 350, 10, 'YOUR VOUCHER CODE', 'F2', blue)
  const lines = code.match(/.{1,36}/g)
  const size = Math.min(30, 455 / lines[0].length)
  lines.forEach((line, i) => text(38, lines.length === 1 ? 309 : 333 - i * 13, size, line, 'F3'))
  text(24, 262, 10, 'DURATION', 'F2', blue)
  text(202, 262, 10, 'VOUCHER PRICE', 'F2', blue)
  text(24, 241, 14, duration || packageId || 'Wi-Fi voucher', 'F2')
  text(
    202,
    241,
    14,
    Number.isInteger(amountCents) ? 'USD ' + (amountCents / 100).toFixed(2) : 'Paid',
    'F2',
  )
  commands.push('0.83 0.89 0.95 rg 24 223 312 1 re f 24 85 312 1 re f')
  text(24, 198, 15, 'How to connect', 'F2')
  text(24, 175, 12, '1. Join BIT-WiFi in your Wi-Fi settings.')
  text(24, 155, 12, '2. Open the network sign-in screen.')
  text(24, 135, 12, '3. Enter the code exactly as shown and connect.')
  text(24, 104, 10, 'Keep this voucher private.', 'F2', blue)
  text(24, 63, 10, 'Order  ' + id, 'F3')
  text(24, 33, 11, 'bitwifi.co.zw', 'F2', blue)
  text(173, 33, 11, 'Help   +263 78 394 8647', 'F2')
  const stream = commands.join('\n') + '\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 480] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>',
    ...['Helvetica', 'Helvetica-Bold', 'Courier-Bold'].map(
      (name) => '<< /Type /Font /Subtype /Type1 /BaseFont /' + name + ' >>',
    ),
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
  ]
  let pdf = '%PDF-1.4\n'
  const count = objects.length + 1
  let xref = 'xref\n0 ' + count + '\n0000000000 65535 f \n'
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n'
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n'
  })
  pdf += xref + 'trailer\n<< /Size ' + count + ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n'
  return new Blob([pdf], { type: 'application/pdf' })
}
