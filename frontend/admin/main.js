import "@fontsource-variable/dm-sans";
import "./style.css";
import {
  createIcons,
  Wifi,
  RadioTower,
  LockKeyhole,
  MapPin,
  UserRound,
  Eye,
  EyeOff,
  ArrowLeft,
  ArrowRight,
  LayoutDashboard,
  CreditCard,
  Ticket,
  Users,
  Package,
  ChartNoAxesCombined,
  RefreshCw,
  LogOut,
  ExternalLink,
  Menu,
  ChevronRight,
  ChevronLeft,
  CircleDollarSign,
  Plus,
  Download,
  Search,
  X,
  History,
  Pencil,
  Copy,
  ShieldCheck,
  ArrowUpRight,
  Clock3,
  Inbox,
  ListFilter,
  CalendarDays,
} from "lucide";
const icons = {
  Wifi,
  RadioTower,
  LockKeyhole,
  MapPin,
  UserRound,
  Eye,
  EyeOff,
  ArrowLeft,
  ArrowRight,
  LayoutDashboard,
  CreditCard,
  Ticket,
  Users,
  Package,
  ChartNoAxesCombined,
  RefreshCw,
  LogOut,
  ExternalLink,
  Menu,
  ChevronRight,
  ChevronLeft,
  CircleDollarSign,
  Plus,
  Download,
  Search,
  X,
  History,
  Pencil,
  Copy,
  ShieldCheck,
  ArrowUpRight,
  Clock3,
  Inbox,
  ListFilter,
  CalendarDays,
};
const draw = () => createIcons({ icons, attrs: { "aria-hidden": "true" } });
const $ = (s) => document.querySelector(s),
  view = $("#view"),
  loading = $("#loading"),
  dialog = $("dialog");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (i) => '<i data-lucide="' + i + '"></i>';
const money = (n) => "$" + (Number(n) / 100).toFixed(2);
const date = (n, time = true) =>
  n
    ? new Date(n).toLocaleString("en-GB", {
        timeZone: "Africa/Harare",
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(time ? { hour: "2-digit", minute: "2-digit" } : {}),
      })
    : "Not recorded";
const words = (s) =>
  String(s)
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/^./, (s) => s.toUpperCase());
const tag = (s) =>
  '<span class="tag ' +
  ([
    "PAID",
    "ISSUED",
    "MATCHED",
    "Visible",
    "Active",
    "Online",
    "Ready",
  ].includes(s)
    ? "good"
    : s === "CONFIRMATION_DELAYED"
      ? "late"
      : s === "NEEDS_REVIEW"
        ? "review"
        : ["AWAITING_CONFIRMATION", "ISSUING"].includes(s)
          ? "wait"
          : [
                "REVIEW",
                "REVIEW_REQUIRED",
                "FAILED",
                "CANCELLED",
                "Offline",
                "Unavailable",
              ].includes(s)
            ? "bad"
            : "") +
  '">' +
  esc(words(s)) +
  "</span>";
const nav = {
  overview: "layout-dashboard",
  payments: "credit-card",
  vouchers: "ticket",
  customers: "users",
  packages: "package",
  network: "radio-tower",
  revenue: "chart-no-axes-combined",
  activity: "history",
  settings: "lock-keyhole",
};
let session,
  current,
  days = 30,
  page = 1,
  search = "",
  status = "",
  records = [],
  report,
  revision = 0,
  timer,
  packageList = [],
  stock = [];
const canEdit = () => session?.role === "admin";
const action = (key, label, ic = "", cls = "") =>
  '<button type="button" class="' +
  cls +
  '" data-act="' +
  esc(key) +
  '">' +
  (ic ? icon(ic) : "") +
  label +
  "</button>";
const empty = (msg) =>
  '<div class="empty">' + icon("inbox") + esc(msg) + "</div>";
function notify(msg) {
  clearTimeout(timer);
  $("#notice").textContent = msg;
  $("#notice").hidden = false;
  timer = setTimeout(() => ($("#notice").hidden = true), 4500);
}
function busy(button, active) {
  button.disabled = active;
  if (active) button.setAttribute("aria-busy", "true");
  else button.removeAttribute("aria-busy");
}
function loadingPage(active) {
  if (active) {
    loading.querySelector("span").textContent =
      current === "network"
        ? "Checking Reyee Cloud…"
        : "Loading " + current + "…";
    view.setAttribute("aria-busy", "true");
  } else view.removeAttribute("aria-busy");
  loading.hidden = !active;
  view.hidden = active;
  $("#refresh").disabled = active;
}
function logout() {
  session = null;
  revision++;
  loadingPage(false);
  dialog.close();
  dialog.innerHTML = "";
  view.innerHTML = "";
  records = [];
  report = null;
  packageList = [];
  stock = [];
  $("#console").hidden = true;
  $("#login").hidden = false;
  $("#password").value = "";
  $("#password").type = "password";
  $("#show").innerHTML = icon("eye");
  $("#show").setAttribute("aria-label", "Show password");
  draw();
}
async function api(path, data, method = data ? "POST" : "GET") {
  const r = await fetch("/api/v1/admin/" + path, {
    method,
    signal: method === "GET" ? AbortSignal.timeout(25000) : undefined,
    body: JSON.stringify(data),
    headers: data ? { "Content-Type": "application/json" } : {},
    redirect: "error",
    cache: "no-store",
  });
  const obj = await r.json().catch(() => ({}));
  if (!r.ok || !obj.success) {
    if (r.status === 401 && session) logout();
    throw Error(
      r.status === 429
        ? "Too many requests. Try again in a minute."
        : obj.message || "Unable to load data.",
    );
  }
  return obj.data;
}
function enter(info) {
  $("#changed").hidden = true;
  view.before(loading);
  session = info;
  $("#login").hidden = true;
  $("#console").hidden = false;
  $("nav").innerHTML = Object.entries(nav)
    .map(
      ([key, ic]) => '<a href="#' + key + '">' + icon(ic) + words(key) + "</a>",
    )
    .join("");
  $("#identity").innerHTML =
    "<b>" +
    info.role[0].toUpperCase() +
    "</b><div>" +
    words(info.role) +
    "<small>BIT-WiFi</small></div>";
  draw();
  navigate();
}
$("#show").onclick = () => {
  const input = $("#password"),
    hide = input.type === "text";
  input.type = hide ? "password" : "text";
  $("#show").innerHTML = icon(hide ? "eye" : "eye-off");
  $("#show").setAttribute(
    "aria-label",
    hide ? "Show password" : "Hide password",
  );
  draw();
};
$("#signin").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.currentTarget,
    btn = form.querySelector(".primary");
  busy(btn, true);
  const label = btn.innerHTML;
  btn.textContent = "Signing in…";
  form.querySelector("[role=alert]").textContent = "";
  try {
    await api("auth/login", Object.fromEntries(new FormData(form)));
    form.reset();
    enter(await api("session"));
  } catch (err) {
    form.querySelector("[role=alert]").textContent = err.message;
  } finally {
    btn.innerHTML = label;
    busy(btn, false);
  }
};
$("#logout").onclick = async () => {
  try {
    await api("auth/logout", {});
    logout();
  } catch {
    notify("Unable to sign out. Please retry.");
  }
};
$("#menu").onclick = () => $("#console").classList.add("open");
$("#shade").onclick = () => $("#console").classList.remove("open");
$("#refresh").onclick = () => load();
window.onhashchange = navigate;
function navigate() {
  if (!session) return;
  $("#shade").click();
  dialog.close();
  const payment =
    /^#payments\/([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/.exec(
      location.hash,
    );
  current = payment
    ? "payments"
    : Object.hasOwn(nav, location.hash.slice(1))
      ? location.hash.slice(1)
      : "overview";
  page = 1;
  status = "";
  search = "";
  $("#crumb").textContent = words(current);
  document.title = words(current) + " · BIT-WiFi";
  document
    .querySelectorAll("nav a")
    .forEach((a) => a.classList.toggle("selected", a.hash === "#" + current));
  window.scrollTo(0, 0);
  load();
  if (payment) {
    history.replaceState(null, "", "#payments");
    detail("order", payment[1]).catch(() =>
      notify("Unable to open this payment."),
    );
  }
}
function table(head, rows) {
  return (
    '<div class="scroll"><table><thead><tr>' +
    head.map((h) => "<th>" + h + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (cells) =>
          "<tr>" + cells.map((c) => "<td>" + c + "</td>").join("") + "</tr>",
      )
      .join("") +
    "</tbody></table></div>"
  );
}
const customer = (r) =>
  r.last_four
    ? "•••• " + esc(r.last_four)
    : r.source === "pilot"
      ? "Pilot purchase"
      : "Not recorded";
const payment = (r) => r.payment_status || r.state;
const voucher = (r) => r.voucher_stage || r.voucher_status;
const providerResult = (r) =>
  r.provider_status ? words(r.provider_status) : "Unconfirmed";
function elapsed(r) {
  const end =
    r.paid_at ||
    (["SUBMITTING", "AWAITING_VERIFICATION"].includes(r.state)
      ? Date.now()
      : r.payment_checked_at);
  if (!end || !r.created_at) return "—";
  const seconds = Math.max(0, Math.floor((end - r.created_at) / 1000));
  if (seconds < 60) return seconds + "s";
  if (seconds < 3600)
    return (
      Math.floor(seconds / 60) +
      "m " +
      String(seconds % 60).padStart(2, "0") +
      "s"
    );
  return (
    Math.floor(seconds / 3600) + "h " + Math.floor((seconds % 3600) / 60) + "m"
  );
}
function paymentAdvice(o) {
  if (o.state === "PAID")
    return voucher(o) === "ISSUED"
      ? "Payment verified and voucher issued. Check the SMS receipt if the customer needs help."
      : voucher(o) === "ON_HOLD"
        ? "Payment verified. Investigate voucher issuance before issuing a replacement. Do not collect another payment."
        : "Payment verified. The voucher is being prepared. Do not collect another payment.";
  if (o.provider_status === "PARTIALLY_PAID")
    return "PesePay reported a partial payment. Reconcile the amount before taking any further payment.";
  switch (payment(o)) {
    case "SUBMITTING":
      return "Sending the request. Wait for the provider result before taking further action.";
    case "AWAITING_CONFIRMATION":
      return "The request was created. We cannot tell whether the customer received the prompt or entered a PIN. Retry is unavailable for the first two minutes.";
    case "CONFIRMATION_DELAYED":
      return "No payment has been confirmed after two minutes. We’re still checking. If debited, ask for the EcoCash reference. Retry only if the customer did not approve the request and was not charged.";
    case "TIMED_OUT":
      return "PesePay reported a timeout. Check for a debit before suggesting another payment.";
    case "FAILED":
      return "PesePay reported an unsuccessful payment. Investigate any debit before suggesting a retry.";
    default:
      return (
        (o.review_stage === "timeout"
          ? "The reconciliation window ended without a verified outcome. "
          : "") +
        "Check the provider reference and any debit before issuing a voucher or requesting payment."
      );
  }
}
const orderTable = (rows, mode = "payments") =>
  rows.length
    ? table(
        [
          "Order",
          "Package",
          "Customer",
          ...(mode === "payments"
            ? ["Payment", "PesePay", "Voucher", "Elapsed time"]
            : ["Voucher", "Payment"]),
          "Amount",
          "",
        ],
        rows.map((r) => [
          action("order:" + r.id, "#" + esc(r.id.slice(0, 8)), "", "link") +
            '<small class="order-date">' +
            esc(date(r.created_at)) +
            "</small>",
          esc(r.plan),
          customer(r),
          ...(mode === "payments"
            ? [
                tag(payment(r)),
                esc(providerResult(r)),
                tag(voucher(r)),
                elapsed(r),
              ]
            : [tag(voucher(r)), tag(payment(r))]),
          "<strong>" + money(r.amount_cents) + "</strong>",
          action(
            "order:" + r.id,
            '<span class="sr">Open order</span>',
            "chevron-right",
            "plain",
          ),
        ]),
      )
    : empty("No orders found.");
const title = (caption, controls = "") =>
  '<div class="title"><div><h1>' +
  words(current) +
  "</h1><p>" +
  caption +
  '</p></div><div class="buttons">' +
  controls +
  "</div></div>";
function plot() {
  const totals = Array.from({ length: days }, (_, i) => {
    const d = new Date(report.start + 86400000 * i + 7200000);
    const n = report.series.find((r) => r.day === d.toISOString().slice(0, 10));
    return {
      label: d.toLocaleDateString("en-GB", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
      val: n?.cents || 0,
    };
  });
  const max = Math.max(
    4,
    Math.ceil(Math.max(...totals.map((x) => x.val)) / 4) * 4,
  );
  const points = totals.map(({ val }, i) => [
    55 + (i * 588) / (days - 1),
    195 - (val / max) * 165,
  ]);
  const line = points.map(([x, y]) => x + "," + y).join(" ");
  return (
    '<svg class="chart" viewBox="0 0 670 235" role="img" aria-label="Paid revenue by order date"><defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#3280ff" stop-opacity=".3"/><stop offset="1" stop-color="#3280ff" stop-opacity=".02"/></linearGradient></defs>' +
    [0, 1, 2, 3, 4]
      .map(
        (i) =>
          '<path stroke="#e5ecf4" stroke-dasharray="4 4" d="M55 ' +
          (195 - i * 41.25) +
          'h588"/><text x="0" y="' +
          (199 - i * 41.25) +
          '">' +
          money((i * max) / 4) +
          "</text>",
      )
      .join("") +
    '<polygon fill="url(#fade)" points="55,195 ' +
    line +
    ' 643,195"/><polyline fill="none" stroke="#1967eb" stroke-linejoin="round" stroke-width="3" points="' +
    line +
    '"/>' +
    points
      .map(
        ([x, y], i) =>
          '<circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="' +
          (totals[i].val ? 4 : 0) +
          '" fill="#1967eb"/><circle cx="' +
          x +
          '" cy="' +
          y +
          '" r="8" fill="transparent"><title>' +
          totals[i].label +
          " · " +
          money(totals[i].val) +
          "</title></circle>",
      )
      .join("") +
    [0, 1, 2, 3, 4, 5, 6]
      .map((i) => {
        const j = Math.round((i * (days - 1)) / 6);
        return (
          '<text text-anchor="middle" x="' +
          points[j][0] +
          '" y="225">' +
          totals[j].label +
          "</text>"
        );
      })
      .join("") +
    "</svg>"
  );
}
function overview() {
  const s = report.stats;
  return (
    title(
      "Hillside Extension · Masvingo, Zimbabwe",
      '<label class="period">' +
        icon("calendar-days") +
        '<select id="days" aria-label="Reporting period">' +
        [7, 30, 90, 365]
          .map(
            (d) =>
              '<option value="' +
              d +
              '" ' +
              (d === days ? "selected" : "") +
              ">Last " +
              d +
              " days</option>",
          )
          .join("") +
        "</select></label>" +
        action("export", "Export", "download"),
    ) +
    '<div class="metrics">' +
    [
      ["Gross revenue", money(s.revenue), "circle-dollar-sign", "revenue"],
      ["Paid orders", s.paid, "credit-card", "payments"],
      ["Issued vouchers", s.issued, "ticket", "vouchers"],
      ["Customers", s.customers, "users", "customers"],
    ]
      .map(
        ([label, val, ic, key]) =>
          '<a class="panel" href="#' +
          key +
          '"><div class="symbol">' +
          icon(ic) +
          "</div><div><p>" +
          label +
          "</p><b>" +
          val +
          "</b></div></a>",
      )
      .join("") +
    "</div>" +
    '<div class="grid"><section class="panel"><div class="heading"><h2>Revenue trend</h2><span>USD</span></div>' +
    plot() +
    '</section><section class="panel"><div class="heading"><h2>Package sales</h2><a href="#packages">' +
    icon("arrow-up-right") +
    '</a></div><div class="sales">' +
    (report.plans.length
      ? report.plans
          .slice(0, 6)
          .map(
            (r) =>
              "<div>" +
              icon("package") +
              "<strong>" +
              esc(r.name) +
              "</strong><span>" +
              r.sales +
              " sold</span><b>" +
              money(r.cents) +
              "</b></div>",
          )
          .join("")
      : empty("No paid sales in this period.")) +
    "</div></section></div>" +
    '<section class="panel"><div class="heading"><h2>' +
    (current === "overview" ? "Recent payments" : "Daily revenue") +
    '</h2><a href="#payments">All payments ' +
    icon("arrow-right") +
    "</a></div>" +
    (current === "overview"
      ? orderTable(report.recent)
      : table(
          ["Order date · Harare", "Paid orders", "Gross revenue (USD)"],
          report.series
            .slice()
            .reverse()
            .map((r) => [r.day, r.sales, money(r.cents)]),
        )) +
    "</section>" +
    '<p class="foot">By order date · Harare time · ' +
    s.review +
    " needing review · Customers count distinct recorded numbers.</p>"
  );
}
function listing() {
  const type = current === "customers",
    voucher = current === "vouchers";
  const options = type
    ? []
    : voucher
      ? ["ISSUED", "WAITING", "ISSUING", "ON_HOLD", "CANCELLED"]
      : [
          "PAID",
          "AWAITING_CONFIRMATION",
          "CONFIRMATION_DELAYED",
          "TIMED_OUT",
          "NEEDS_REVIEW",
          "FAILED",
          "SUBMITTING",
        ];
  const filter = options.length
    ? '<select id="filter" aria-label="Status"><option value="">All statuses</option>' +
      options
        .map(
          (s) =>
            "<option " +
            (s === status ? "selected" : "") +
            ' value="' +
            s +
            '">' +
            words(s) +
            "</option>",
        )
        .join("") +
      "</select>"
    : "";
  return (
    title(
      type
        ? "Numbers are masked. Pilot orders did not record a phone number."
        : voucher
          ? "Track issuance and check Ruijie stock."
          : "Payment and voucher status are tracked separately. Select an order to inspect it.",
      (voucher && canEdit()
        ? action("sync", "Sync Ruijie", "refresh-cw")
        : "") + action("export", "Export page", "download"),
    ) +
    '<section class="panel"><form id="search"><label>' +
    icon("search") +
    '<input type="search" aria-label="Search" placeholder="' +
    (type ? "Last four digits" : "Order, last four or package") +
    '" value="' +
    esc(search) +
    '" maxlength="64"></label>' +
    filter +
    "<button>Search</button></form>" +
    (type
      ? records.length
        ? table(
            ["Mobile", "Orders", "Paid total", "Last order", ""],
            records.map((r) => [
              customer(r),
              r.orders,
              money(r.spend),
              date(r.latest),
              action("customer:" + r.id, "View", "chevron-right", "link"),
            ]),
          )
        : empty("No recorded customer numbers found.")
      : orderTable(records, current)) +
    pager() +
    "</section>" +
    (voucher
      ? '<section class="panel"><div class="heading"><h2>Ruijie inventory</h2><span>' +
        date(stock.syncedAt) +
        "</span></div>" +
        table(
          ["Package", "Profile", "Unused", "Stock"],
          stock.packages.map((r) => [
            esc(r.id),
            tag(r.status),
            r.unused ?? "—",
            r.lowStock == null ? "—" : r.lowStock ? "Low" : "Available",
          ]),
        ) +
        "</section>"
      : "")
  );
}
const pager = () =>
  '<div class="pager">' +
  (page > 1 ? action("prev", "Previous", "chevron-left") : "") +
  "Page " +
  page +
  (records.more ? action("next", "Next", "chevron-right") : "") +
  "</div>";
function packages() {
  return (
    title(
      "Control the public catalogue and Ruijie profile mapping.",
      canEdit() ? action("new", "New package", "plus", "primary") : "",
    ) +
    '<section class="panel">' +
    table(
      ["Package", "Minutes", "Price", "Catalogue", "Ruijie profile", ""],
      packageList.map((p) => [
        esc(p.name),
        p.duration_minutes,
        money(p.price_cents),
        tag(!p.active ? "Retired" : p.visible ? "Visible" : "Hidden"),
        tag(stock.packages.find((x) => x.id === p.id)?.status || "Inactive"),
        canEdit() ? action("edit:" + p.id, "Edit", "pencil", "link") : "",
      ]),
    ) +
    "</section>"
  );
}
function planReadiness(p, inventory) {
  if (!p.visible) return "Hidden";
  if (!session.checkout) return "Checkout disabled";
  if (!inventory.current) return "Sync required";
  if (!p.priceEligible) return "Outside EcoCash price limits";
  return (
    {
      MATCHED: "Ready",
      NO_DURATION_MATCH: "No matching total duration",
      DEVICE_OR_SSID_MISMATCH: "Check device limit and Wi-Fi name",
      REVIEW_MAPPING: "Check assigned profile ID",
      AMBIGUOUS: "Multiple profiles match",
    }[p.status] || "Check profile"
  );
}
function network(live, inventory) {
  const devices = live?.devices;
  const online = devices?.filter((d) => d.status === "Online") || [];
  const count = (key) =>
    !online.length || online.some((d) => d[key] == null)
      ? "—"
      : online.reduce((n, d) => n + d[key], 0);
  const header = title(
    "Reyee Cloud · BIT-WiFi",
    canEdit()
      ? action("sync", "Sync profiles & vouchers", "refresh-cw", "primary")
      : "",
  );
  const summary = devices
    ? `<div class="net-metrics metrics">${[
        [
          "Online access points",
          online.length + " / " + devices.length,
          "radio-tower",
        ],
        ["Connected clients", count("connected"), "wifi"],
        ["Active clients", count("active"), "users"],
        ["Vouchers in use", inventory?.totals.inUse ?? "—", "ticket"],
      ]
        .map(
          ([label, value, symbol]) =>
            `<div class="panel"><div class="symbol">${icon(symbol)}</div><div><p>${label}</p><b>${esc(value)}</b></div></div>`,
        )
        .join("")}</div>`
    : "";
  const section = (label, stamp, contents) =>
    `<section class="panel network-panel"><div class="heading"><h2>${label}</h2><span>${stamp}</span></div>${contents}</section>`;
  const access = section(
    "Access points",
    live ? "Checked " + date(live.checkedAt) : "",
    !devices
      ? '<div class="net-warning">Reyee status unavailable. Refresh to check again.</div>'
      : !devices.length
        ? empty("No access points found in this project.")
        : table(
            ["Access point", "Model", "Status", "Connected", "Active"],
            devices.map((d) => [
              esc(d.name),
              esc(d.model || "—"),
              tag(d.status),
              d.connected ?? "—",
              d.active ?? "—",
            ]),
          ),
  );
  if (!inventory)
    return (
      header +
      summary +
      access +
      section(
        "Voucher profiles",
        "",
        empty("No inventory available. Ask an administrator to sync Reyee."),
      )
    );
  const { totals, packages, syncedAt } = inventory;
  const ready = packages.filter(
    (p) => planReadiness(p, inventory) === "Ready",
  ).length;
  const rows = packages.map((p) => {
    const reason = planReadiness(p, inventory);
    return [
      esc(p.name),
      reason === "Ready" || reason === "Hidden"
        ? tag(reason)
        : '<strong class="net-issue">' + esc(reason) + "</strong>",
      esc(p.profile || "—"),
      p.unused ?? "—",
      p.inUse ?? "—",
      p.expired ?? "—",
    ];
  });
  const note = `<div class="net-stock"><b>All Reyee vouchers</b><span>${totals.unused} unused</span><span>${totals.inUse} in use</span><span>${totals.expired} expired</span>${totals.unknown ? `<span>${totals.unknown} unknown</span>` : ""}</div>`;
  return (
    header +
    summary +
    access +
    section(
      "Voucher profiles",
      "Synced " + date(syncedAt),
      note +
        table(
          [
            "Package",
            "EcoCash checkout",
            "Reyee profile",
            "Unused",
            "In use",
            "Expired",
          ],
          rows,
        ),
    ) +
    `<p class="foot">${ready} of ${packages.filter((p) => p.visible).length} visible packages ready for EcoCash. Voucher counts cover all Reyee profiles, including those outside the website. Access point counts refresh when you reopen this page. Profiles and vouchers sync every six hours.</p>`
  );
}
function settings() {
  const field = (id, label, mode) => `
    <div><label for="${id}">${label}</label>
    <div class="field"><input type="password" required id="${id}" name="${id}" autocomplete="${mode}" maxlength="256" />
    <button type="button" data-visibility="${id}" aria-label="Show ${label.toLowerCase()}">${icon("eye")}</button></div></div>`;
  return (
    title("Manage how you sign in to BIT-WiFi.") +
    `
    <section class="panel security">
      <div class="heading"><h2>Change password</h2>${tag(session.role)}</div>
      <form id="change-password">
        <input type="text" name="username" hidden autocomplete="username" value="${esc(session.role)}">
        ${field("currentPassword", "Current password", "current-password")}
        ${field("newPassword", "New password", "new-password")}
        <p class="hint">Use 15 to 256 characters. Try a passphrase made of unrelated words.</p>
        ${field("confirmPassword", "Confirm new password", "new-password")}
        <p class="signout-info">${icon("shield-check")} Changing your password signs you out on all devices. Sign in again with your new password.</p>
        <p role="alert"></p>
        <button class="primary">${icon("lock-keyhole")} Change password</button>
      </form>
    </section>`
  );
}
function bindPasswordForm() {
  const form = $("#change-password");
  form.querySelectorAll("[data-visibility]").forEach((toggle) => {
    toggle.onclick = () => {
      const input = form.elements[toggle.dataset.visibility];
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.setAttribute(
        "aria-label",
        (show ? "Hide " : "Show ") + input.labels[0].textContent.toLowerCase(),
      );
      toggle.innerHTML = icon(show ? "eye-off" : "eye");
      draw();
    };
  });
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector(".primary");
    if (btn.disabled) return;
    const alert = form.querySelector("[role=alert]");
    const { username, currentPassword, newPassword, confirmPassword } =
      Object.fromEntries(new FormData(form));
    alert.textContent = "";
    if ([...newPassword.trim()].length < 15) {
      alert.textContent = "Use at least 15 characters for your new password.";
      return;
    }
    if (newPassword !== confirmPassword) {
      alert.textContent = "The new passwords do not match.";
      return;
    }
    busy(btn, true);
    btn.textContent = "Saving…";
    try {
      await api("auth/password", { currentPassword, newPassword });
      form.reset();
      history.replaceState(null, "", location.pathname);
      logout();
      $("#username").value = username;
      $("#signin [role=alert]").textContent = "";
      $("#changed").hidden = false;
      $("#password").focus();
    } catch (err) {
      alert.textContent = err.message;
    } finally {
      busy(btn, false);
      btn.textContent = "Change password";
    }
  };
}
async function load() {
  const v = ++revision;
  loadingPage(current !== "settings");
  try {
    let html;
    if (current === "network") {
      const [live, inventory] = await Promise.all([
        api("network").catch(() => null),
        api("vouchers/inventory").catch(() => null),
      ]);
      if (v !== revision) return;
      html = network(live, inventory);
    } else if (current === "settings") {
      html = settings();
    } else if (["overview", "revenue"].includes(current)) {
      const data = await api("manage/overview?days=" + days);
      if (v !== revision) return;
      report = data;
      html = overview();
    } else if (current === "packages") {
      const [p, s] = await Promise.all([
        api("packages"),
        api("vouchers/inventory"),
      ]);
      if (v !== revision) return;
      packageList = p;
      stock = s;
      html = packages();
    } else if (current === "activity") {
      const data = await api("audit?page=" + page);
      if (v !== revision) return;
      records = data;
      records.more = data.length === 50;
      html =
        title("Administrative actions in Harare time.") +
        '<section class="panel">' +
        table(
          ["Date", "User", "Action", "Record"],
          data.map((r) => [
            date(r.created_at),
            esc(r.actor),
            esc(words(r.action)),
            esc(r.subject),
          ]),
        ) +
        pager() +
        "</section>";
    } else {
      const [data, s] = await Promise.all([
        api(
          "manage/" +
            current +
            "?" +
            new URLSearchParams({ q: search, page, status }),
        ),
        current === "vouchers" ? api("vouchers/inventory") : null,
      ]);
      if (v !== revision) return;
      records = data.rows;
      records.more = data.more;
      stock = s;
      html = listing();
    }
    view.innerHTML = html;
    if ($("#change-password")) bindPasswordForm();
    draw();
    if ($("#days"))
      $("#days").onchange = (e) => {
        days = Number(e.target.value);
        load();
      };
    if ($("#search")) {
      $("#search").onsubmit = (e) => {
        e.preventDefault();
        search = $("#search input").value.trim();
        status = $("#filter")?.value || "";
        page = 1;
        load();
      };
      if ($("#filter"))
        $("#filter").onchange = () => $("#search").requestSubmit();
    }
  } catch (err) {
    if (v === revision) {
      view.innerHTML = empty(err.message) + action("retry", "Retry");
      draw();
    }
  } finally {
    if (v === revision) loadingPage(false);
  }
}
function modal(name, content) {
  dialog.innerHTML =
    '<div class="heading"><h2 id="detail-title">' +
    esc(name) +
    "</h2>" +
    action("close", '<span class="sr">Close</span>', "x", "plain") +
    '</div><div class="detail">' +
    content +
    '<p role="alert"></p></div>';
  draw();
  if (!dialog.open) dialog.showModal();
}
dialog.onclose = () => dialog.replaceChildren();
const info = (entries) =>
  "<dl>" +
  entries
    .map(([k, v]) => "<div><dt>" + k + "</dt><dd>" + esc(v) + "</dd></div>")
    .join("") +
  "</dl>";
async function detail(kind, id) {
  const request = revision;
  const data = await api("manage/" + kind + "/" + id),
    o = data.order,
    client = kind === "customer";
  if (!session || revision !== request) return;
  modal(
    client ? "Customer " + customer(o) : "Payment details",
    (client
      ? "<h3>Recent orders</h3>" +
        table(
          ["Date", "Plan", "Amount", "Payment"],
          data.history.map((r) => [
            date(r.created_at),
            esc(r.plan),
            money(r.amount_cents),
            tag(payment(r)),
          ]),
        )
      : '<p class="payment-advice">' +
        esc(paymentAdvice(o)) +
        "</p>" +
        info([
          ["Order", o.id],
          ["Customer", customer(o)],
          ["Plan", o.plan],
          ["Amount", money(o.amount_cents) + " USD"],
          ["Payment", words(payment(o))],
          ["PesePay result", providerResult(o)],
          ["Last automatic check", date(o.payment_checked_at)],
          ["Elapsed time", elapsed(o)],
          ["Created", date(o.created_at)],
          ["Verified", date(o.paid_at)],
          ["Voucher", words(voucher(o))],
          ["Voucher SMS", words(o.sms?.state || "NONE")],
          ["InboxIQ status", words(o.sms?.provider_status || "NONE")],
          ["SMS reference", o.sms?.reference || "—"],
          ...(o.recovery
            ? [
                ["Latest recovery SMS", words(o.recovery.state)],
                ["Voucher check", words(o.recovery.recovery_source || "NONE")],
                [
                  "Recovery status",
                  words(o.recovery.provider_status || "NONE"),
                ],
                ["Recovery reference", o.recovery.reference || "—"],
              ]
            : []),
          ["Review stage", o.review_stage || "—"],
        ]) +
        (canEdit()
          ? '<div class="buttons">' +
            action("check:" + id, "Check PesePay", "shield-check") +
            (o.voucher_status === "ISSUED"
              ? action("reveal:" + id, "Show voucher", "eye")
              : "") +
            '</div><p id="checked"></p><output id="code" hidden></output>'
          : "") +
        "<h3>Payment history</h3>" +
        data.history
          .map(
            (h) =>
              "<p>" + date(h.created_at) + " · " + esc(words(h.event)) + "</p>",
          )
          .join("")) +
      (canEdit()
        ? '<form id="note"><label>Private support note<textarea maxlength="500" rows="3" placeholder="No passwords, PINs or voucher codes">' +
          esc(data.note) +
          "</textarea></label><button>Save note</button></form>"
        : ""),
  );
  if ($("#note"))
    $("#note").onsubmit = submit(async () => {
      await api("manage/" + kind + "/" + id + "/note", {
        note: $("#note textarea").value,
        revision: data.revision,
      });
      dialog.close();
      notify("Note saved");
    });
}
function submit(fn) {
  return async (ev) => {
    ev.preventDefault();
    const b = ev.target.querySelector("button");
    busy(b, true);
    try {
      await fn();
    } catch (err) {
      error(err);
    } finally {
      busy(b, false);
    }
  };
}
function edit(id) {
  const p = packageList.find((r) => r.id === id) || {
    active: 1,
    visible: 0,
    low_stock: 5,
  };
  const locked = ["2-hours", "5-days"].includes(id);
  const field = (name, label, value, attr = "") =>
    "<label>" +
    label +
    '<input name="' +
    name +
    '" value="' +
    esc(value) +
    '" ' +
    attr +
    "></label>";
  modal(
    id ? "Edit package" : "Create package",
    '<form id="package">' +
      (!id
        ? field(
            "id",
            "Package ID",
            null,
            'required pattern="[a-z0-9\\-]{1,40}" placeholder="e.g. 4-days"',
          )
        : "") +
      field("name", "Name", p.name, 'required maxlength="32"') +
      '<div class="pair">' +
      field(
        "price",
        "Price (USD)",
        id ? (p.price_cents / 100).toFixed(2) : "",
        'type="number" min="0.01" max="10000" step="0.01" required',
      ) +
      field(
        "minutes",
        "Duration (minutes)",
        p.duration_minutes,
        'type="number" min="1" required',
      ) +
      "</div>" +
      field(
        "threshold",
        "Low stock threshold",
        p.low_stock,
        'type="number" min="0" required',
      ) +
      field(
        "group",
        "Ruijie profile ID (optional)",
        p.reyee_group,
        'placeholder="Match by duration" maxlength="100"',
      ) +
      '<label class="check"><input type="checkbox" name="active" ' +
      (p.active ? "checked" : "") +
      '> Active</label><label class="check"><input type="checkbox" name="visible" ' +
      (locked ? "disabled" : p.visible ? "checked" : "") +
      '> Show on public website</label><p>Active, visible plans appear on the live website after refresh. Existing orders keep their price and duration.</p><button class="primary">Save package</button></form>',
  );
  $("#package").onsubmit = submit(async () => {
    const f = Object.fromEntries(new FormData($("#package")));
    await api(
      "packages" + (id ? "/" + id : ""),
      {
        id: f.id,
        name: f.name.trim(),
        durationMinutes: +f.minutes,
        priceCents: Math.round(+f.price * 100),
        lowStock: +f.threshold,
        active: !!f.active,
        visible: !!f.visible,
        reyeeGroup: f.group.trim() || null,
        revision: p.revision,
      },
      id ? "PATCH" : "POST",
    );
    dialog.close();
    notify("Package saved");
    await load();
  });
}
function download() {
  const rows = ["overview", "revenue"].includes(current)
    ? report.series
    : records;
  if (!rows.length) return notify("No records to export");
  const keys = Object.keys(rows[0]);
  const lines = [keys, ...rows.map((row) => keys.map((k) => row[k]))]
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v ?? "")
              .replace(/^[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([lines], { type: "text/csv" }));
  link.download = "bitwifi-" + current + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
function error(err) {
  if (dialog.open)
    dialog.querySelector("[role=alert]").textContent = err.message;
  else notify(err.message);
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const [cmd, id] = b.dataset.act.split(":");
  const request = revision;
  if (["order", "customer", "sync", "check", "reveal"].includes(cmd))
    busy(b, true);
  else b.disabled = true;
  try {
    if (cmd === "close") dialog.close();
    if (cmd === "export") download();
    if (cmd === "edit" || cmd === "new") edit(id);
    if (cmd === "order" || cmd === "customer") await detail(cmd, id);
    if (cmd === "sync") {
      await api("ruijie/sync", {});
      if (request !== revision) return;
      notify("Ruijie inventory refreshed");
      await load();
    }
    if (cmd === "reveal") {
      const output = $("#code");
      if (!output.hidden) {
        output.hidden = true;
        output.textContent = "";
        b.textContent = "Show voucher";
      } else {
        const { code } = await api("manage/order/" + id + "/code", {});
        output.textContent = code;
        output.hidden = false;
        b.textContent = "Hide voucher";
      }
    }
    if (cmd === "check") {
      const target = $("#checked");
      const r = await api("manage/order/" + id + "/check", {});
      target.textContent =
        "PesePay · " +
        words(r.status) +
        " · " +
        (r.currency || "") +
        " " +
        (r.amount ?? "");
    }
    if (cmd === "prev" || cmd === "next") {
      page += cmd === "prev" ? -1 : 1;
      await load();
    }
    if (cmd === "retry") await load();
  } catch (err) {
    error(err);
  } finally {
    busy(b, false);
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") $("#shade").click();
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
api("session")
  .then(enter)
  .catch(() => logout());
