# Local API and frontend integration

All example commands run from backend. Create a local admin once using a password of 14–128 characters. The password prompt avoids shell history.

```powershell
$credential = Get-Credential -UserName admin -Message 'Choose a new local BIT-WiFi password'
$env:BITWIFI_ADMIN_PASSWORD = $credential.GetNetworkCredential().Password
try { npm.cmd run admin -- admin } finally { Remove-Item Env:BITWIFI_ADMIN_PASSWORD }
$api = 'http://127.0.0.1:3000/api/v1'
$login = @{username='admin'; password=$credential.GetNetworkCredential().Password} | ConvertTo-Json
$session = Invoke-RestMethod "$api/admin/auth/login" -Method Post -ContentType application/json -Body $login
$headers = @{Authorization="Bearer $($session.data.token)"}
$batch = @{label='Practice';packageId='2-days';csv="code`nTEST-PRACTICE-A`nTEST-PRACTICE-B"} | ConvertTo-Json
Invoke-RestMethod "$api/admin/vouchers/import" -Method Post -Headers $headers -ContentType application/json -Body $batch
Invoke-RestMethod "$api/admin/vouchers/inventory" -Headers $headers
Invoke-RestMethod "$api/admin/auth/logout" -Method Post -Headers $headers
```

Use `npm.cmd run admin -- auditor viewer` with a separate password for a read-only account. Admin lists take page starting at 1, returning 50 items. Admin voucher results omit codes. Reports show simulated cents. No outbound SMS or arbitrary payment endpoint is exposed.

## Browser example

Serve the client from an origin listed in CORS_ORIGINS. The default includes http://localhost:5173. Run in a secure context such as localhost. Use a fresh secret and key per intended purchase. Retain both privately for identical retries after a network interruption. Reusing the same key with a different token or payload is rejected. Never put tokens in URLs, analytics or logs.

```js
const base = 'http://127.0.0.1:3000/api/v1'
const packages = (await (await fetch(base + '/packages')).json()).packages
const packageId = '2-days'
const methods = (await (await fetch(base + '/payment-methods?packageId=' + packageId)).json()).data
if (!methods[0]?.enabled) throw Error('No supported payment method')
const bytes = crypto.getRandomValues(new Uint8Array(32))
const token = Array.from(bytes, n => n.toString(16).padStart(2,'0')).join('')
const headers = {Authorization: 'Bearer ' + token, 'Idempotency-Key': crypto.randomUUID(), 'Content-Type':'application/json'}
async function request(path, options = {}) {
  const response = await fetch(base + path, {headers, ...options})
  if (!response.ok) throw Error((await response.json()).message)
  return response
}
const purchase = () => request('/orders', {
  method:'POST', body:JSON.stringify({packageId, customerPhone:'0777777777'})
})
const order = (await (await purchase()).json()).data
const path = '/orders/' + order.id
for (let i = 0; i < 24; i++) {
  await new Promise(resolve => setTimeout(resolve, 5000))
  const {data} = await (await request(path + '/status')).json()
  if (data.state === 'PAID' && data.voucherStatus === 'ISSUED') break
  if (data.voucherStatus === 'REVIEW') throw Error('Contact support with your order ID. Do not pay again.')
  if (!['AWAITING_VERIFICATION','SUBMITTING','PAID'].includes(data.state)) throw Error(data.state)
  if (i === 23) throw Error('Still pending. Resume polling with this order later.')
}
const voucher = (await (await request(path + '/voucher')).json()).data
async function download() {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(await (await request(path + '/voucher/download')).blob())
  a.download = 'bitwifi-test.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const resend = () => request(path + '/voucher/resend', {method:'POST'})
```

Bind download, clipboard copy of voucher.code and resend to explicit user actions. Recovery currently requires the original private token. Lost-token recovery needs verified phone ownership in a later phase.

The package flag ecocashUsdEligible describes the price range. Use GET /api/v1/payment-methods?packageId=... for the current purchase decision, which also checks Ruijie profile availability in generation mode. POST /orders enforces this again. A 409 RUIJIE_PROFILE_UNAVAILABLE prevents payment initiation. The separate voucherStatus progresses from WAITING to QUEUED, SENDING and ISSUED. CANCELLED and REVIEW need no further polling. Fulfillment can lag payment verification, so a paid customer must never be prompted to pay again. GET /api/v1/admin/ruijie/issuance lists jobs without codes.

## Compatibility and Postman

Health, readiness and the existing packages list retain their original shapes. New endpoints return success and data. Errors include a message and error.code. A 409 can mean unavailable inventory or a conflicting retry. Regenerate both JSON documents with npm run docs. In a private Postman environment set orderToken to 64 random lowercase hex characters and idempotencyKey to a UUID. Generate them locally with Node crypto.randomBytes(32).toString('hex') and crypto.randomUUID(). The collection saves orderId and adminToken from successful requests. Supply adminPassword only in private local values. Do not share populated environments.

Before integrating the actual portal, inspect its files and Ruijie settings. Preserve sessionId, loadConfig.json and POST /api/auth/general. Test the API hostname in the pre-auth allowlist, exact CORS origin, CSP connect-src, mobile captive window lifetime, resume after payment approval and a copy fallback when downloads fail. Only prefill a genuine voucher after verification. No portal files have changed.
