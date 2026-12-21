// pages/api/admin/lineup.js
// Saves the 2026 model line-up into the live catalogue, so the new models and their add-on prices can be edited in the
// admin panel (the app builds the same line-up by itself either way). Admin login only (middleware gates /api/admin/*).
//   GET  -> { saved, models, newModels, retired }   how the live catalogue stands
//   POST -> saves it. The previous catalogue is copied to catalog/history/<time>.json first (catalogStore does this on
//           every save), and saving again changes nothing.
import { getCatalog, mutateCatalog } from "../../../src/lib/catalogStore";
import { applyLineup, applyLineupAddons, isLineupModel } from "../../../src/data/lineup2026";

function plan(catalog) {
  const models = applyLineup(catalog.models);
  const addons = applyLineupAddons(catalog.addons);
  return { models, addons, changed: models !== catalog.models || addons !== catalog.addons };
}

function summary(catalog) {
  return {
    models: catalog.models.length,
    newModels: catalog.models.filter((m) => isLineupModel(m)).length,
    retired: catalog.models.filter((m) => m.retired).length,
  };
}

export default async function handler(req, res) {
  try {
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") {
      const catalog = await getCatalog();
      return res.status(200).json({ saved: !plan(catalog).changed, source: catalog.source, ...summary(catalog) });
    }
    if (req.method === "POST") {
      if (!process.env.BLOB_READ_WRITE_TOKEN) return res.status(400).json({ error: "This server has no cloud storage, so it cannot save the live catalogue." });
      let result = null;
      await mutateCatalog(async (catalog) => {
        if (catalog.source && catalog.source !== "blob") {
          const err = new Error("The live catalogue could not be read just now, so nothing was changed. Try again in a minute.");
          err.status = 503;
          throw err;
        }
        const before = summary(catalog);
        const p = plan(catalog);
        result = { alreadySaved: !p.changed, before };
        if (!p.changed) return catalog;
        const next = { ...catalog, models: p.models, addons: p.addons };
        result.after = summary(next);
        return next;
      });
      return res.status(200).json({ success: true, ...result });
    }
    res.setHeader("Allow", ["GET", "POST"]);
    return res.status(405).end();
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error("pages/api/admin/lineup.js error:", err);
    return res.status(500).json({ error: err.message || "Internal error" });
  }
}
