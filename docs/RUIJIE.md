# Ruijie Cloud backend

The integration follows the [Ruijie Cloud API Reference Manual V2.0.3](https://cloud.ruijienetworks.com/help/#/ArticleList?id=7e875942927f4e3fb3e5736c8502c03c), sections 2.1, 2.2, 2.3 and 2.13. It uses the EU host associated with this project. The only POST obtains an application token. The remaining requests read projects, user groups and voucher pages. There are no configuration changes or voucher creation calls.

## Refresh a snapshot

Run from backend with the project's PostgreSQL cluster online. For a new installation copy .env.ruijie.example to .env.ruijie and enter the application ID and secret there. Leave the group ID blank for project discovery. Set it to the intended project ID and run the sync again. The existing workstation is already configured.

```powershell
npm.cmd run db:start
npm.cmd run db:migrate
npm.cmd run ruijie:sync
```

Only the sync command loads .env.ruijie. Keep this file local and out of Git, frontend builds, Cloudflare variables and support screenshots. Rotate exposed secrets through Ruijie and update the ignored file. The API server and the test runner do not require these credentials.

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

## Decisions before sales

The public site advertises unlimited data. The report compares total-duration profiles in minutes, excluding daily recurring profiles. Ruijie uses a zero quota for unlimited data. The report highlights missing durations, quota mismatches and ambiguous or missing mappings. A duration and quota match still needs manual review of SSID, device count, speed limits and policy. A profile name alone is insufficient. The optional reyeeGroup mapping refers to the authentication profile ID, distinct from the project and numeric user group IDs.

The local checkout continues using TEST- fixtures. Real stock is separate. Before issuing real vouchers, confirm the terms, decide whether to pre-provision or generate after verification, implement durable reconciliation for ambiguous creation requests and test with explicit authorization. Never issue real access from a mock or sandbox payment.
