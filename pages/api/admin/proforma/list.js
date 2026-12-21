// pages/api/admin/proforma/list.js
import { listDocs } from "../../../../src/lib/proformaStore";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }
  try {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({ docs: await listDocs() });
  } catch (err) {
    console.error("proforma/list error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
