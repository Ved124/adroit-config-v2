// pages/api/pipeline.js
// The follow-up pipeline of the saved quotations (staff or admin login; see middleware.js).
//   GET  /api/pipeline                -> { current: {key: state}, meta: {file: {value, discount, flag}} }
//   GET  /api/pipeline?key=Q1003      -> { history: [...] } every change to one lead, with the notes
//   POST /api/pipeline {key, status, followUp, owner, note}   records one change
import { loadHistory, loadSummary, recordEvent } from "../../src/lib/pipelineStore";

export default async function handler(req, res) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") {
      if (req.query.key) return res.status(200).json({ history: await loadHistory(String(req.query.key)) });
      return res.status(200).json(await loadSummary());
    }
    if (req.method === "POST") {
      const ev = await recordEvent({ ...(req.body || {}), by: req.body?.by });
      return res.status(200).json({ success: true, event: ev });
    }
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("pipeline error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
