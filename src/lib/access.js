// src/lib/access.js
//
// Who is allowed in. Three roles, each opened by its own code (environment variable on the server):
//   admin  - ADMIN_PASSWORD   everything: catalogue editor, proforma maker, leads
//   staff  - STAFF_PASSWORD   the configurator and the leads dashboard
//   kiosk  - KIOSK_PIN        the configurator only (the exhibition kiosk): never leads or admin
//
// A signed cookie (`ae_access`) carries the role after login. The older admin cookie (`admin_session`)
// still means "admin". Used by middleware.js (edge runtime) and the login routes, so it only depends on `jose`.
// only the two parts needed: the whole package also pulls in code the middleware runtime cannot run
import { SignJWT } from "jose/jwt/sign";
import { jwtVerify } from "jose/jwt/verify";

export const ACCESS_COOKIE = "ae_access";
export const ADMIN_COOKIE = "admin_session";
export const ROLE_DAYS = { admin: 7, staff: 30, kiosk: 90 };

const enc = (s) => new TextEncoder().encode(s);

// Changing any code (or AUTH_SECRET) signs everyone out: the key is built from them.
export function accessSecret() {
  return enc(
    process.env.AUTH_SECRET ||
      ["ae-access-v1", process.env.ADMIN_PASSWORD || "", process.env.STAFF_PASSWORD || "", process.env.KIOSK_PIN || ""].join("|")
  );
}

export function roleEnabled(role) {
  if (role === "admin") return !!process.env.ADMIN_PASSWORD;
  if (role === "staff") return !!process.env.STAFF_PASSWORD;
  if (role === "kiosk") return !!process.env.KIOSK_PIN;
  return false;
}

export async function signAccess(role) {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${ROLE_DAYS[role] || 1}d`)
    .sign(accessSecret());
}

// -> "admin" | "staff" | "kiosk" | null
export async function roleFromTokens({ accessToken, adminToken } = {}) {
  if (adminToken && process.env.ADMIN_PASSWORD) {
    try {
      await jwtVerify(adminToken, enc(process.env.ADMIN_PASSWORD));
      return "admin";
    } catch {
      /* not a valid admin cookie */
    }
  }
  if (accessToken) {
    try {
      const { payload } = await jwtVerify(accessToken, accessSecret());
      const r = payload.role;
      if ((r === "admin" || r === "staff" || r === "kiosk") && roleEnabled(r)) return r;
    } catch {
      /* expired, tampered or signed with an old code */
    }
  }
  return null;
}

// Only a path on this site may be used as the "go back to" address after login.
export function safeNext(next, fallback = "/") {
  const n = typeof next === "string" ? next : "";
  return n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") && !/[\r\n]/.test(n) ? n : fallback;
}
