# BIT-WiFi billing operations

Cloudflare Pages serves the website. The Worker named `bitwifi-private-pilot` serves [the live catalogue](https://bitwifi.co.zw/api/v1/packages), [readiness](https://bitwifi.co.zw/api/v1/ready), the billing API under `/api/v1/` and the existing private voucher at `/pilot/`. Keep that Worker name and the original Durable Object binding for continuity. No local computer, public tunnel, VPS or additional DNS record is needed.

Use **backend/edge/wrangler.jsonc** for production. The older pilot config is for offline regression testing only. Redeploying it would disconnect the D1 API. The Express server and PostgreSQL cluster remain isolated development tools. No development orders, passwords or stock were copied to D1.

## Data and credentials

- D1 database `bitwifi-billing` holds the catalogue, verification and issuance state, payment events, encrypted voucher codes, SMS records, Ruijie profile and inventory snapshots, audit log and expiring admin sessions. The two-hour plan is hidden. The five-day plan is retired.
- The existing pilot order was imported through an authenticated, idempotent admin operation. It independently checks PesePay and copies the original voucher. The original Durable Object is retained as a read-only recovery source. The pilot did not record the buyer’s phone number or exact voucher issue time. The import preserves those omissions.
- The Worker uses PesePay and Ruijie secrets, `PILOT_ACCESS`, `BILLING_KEY`, `ADMIN_PASS` and `VIEWER_PASS`. Keep the ignored operator files in `backend/.local` private. Back up `billing-key` to protected storage alongside the disaster recovery plan. Losing it would make encrypted vouchers and future phone records inaccessible. Replacing it requires a data migration. Rotate shared provider credentials before public launch.
- Admin and viewer passwords are separate randomly generated credentials. Sessions expire after one hour. The API masks phone numbers and excludes code values from admin lists. Keep tokens out of URLs, screenshots and logs.

## Read the live report

Use PowerShell from `backend` on the operator PC. This example signs out even if the report request fails.

```powershell
$root = 'https://bitwifi.co.zw/api/v1/admin'
$login = @{username='viewer'; password=(Get-Content -Raw .local/viewer-password.txt).Trim()} | ConvertTo-Json
$session = Invoke-RestMethod "$root/auth/login" -Method Post -ContentType application/json -Body $login
$headers = @{Authorization="Bearer $($session.data.token)"}
try {
  (Invoke-RestMethod "$root/reports" -Headers $headers).data
} finally {
  Invoke-RestMethod "$root/auth/logout" -Method Post -Headers $headers | Out-Null
  Remove-Variable login,session,headers
}
```

Use username `admin` with `admin-password.txt` for package management and manual profile refresh. Admin GET routes cover `orders`, `packages`, `customers`, `payments`, `reports`, `sms`, `audit`, `vouchers`, `vouchers/inventory`, `ruijie` and `ruijie/issuance`. Use `POST /admin/ruijie/sync` for a manual refresh. Cron refreshes every six hours. Package creation is hidden by default. Test CSV imports and simulated voucher stock remain local.

## Payments

New purchases are closed via `CHECKOUT_ENABLED=false`. The public site continues to offer WhatsApp and phone contact. The pilot allows retrieval only. The existing captive portal is unchanged. SMS is disabled.

## Operator dashboard

Sign in at [admin.bitwifi.co.zw](https://admin.bitwifi.co.zw/) using the corresponding operator password. The dashboard runs on the billing Worker with its own host-only, secure HttpOnly session cookie. Sign out on shared devices.

- Both roles can review payments, issued vouchers, masked customer histories, package inventory, audit entries and revenue in Harare time. The original pilot has no linked customer.
- Admins can check provider status, reveal an issued voucher, maintain encrypted support notes, refresh Ruijie inventory and edit packages. Revealing a code creates an audit entry. A payment check cannot charge, refund or issue a voucher.
- Confirm the Ruijie profile before publishing a package. Active, visible packages appear when the live public site reloads. Historical orders keep their original amounts.

The Worker order contract extends the [local example](API.md) with an integer `priceCents` from the displayed quote. Before a public launch, connect a customer confirmation screen and abuse protection, test provider callbacks and failure recovery under load, validate usage limits and monitor unresolved charges. A live purchase requires separate approval. Keep order tokens private and retain the same idempotency key on retries.

- The database claims the order before submission and pins the price, profile and duration. Every purchase checks current limits and the actual Ruijie profile.
- The production callback is `/api/v1/webhooks/pesepay`. Authentication only permits a status lookup. A callback alone can never mark an order paid. Each minute the scheduled handler checks due work even if the browser closes.
- Settlement requires PesePay SUCCESS, a matching provider reference, amount and currency. An explicit merchant reference must match the order. If omitted, the exact server-generated reason containing the order UUID and original callback URL must both match.
- Only a verified payment can claim issuance. A known pre-submission profile lookup failure may retry. An uncertain payment or voucher write is held for manual review. Check the order UUID in both provider dashboards before taking action. Never re-charge or repeat a voucher creation request to resolve uncertainty.
- The encrypted voucher can be retrieved or downloaded with the order token. Resend is disabled until a live SMS transport is configured. Monitor Worker and D1 limits and retain a tested recovery plan before enabling public sales.

## Testing and deployment

Run from the repository root using Node 24. The backend lockfile includes Wrangler. The integration test uses a disposable local D1 instance, generated credentials and mocked outbound requests. The frontend suite requires Chrome.

```powershell
npm.cmd --prefix backend ci --include=dev
npm.cmd --prefix backend run cloud:build
npm.cmd --prefix frontend test
```

## Releases from GitHub

Push reviewed changes to `tfeadzwa/bitwifi` on `main`. Pages builds the public website from `frontend`. Workers Builds runs separately from the repository root with previews disabled. Its build command is `npm --prefix backend ci --include=dev && npm --prefix backend run cloud:build`. The deploy command is `npm --prefix backend run cloud:deploy`. Keep runtime secrets in the Worker and out of source control and build logs.

The deploy step applies pending remote migrations before deploying the Worker. Keep migrations additive and compatible with the previous release. Verify both deployments, readiness, private retrieval, reporting and purchase gating. A Worker rollback does not roll back D1. Leave financial history intact and reconcile any intervening provider actions.
