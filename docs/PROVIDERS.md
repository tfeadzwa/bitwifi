# Provider boundaries

## PesePay

The HTTP server supports mock and [sandbox](https://developers.pesepay.com/testing/sandbox-environment/) payments. The Windows operator command uses a separate production adapter in backend/src/services/pesepay.js. It follows [direct payments](https://developers.pesepay.com/api/make-payment/), [encryption](https://developers.pesepay.com/security/encryption/), [status checks](https://developers.pesepay.com/api/check-payment-status/) and [callback verification](https://developers.pesepay.com/webhooks/verifying-callbacks/). The [hosted flow](https://developers.pesepay.com/api/initiate-transaction/) is deferred. Never ask for wallet PINs or card data.

### One live EcoCash purchase

This is a real USD purchase against the production merchant account. Only use your own EcoCash wallet in a private terminal. The running API and public site stay unchanged. The command needs the local development database and [Ruijie settings](RUIJIE.md). The HTTP server can stay off.

In PowerShell from `backend`, run the preflight and then the interactive command.

```powershell
npm.cmd run pesepay:check
npm.cmd run pesepay:live
```

1. The preflight checks local key formats, the tunnel executable, [public USD payment limits](https://developers.pesepay.com/api/get-payment-methods-by-currency/) and Ruijie profiles. It refreshes the local snapshot. No merchant authentication, payment or tunnel occurs during this check.
2. Select an available plan ID. Enter accepts `2-days` (USD 1.00 at setup). For a cheaper test, select `30-minutes` if listed. Enter your own EcoCash number. The terminal and local database contain personal information.
3. Type `OPEN` to allow a temporary [Cloudflare Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) to a dedicated callback listener. The [PesePay callback](https://developers.pesepay.com/webhooks/verifying-callbacks/) carries the integration key in the authorization header through Cloudflare. The only exposed path accepts a reachability check and authenticated notifications. Checkout and admin routes stay private. The tunnel closes when the command ends.
4. Review the phone suffix and amount. Enter the displayed confirmation such as `PAY 1.00` to submit once. Enter alone cancels at this prompt. Check the merchant, total and fees on the phone. Enter the PIN only on the phone.
5. Keep the window open for up to five minutes. A callback only schedules a status check. Successful independent verification must match both references, amount and USD currency. The command then requests one usable Ruijie voucher and displays it privately. An SMS is queued locally. No live sender runs.

The exclusive file `backend/.local/pesepay-purchase.json` holds private recovery credentials. If interrupted after submission, run the same command again. It resumes the saved order by polling and never requests a second charge. Preserve the file even after success. An unknown payment, missing order, missing merchant reference or uncertain voucher creation needs review in the original database and provider dashboards. Never pay again to resolve an uncertain transaction.

#### Setup on another Windows machine

Keep `backend/.env.pesepay` private and separate from `.env`. Supply `PESEPAY_INTEGRATION_KEY` and `PESEPAY_ENCRYPTION_KEY` for the production application, `PESEPAY_SANDBOX=false`, `PESEPAY_CURRENCY=USD` and `PESEPAY_ECOCASH_METHOD_CODE=PZW211`. Put one assignment per line. Rotate shared secrets before wider use. After starting the local database, download the pinned Windows x64 utility from the official release in `backend`. The command verifies its SHA-256 digest before use.

```powershell
Invoke-WebRequest -Uri https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-windows-amd64.exe -OutFile .local/cloudflared.exe
```

### Sandbox server

1. Register bitwifi in the sandbox using [onboarding](https://developers.pesepay.com/getting-started/onboarding/). Keep production credentials separate.
2. In the ignored backend/.env set PAYMENT_MODE=sandbox, PESEPAY_INTEGRATION_KEY and PESEPAY_ENCRYPTION_KEY from the sandbox application. The encryption key must be 32 bytes. Keep SMS_MODE=mock. Restart Node. Leave the legacy ENABLE_SANDBOX_PAYMENTS flag unset. It enables the old local diagnostic routes, which are separate from checkout and provide no voucher access.
3. Import TEST- fixtures. Follow [API.md](API.md) using the [documented EcoCash test numbers](https://developers.pesepay.com/testing/test-credentials/). Use 0777777777 for simulated approval and 0770000000 for rejection. The checkout adapter restricts the sandbox to those numbers. Retrieve status from the order endpoint.
4. Set PESEPAY_RESULT_URL to an approved HTTPS callback receiver for external testing. The local default cannot receive remote callbacks. No tunnel is configured. A rejected initiation without a reference needs manual review. When a reference is available, polling continues without a callback. Do not expose the rest of the API.
5. Restore PAYMENT_MODE=mock after outstanding sandbox checks settle. The worker checks only orders of the active mode.

The mock and sandbox server policy accepts 100–50,000 USD cents for [EcoCash](https://developers.pesepay.com/payment-methods/ecocash/). Plans below $1 stay visible for manual voucher enquiries. The sandbox can have different limits. Validate against the merchant environment before external testing. The [method discovery reference](https://developers.pesepay.com/api/get-payment-methods-by-currency/) lists a production URL. Only the explicit operator commands look up production limits.

## InboxIQ

[Single SMS](https://docs.inboxiq.co.zw/sms/send) uses a Basic authorization header, an application key in the key header, and JSON destination and messageText. The adapter normalizes Zimbabwean numbers to digits beginning with 263, sends printable text up to 160 characters and returns the SMS reference and initial state. Authentication, credit and network failures never reverse the purchase. Ambiguous sends require review. Single-message final status is available in the provider dashboard according to [delivery statuses](https://docs.inboxiq.co.zw/sms/statuses). No delivery polling endpoint is assumed.

The runtime only accepts mock and dry-run. The adapter requires an injected transport. Its contract test supplies a local stub. For a future separately approved sending test, obtain a dedicated bitwifi username, password and application key and verify error responses, credit use, sender settings and dashboard delivery on a controlled destination before connecting it to the worker. A queued acknowledgment alone does not prove delivery.
