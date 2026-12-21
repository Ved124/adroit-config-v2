// pages/api/admin/proforma/reserve.js
// Hands out the next PI number (once only, even if two people ask at the same moment).
import { reserveNumber } from "../../../../src/lib/proformaStore";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }
  try {
    const r = await reserveNumber({ date: req.body?.date });
    return res.status(200).json(r);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("proforma/reserve error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
