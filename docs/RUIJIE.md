# Ruijie Cloud backend

The integration follows the [Ruijie Cloud API Reference Manual V2.0.3](https://cloud.ruijienetworks.com/help/#/ArticleList?id=7e875942927f4e3fb3e5736c8502c03c), sections 2.1, 2.2, 2.3 and 2.13. It uses the EU host associated with this project. The sync command reads projects, user groups and voucher pages. The separate generation adapter implements section 2.3.1 and requires both a live payment provider and a configured issuance project.

## Refresh a snapshot

Run from backend with the project's PostgreSQL cluster online. For a new installation copy .env.ruijie.example to .env.ruijie and enter the application ID and secret there. Leave the group ID blank for project discovery. Set it to the intended project ID and run the sync again. The existing workstation is already configured.

```powershell
npm.cmd run db:start
npm.cmd run db:migrate
npm.cmd run ruijie:sync
```

The sync and PesePay operator commands load .env.ruijie. Keep this file local and out of Git, frontend builds, Cloudflare variables and support screenshots. Rotate exposed secrets through Ruijie and update the ignored file. The API server and the test runner do not require these credentials.

Tokens stay in memory and are reused for up to 25 minutes. An expired token triggers a single new login and read retry. Transport errors are sanitized because authenticated query strings contain tokens. The local database counts attempts, including failed requests. It caps this client at 40 requests in a rolling second, 4,500 in 24 hours and 60 per run. These limits reserve headroom below the approved 50 per second and 5,000 per day. Other clients using the same account are outside this counter.

## Read the report

After [admin login](API.md), both admin and viewer sessions may read the last successful snapshot.

```powershell
$report = (Invoke-RestMethod "$api/admin/ruijie" -Headers $headers).data
$report.syncedAt
$report.inventory
$report.packages | Format-Table id, status, durationMatches
```

GET /api/v1/admin/ruijie does not send requests to Ruijie. Before the first sync, syncedAt is null. A failed refresh leaves the previous report intact. Check the timestamp before making stock decisions. Counts classify voucher states as unused, in use, expired or unknown. An in-use voucher does not establish that a device is online. Code values, account names, device identifiers, voucher UUIDs and customer details are excluded from the saved report. The API matches stock by profile ID or a unique package name when the ID is absent.

## Profile selection

The operator intentionally configures finite quotas. The backend displays them for reference and ignores them when matching profiles. Ruijie still enforces the configured limits. Standard passes require one device, total-duration mode, the exact number of minutes and either no SSID restriction or BIT-WiFi. A unique candidate matches automatically. Resolve ambiguous candidates by setting reyeeGroup to the authentication profile ID through the package admin API. A stale explicit mapping blocks checkout. The six-device family plan cannot fulfill a standard monthly order.

The latest snapshot matches the three-week pass. Check single-device profiles for one hour (60 minutes) and 30 days (43,200 minutes). Run the sync command again after changes. No checkout restart is needed to pick up refreshed mappings. Keep the two-hour plan off the public site as configured.

## Automatic generation

The local server supports VOUCHER_MODE=inventory for imported test fixtures and VOUCHER_MODE=ruijie-simulated for on-demand test vouchers using synced profile metadata. Restart the server after changing the mode. Both mock and sandbox payments are restricted to test vouchers. The [Cloudflare Worker](CLOUDFLARE.md) handles production payments, voucher issuance and SMS.

1. Checkout pins the project ID, numeric user group ID, authentication profile ID and duration before initiating payment. Live orders require a snapshot less than 24 hours old from the configured project. Schedule periodic syncs before launch.
2. Independent verification checks the payment reference, amount, currency, success status and live merchant reference. The same transaction records PAID and queues one issuance per order. A callback only schedules a payment check.
3. The worker commits its claim, rechecks the pinned live profile and sends one POST to /service/api/open/auth/voucher/create/{groupId}. For new public purchases it sends quantity 1, profile, userGroupId, the paying EcoCash number in the phone field (local format) and the order UUID as the comment. The response must contain exactly one unused voucher for the specified profile. Restrict access to Reyee Cloud because the phone is visible to voucher operators. Editing that field cannot redirect recovery SMS.
4. A single transaction records the unique Ruijie UUID and voucher code and queues the SMS. Retrieve or download the same voucher using the order token. The database holds voucher codes, so restrict database and backup access before production.
5. A proven pre-submission failure retries after 30, 60 and 120 seconds. Unclear POST outcomes, changed profiles, conflicting receipts and interrupted claims enter REVIEW. Payment remains PAID. Look up the order UUID in Ruijie and compare the profile and creation time before resolving a case. Do not repeat a charge or creation request. Automatic reconciliation of uncertain remote writes is not available.

Before public sales, verify the operator purchase end to end, validate SMS separately, protect production secrets and rotate shared keys. The current local server cannot generate usable network access.
