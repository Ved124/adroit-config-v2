// pages/api/discount-approve.js
// The admin approves one quotation's discount by entering the admin password. Returns a signed token that the
// quotation carries; the server checks it when the quotation is saved. Part of the configurator (covered by the lock).
import crypto from "crypto";
import { signApproval } from "../../src/lib/discountToken";

const MAX = 8;
const WINDOW = 60 * 1000;
const tries = new Map();
function limited(ip) {
  const now = Date.now();
  const e = tries.get(ip);
  if (!e || now - e.t > WINDOW) { tries.set(ip, { t: now, n: 1 }); return false; }
  e.n += 1;
  return e.n > MAX;
}
const same = (a, b) => crypto.timingSafeEqual(crypto.createHash("sha256").update(String(a)).digest(), crypto.createHash("sha256").update(String(b)).digest());

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Too many attempts. Try again in a minute." });
  if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: "The admin password is not set on the server." });

  const code = String(req.body?.code ?? "");
  const percent = Number(req.body?.percent);
  if (!code || !(percent >= 0 && percent <= 100)) return res.status(400).json({ error: "Enter the admin password." });
  if (!same(code, process.env.ADMIN_PASSWORD)) return res.status(401).json({ error: "That is not the admin password." });
  const token = await signApproval({ percent, serial: req.body?.serial });
  return res.status(200).json({ token, percent });
}
