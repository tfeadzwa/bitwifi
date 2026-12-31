// Operator workstation only. Never serve this on the LAN or package it for Ruijie.
const http = require('node:http')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const api = 'https://bitwifi.co.zw'
const host = '127.0.0.1'
const port = 8765
const assets = new Map([
  ['/', 'text/html; charset=utf-8'],
  ['/css/payment-ui.css', 'text/css'],
  ['/js/payment-ui.js', 'text/javascript; charset=utf-8'],
  ['/css/index.css', 'text/css'],
  ['/css/dm-sans.woff2', 'font/woff2'],
  ['/img/globe.webp', 'image/webp'],
  ['/img/bit-mark.png', 'image/png'],
  ['/js/language.js', 'text/javascript; charset=utf-8'],
  ['/js/voucher-pdf.js', 'text/javascript; charset=utf-8'],
  ['/js/index.js', 'text/javascript; charset=utf-8'],
  ['/loadConfig.json', 'text/javascript'],
  ['/production-test/operator.js', 'text/javascript; charset=utf-8'],
])
function createServer(send = fetch) {
  const server = http.createServer(async (req, res) => {
    const { url, headers, method } = req
    const authority = host + ':' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    const fail = (status) => res.writeHead(status).end()
    try {
      if (headers.host !== authority) return fail(403)
      if (method === 'GET' && assets.has(url)) {
        res.setHeader('Content-Type', assets.get(url))
        if (url === '/') {
          const html = readFileSync(path.join(__dirname, '../index.html'), 'utf8')
          return res.end(
            html.replace(
              '<script src="./js/index.js">',
              '<script src="./production-test/operator.js"></script><script src="./js/index.js">',
            ),
          )
        }
        return res.end(readFileSync(path.join(__dirname, '..', url)))
      }
      const catalogue = method === 'GET' && url === '/api/v1/packages'
      const purchase = method === 'POST' && ['/api/v1/orders','/api/v1/orders/current/retry'].includes(url)
      const read =
        method === 'GET' &&
        (url === '/api/v1/orders/current' || /^\/api\/v1\/orders\/[a-f0-9-]{36}\/voucher$/.test(url))
      if (!catalogue && !purchase && !read) return fail(404)
      if (headers['sec-fetch-site'] !== 'same-origin') return fail(403)
      const options = {
        method,
        headers: {},
        redirect: 'error',
        signal: AbortSignal.timeout(purchase ? 44000 : 11000),
      }
      if (!catalogue) {
        if (!/^Bearer [a-f0-9]{64}$/.test(headers.authorization)) return fail(400)
        options.headers.Authorization = headers.authorization
      }
      if (purchase) {
        if (headers.origin !== 'http://' + authority || headers['content-type'] !== 'application/json')
          return fail(403)
        const key = headers['idempotency-key']
        if (!/^[a-f0-9-]{36}$/.test(key)) return fail(400)
        options.headers['Idempotency-Key'] = key
        options.headers['Content-Type'] = 'application/json'
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 1024) return fail(413)
          chunks.push(chunk)
        }
        options.body = Buffer.concat(chunks)
      }
      // Fixed public API operations only. No cookies, fabricated origins, admin credentials or automatic retries.
      const upstream = await send(api + url, options)
      const result = await upstream.json()
      if (catalogue && upstream.ok) {
        const config = await send(api + '/api/v1/config', options)
        const { data } = await config.json()
        result.liveTest =
          config.ok &&
          data?.paymentMode === 'live' &&
          data?.checkoutEnabled === true &&
          data?.voucherMode === 'ruijie' &&
          data?.smsMode === 'inboxiq'
      }
      res.writeHead(upstream.status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    } catch {
      fail(502)
    }
  })
  return server
}
module.exports = { createServer }
if (require.main === module) {
  const server = createServer()
  server.listen(port, host, () =>
    console.log('Live EcoCash checkout at http://' + host + ':' + port + '/'),
  )
}
