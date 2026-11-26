// scripts/fix-single-surface-winder-shafts.ts
// One-off migration for the LIVE catalog blob: a single surface winder has one drum, so its
// scope line carries 02 shafts, not 04. Updates the Winder scopeDesc on the mono/ABA models
// listed below (src/data/models.ts carries the same edit for the static fallback). Dual /
// back to back winders (UNOFLEX-36, DUOFLEX-36) are deliberately left at 04.
//
//   npx tsx scripts/fix-single-surface-winder-shafts.ts --dry                                (no token needed)
//   npx tsx -r dotenv/config scripts/fix-single-surface-winder-shafts.ts dotenv_config_path=.env.local   (writes)
//
// After a real run redeploy (or restart the local server) to flush the in-memory catalog cache.
// Safe to delete afterwards; running it twice changes nothing.

import { ALL_MODELS } from "../src/data/models";

const SYNC_TO_STATIC = ["UNOFLEX-36", "DUOFLEX-36"];

const CODES = [
  "UNOFLEX-40-55MM", "UNOFLEX-50-65MM", "UNOFLEX-40", "UNOFLEX-50", "UNOFLEX-72", "UNOFLEX-110",
  "DUOFLEX-32", "DUOFLEX-50",
];

// "04 nos.-" / "4 nos.-" (shaft count before the shaft) and "– 04 Nos." (after it)
const FIXES: Array<[RegExp, string]> = [
  [/\b0?4(\s*nos\.?-)/i, "02$1"],
  [/(–\s*)0?4(\s*Nos\.)/i, "$102$2"],
];

function apply(catalog: any) {
  const next = JSON.parse(JSON.stringify(catalog));
  let changed = 0;
  for (const code of SYNC_TO_STATIC) {
    const model = next.models.find((m: any) => m.code === code);
    const src: any = ALL_MODELS.find((m) => m.code === code);
    const winder = model?.components?.find((c: any) => c.category === "Winder");
    const srcWinder = src?.components?.find((c: any) => c.category === "Winder");
    if (!model || !winder || !srcWinder) { console.log(`! ${code}: missing in catalog or models.ts, skipped`); continue; }
    const same = JSON.stringify(winder.metadata) === JSON.stringify(srcWinder.metadata) && model.winderType === src.winderType;
    if (same) { console.log(`= ${code}: winder already matches models.ts`); continue; }
    console.log(`~ ${code}
    was: ${winder.metadata?.customName} | ${winder.metadata?.scopeDesc}
    now: ${srcWinder.metadata.customName} | ${srcWinder.metadata.scopeDesc}`);
    winder.metadata = JSON.parse(JSON.stringify(srcWinder.metadata));
    model.winderType = src.winderType;
    changed++;
  }
  for (const code of CODES) {
    const model = next.models.find((m: any) => m.code === code);
    if (!model) { console.log(`! ${code}: not in catalog, skipped`); continue; }
    const winder = (model.components || []).find((c: any) => c.category === "Winder");
    const before: string | undefined = winder?.metadata?.scopeDesc;
    if (!before) { console.log(`! ${code}: no Winder scopeDesc, skipped`); continue; }
    if (/dual|back to back/i.test(before)) { console.log(`- ${code}: dual/back-to-back, left alone`); continue; }
    let after = before;
    for (const [re, rep] of FIXES) after = after.replace(re, rep);
    if (after === before) { console.log(`= ${code}: already 02 / nothing to change`); continue; }
    winder.metadata.scopeDesc = after;
    changed++;
    console.log(`~ ${code}\n    was: ${before}\n    now: ${after}`);
  }
  console.log(`${changed} model(s) updated.`);
  return { next, changed };
}

(async () => {
  if (process.argv.includes("--dry")) {
    const live = await (await fetch("https://adroit-config.vercel.app/api/catalog")).json();
    apply(live);
    console.log("DRY RUN — nothing written.");
    return;
  }
  const { mutateCatalog } = await import("../src/lib/catalogStore");
  await mutateCatalog(async (catalog: any) => {
    const { next, changed } = apply(catalog);
    return changed ? next : catalog;
  });
  console.log("Catalog saved.");
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
