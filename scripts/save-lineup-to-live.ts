// scripts/save-lineup-to-live.ts
// Saves the 2026 model line-up into the LIVE catalog blob, so the new models and add-ons can be
// edited in the admin panel. The app does not need this to work: it builds the same line-up from
// whatever catalog it loads (src/data/lineup2026.js). Run it only after that code is deployed,
// because the older deployed code would list old and new models together.
//
//   npx tsx scripts/save-lineup-to-live.ts --dry                                          (no token needed)
//   npx tsx -r dotenv/config scripts/save-lineup-to-live.ts dotenv_config_path=.env.local (writes)
//
// A real run first writes the current catalog to model-update/catalog-backup-<time>.json.
// Redeploy afterwards so every server instance drops its in-memory catalog cache.
import fs from "fs";
import { applyLineup, applyLineupAddons, isLineupModel } from "../src/data/lineup2026";

function apply(catalog: any) {
  const models = applyLineup(catalog.models);
  const addons = applyLineupAddons(catalog.addons);
  const changed = models !== catalog.models || addons !== catalog.addons;
  return { next: changed ? { ...catalog, models, addons } : catalog, changed };
}

function report(before: any, after: any) {
  const added = after.models.filter((m: any) => isLineupModel(m) && !before.models.some((b: any) => isLineupModel(b) && b.code === m.code));
  const retired = after.models.filter((m: any) => m.retired);
  console.log(`models: ${before.models.length} -> ${after.models.length} (${added.length} new, ${retired.length} kept hidden for older quotes)`);
  console.log(`add-ons changed: ${after.addons !== before.addons}`);
}

(async () => {
  if (process.argv.includes("--dry")) {
    const res: any = await (await fetch("https://adroit-config.vercel.app/api/catalog")).json();
    const catalog = res.catalog || res;
    const { next, changed } = apply(catalog);
    report(catalog, next);
    console.log(changed ? "dry run: nothing was written" : "already saved: nothing to do");
    return;
  }
  const { mutateCatalog } = await import("../src/lib/catalogStore");
  await mutateCatalog(async (catalog: any) => {
    const { next, changed } = apply(catalog);
    report(catalog, next);
    if (!changed) return catalog;
    const backup = `model-update/catalog-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    fs.writeFileSync(backup, JSON.stringify(catalog, null, 1));
    console.log("previous catalog saved to", backup);
    return next;
  });
})();
