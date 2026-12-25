# BIT-WiFi project status

## Local purchase milestone

The project lives in mywork/bitwifi with backend code under backend. Work builds on existing GitHub main commit 0b477f3. That revision included the first catalog migration and a sandbox experiment. Its history, original SQL and diagnostic tests were kept.

- Node 24, Express 5, PostgreSQL 18 on local port 55432. Separate bitwifi and bitwifi_test databases. Three migrations applied in development. Seven USD plans, including the 50-cent plan, with Family Wi-Fi outside checkout.
- Private order tokens, idempotent initiation, transactional inventory, payment history, independent verification, worker reconciliation, atomic allocation, retrieval, download, resend and a PostgreSQL SMS outbox. No browser dependency after submission.
- Local admin and viewer access with expiring sessions, CSV fixture import, inventory thresholds, package changes, masked customer summaries, transaction and SMS history, simulated revenue and audit views.
- OpenAPI and Postman generation, browser examples, startup and testing instructions in [README](README.md) and [docs](docs/API.md).

## Verification

13 general tests and 9 PostgreSQL checks passed, including a nested test suite. ESLint and Prettier passed. The production dependency audit reported zero known vulnerabilities at verification time. The running local mock API passed liveness and readiness. A development demo retrieved seven plans, submitted one simulated USD 1.00 order twice with the same key, waited for verification and mock SMS and matched the voucher download. Sample server timings were 8 ms for packages, 126 ms for submission, 5–6 ms for status and 9 ms for download. Some database integration runs exceeded 200 ms for writes. These are individual local observations, not a load test.

## Remaining work

- The provider adapters were exercised with controlled doubles only. Obtain bitwifi PesePay sandbox keys, validate method limits, callback reachability and actual successful and unsuccessful sandbox transactions. InboxIQ needs separate application credentials and approval before sending any SMS. See [provider notes](docs/PROVIDERS.md).
- Only TEST- fixtures are accepted. Inspect an actual Reyee export before designing isolated real stock import and activation or expiry tracking. Low stock appears in inventory. Outbound alerts and expiry reminders are pending.
- Review unresolved payments manually. Full post-settlement refund and reversal reconciliation, operational review actions, cash entry, exports, lost-token recovery, configurable network limits and application-scoped access remain future work.
- Await the actual Ruijie portal files and test mobile captive browser behavior. No DNS, deployment, production credentials or network configuration changed. See [operations](docs/OPERATIONS.md).
