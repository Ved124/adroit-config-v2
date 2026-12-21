// pages/api/admin/proforma/settings.js
// Proforma settings (company GSTIN, bank details, wordings, PI number format). Behind the admin login
// (middleware gates /api/admin/*) and deliberately NOT part of the public /api/catalog.
import { getSerialInfo, getSettings, saveSettings } from "../../../../src/lib/proformaStore";

export default async function handler(req, res) {
  try {
    if (req.method === "GET") return res.status(200).json({ settings: await getSettings(), serial: await getSerialInfo() });
    if (req.method === "PUT") {
      const settings = await saveSettings(req.body?.settings);
      return res.status(200).json({ success: true, settings, serial: await getSerialInfo() });
    }
    res.setHeader("Allow", ["GET", "PUT"]);
    return res.status(405).end(`Method ${req.method} Not Allowed`);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, ...(err.details || {}) });
    console.error("proforma/settings error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
