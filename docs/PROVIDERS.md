# Provider boundaries

## PesePay

The reusable adapter in backend/src/services/pesepay.js targets the [sandbox](https://developers.pesepay.com/testing/sandbox-environment/) only. It follows [direct payments](https://developers.pesepay.com/api/make-payment/), [encryption](https://developers.pesepay.com/security/encryption/), [status checks](https://developers.pesepay.com/api/check-payment-status/) and [callback verification](https://developers.pesepay.com/webhooks/verifying-callbacks/). The [hosted flow](https://developers.pesepay.com/api/initiate-transaction/) is deferred. Never ask for wallet PINs or card data.

1. Register bitwifi in the sandbox using [onboarding](https://developers.pesepay.com/getting-started/onboarding/). Keep production credentials separate.
2. In the ignored backend/.env set PAYMENT_MODE=sandbox, PESEPAY_INTEGRATION_KEY and PESEPAY_ENCRYPTION_KEY from the sandbox application. The encryption key must be 32 bytes. Keep SMS_MODE=mock. Restart Node. Leave the legacy ENABLE_SANDBOX_PAYMENTS flag unset. It enables the old local diagnostic routes, which are separate from checkout and provide no voucher access.
3. Import TEST- fixtures. Follow [API.md](API.md) using the [documented EcoCash test numbers](https://developers.pesepay.com/testing/test-credentials/). Use 0777777777 for simulated approval and 0770000000 for rejection. The checkout adapter restricts the sandbox to those numbers. Retrieve status from the order endpoint.
4. Set PESEPAY_RESULT_URL to an approved HTTPS callback receiver for external testing. The local default cannot receive remote callbacks. No tunnel is configured. A rejected initiation without a reference needs manual review. When a reference is available, polling continues without a callback. Do not expose the rest of the API.
5. Restore PAYMENT_MODE=mock after outstanding sandbox checks settle. The worker checks only orders of the active mode.

The local single-payment policy accepts 100–50,000 USD cents for [EcoCash](https://developers.pesepay.com/payment-methods/ecocash/). Plans below $1 stay visible for manual voucher enquiries. The sandbox can have different limits. Validate against the merchant environment before external testing. The [method discovery reference](https://developers.pesepay.com/api/get-payment-methods-by-currency/) lists a production URL. No production lookup is performed here.

## InboxIQ

[Single SMS](https://docs.inboxiq.co.zw/sms/send) uses a Basic authorization header, an application key in the key header, and JSON destination and messageText. The adapter normalizes Zimbabwean numbers to digits beginning with 263, sends printable text up to 160 characters and returns the SMS reference and initial state. Authentication, credit and network failures never reverse the purchase. Ambiguous sends require review. Single-message final status is available in the provider dashboard according to [delivery statuses](https://docs.inboxiq.co.zw/sms/statuses). No delivery polling endpoint is assumed.

The runtime only accepts mock and dry-run. The adapter requires an injected transport. Its contract test supplies a local stub. For a future separately approved sending test, obtain a dedicated bitwifi username, password and application key and verify error responses, credit use, sender settings and dashboard delivery on a controlled destination before connecting it to the worker. A queued acknowledgment alone does not prove delivery.
