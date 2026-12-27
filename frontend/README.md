# BIT-WiFi frontend

Public landing page for bitwifi.co.zw and the intended destination after a successful Ruijie sign-in. Vite bundles the page, icons and DM Sans into a static site. The backend and PostgreSQL can stay offline.

## Local development

Use Node.js 24 from this directory.

```powershell
npm.cmd ci
npm.cmd run dev
```

Run `npm.cmd test` to build and run the Playwright checks with installed Chrome. Set `$env:BROWSER_CHANNEL = "msedge"` to use Edge instead. Tests check the eight public prices against the updated SQL package migration. The two-hour pass remains in the local database and is omitted from the public catalogue. Use `npm.cmd run preview` to serve a completed build.

## Voucher recovery

After an accepted SMS request, the dialog plays a local copy of [Email Sent by Gift chuks](https://lottiefiles.com/free-animation/email-sent-YcLADRq6sP) under the [Lottie Simple License](https://lottiefiles.com/page/license). Reduced motion and failed animation loads use a static checkmark.

## Welcome animation

The short welcome uses a local Lottie copy of [Wave Animation by SM Rony](https://lottiefiles.com/free-animation/wave-animation-HPp5vFlFdG) with BIT-WiFi colours. It plays at double speed and begins fading after the first complete cycle. The animation and its modifications are distributed under the [Lottie Simple License](https://lottiefiles.com/page/license). It plays on a fresh home page load and skips on interaction, direct section links or reduced motion. The frontend receives no authenticated login event.

## Christmas arrival and FAQ

Use `https://bitwifi.co.zw/` as the Ruijie success redirect. Existing redirects with `?login=success` still work. The frontend removes the marker from the URL and does not use it to authenticate visitors. Keep credentials and user details out of the redirect.

The rocket and confetti play once per homepage load, including refreshes, from 24 December through 31 January inclusive each year in Harare time. They start after the welcome and a successful reachability check. Direct section links and interaction during the welcome skip the effects. The FAQ illustration loads when it comes into view. Reduced motion skips the welcome and celebration and shows a still FAQ illustration.

The local JSON animations are [Confetti by Shubh Dubey](https://lottiefiles.com/free-animation/confetti-3ofTs67sBx), [Businessman flies up with rocket](https://lottiefiles.com/free-animation/businessman-flies-up-with-rocket-gm3rBUebOt) and [Live chatbot](https://lottiefiles.com/free-animation/live-chatbot-umPtBW5amb), both by Abdul Latif. They are distributed under the [Lottie Simple License](https://lottiefiles.com/page/license).

## Contact and coverage

The public call and WhatsApp links in `index.html` use the number listed in the BIT-WiFi sign-in portal. If the number changes, update the portal, the links and displayed numbers in `index.html`, and the contact checks in `tests/site.spec.js`. The voucher request in `src/main.js` uses the main WhatsApp link and adds the selected duration and USD price. Visitors review and send their own messages.

The Google Maps link searches for Hillside Extension, Masvingo, Zimbabwe. It does not mark a storefront or guarantee coverage at any particular address.

## Cloudflare Pages

For a Pages project connected to the bitwifi repository, use these [build settings](https://developers.cloudflare.com/pages/configuration/build-configuration/).

| Setting | Value |
| --- | --- |
| Root directory | `frontend` |
| Build command | `npm run build` |
| Output directory | `dist` |
| NODE_VERSION | `24` |

For a manual upload, build locally and upload only the contents of `frontend/dist`. No backend secrets are needed. The build includes `_headers` and the small `online.txt` connectivity check.

## Before going live

- Confirm USD prices and visibility in the [operator dashboard](https://admin.bitwifi.co.zw/). The live website reads the billing catalogue on load. Local previews use fixtures. Family Wi-Fi is quotation only.
- The dashboard in `admin/` builds separately with `npm run build:admin` and ships with the Worker. See [Cloudflare operations](../docs/CLOUDFLARE.md).
- Review the Pages preview on a physical phone and verify the success redirect above after setting up the custom domain.
- Check sign-in, reconnect and expiry on the actual network. The connection badge checks whether the browser can retrieve this site's expected response on load and when its network state changes. It cannot identify a particular Wi-Fi network, verify a session, or measure remaining time. The Speed test link opens Cloudflare in a new tab.
- On eligible plans the public site asks for the EcoCash wallet number and a final USD payment confirmation. SMS uses the same number. View my order retrieves the last order from the same tab without charging again. Other plans use WhatsApp or phone. Keep the local mock service private. Pages redirects old `/pilot/` bookmarks to the homepage. Use **Recover my voucher** to request an eligible voucher by SMS.
