# BIT-WiFi project status

## Cloudflare Workers and D1

Public checkout on bitwifi.co.zw supports EcoCash USD on packages with a matching Ruijie profile and an eligible price. The Worker verifies payments, issues vouchers, and submits a single InboxIQ SMS to the paying wallet. On-screen recovery is independent of SMS delivery. See [Cloudflare operations](docs/CLOUDFLARE.md).

### Original private pilot

The [operator pilot](docs/PILOT.md) uses the BIT-WiFi site and a dedicated Cloudflare Worker for one private, operator-confirmed EcoCash purchase. It supersedes the terminal workflow for this test. Cloudflare stores the pilot order separately from the local database. No public payment launch or captive portal change is included. Thirteen Chrome tests passed, including review and recovery on mobile. An offline Worker simulation with fake providers verified one payment and one voucher under concurrent requests. The operator paid USD 0.25. Independent status verification and recovery produced one real 30-minute voucher. The [production API](docs/CLOUDFLARE.md) serves the verified sale from D1. The original Durable Object remains a read-only fallback.

## Ruijie Cloud automatic voucher generation

The public site reads active, visible packages from D1. The five-day pass is retired and the two-hour package stays hidden. The [dashboard](https://admin.bitwifi.co.zw/) manages the catalogue and provides payment, voucher, customer and revenue views. The Ruijie-hosted captive portal remains separate.

Ruijie Cloud access was approved. On 26 December 2026 the local backend successfully authenticated, discovered the project, read its user groups and synchronized voucher counts. The [operator guide](docs/RUIJIE.md) covers refreshing the snapshot and interpreting plan conflicts. The CLI stores no voucher credentials in the snapshot. Cloudflare handled the live pilot issuance.

The operator confirmed the quotas are intentional. Matching ignores quota and checks total duration, one device and SSID. Seven of the nine active backend plans match the current snapshot. The one-hour and standard 30-day profiles are pending. The two-hour pass remains hidden from the operator purchase list and the public site. Refresh with npm run ruijie:sync after configuring them.

Automatic generation records the selected profile before payment, queues a single request on independent verification and delivers the assigned code through private retrieval, download and the SMS outbox. The local server runs ruijie-simulated with mock payments and SMS. Live creation is implemented in the adapter and tested with a fake HTTP transport. The isolated [PesePay command](docs/PROVIDERS.md#one-live-ecocash-purchase) permits a single confirmed production payment and live Ruijie issuance from development. The production Worker is live. New public checkout and live SMS remain disabled. Ambiguous issuance outcomes require review.

## Local purchase milestone

The project lives in mywork/bitwifi with backend code under backend. Work builds on existing GitHub main commit 0b477f3. That revision included the first catalog migration and a sandbox experiment. Its history, original SQL and diagnostic tests were kept.

- Node 24, Express 5, PostgreSQL 18 on local port 55432. Separate bitwifi and bitwifi_test databases. Seven migrations applied in development. Nine active USD plans from 30 minutes to 30 days, with Family Wi-Fi outside checkout.
- Private order tokens, idempotent initiation, transactional inventory, payment history, independent verification, worker reconciliation, atomic allocation, retrieval, download, resend and a PostgreSQL SMS outbox. No browser dependency after submission.
- Local admin and viewer access with expiring sessions, CSV fixture import, inventory thresholds, package changes, masked customer summaries, transaction and SMS history, simulated revenue and audit views.
- OpenAPI and Postman generation, browser examples, startup and testing instructions in [README](README.md) and [docs](docs/API.md).

## Verification

Current results include 26 general tests and 16 PostgreSQL checks passing, with ESLint and Prettier clean. The automated tests use fake providers. A separate read-only Ruijie check succeeded against the approved EU account. The local two-day demo completed on demand using a simulated voucher, with matching retrieval and download. The OpenAPI and Postman exports include 30 operations.

### Historical baseline before catalog changes

13 general tests and 9 PostgreSQL checks passed, including a nested test suite. ESLint and Prettier passed. The production dependency audit reported zero known vulnerabilities at verification time. The running local mock API passed liveness and readiness. A development demo retrieved seven plans, submitted one simulated USD 1.00 order twice with the same key, waited for verification and mock SMS and matched the voucher download. Sample server timings were 8 ms for packages, 126 ms for submission, 5–6 ms for status and 9 ms for download. Some database integration runs exceeded 200 ms for writes. These are individual local observations, not a load test.

## Remaining work

- Merchant authentication, settlement and live voucher issuance passed during the private pilot. Verify live InboxIQ delivery and external callback behaviour during the next operator purchase. Automated tests use simulated providers. See [provider notes](docs/PROVIDERS.md).
- Only TEST- fixtures are accepted. Inspect an actual Reyee export before designing isolated real stock import and activation or expiry tracking. Low stock appears in inventory. Outbound alerts and expiry reminders are pending.
- Review unresolved payments manually. Full post-settlement refund and reversal reconciliation, operational review actions, cash entry, exports, lost-token recovery, configurable network limits and application-scoped access remain future work.
- Await the actual Ruijie portal files and test mobile captive browser behavior. Production PesePay credentials are stored locally outside Git. Cloudflare deployments use encrypted Worker secrets. The original captive portal remains unchanged. See [operations](docs/OPERATIONS.md).
