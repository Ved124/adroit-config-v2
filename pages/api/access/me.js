// pages/api/access/me.js
// Who the browser is signed in as (the cookies are not readable by page scripts), and whether the staff lock is on.
import { ACCESS_COOKIE, ADMIN_COOKIE, roleFromTokens } from "../../../src/lib/access";

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  res.setHeader("Cache-Control", "no-store");
  const role = await roleFromTokens({ accessToken: req.cookies?.[ACCESS_COOKIE], adminToken: req.cookies?.[ADMIN_COOKIE] });
  return res.status(200).json({ role, locked: !!process.env.STAFF_PASSWORD });
}
