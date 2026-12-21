// Checks who can open what (middleware.js) for every login type and every server setting.
// No server needed. usage: npx tsx scripts/test-access.ts
import { NextRequest } from "next/server";
import { SignJWT } from "jose";

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };

const KEYS = ["ADMIN_PASSWORD", "STAFF_PASSWORD", "KIOSK_PIN", "AUTH_SECRET", "VERCEL"];
function setEnv(env: Record<string, string>) { for (const k of KEYS) delete process.env[k]; Object.assign(process.env, env); }

async function main() {
  const { middleware } = await import("../middleware.js");
  const access = await import("../src/lib/access.js");

  const cookieFor = async (role: string | null) => {
    if (!role) return "";
    const parts = [`${access.ACCESS_COOKIE}=${await access.signAccess(role)}`];
    if (role === "admin") {
      const t = await new SignJWT({ admin: true }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("7d").sign(new TextEncoder().encode(process.env.ADMIN_PASSWORD!));
      parts.push(`${access.ADMIN_COOKIE}=${t}`);
    }
    return parts.join("; ");
  };

  // -> "open" | "login:/path" | "401" | "403" | "503"
  async function outcome(path: string, role: string | null, host = "localhost:3000", cookieOverride?: string) {
    const headers: Record<string, string> = {};
    const c = cookieOverride ?? (await cookieFor(role));
    if (c) headers.cookie = c;
    const res = await middleware(new NextRequest(`http://${host}${path}`, { headers }));
    if (res.headers.get("x-middleware-next") === "1") return "open";
    if (res.status >= 300 && res.status < 400) { const u = new URL(res.headers.get("location") || "", "http://x"); return `login:${u.pathname}${u.searchParams.get("next") ? "?next=" + u.searchParams.get("next") : ""}`; }
    return String(res.status);
  }
  const is = async (name: string, path: string, role: string | null, want: string | RegExp, host?: string) => {
    const got = await outcome(path, role, host);
    check(`${name}`, typeof want === "string" ? got === want : want.test(got), `${path} as ${role || "nobody"} -> ${got}`);
  };

  const PUBLIC = ["/proposal", "/login", "/api/downloads/AE_x_1.pdf", "/images/machines/mono.png", "/catalogue/AE New Catalogue.pdf", "/_next/static/chunks/a.js", "/api/access/login", "/api/access/logout", "/api/blob-upload-token", "/admin/login", "/api/admin/login", "/manifest.json", "/sw.js", "/workbox-f1770938.js", "/favicon.png", "/fonts/NotoSans-Regular.ttf"];
  const LEADS_PAGE = "/admin/leads", LEADS_APIS = ["/api/list-leads", "/api/export-contacts", "/api/backup-leads", "/api/pipeline"];
  const ADMIN_PAGES = ["/admin", "/admin/models", "/admin/proforma", "/admin/proforma/edit?lead=%2Fapi%2Fdownloads%2Fx.json", "/admin/settings"];
  const ADMIN_APIS = ["/api/admin/models", "/api/admin/proforma/list", "/api/admin/proforma/save", "/api/admin/settings"];
  const APP_PAGES = ["/", "/customer", "/machinetype", "/selection", "/addons", "/summary"];
  const APP_APIS = ["/api/catalog", "/api/save-kiosk", "/api/save-kiosk-pdf", "/api/server-info", "/api/quote-serial", "/api/access/me", "/api/discount-approve"];

  // ===== A. all three codes set (the configurator is locked)
  setEnv({ ADMIN_PASSWORD: "adm", STAFF_PASSWORD: "stf", KIOSK_PIN: "4321", VERCEL: "1" });
  console.log("\n-- all codes set, on the internet");
  for (const p of PUBLIC) await is("public page needs no login", p, null, "open", "adroit-config.vercel.app");
  for (const role of [null, "kiosk", "staff", "admin"]) for (const p of APP_PAGES) await is(`app page: ${role || "nobody"}`, p, role, role ? "open" : "login:/login?next=" + (p === "/" ? "/" : p), "adroit-config.vercel.app");
  for (const p of APP_APIS) { await is("app api: nobody -> 401", p, null, "401", "adroit-config.vercel.app"); for (const r of ["kiosk", "staff", "admin"]) await is(`app api: ${r}`, p, r, "open", "adroit-config.vercel.app"); }
  await is("leads dashboard: nobody is sent to log in", LEADS_PAGE, null, "login:/login?next=/admin/leads", "adroit-config.vercel.app");
  await is("leads dashboard: the kiosk PIN is turned away", LEADS_PAGE, "kiosk", "login:/login?next=/admin/leads", "adroit-config.vercel.app");
  await is("leads dashboard: staff", LEADS_PAGE, "staff", "open", "adroit-config.vercel.app");
  await is("leads dashboard: admin", LEADS_PAGE, "admin", "open", "adroit-config.vercel.app");
  for (const p of LEADS_APIS) {
    await is("lead data api: nobody -> 401", p, null, "401", "adroit-config.vercel.app");
    await is("lead data api: kiosk -> 403", p, "kiosk", "403", "adroit-config.vercel.app");
    await is("lead data api: staff", p, "staff", "open", "adroit-config.vercel.app");
    await is("lead data api: admin", p, "admin", "open", "adroit-config.vercel.app");
  }
  for (const p of ADMIN_PAGES) {
    await is("admin page: nobody -> admin login", p, null, /^login:\/admin\/login\?next=/, "adroit-config.vercel.app");
    await is("admin page: staff -> admin login", p, "staff", /^login:\/admin\/login/, "adroit-config.vercel.app");
    await is("admin page: kiosk -> admin login", p, "kiosk", /^login:\/admin\/login/, "adroit-config.vercel.app");
    await is("admin page: admin", p, "admin", "open", "adroit-config.vercel.app");
  }
  for (const p of ADMIN_APIS) {
    await is("admin api: nobody -> 401", p, null, "401", "adroit-config.vercel.app");
    await is("admin api: staff -> 403", p, "staff", "403", "adroit-config.vercel.app");
    await is("admin api: admin", p, "admin", "open", "adroit-config.vercel.app");
  }
  // cookies that must not work
  await is("a made-up cookie is no login", "/customer", null, /^login:/, "adroit-config.vercel.app");
  check("a garbage access cookie is no login", (await outcome("/api/catalog", null, "adroit-config.vercel.app", `${access.ACCESS_COOKIE}=not-a-token`)) === "401");
  const forged = await new SignJWT({ role: "admin" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("7d").sign(new TextEncoder().encode("some-other-secret"));
  check("a cookie signed with the wrong key is refused", (await outcome("/admin/models", null, "adroit-config.vercel.app", `${access.ACCESS_COOKIE}=${forged}`)) !== "open");
  const noRole = await new SignJWT({ role: "owner" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("7d").sign(access.accessSecret());
  check("a correctly signed cookie with an unknown role is refused", (await outcome("/api/catalog", null, "adroit-config.vercel.app", `${access.ACCESS_COOKIE}=${noRole}`)) === "401");
  const staffCookie = await cookieFor("staff");
  const adminOnlyViaStaff = await outcome("/admin/models", null, "adroit-config.vercel.app", staffCookie);
  check("a staff cookie cannot reach the admin area even by editing the cookie name", adminOnlyViaStaff !== "open");
  const swapped = staffCookie.replace(access.ACCESS_COOKIE, access.ADMIN_COOKIE);
  check("a staff token placed in the admin cookie is refused", (await outcome("/admin/models", null, "adroit-config.vercel.app", swapped)) !== "open");
  // changing a code signs everybody out
  const kioskOld = await cookieFor("kiosk");
  process.env.KIOSK_PIN = "9999";
  check("changing the kiosk PIN signs the old kiosk devices out", (await outcome("/customer", null, "adroit-config.vercel.app", kioskOld)).startsWith("login:"));
  process.env.KIOSK_PIN = "4321";
  const staffOld = await cookieFor("staff");
  delete process.env.STAFF_PASSWORD;
  check("removing the staff password turns that login off (and unlocks the app again)", (await outcome("/customer", null, "adroit-config.vercel.app", staffOld)) === "open");
  check("...but the leads dashboard then needs the admin login", (await outcome("/admin/leads", null, "adroit-config.vercel.app", staffOld)).startsWith("login:"));

  // ===== B. only the admin password is set: the configurator stays open as today, leads need the admin
  setEnv({ ADMIN_PASSWORD: "adm", VERCEL: "1" });
  console.log("\n-- only ADMIN_PASSWORD set (staff lock not switched on yet)");
  for (const p of APP_PAGES) await is("app page stays open", p, null, "open", "adroit-config.vercel.app");
  for (const p of APP_APIS) await is("app api stays open", p, null, "open", "adroit-config.vercel.app");
  await is("leads dashboard still needs a login", LEADS_PAGE, null, "login:/login?next=/admin/leads", "adroit-config.vercel.app");
  for (const p of LEADS_APIS) await is("lead data api needs a login", p, null, "401", "adroit-config.vercel.app");
  await is("admin opens the leads dashboard", LEADS_PAGE, "admin", "open", "adroit-config.vercel.app");
  for (const p of PUBLIC) await is("public page still needs no login", p, null, "open", "adroit-config.vercel.app");

  // ===== C. exhibition laptop: no codes at all, not on Vercel
  setEnv({});
  console.log("\n-- exhibition laptop, no codes configured");
  await is("on the laptop itself the dashboard opens", LEADS_PAGE, null, "open", "localhost:3000");
  await is("on the laptop itself the lead list opens", "/api/list-leads", null, "open", "127.0.0.1:3000");
  await is("from a phone on the WiFi the dashboard is refused", LEADS_PAGE, null, "503", "192.168.1.48:3000");
  await is("from a phone on the WiFi the lead list is refused", "/api/list-leads", null, "503", "192.168.1.48:3000");
  await is("from a phone on the WiFi the contact export is refused", "/api/export-contacts", null, "503", "192.168.1.48:3000");
  await is("the admin area stays closed without a password", "/admin/models", null, "503", "localhost:3000");
  await is("the configurator is open for kiosk use", "/customer", null, "open", "192.168.1.48:3000");
  await is("the customer's proposal page opens from a phone", "/proposal", null, "open", "192.168.1.48:3000");
  await is("the saved PDF opens from a phone", "/api/downloads/AE_x.pdf", null, "open", "192.168.1.48:3000");

  // ===== D. on Vercel with nothing configured: closed, even for "localhost"
  setEnv({ VERCEL: "1" });
  console.log("\n-- on Vercel with no codes");
  await is("dashboard closed (no loopback shortcut on Vercel)", LEADS_PAGE, null, "503", "localhost:3000");
  await is("lead list closed", "/api/list-leads", null, "503", "adroit-config.vercel.app");

  // ===== E. staff + admin, no kiosk PIN
  setEnv({ ADMIN_PASSWORD: "adm", STAFF_PASSWORD: "stf", VERCEL: "1" });
  console.log("\n-- staff and admin, no kiosk PIN");
  await is("staff opens the app", "/customer", "staff", "open", "adroit-config.vercel.app");
  await is("nobody is sent to log in", "/customer", null, /^login:\/login/, "adroit-config.vercel.app");

  console.log(`\n${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
