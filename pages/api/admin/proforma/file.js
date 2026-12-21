// pages/api/admin/proforma/file.js
// Download of an issued proforma's PDF. Cloud: redirects to the stored file. Local: streams it.
import { getPdf } from "../../../../src/lib/proformaStore";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  }
  try {
    const f = await getPdf(String(req.query.id || ""));
    if (!f) return res.status(404).json({ error: "PDF not found." });
    if (f.url) return res.redirect(302, f.url);
    const name = String(f.doc.piNumber || f.doc.id).replace(/[^A-Za-z0-9._-]/g, "_");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="Proforma_${name}.pdf"`);
    return res.status(200).send(f.buffer);
  } catch (err) {
    console.error("proforma/file error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
