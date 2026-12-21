// pages/api/quote-serial.js
// Gives the quotation being made its own running number, or the next revision number of an existing one
// (see src/lib/serialStore.js). Part of the configurator,
// so the staff / kiosk lock covers it like the rest of the app.
import { reserveRevision, reserveSerial } from "../../src/lib/serialStore";

const MAX_PER_MINUTE = 40;
const hits = new Map(); // per instance, per address: stops a script from burning through numbers

function limited(ip) {
  const now = Date.now();
  const h = (hits.get(ip) || []).filter((t) => now - t < 60000);
  h.push(now);
  hits.set(ip, h);
  return h.length > MAX_PER_MINUTE;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).end();
  }
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Too many requests." });
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.body?.action === "revise") {
      const { rev } = await reserveRevision(String(req.body.serial || ""));
      return res.status(200).json({ rev });
    }
    const { serial } = await reserveSerial("quote");
    return res.status(200).json({ serial });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("quote-serial error:", err);
    return res.status(500).json({ error: "Could not get a quotation number." });
  }
}
