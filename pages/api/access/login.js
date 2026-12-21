// pages/api/access/login.js
// One login for the three codes (see src/lib/access.js): the code decides the role.
//   ADMIN_PASSWORD -> admin (also opens the admin area), STAFF_PASSWORD -> staff, KIOSK_PIN -> kiosk.
import crypto from "crypto";
import { SignJWT } from "jose";
import { serialize } from "cookie";
import { ACCESS_COOKIE, ADMIN_COOKIE, ROLE_DAYS, roleEnabled, signAccess } from "../../../src/lib/access";

const MAX_ATTEMPTS = 8;
const WINDOW_MS = 60 * 1000;
const attempts = new Map(); // per instance: raises the bar for guessing, not a global guarantee

function isRateLimited(ip) {
  const now = Date.now();
  const e = attempts.get(ip);
  if (!e || now - e.windowStart > WINDOW_MS) {
    attempts.set(ip, { windowStart: now, count: 1 });
    return false;
  }
  e.count += 1;
  return e.count > MAX_ATTEMPTS;
}

// compares without leaking how many characters matched
function same(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (isRateLimited(ip)) return res.status(429).json({ error: "Too many attempts. Try again in a minute." });

  if (!roleEnabled("admin") && !roleEnabled("staff") && !roleEnabled("kiosk")) {
    return res.status(503).json({ error: "No access codes are set on the server yet." });
  }

  const code = String(req.body?.code ?? "");
  const env = { admin: process.env.ADMIN_PASSWORD, staff: process.env.STAFF_PASSWORD, kiosk: process.env.KIOSK_PIN };
  let role = null;
  for (const r of ["admin", "staff", "kiosk"]) {
    if (env[r] && code && same(code, env[r])) { role = r; break; }
  }
  if (!role) return res.status(401).json({ error: "That code is not right." });

  const secure = process.env.NODE_ENV === "production";
  const cookies = [
    serialize(ACCESS_COOKIE, await signAccess(role), { httpOnly: true, secure, sameSite: "lax", maxAge: 60 * 60 * 24 * ROLE_DAYS[role], path: "/" }),
  ];
  if (role === "admin") {
    // the admin area keeps its own cookie
    const token = await new SignJWT({ admin: true })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(new TextEncoder().encode(process.env.ADMIN_PASSWORD));
    cookies.push(serialize(ADMIN_COOKIE, token, { httpOnly: true, secure, sameSite: "strict", maxAge: 60 * 60 * 24 * 7, path: "/" }));
  }
  res.setHeader("Set-Cookie", cookies);
  return res.status(200).json({ success: true, role });
}
