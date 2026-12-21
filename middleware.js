// middleware.js
//
// Who can open what.
//
//  - Customer-facing and public files stay open: the proposal landing page that the QR code opens
//    (/proposal), the saved-PDF route used on the exhibition network, static files, and the login pages.
//  - The admin area (/admin, /api/admin: catalogue editor, proforma maker) needs the ADMIN login.
//  - Lead data (/admin/leads, /api/list-leads, /api/export-contacts, /api/backup-leads, /api/pipeline) needs a STAFF or ADMIN login.
//    The exhibition kiosk code never opens it.
//  - The configurator itself (everything else) is open until STAFF_PASSWORD is set on the server; once it is, it needs
//    any login (staff, kiosk or admin). That way deploying this code cannot lock anyone out by surprise.
//
// /api/catalog is part of the configurator, so it follows the same rule (it is not part of the admin area).
import { NextResponse } from "next/server";
import { ACCESS_COOKIE, ADMIN_COOKIE, roleFromTokens } from "./src/lib/access";

const PUBLIC_PREFIXES = ["/_next/static/", "/_next/image", "/images/", "/fonts/", "/catalogue/", "/icons/", "/api/downloads/"];
const PUBLIC_EXACT = new Set([
  "/favicon.png", "/favicon.ico", "/manifest.json", "/sw.js", "/robots.txt",
  "/login", "/proposal",
  "/api/access/login", "/api/access/logout",
  "/api/blob-upload-token", // checks the login itself (storage callbacks carry none) - see the route
  "/admin/login", "/api/admin/login", "/api/admin/logout",
]);
const PUBLIC_REGEX = /^\/(workbox|fallback|swe-worker)[\w.-]*\.js$/;
const LEADS_APIS = new Set(["/api/list-leads", "/api/export-contacts", "/api/backup-leads", "/api/pipeline"]);

const isPublic = (p) => PUBLIC_EXACT.has(p) || PUBLIC_PREFIXES.some((x) => p.startsWith(x)) || PUBLIC_REGEX.test(p);
const isLeads = (p) => p === "/admin/leads" || p.startsWith("/admin/leads/") || LEADS_APIS.has(p);
const isAdminArea = (p) => p === "/admin" || p.startsWith("/admin/") || p.startsWith("/api/admin/");
const isLoopback = (url) => ["localhost", "127.0.0.1", "[::1]", "::1"].includes(url.hostname);

export async function middleware(request) {
  const url = request.nextUrl;
  const { pathname } = url;
  if (isPublic(pathname)) return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  const role = await roleFromTokens({
    accessToken: request.cookies.get(ACCESS_COOKIE)?.value,
    adminToken: request.cookies.get(ADMIN_COOKIE)?.value,
  });

  const back = pathname + url.search;
  const toLogin = (loginPath) => {
    if (isApi) return NextResponse.json({ error: role ? "Not allowed for this login." : "Login required." }, { status: role ? 403 : 401 });
    const u = url.clone();
    u.pathname = loginPath;
    u.search = "";
    u.searchParams.set("next", back);
    return NextResponse.redirect(u);
  };

  // lead data: staff or admin
  if (isLeads(pathname)) {
    if (role === "admin" || role === "staff") return NextResponse.next();
    if (!process.env.ADMIN_PASSWORD && !process.env.STAFF_PASSWORD) {
      // nothing is configured. On the internet that means closed. On the exhibition laptop itself (no password
      // set, not on Vercel) the dashboard stays usable from that laptop only, never from phones on the WiFi.
      if (!process.env.VERCEL && isLoopback(url)) return NextResponse.next();
      return isApi
        ? NextResponse.json({ error: "No access codes are configured on the server." }, { status: 503 })
        : new NextResponse("No access codes are configured on the server (set ADMIN_PASSWORD / STAFF_PASSWORD).", { status: 503 });
    }
    return toLogin("/login");
  }

  // catalogue editor, proforma maker: admin only
  if (isAdminArea(pathname)) {
    // fail closed, never fall back to a fixed, source-visible secret
    if (!process.env.ADMIN_PASSWORD) {
      return isApi
        ? NextResponse.json({ error: "Server misconfigured: ADMIN_PASSWORD not set" }, { status: 503 })
        : new NextResponse("Server misconfigured: ADMIN_PASSWORD not set", { status: 503 });
    }
    return role === "admin" ? NextResponse.next() : toLogin("/admin/login");
  }

  // the configurator and everything that serves it: locked only once STAFF_PASSWORD exists
  if (!process.env.STAFF_PASSWORD) return NextResponse.next();
  return role ? NextResponse.next() : toLogin("/login");
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
