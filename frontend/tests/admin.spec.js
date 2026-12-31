import { test, expect } from "@playwright/test";
import { preview } from "vite";
test("admin uses the site mark and reports slow, interrupted and failed loads", async ({
  page,
}) => {
  const server = await preview({
    root: "admin",
    preview: { host: "127.0.0.1", port: 4198 },
  });
  let releaseSession, releasePayments;
  const session = new Promise((resolve) => {
    releaseSession = resolve;
  });
  const payments = new Promise((resolve) => {
    releasePayments = resolve;
  });
  let fail = true;
  await page.route("**/api/v1/admin/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/admin/")[1];
    if (path === "session") await session;
    if (path === "manage/payments") await payments;
    if (path === "audit" && fail) {
      fail = false;
      return route.fulfill({
        status: 503,
        json: { success: false, message: "Temporary failure" },
      });
    }
    const data =
      path === "session"
        ? { role: "viewer" }
        : path === "audit"
          ? []
          : { rows: [] };
    return route.fulfill({ json: { success: true, data } });
  });
  try {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(server.resolvedUrls.local[0] + "#payments");
    const loader = page.locator("#loading");
    await expect(loader).toBeVisible();
    const mark = loader.locator("img");
    await expect(mark).toHaveAttribute("src", /bit-mark.*png/);
    await expect(page.locator("link[rel=icon]")).toHaveAttribute(
      "href",
      await mark.getAttribute("src"),
    );
    await expect
      .poll(() => mark.evaluate((img) => img.naturalWidth))
      .toBeGreaterThan(0);
    await expect
      .poll(() =>
        page
          .locator(".signal")
          .evaluate((el) => getComputedStyle(el, "::before").animationName),
      )
      .not.toBe("none");
    releaseSession();
    await expect(loader).toHaveText("Loading payments…");
    await expect(page.locator("#refresh")).toBeDisabled();
    await expect(page.locator("aside .logo img")).toBeVisible();
    await expect(page.locator("nav a.selected svg")).toBeVisible();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(() =>
        page
          .locator(".signal")
          .evaluate((el) => getComputedStyle(el, "::before").animationName),
      )
      .toBe("none");
    await page.locator('nav a[href="#activity"]').click();
    await expect(loader).toBeHidden();
    await expect(page.locator("#view")).toContainText("Temporary failure");
    releasePayments();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.locator("#view h1")).toHaveText("Activity");
    await expect(page.locator("#refresh")).toBeEnabled();
    await expect(loader).toBeHidden();
  } finally {
    releaseSession();
    releasePayments();
    await server.close();
  }
});
test("dashboard sign-in, orders, notes, packages, reports and mobile navigation", async ({
  page,
}) => {
  const server = await preview({
    root: "admin",
    preview: { host: "127.0.0.1", port: 4197 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let offline = false;
  let user = null,
    saved = false;
  const now = Date.now();
  const order = {
    id: "11111111-1111-1111-1111-111111111111",
    source: "pilot",
    plan: "30 minutes",
    amount_cents: 25,
    state: "PAID",
    provider_status: "SUCCESS",
    voucher_status: "ISSUED",
    created_at: now,
    paid_at: now,
  };
  await page.route("**/api/v1/admin/**", async (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname.split("/admin/")[1];
    if (path === "auth/login") user = req.postDataJSON().username;
    if (path === "auth/logout") user = null;
    if (path === "network" && offline)
      return route.fulfill({ status: 503, json: { success: false } });
    if (!user && path !== "auth/logout")
      return route.fulfill({ status: 401, json: { success: false } });
    if (path === "packages/30-minutes")
      saved = req.postDataJSON().priceCents === 35;
    const responses = {
      session: { role: user, checkout: true },
      network: {
        devices: [
          {
            name: "Test AP",
            model: "RAP",
            status: "Online",
            connected: 4,
            active: 2,
          },
        ],
        checkedAt: now,
      },
      "manage/overview": {
        stats: { revenue: 25, paid: 1, issued: 1, customers: 0, review: 0 },
        series: [],
        plans: [{ name: order.plan, sales: 1, cents: 25 }],
        recent: [order],
        start: now,
      },
      packages: [
        {
          id: "30-minutes",
          name: "30 minutes",
          duration_minutes: 30,
          price_cents: 25,
          active: 1,
          visible: 1,
          low_stock: 5,
          revision: 1,
        },
      ],
      "vouchers/inventory": {
        current: true,
        packages: [
          {
            id: "1-hour",
            name: "1 hour",
            visible: true,
            priceEligible: true,
            status: "MATCHED",
            profile: "1Hour",
          },
          {
            id: "1-month",
            name: "1 month",
            visible: true,
            priceEligible: true,
            status: "DEVICE_OR_SSID_MISMATCH",
          },
        ],
        totals: { unused: 1, inUse: 2, expired: 3 },
        syncedAt: now,
      },
      ["manage/order/" + order.id]: {
        order,
        history: [],
        note: "",
        revision: 0,
      },
      "manage/payments": {
        rows: [
          order,
          ...[
            "AWAITING_CONFIRMATION",
            "CONFIRMATION_DELAYED",
            "TIMED_OUT",
            "NEEDS_REVIEW",
          ].map((payment_status, i) => ({
            ...order,
            id: String(i + 2).repeat(8) + order.id.slice(8),
            source: "checkout",
            last_four: ["1234", "4321", "4678", "9876"][i],
            plan: ["2 days", "1 day", "1 week", "30 minutes"][i],
            amount_cents: [100, 50, 300, 25][i],
            created_at: now - [38000, 728000, 195000, 86400000][i],
            payment_checked_at: now,
            state:
              i === 2
                ? "FAILED"
                : i === 3
                  ? "REVIEW_REQUIRED"
                  : "AWAITING_VERIFICATION",
            payment_status,
            provider_status: ["INITIATED", "PROCESSING", "TIME_OUT", null][i],
            voucher_stage:
              i === 2 ? "CANCELLED" : i === 3 ? "ON_HOLD" : "WAITING",
            paid_at: null,
          })),
        ],
      },
      "manage/customers": { rows: [] },
      "manage/vouchers": { rows: [order] },
      audit: [],
    };
    return route.fulfill({
      json: { success: true, data: responses[path] || {} },
    });
  });
  try {
    await page.goto(server.resolvedUrls.local[0]);
    await expect(page.locator(".art .logo img")).toBeVisible();
    await page.locator("#username").fill("admin");
    await page.locator("#password").fill("sample");
    await page.locator("#signin .primary").click();
    await expect(page.locator(".metrics")).toContainText("$0.25");
    await page.locator("td .link").first().click();
    await page.locator("textarea").fill("Reviewed");
    await page.getByText("Save note").click();
    await expect(page.locator("dialog")).not.toBeVisible();
    await page.goto(server.resolvedUrls.local[0] + "#payments/" + order.id);
    await expect(page.locator("dialog")).toContainText("Payment details");
    await expect(page.locator("dialog")).toContainText(order.id);
    await expect(page.locator("dialog")).toContainText("Last automatic check");
    for (const label of [
      "Awaiting confirmation",
      "Confirmation delayed",
      "Processing",
      "Timed out",
      "Needs review",
      "Waiting",
    ])
      await expect(page.locator("tbody")).toContainText(label);
    await page.keyboard.press("Escape");
    if (process.env.CHECKOUT_PREVIEW)
      await page.screenshot({ path: "../backend/.local/payment-admin.png" });
    await page.locator('nav a[href="#packages"]').click();
    await page.getByText("Edit", { exact: true }).click();
    await page.locator("[name=price]").fill("0.35");
    await page.getByText("Save package").click();
    await expect.poll(() => saved).toBe(true);
    await page.setViewportSize({ width: 375, height: 800 });
    for (const section of [
      "customers",
      "vouchers",
      "payments",
      "revenue",
      "activity",
      "network",
      "settings",
    ]) {
      await page.locator("#menu").click();
      await page.locator('nav a[href="#' + section + '"]').click();
      await expect(page.locator("#view h1")).toHaveText(
        new RegExp(section, "i"),
      );
      if (section === "network") {
        await expect(page.locator(".net-metrics")).toBeVisible();
        await expect(page.locator(".net-metrics")).toContainText("1 / 1");
        await expect(page.locator("#view")).toContainText("Check device limit");
        await expect(page.locator("#view")).toContainText(
          "1 of 2 visible packages",
        );
        offline = true;
        await page.locator("#refresh").click();
        await expect(page.locator(".net-warning")).toContainText("unavailable");
        await expect(page.locator(".net-metrics")).toHaveCount(0);
        await expect(page.locator("#view")).toContainText(
          "1 of 2 visible packages",
        );
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(375);
    }
    await page.locator("#currentPassword").fill("sample");
    await page.locator("#newPassword").fill("a sample passphrase");
    await page.locator("#confirmPassword").fill("does not match");
    await page.locator("#change-password .primary").click();
    await expect(page.locator("#change-password [role=alert]")).toContainText(
      "do not match",
    );
    await page.locator("#confirmPassword").fill("a sample passphrase");
    await page.locator("#change-password .primary").click();
    await expect(page.locator("#changed")).toBeVisible();
    await expect(page.locator("#signin")).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await server.close();
  }
});
