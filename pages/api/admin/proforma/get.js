// pages/api/admin/proforma/get.js
import { getDoc } from "../../../../src/lib/proformaStore";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }
  try {
    res.setHeader("Cache-Control", "no-store");
    const doc = await getDoc(String(req.query.id || ""));
    if (!doc) return res.status(404).json({ error: "Proforma not found." });
    return res.status(200).json({ doc });
  } catch (err) {
    console.error("proforma/get error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
