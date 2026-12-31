# BIT-WiFi captive portal

Upload **customHtml.zip** as a custom authentication package in Ruijie Cloud. Keep a backup of the current portal. Create a separate portal page first so you can switch back without rebuilding anything. Keep Cloud Auth, AP, voucher authentication and the BIT-WiFi SSID. Keep Portal Bypass disabled. The success URL is https://bitwifi.co.zw/.

## Payment and login

- Tap the BIT-WiFi logo or name to return to the portal home screen in the same tab. The portal keeps the Ruijie session, fills in a paid code and offers **View voucher** to reopen its receipt. Returning home pauses the automatic sign-in countdown. During login or a pending payment the logo scrolls to the top without interrupting the request or starting another purchase. The operator test home only offers checkout because it has no hotspot session.
- The pre-authentication server list needs `bitwifi.co.zw`. The portal uses the eight eligible passes currently returned by the public catalogue. Package changes take effect when the page reloads. No price or payment secret is compiled into the ZIP.
- Voucher entry comes first. The payment card takes focus during checkout. Tap the logo to see voucher entry again while a payment is pending. The Worker accepts direct checkout from `https://portal-eu.ruijienetworks.com`. A secure Ruijie session is required. If the host, session or connection does not support checkout, users can retry or use an existing code without leaving the portal.
- Leave the portal open while approving the EcoCash prompt. After verification it signs the device in automatically. If private storage is unavailable and SMS is enabled, the order stays in memory for this page only. If the window closes, join BIT-WiFi again and use the SMS code or Recover code.
- A direct order starts only after confirming the pass price and phone number. Check the total including any fees in the EcoCash prompt and enter the PIN there. A private random token in session storage lets the same tab check the original order after interruption. The portal rechecks pending orders when connectivity returns or the customer comes back from the wallet. Losing the payment response never automatically repeats the purchase. For a closed window, use SMS recovery or call support.
- At 120 seconds a pending payment can offer **Try again if you weren't charged** only when the server allows it. A checkbox confirms the customer did not approve the payment and was not debited. The Worker rechecks the original before creating a new request. Keep the portal open to receive late results. The server continues checking unresolved orders after the portal closes.
- Only a paid, issued voucher is retrieved. **Connect to Wi-Fi** submits the code immediately to Ruijie's own `/api/auth/general` with the original session ID. Without interaction the portal signs in after eight seconds. Selecting, copying or downloading the code pauses that timer so the customer can save the voucher and then sign in manually. A failed login keeps the code available for retry.
- The button shows **Connecting…** during authentication. For a network interruption, a 16-second request timeout or HTTP 408, 502, 503 or 504, the portal waits two seconds and retries the same voucher once. The button stays locked throughout. A rejected code goes directly to recovery. A stalled redirect after acceptance prompts the user to check connectivity after 12 seconds. Neither path starts another payment. The local test checkout shows **Copying voucher…** because it has no hotspot session.
- Recovery keeps the code available. **Try again** starts a new sign-in attempt. A verified purchase also keeps copy and PDF download available. **Help** leads to WhatsApp and phone support, which appear directly on the recovery screen. WhatsApp requires connectivity and may be unavailable before sign-in. Calls remain available with cellular service. The payment review WhatsApp action includes the order ID. It never includes the voucher or session token.
- The first display of an issued voucher requests a PDF download on the device. **Download again** requests another copy. No phone number or payment token is included. Some captive browsers block downloads. Customers can also copy the code or save a screenshot.
- **Recover code** only requests an SMS to the original EcoCash number. The confirmation masks the number and never displays the code or private link. The SMS includes a one-time link to bitwifi.co.zw when available. Tap **View voucher** within 10 minutes, then **Download voucher** to save the PDF. If the link is unavailable, enter the code from the SMS on the portal.
- The hotspot still needs a working internet connection. SMS and the wallet prompt need cellular service. The pre-auth list permits the customer's phone to reach checkout without a data bundle.

## Live payment and SMS test on the operator computer

Run `node production-test/server.cjs` from this directory and open [the local checkout](http://127.0.0.1:8765/). Only this computer can reach it. The checkout uses the production billing API. The server and operator script are excluded from the Ruijie ZIP. Stop the server with Ctrl+C in the terminal where you started it.

1. Look for **Live checkout · Real charges**. The cheapest eligible pass is selected initially. Enter your own EcoCash number and review the price. **Pay now** sends a real request. Check the full amount including fees on your phone. Only enter a PIN in EcoCash.
2. Keep the same tab open. After payment the page displays the issued voucher and checks the SMS submission status. Confirm delivery on the handset. If interrupted, reload the same tab to check the original order. Do not repeat a pending payment. On this computer **Connect to Wi-Fi** copies the code and shows hotspot sign-in instructions because the test checkout has no Ruijie session.
3. Save the code privately. Join BIT-WiFi and enter it to test voucher login. This computer cannot sign in on behalf of a different hotspot session. Automatic sign-in requires a purchase from the uploaded portal during an actual Ruijie session.

Use `node tests/operator.cjs` for a browser regression test with a fake billing service. The server forwards only catalogue, configuration, purchase, order status and voucher reads to BIT-WiFi. It does not store credentials, send recovery requests or contact the access point.

## Preview without charges

Open the local `index.html` file directly. Check for **Test mode**, select a pass, choose **Continue with EcoCash**, review the sample number and select **Simulate EcoCash approval**. The local page fetches public prices and demonstrates voucher entry and connection using a sample code. **Recover code** previews an SMS. No payment, SMS or Wi-Fi login is submitted. The sample code cannot provide access.

Run `node tests/network.cjs` to check the live catalogue and browser permissions for the Ruijie origin using only GET and OPTIONS. Run `node tests/portal.cjs --live-catalogue` to include the real price list in the local file preview during ZIP testing. All purchase, recovery and authentication calls stay simulated. These checks do not establish that the hotspot allowlist works before sign-in.

## Verification on site

1. Use a phone without an existing seamless session. Disable mobile data but keep cellular service on. Connect to the test SSID. Verify that general browsing is blocked and prices match the dashboard.
2. Test a valid voucher and confirm that Wi-Fi works, the redirect opens where supported, and access ends at voucher expiry. If the captive browser closes on success, check access in a regular browser.
3. On an operator-approved purchase verify the amount, EcoCash prompt, voucher, SMS and one successful authentication. Reopen the portal to check recovery if needed. Never approve another prompt while a previous order is unresolved.
4. Test Android and iPhone before replacing the current page. If EcoCash is unavailable, check the actual sign-in origin and the portal's browser restrictions. Share only the scheme and host for troubleshooting. Keep the session ID and voucher private.

## Build and test

From this directory run `python package.py`, then `node tests/portal.cjs` with the frontend's Playwright dependencies and Chrome installed. The script tests the extracted ZIP with all network requests intercepted. Screenshots go to the repository's ignored `.local/portal-preview` directory. The Worker integration checks use fake providers in `backend/edge/check.mjs`.

The archive contains the template at its root. The build embeds the globe and DM Sans (with its licence) in the stylesheet. The build copies the shared payment UI, stylesheet and PDF generator from `frontend/src`. Edit the shared source and rebuild the ZIP before uploading. The original downloaded template and the live Ruijie policy stay separate.
