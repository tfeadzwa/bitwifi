# Private BIT-WiFi checkout

Visit [the pilot](https://bitwifi.co.zw/pilot/) in a private browser tab and copy the code from the operator PC's ignored `backend/.local/pilot-access.txt`. This code can authorize one real EcoCash request and retrieve the resulting voucher. Keep it private. Do not send it to customers. The operator sets a 48-hour purchase window. Existing orders can still be checked after the window closes.

Select an available pass, enter your own EcoCash number, review the price and phone number, then tap Pay once. Check any fees and enter your PIN on the phone only. Reload the page to check the same order. Closing the tab clears the browser session. Re-enter the same access code to recover it. The sign-in portal is unchanged and SMS is disabled.

## What runs where

Cloudflare Pages serves the normal catalogue and a separate checkout dialog on `/pilot/`. The `bitwifi-private-pilot` Worker handles only `bitwifi.co.zw/pilot/api/*`. It never connects to the development HTTP server or PostgreSQL. The pilot has its own single order in a SQLite-backed Durable Object. This order will not appear in the local admin reports. Keep the Worker name, class, migration and singleton ID stable across updates.

The Worker checks current PesePay limits and Ruijie profiles before accepting a purchase. Once claimed, even an uncertain attempt cannot be repeated. The callback authenticates with the integration key and can only schedule a check. A durable alarm checks the provider independently and requires matching payment and merchant references, successful status, exact amount and USD currency before requesting one Ruijie voucher. The phone number is passed to PesePay and excluded from the saved order.

If a paid order needs review, compare the displayed order UUID with the merchant reference and the voucher comment in Ruijie. Do not resubmit, re-create the Durable Object, or switch to the separate terminal purchase command to resolve an uncertain payment.

## Maintenance

The Worker config is `backend/pilot/wrangler.jsonc`. Keep both providers' credentials, `PILOT_ACCESS` and the ISO timestamp `PILOT_EXPIRES` in Worker secrets. Never put them into Vite, Pages assets, Wrangler config, source control or support logs. Revoke the access code and remove the pilot route when review is complete. Rotate any credentials shared during setup before broader use.

To reproduce the offline integration check from `backend`, point `WRANGLER_PACKAGE` at the absolute path of Wrangler 4.177.0's package.json with Miniflare 5 available alongside it. Run a dry build and the local simulation.

```powershell
wrangler deploy --config pilot/wrangler.jsonc --dry-run --outdir .local/pilot-build
node pilot/check-worker.mjs
```

The simulation uses generated credentials and a local provider double for every outbound request. It checks access control, quote tampering, simultaneous submissions, callback handling, independent verification and single issuance. Run `npm.cmd test` in `frontend` for the Chrome tests.
