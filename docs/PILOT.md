# Retired private checkout

The one-time purchase is complete. Cloudflare Pages redirects old pilot bookmarks to the main site, and the Worker no longer serves the private API. Use [SMS recovery](https://bitwifi.co.zw/#recover) for eligible vouchers or contact support. Do not pay again to recover a code.

The [Cloudflare billing Worker](CLOUDFLARE.md) retains the original paid order in D1 and its read-only import source. The production configuration is `backend/edge/wrangler.jsonc`. The pilot configuration below is for offline testing only.

## Historical pilot test

To reproduce the offline integration check from `backend`, point `WRANGLER_PACKAGE` at the absolute path of Wrangler 4.177.0's package.json with Miniflare 5 available alongside it. Run a dry build and the local simulation.

```powershell
wrangler deploy --config pilot/wrangler.jsonc --dry-run --outdir .local/pilot-build
node pilot/check-worker.mjs
```

The simulation uses generated credentials and a local provider double for every outbound request. It checks access control, quote tampering, simultaneous submissions, callback handling, independent verification and single issuance. Run `npm.cmd test` in `frontend` for the Chrome tests.
