# Testing and future deployment

## Local verification

Run from backend with the isolated PostgreSQL cluster started.

```powershell
npm.cmd run lint
npm.cmd run check
npm.cmd test
npm.cmd run test:pg
npm.cmd run docs
npm.cmd audit --omit=dev
```

The first suite uses embedded PostgreSQL and doubles, including the encrypted sandbox adapter and stubbed InboxIQ HTTP transport. The PostgreSQL suite insists on a local host, selects bitwifi_test explicitly, creates an isolated random schema, applies all migrations and drops only that schema on completion. It exercises real concurrent connections and HTTP requests with fake providers. Neither suite sends an external transaction. The demo uses development storage separately.

Check the JSON logs for request IDs, route patterns, HTTP status and elapsed milliseconds. They exclude request bodies, tokens, query strings and phone numbers. Compare multiple warm and cold samples before estimating capacity. Monitor unavailable readiness responses, stale reservations, unmatched payments, SMS review states and low stock. Inspect the provider dashboard before any manual retry. Never reset the database to resolve an application error.

## Future launch checklist

No production changes are authorized. The present application explicitly rejects production and public binding.

- Confirm commercial hotspot permissions, provider agreements and applicable privacy, retention and refund requirements. Verify Reyee policy, device limits and package mapping with test exports.
- Provision a patched Contabo Linux VPS, restricted SSH, a firewall for HTTPS and required management access, and a dedicated unprivileged service account. Keep PostgreSQL private with least-privilege roles and separate staging and production credentials.
- Use systemd with restart limits, graceful shutdown and protected environment files. Install Nginx, proxy to loopback, configure trusted proxy handling, rate limits and request size caps. Configure certificate renewal, TLS and restricted origins. Add Cloudflare DNS for api.bitwifi.co.zw only after separate approval and verify origin TLS and webhook reachability.
- Plan encrypted off-host backups, tested restores, log redaction and rotation, service monitoring and alerts for payment age, inventory, delivery failures, disk usage and readiness. Test restart recovery during provider calls.
- Before each release, tag a tested commit, take a backup, validate forward migrations and API compatibility in staging and run checkout smoke tests. Roll back application changes to the previous compatible build if health degrades. Preserve payment records and reconcile intervening provider events before any database restore. Do not blindly reverse financial migrations.
- Complete security review, production isolation, signed-off limits, refund and reversal handling, load and failover tests, provider acceptance tests and portal device tests before launch.
