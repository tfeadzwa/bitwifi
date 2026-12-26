# BIT-WiFi captive portal

Upload **customHtml.zip** as a custom authentication package in Ruijie Cloud. Keep a backup of the current portal. Create a separate portal page first so you can switch back without rebuilding anything. Keep Cloud Auth, AP, voucher authentication and the BIT-WiFi SSID. Keep Portal Bypass disabled. The success URL is https://bitwifi.co.zw/.

## Payment and login

- The pre-authentication server list needs `bitwifi.co.zw`. The portal uses the eight eligible passes currently returned by the public catalogue. Package changes take effect when the page reloads. No price or payment secret is compiled into the ZIP.
- The billing Worker allows direct checkout from `https://portal-eu.ruijienetworks.com`. Only the public catalogue is readable from other origins without authentication. On HTTP, unknown hosts, a missing session, or unsupported storage the portal uses the HTTPS website checkout. Return with the voucher shown on screen or received by SMS. If the portal blocks API calls, the link opens the full plans page. Keep phone support available for users whose browser cannot open external links.
- A direct order starts only after confirming the amount and phone number. The PIN belongs in the EcoCash prompt. A private random token in session storage lets the same tab check the original order after interruption. Losing the payment response never automatically repeats the purchase. For a closed window, use SMS recovery or call support.
- Only a paid, issued voucher is retrieved. The portal submits the code to Ruijie's own `/api/auth/general` with the original session ID, then follows the authentication server's sign-in URL. A failed login keeps the code in the form. Manually entering an existing code also works independently of checkout.
- The hotspot still needs a working internet connection. SMS and the wallet prompt need cellular service. The pre-auth list permits the customer's phone to reach checkout without a data bundle.

## Verification on site

1. Use a phone without an existing seamless session. Disable mobile data but keep cellular service on. Connect to the test SSID. Verify that general browsing is blocked and prices match the dashboard.
2. Test a valid voucher and confirm that Wi-Fi works, the redirect opens where supported, and access ends at voucher expiry. If the captive browser closes on success, check access in a regular browser.
3. On an operator-approved purchase verify the amount, EcoCash prompt, voucher, SMS and one successful authentication. Reopen the portal to check recovery if needed. Never approve another prompt while a previous order is unresolved.
4. Test Android and iPhone before replacing the current page. If payments only open on the website, check the actual sign-in origin and the portal's browser restrictions. Share only the scheme and host for troubleshooting. Keep the session ID and voucher private.

## Build and test

From this directory run `python package.py`, then `node tests/portal.cjs` with the frontend's Playwright dependencies and Chrome installed. The script tests the extracted ZIP with all network requests intercepted. Screenshots go to the repository's ignored `.local/portal-preview` directory. The Worker integration checks use fake providers in `backend/edge/check.mjs`.

The archive contains the template at its root. The build embeds the globe and DM Sans (with its licence) in the stylesheet. The original downloaded template and the live Ruijie policy stay separate.
