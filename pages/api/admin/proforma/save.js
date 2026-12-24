// pages/api/admin/proforma/save.js
// Saves a proforma draft, issues it (with its PDF) or cancels an issued one.
// The server recalculates the tax split, totals and amount in words and re-attaches the company/bank block from
// the settings, so what is stored never depends on what the browser sent.
import { saveDoc } from "../../../../src/lib/proformaStore";

export const config = { api: { bodyParser: { sizeLimit: "8mb" } } };

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }
  try {
    const { doc, pdfBase64 } = req.body || {};
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) return res.status(400).json({ error: "No proforma to save." });
    if (pdfBase64 != null && typeof pdfBase64 !== "string") return res.status(400).json({ error: "The PDF is not readable." });
    let pdfBuffer = null;
    if (pdfBase64) {
      const marker = "base64,";
      const i = String(pdfBase64).indexOf(marker);
      pdfBuffer = Buffer.from(i === -1 ? pdfBase64 : String(pdfBase64).slice(i + marker.length), "base64");
    }
    const saved = await saveDoc(doc, pdfBuffer);
    return res.status(200).json({ success: true, doc: saved });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.details || {}) });
    console.error("proforma/save error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
