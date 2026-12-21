// pages/api/access/logout.js
import { serialize } from "cookie";
import { ACCESS_COOKIE, ADMIN_COOKIE } from "../../../src/lib/access";

export default function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const secure = process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie", [
    serialize(ACCESS_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", maxAge: 0, path: "/" }),
    serialize(ADMIN_COOKIE, "", { httpOnly: true, secure, sameSite: "strict", maxAge: 0, path: "/" }),
  ]);
  return res.status(200).json({ success: true });
}
