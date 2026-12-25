# BIT-WiFi

Local development of an automated Wi-Fi billing and voucher platform for the existing Reyee Cloud-hosted BIT-WiFi captive portal.

## Milestone 1: sandbox-only backend

- Node.js 22+ and Express; PostgreSQL using the pg driver.
- Seeded catalog using the seven fixed USD prices in the current portal.
- Local-only PesePay EcoCash USD direct-payment test endpoints, disabled by default.
- Encrypted provider requests, integer-cent pricing, persisted idempotency keys, separate server-to-server payment status verification, callback hook and fail-closed status handling.
- No real charges, voucher generation or SMS delivery in this milestone. The backend cannot start in production mode or bind to a public network interface.

The future public website will be `https://bitwifi.co.zw`; the backend will eventually be `https://api.bitwifi.co.zw` on Contabo, with DNS managed in Cloudflare. Neither DNS nor production deployment is needed now.

## Local Windows setup (PowerShell)

Install Node.js LTS (22+), Git and PostgreSQL. If you already cloned the repo, skip the clone command.

```powershell
cd $HOME\Documents\mywork
git clone https://github.com/tfeadzwa/bitwifi.git
cd bitwifi\backend
npm ci
Copy-Item .env.example .env
```

Create a PostgreSQL database called `bitwifi` (e.g. using pgAdmin, right click Databases > Create > Database).
Edit `backend/.env` locally, supplying your own PostgreSQL user and password. Never commit .env or paste your keys into chat. Then:

```powershell
npm run db:migrate
npm test
npm run dev
```

In a second terminal:

```powershell
Invoke-RestMethod http://localhost:3000/health
Invoke-RestMethod http://localhost:3000/ready
Invoke-RestMethod http://localhost:3000/api/v1/packages
```

Expect `/health` to report the server is running, `/ready` to report that the schema has been migrated and the database is accessible, and packages to return all seven options.

## PesePay sandbox

1. Create an application named BIT-WiFi in your *sandbox* Merchant Control Panel. Sandbox and production applications and keys are separate.
2. Go to Applications > View Details > Application Details and find the integration key and encryption key.
3. Put the sandbox values into your local .env. Enable `ENABLE_SANDBOX_PAYMENTS=true` and restart the server.
4. Read the [sandbox testing guide](https://developers.pesepay.com/testing/sandbox-environment/) and use only its test payment details.
5. The direct flow requires a result URL; the example points to a local callback, which PesePay cannot reach remotely. Local manual status polling is supported. If PesePay rejects the local result URL, configure a temporary HTTPS test endpoint you own. Do not expose the local sandbox order API to the public internet; a later milestone will add a properly separated callback ingress.

When ready, use an eligible test package and a sandbox test phone number (replace the placeholder):

```powershell
$headers = @{ "Idempotency-Key" = [guid]::NewGuid().ToString() }
$body = @{ packageId = "1-hour"; customerPhone = "YOUR_SANDBOX_TEST_NUMBER" } | ConvertTo-Json
$order = Invoke-RestMethod -Method Post -Uri http://localhost:3000/api/v1/sandbox/orders -Headers $headers -ContentType "application/json" -Body $body
$order
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/v1/sandbox/orders/$($order.id)/verify"
```

Keep the same idempotency key if you repeat the same submission; do not initiate a second charge after a timeout or unknown payment. Poll verification a few seconds apart, without a tight loop. Successful verification must match the stored reference, order amount and currency. If a provider reference was not received, reconcile against the sandbox dashboard; do not initiate another payment automatically. A verified sandbox payment is a simulation and will not issue a voucher.

The current $0.50 offer is unchanged but cannot use direct EcoCash USD (documented $1 minimum; check the sandbox and production method limits before enablement). Other methods will be integrated later. Card entry must use PesePay-hosted/embedded checkout, not our API.

### Local endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | /health | API liveness |
| GET | /ready | Database readiness |
| GET | /api/v1/packages | Catalog |
| POST | /api/v1/sandbox/orders | Persist order, start sandbox payment |
| GET | /api/v1/sandbox/orders/:id | Inspect local sandbox order |
| POST | /api/v1/sandbox/orders/:id/verify | Verify current payment status independently |
| POST | /api/v1/sandbox/pesepay/result | Authenticated sandbox callback signal |

The sandbox routes intentionally have no customer authorization model beyond local-only access. Never enable public access to these development routes.

## Upcoming milestones

- Confirm real sandbox calls, test method limits and reconciliation against PostgreSQL.
- Add real voucher inventory (pre-generated in Reyee Cloud) with reservation and atomic one-voucher-per-paid-order allocation; no fake voucher codes.
- Add Econet SMS adapter and an outbox with retry/deduplication; track delivery separately from payment.
- Integrate the current Ruijie Cloud hosted captive portal without replacing its existing voucher authentication. Test pre-auth allowlist, CORS and captive browser behavior.
- Add authenticated admin tools and private order recovery, payment abuse controls, rate limiting, observability, webhook authentication/reconciliation, backups, refund review and production hardening.
- Obtain all commercial hotspot permissions; configure approved live PesePay keys and settlement; deploy on Contabo with reverse proxy/TLS; then create Cloudflare DNS for the API and frontend. Production remains disabled until these checks are complete.

## PesePay documentation used

- [Onboarding](https://developers.pesepay.com/getting-started/onboarding/)
- [Encryption](https://developers.pesepay.com/security/encryption/)
- [Make Payment](https://developers.pesepay.com/api/make-payment/)
- [Check Payment Status](https://developers.pesepay.com/api/check-payment-status/)
- [Verifying callbacks](https://developers.pesepay.com/webhooks/verifying-callbacks/)
- [Payment methods](https://developers.pesepay.com/payment-methods/overview/)

Tests use mocked gateway responses, database doubles, and PGlite (an embedded PostgreSQL engine) to exercise SQL, uniqueness constraints and HTTP flows. Actual sandbox credentials, provider behavior, callback delivery and a connection to a standalone PostgreSQL server must still be verified locally.
