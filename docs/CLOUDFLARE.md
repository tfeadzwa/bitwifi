# BIT-WiFi billing operations

Cloudflare Pages serves the website. The Worker named `bitwifi-private-pilot` serves [the live catalogue](https://bitwifi.co.zw/api/v1/packages), [readiness](https://bitwifi.co.zw/api/v1/ready), and the billing API under `/api/v1/`. The private checkout and its API are retired. Pages redirects old pilot URLs to the homepage. Keep that Worker name and the original Durable Object binding for continuity. No local computer, public tunnel, VPS or additional DNS record is needed.

Use **backend/edge/wrangler.jsonc** for production. The older pilot config is for offline regression testing only. Redeploying it would disconnect the D1 API. The Express server and PostgreSQL cluster remain isolated development tools. No development orders, passwords or stock were copied to D1.

## Payment emails

Cloudflare Email Sending delivers the owner's alerts from `notifications@bitwifi.co.zw`. The Worker reads one recipient from the production secret `PAYMENT_NOTIFICATION_EMAIL`. Keep it out of Git, browser code and D1. When replacing it, verify the new destination in Cloudflare before updating the secret. The sending domain must be active.

Migration 0012 creates the payment_emails queue. New checkout transitions to PAID and FAILED each enqueue a receipt or failure notice. A paid voucher entering REVIEW adds a separate action alert. Pending payments, recovery requests and historical purchases do not generate mail. The minute job processes up to ten due messages per run. Links open the authenticated admin payment details. Owner emails show the full EcoCash number in international format in both HTML and plain text. The Worker decrypts it only when composing the alert. If unavailable, the email shows the last four digits when possible. The subject and queue omit the phone number. Emails omit voucher codes.

The unique order and alert type, followed by an atomic claim, prevent concurrent sends. ACCEPTED means Cloudflare returned a message ID. Check Email Sending activity to confirm delivery. Explicit throttling or setup rejections retry after one and five minutes. Missing receipts, interrupted sends and unknown outcomes go to REVIEW. Before any manual follow-up, check Cloudflare activity to avoid sending twice. Use this read-only query for recent diagnostics.

```sql
SELECT order_id, kind, state, attempts, diagnostic, message_id, due
FROM payment_emails ORDER BY created_at DESC LIMIT 25;
```

## Data and credentials

- D1 database `bitwifi-billing` holds the catalogue, verification and issuance state, payment events, encrypted voucher codes, SMS records, Ruijie profile and inventory snapshots, audit log and expiring admin sessions. The two-hour plan is hidden. The five-day plan is retired.
- The existing pilot order was imported through an authenticated, idempotent admin operation. It independently checks PesePay and copies the original voucher. The original Durable Object is retained as a read-only recovery source. The initial import left the phone and issue time empty. The operator subsequently linked the paid pilot in D1 after verifying the Ruijie record against the order, voucher, profile and confirmed wallet. See PILOT_PHONE_LINKED in the audit log.
- The Worker uses PesePay and Ruijie secrets, `PILOT_ACCESS`, `BILLING_KEY`, `ADMIN_PASS` and `VIEWER_PASS`. Keep the ignored operator files in `backend/.local` private. Back up `billing-key` to protected storage alongside the disaster recovery plan. Losing it would make encrypted vouchers and future phone records inaccessible. Replacing it requires a data migration. Rotate shared provider credentials before public launch.
- Open [Settings](https://admin.bitwifi.co.zw/#settings) to change the signed-in account's password. Each account starts with a separate randomly generated password. After the first change, its original Cloudflare password and local file no longer work. Save the new password in a password manager. D1 holds only a salted verifier generated with a server-side secret and PBKDF2. Keep the billing key backed up. Changing the password revokes all sessions for that account, including API sessions. Sessions otherwise expire after one hour.
- The API masks phone numbers and excludes voucher codes from admin lists. Keep passwords and tokens out of URLs, screenshots and logs.

## Read the live report

Use PowerShell from `backend` on the operator PC. This example signs out even if the report request fails.

```powershell
$root = 'https://bitwifi.co.zw/api/v1/admin'
$credential = Get-Credential -UserName viewer -Message 'Enter your BIT-WiFi viewer password'
$login = @{username='viewer'; password=$credential.GetNetworkCredential().Password} | ConvertTo-Json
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

The public site offers EcoCash USD on eligible packages. Set `CHECKOUT_ENABLED=false` in the edge configuration and deploy to pause new payments while preserving reconciliation, SMS and retrieval. The captive portal remains separate.

Store `INBOXIQ_USERNAME`, `INBOXIQ_PASSWORD` and `INBOXIQ_API_KEY` as Worker secrets. With these configured, a verified purchase queues a single voucher SMS to the paying wallet as part of issuance. Customer phone numbers and voucher codes stay encrypted in D1. The SMS record contains status and a provider reference. Linking the original pilot enables recovery only and never queues another purchase SMS.

The Worker submits the purchase SMS to the [InboxIQ single SMS endpoint](https://docs.inboxiq.co.zw/sms/send) immediately after issuance. Recovery starts an immediate background submission. The scheduled job picks up any remaining queued work. Both messages put the full voucher code on its own line and show the package duration, original amount paid and payment date and time in Zimbabwe. Each includes a private, single-use link to view or download the voucher within ten minutes. If the link cannot be saved, the Worker still sends the code and purchase details.

To stay under 160 characters, unusually long vouchers use shorter labels and fewer blank lines. If needed, the Worker also omits the purchase timestamp and voucher label from the SMS. It preserves the full code, plan, amount and download URL.

Migration 0011 adds SMS attempts, retry deadlines and a per-notification diagnostic history. The Worker retries only when a DNS lookup or refused connection prevented submission, including a [Cloudflare 530](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-530/) with an explicit 1016 origin DNS error. An unclassified 530 stays in review. Each failed attempt schedules the next one after 15 seconds, then 60 seconds. A third failure goes to review. The migration leaves older reviews untouched.

The SmsRetry Durable Object schedules an alarm for each deadline. The minute job also checks for overdue retries. Both must claim the same notification and attempt number in D1. A retry uses the same paid order and voucher, revokes the unsent link and creates a fresh ten-minute link. A recovery request for that wallet waits while submission is pending. Automatic retries do not use another recovery allowance.

The admin order API includes attempts, retry_at and attempt_log for purchase and latest recovery. The log records timing, outcome, safe error codes, the Cloudflare Ray ID when available and the next deadline. Timestamps are Unix milliseconds. A CRON scheduler entry means the minute job will pick up the retry if the alarm was unavailable. STALE_SENDING means the Worker did not record a result within two minutes. Check InboxIQ history before considering any manual resend.

Submission confirms provider acceptance. Check final delivery in InboxIQ SMS History using the purchase or latest recovery reference in admin payment details. An ambiguous submission enters review with a diagnostic such as HTTP_503 or TIMEOUT. Never resend blindly. The customer can copy the code or download a private text receipt from the purchasing tab even if SMS fails. Once the voucher is displayed, saving the receipt needs no further network request. The file omits the phone number and order access token.

## Operator dashboard

Sign in at [admin.bitwifi.co.zw](https://admin.bitwifi.co.zw/) using the corresponding operator password. The dashboard runs on the billing Worker with its own host-only, secure HttpOnly session cookie. Sign out on shared devices.

- Both roles can review payments, issued vouchers, masked customer histories, package inventory, audit entries and revenue in Harare time.
- Admins can check provider status, reveal an issued voucher, maintain encrypted support notes, refresh Ruijie inventory and edit packages. Revealing a code creates an audit entry. A payment check cannot charge, refund or issue a voucher.
- Confirm the Ruijie profile before publishing a package. Active, visible packages appear when the live public site reloads. Historical orders keep their original amounts.

The Worker order contract extends the [local example](API.md) with an integer `priceCents` from the displayed quote. The customer reviews the wallet and amount before submission. Keep order tokens private. Retrieve the status with `GET /api/v1/orders/current` and the original bearer token after a lost response. The website stores the token in session storage for up to one day and clears it on Done.

- The database claims the order before submission and pins the price, profile and duration. Every purchase checks current limits and the actual Ruijie profile.
- The production callback is `/api/v1/webhooks/pesepay`. Authentication only permits a status lookup. A callback alone can never mark an order paid. Each minute the scheduled handler checks due work even if the browser closes.
- Settlement requires PesePay SUCCESS, a matching provider reference, amount and currency. An explicit merchant reference must match the order. If omitted, the exact server-generated reason containing the order UUID and original callback URL must both match.
- Only a verified payment can claim issuance. A known pre-submission profile lookup failure may retry. An uncertain payment or voucher write is held for manual review. Check the order UUID in both provider dashboards before taking action. Never re-charge or repeat a voucher creation request to resolve uncertainty.
- Both checkouts read the current order every four seconds at first, every 15 seconds after 90 seconds and once a minute after ten minutes. The server supplies the remaining retry delay. The delayed screen appears at 120 seconds for eligible orders. A slow response does not establish failure. Server reconciliation continues after the browser closes. [PesePay terminal statuses](https://developers.pesepay.com/resources/transaction-statuses/) end verification.
- After 120 seconds on an unconfirmed payment, the original tab can request another EcoCash prompt. The customer must confirm they have neither authorised the earlier payment nor been debited. A retry never runs automatically. The Worker rechecks outstanding attempts and uses the stored wallet, package, duration and price. Each attempt has its own provider reference and at most one direct retry. Other checkouts retain the five-minute duplicate protection.
- A new prompt cannot cancel a previous prompt. Approve only one. The Worker keeps checking the original transaction, and a paid attempt takes priority when retrieving the current order. If two payments settle, each verified payment follows normal fulfilment. Use the linked order IDs in D1 to investigate a reported double debit.
- Migration 0013 records the latest automated PesePay check time. Old records without a timestamp show Not recorded. Admin payment labels and filters distinguish Awaiting confirmation, Confirmation delayed, Paid, Failed, Timed out and Needs review. Only explicit TIME_OUT or CLOSED_PERIOD_ELAPSED failures show Timed out. Partial payments stay under reconciliation with retry disabled. Elapsed time measures the interval from order creation to verification or the last terminal check, or age at page load for pending orders.
- Both purchase screens request an automatic local PDF on first display of a paid and issued voucher. Browsers may suppress downloads. The code and manual download remain available. Opening a recovery link does not trigger an automatic download.
- The voucher can be retrieved or downloaded with the order token. [Recover my voucher](https://bitwifi.co.zw/#recover) accepts the registered number only. D1 matches the wallet hash to paid, issued orders with SMS enabled from the last 30 days, including the verified pilot. Older purchases require support.
- Purchase and recovery SMS links each expire after ten minutes. Migration 0007 stores a hash of the temporary key, the order ID and expiration in recovery_links. The page removes the fragment from history and waits for View voucher before submitting the key in a same-origin POST to /api/v1/vouchers/view. A single atomic deletion consumes the link. The original code keeps its Ruijie validity. No checkout session is granted. The scheduled job deletes expired links.
- After claiming a recovery, the Worker checks the live Ruijie voucher list for the configured project. It matches IDs, codes, profiles and any supplied phone. It skips missing, mismatched, disabled, depleted, expired and unknown vouchers. Only the newest eligible code is sent, always to the original encrypted D1 number. Recovery cannot collect money, issue vouchers or extend validity.
- The six-second Ruijie lookup runs in the background. On a timeout, network failure, HTTP 429 or server outage, D1 supplies the most recent eligible purchase excluding known invalid or expired records. An unchecked code could have expired since issuance. Malformed or rejected responses require review. Admin order details show RUIJIE or D1_FALLBACK and the SMS receipt. A skipped recovery records NO_USABLE_VOUCHER. Migration 0006 adds recovery status, expiry and notification source without changing existing payments.
- Recovery accepts one request per minute and three per number in a rolling 24 hours. Accepted requests get a generic HTTP 202. Blocked requests get HTTP 429 with Retry-After in seconds, retryAt in Unix milliseconds and a reason. The form shows the next retry time in Zimbabwe and a countdown. Customers choose whether to send again once the wait ends. No SMS is queued by a blocked request.
- Each wallet's wait ends when both the one-minute cooldown and the rolling limit allow another request. For an in-flight SMS or a network rate limit, the Worker recommends waiting one minute before checking again. Migration 0009 applies the same limits to unmatched numbers to protect purchase history. It stores only a keyed phone hash and the time of each accepted unmatched request. Scheduled cleanup removes those entries after 24 hours. Only real recovery jobs appear in the admin SMS log.
- For a one-time allowance reset, verify the wallet and record only its selected completed RECOVERY notification IDs with the reset time in recovery_quota_resets. The rolling count excludes those IDs only. Original receipts and timestamps stay intact, the one-minute cooldown still applies, and each new recovery counts normally. No public route grants resets.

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
