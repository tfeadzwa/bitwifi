# Private BIT-WiFi voucher recovery

The single live purchase is complete. Visit [the pilot](https://bitwifi.co.zw/pilot/) and use the private code from the ignored operator file `backend/.local/pilot-access.txt` to retrieve the issued voucher. Keep both codes private. Do not send another payment.

The [Cloudflare billing Worker](CLOUDFLARE.md) reads this order from D1. The original Durable Object remains a read-only fallback. The production configuration is `backend/edge/wrangler.jsonc`. The pilot configuration below is for offline testing only.

## Historical pilot test

To reproduce the offline integration check from `backend`, point `WRANGLER_PACKAGE` at the absolute path of Wrangler 4.177.0's package.json with Miniflare 5 available alongside it. Run a dry build and the local simulation.

```powershell
wrangler deploy --config pilot/wrangler.jsonc --dry-run --outdir .local/pilot-build
node pilot/check-worker.mjs
```

The simulation uses generated credentials and a local provider double for every outbound request. It checks access control, quote tampering, simultaneous submissions, callback handling, independent verification and single issuance. Run `npm.cmd test` in `frontend` for the Chrome tests.
