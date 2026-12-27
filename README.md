# BIT-WiFi

The [public frontend](frontend/README.md) lives in `frontend/` and builds independently for Cloudflare Pages. It is the intended landing page after hotspot sign-in.

The [operator dashboard](https://admin.bitwifi.co.zw/) and [live billing API](docs/CLOUDFLARE.md) run on Cloudflare Workers and D1. Eligible plans support EcoCash USD, automatic Ruijie issuance and InboxIQ voucher SMS. The [private pilot](docs/PILOT.md) is retired. Use [SMS recovery](https://bitwifi.co.zw/#recover) for eligible vouchers.

## Local development backend

The [Ruijie Cloud integration](docs/RUIJIE.md) reads network profiles and voucher counts on demand. Automatic generation runs after verified payment and supports an isolated simulation. The local API serves inventory and issuance reports to authenticated administrators. The Cloudflare frontend never loads the integration credentials.

Local Wi-Fi billing backend for a future Ruijie Cloud captive portal. Express 5, Node.js 24 LTS, native PostgreSQL driver and SQL migrations. The existing portal stays on Ruijie Cloud. The HTTP server blocks production startup, live payments and live SMS. A [separate Windows command](docs/PROVIDERS.md#one-live-ecocash-purchase) allows one manually confirmed production EcoCash purchase from development. It can issue a real Wi-Fi voucher.

## Run on Windows

Install Node 24, Git and PostgreSQL 18 with its command-line tools on PATH. From the existing checkout in PowerShell, run the following. Skip npm ci if dependencies are already installed. Skip npm start if the API is already listening.

```powershell
Set-Location "$HOME\Documents\mywork\bitwifi\backend"
npm.cmd ci
npm.cmd run db:start
npm.cmd run db:migrate
npm.cmd start
```

On first use, db:start creates an isolated SCRAM-authenticated cluster in ignored backend/.local on 127.0.0.1 port 55432. It creates bitwifi and bitwifi_test with a project login and writes a private .env. The Windows PostgreSQL service on 5432 stays independent. Protect .local and .env and keep both out of file sharing. To use a separately managed server instead, skip db:start, create the two databases and copy .env.example to .env with your own local PG settings.

In another PowerShell window in backend, run the smoke checks and purchase demo.

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
Invoke-RestMethod http://127.0.0.1:3000/ready
Invoke-RestMethod http://127.0.0.1:3000/api/v1/packages
npm.cmd run demo
```

The demo places a mock two-day order, checks idempotent replay and waits for verification and simulated SMS. It compares the private voucher response and text download. In inventory mode it seeds test fixtures once. For on-demand generation, run `npm.cmd run ruijie:sync` with the [local configuration](docs/RUIJIE.md), set VOUCHER_MODE=ruijie-simulated in backend/.env and restart the API. Generation mode uses the saved profile metadata and requires no imported inventory. Checkout allows five orders per phone in five minutes.

To stop a foreground API, press Ctrl+C. To stop the isolated database after the API exits, use `npm.cmd run db:stop`. For development with automatic restarts use `npm.cmd run dev`.

## Development references

- [Project status](PROJECT_STATUS.md) and [architecture and database](docs/ARCHITECTURE.md)
- [Admin setup, API and browser examples](docs/API.md)
- [OpenAPI](docs/openapi.json) and [Postman](docs/bitwifi.postman_collection.json)
- [PesePay and InboxIQ](docs/PROVIDERS.md)
- [Testing and deployment checklist](docs/OPERATIONS.md)

Only fictional TEST- inventory belongs here. The mock provider approves valid orders automatically. Never load usable Reyee credentials or expose this service to the public internet.
