// src/data/lineup2026.js
//
// The 2026 model line-up (new names, mm sizes, kW screw motors).
//
// Today's models are NOT rewritten: they stay in the catalog, flagged `retired`, in their
// original positions, so a quote issued before the change reopens exactly as it was. Every
// behaviour change in the app is gated on `rollerWidthMm`, which only new records carry.
import DATA from "./lineup2026.data.json";

export const isLineupModel = (m) => !!(m && m.rollerWidthMm);
export const isSelectableModel = (m) => !!m && !m.retired;

// Mono/ABA widths used to be typed in inches (20–110); the new line-up is in mm (500–2870).
export const isInchWidth = (n) => n > 0 && n < 200;

// Roller width minus lay-flat.
export function layflatGap(rollerMm, isMonoOrAba) {
  if (isMonoOrAba && rollerMm <= 1000) return 50;
  if (rollerMm === 1450) return 100;
  if (rollerMm === 1625) return 125;
  return 120;
}

// Series letter in the quote ref. 3-layer refs carried no letter before the new line-up.
export function refLetter(model, machineType) {
  if (machineType === "mono") return "U";
  if (machineType === "aba") return "D";
  if (!isLineupModel(model)) return "";
  return model.code.startsWith("ECO") ? "E" : "I";
}

// Screw motor kW of the extruder with this screw size, or null when the record has no kW.
export function extruderKw(model, screwSize) {
  if (!model || model.motorUnit !== "kW") return null;
  const screws = String(model.screwDiameter || "").split("/").map((s) => parseInt(s, 10));
  const at = screws.indexOf(parseInt(screwSize, 10));
  return at >= 0 ? Number(String(model.extruderMotorRating || "").split("/")[at]) || null : null;
}

// "UNOFLEX-1000-α" + "45" -> "Unoflex_1000_α_45mm"
export function lineupModelLine(model, screwStr) {
  const [series, ...rest] = model.code.split("-");
  const screws = screwStr || String(model.screwDiameter || "").replace(/\s*mm/i, "").replace(/\//g, "*");
  return [series[0] + series.slice(1).toLowerCase(), ...rest, `${screws}mm`].join("_");
}

// Mono/ABA add-on price rows are still keyed by inch (U32", D50"); show them in mm.
const INCH_ROW_MM = { 20: 500, 24: 600, 26: 650, 32: 800, 36: 900, 40: 1000, 50: 1370, 60: 1500, 72: 1870, 110: 2620 };
export function priceRowLabel(key, model) {
  if (!isLineupModel(model)) return null;
  const match = /^([UD])(\d+)"?$/.exec(String(key));
  if (!match) return null;
  if (String(key).replace(/"$/, "") === model.priceSizeKey) return `${model.rollerWidthMm} mm`;
  // The list holds mono (U) and ABA (D) rows side by side; say which when it is not this machine's own kind.
  const sameKind = (model.machineType === "mono" && match[1] === "U") || (model.machineType === "aba" && match[1] === "D");
  return `${INCH_ROW_MM[match[2]] || match[2]} mm${sameKind ? "" : match[1] === "U" ? " (mono)" : " (ABA)"}`;
}

// ---------------------------------------------------------------------------------------

const clone = (value) => JSON.parse(JSON.stringify(value));
const firstNumber = (text) => (String(text || "").match(/\d+/) || [])[0];

// Applies `fn` to every string inside a metadata object.
function mapStrings(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  }
  return value;
}

// One preset entry per screw size, outer pair first (as the existing presets do).
function buildExtruders(templates, spec) {
  const sizes = [...new Set(spec.screws)];
  return sizes.map((size, i) => {
    const template = templates.find((t) => String(t.metadata?.size) === String(size)) || templates[i] || templates[0];
    const kw = spec.motorsKw[spec.screws.indexOf(size)];
    const metadata = clone(template.metadata || {});
    metadata.size = String(size);
    if (metadata.customName) metadata.customName = `Extruder ${size} mm`;
    const drive = metadata.techDesc?.["Main Drive"];
    metadata.techDesc = {
      ...(metadata.techDesc || {}),
      "Main Drive": drive && /\d+(\.\d+)?\s*HP/i.test(drive)
        ? drive.replace(/\d+(\.\d+)?\s*HP/i, `${kw} kW`)
        : `${kw} kW AC motor (ABB) with frequency variable drive.`,
    };
    if (metadata.scopeDesc) {
      metadata.scopeDesc = metadata.scopeDesc
        .replace(/of \d+(\/\d+)* mm screw diameter/i, `of ${spec.screws.join("/")} mm screw diameter`)
        .replace(/L\/D ratio of [\d:\/]+/i, `L/D ratio of ${spec.fields.screwLdRatio}`)
        .replace(/\d+(\.\d+)?(\/\d+(\.\d+)?)* HP AC Motor/i, `${spec.motorsKw.join("/")} kW AC Motor`)
        .replace(/for \d+(\/\d+)* mm Extruder/i, `for ${spec.screws.join("/")} mm Extruder`);
    }
    return { ...template, qty: spec.screws.filter((s) => s === size).length, metadata };
  });
}

const WIDTH_CATEGORIES = ["Winder", "Main Nip", "Haul-Off", "Tower / Platform", "Bubble Cage"];

function buildComponents(source, spec) {
  const components = clone(source.components || []);
  const extruders = buildExtruders(components.filter((c) => c.category === "Extruder"), spec);
  const oldDie = firstNumber(source.dieSizeHmLd);

  const out = [];
  let extrudersAdded = false;
  for (const comp of components) {
    if (comp.category === "Extruder") {
      if (!extrudersAdded) out.push(...extruders);
      extrudersAdded = true;
      continue;
    }
    let metadata = comp.metadata ? clone(comp.metadata) : undefined;
    if (metadata && (comp.category === "Die Head" || comp.category === "Air Ring") && oldDie) {
      const re = new RegExp(`\\b${oldDie}\\b(?=\\s*mm)`, "gi");
      metadata = mapStrings(metadata, (s) => s.replace(re, String(spec.die)));
      if (metadata.size) metadata.size = String(spec.die);
    }
    // Widths come from the catalogue Excel now, so drop the ones typed into the source
    // preset (the app sizes them from the record) and correct the winder wording.
    if (metadata && WIDTH_CATEGORIES.includes(comp.category)) {
      delete metadata.size;
      if (/\d+\s*mm/i.test(metadata.customName || "")) delete metadata.customName;
      if (metadata.techDesc) {
        for (const [key, value] of Object.entries(metadata.techDesc)) {
          if (/diameter/i.test(key) || !/\b\d{3,4}\s*mm\b/i.test(String(value))) continue;
          // These rows are printed on the spec pages, so keep them with the new roller width.
          if (/hauloff size|cage size|nip roller width|idler rollers?/i.test(key)) {
            metadata.techDesc[key] = String(value).replace(/\b\d{3,4}(?=\s*mm\b)/, String(spec.rollerWidthMm));
          } else {
            delete metadata.techDesc[key]; // sized by the app from the lay-flat (web width, bubble width range)
          }
        }
      }
      if (metadata.scopeDesc) {
        metadata.scopeDesc = metadata.scopeDesc.replace(/\b\d{3,4}(?=\s*mm (film|web) width)/gi, String(spec.layflatWidthMm));
      }
    }
    out.push(metadata ? { ...comp, metadata } : comp);
  }

  // Requested for the two new IBC sizes: list the main nip & collapsing frame.
  if ((spec.code === "INNOFLEX-ⓘ-2620" || spec.code === "INNOFLEX-ⓘ-2870") && !out.some((c) => c.category === "Main Nip")) {
    out.push({ category: "Main Nip", id: "main-nip-cf-dynamic", qty: 1 });
  }
  return out;
}

function buildModel(source, spec) {
  const model = {
    ...clone(source),
    ...spec.fields,
    code: spec.code,
    label: spec.code,
    machineType: spec.machineType,
    rollerWidthMm: spec.rollerWidthMm,
    layflatWidthMm: spec.layflatWidthMm,
    motorUnit: "kW",
    basedOn: spec.from || spec.ref,
    basePrice: spec.basePrice ?? source.basePrice,
    components: buildComponents(source, spec),
  };
  delete model.retired;
  if (spec.isIbc) model.isIbc = true;
  if (spec.priceSizeKey) model.priceSizeKey = spec.priceSizeKey;
  if (spec.addonPrices) model.addonPrices = { ...spec.addonPrices };
  return model;
}

// ---- add-ons that changed with the new line-up ------------------------------------------

// 3 / 5 layer mono-ABA air shafts keep the old "Air Shaft Upgrade" add-on; 3-layer gets
// this one: priced per shaft, 3 or 6 inch, by winder (roller) width, quantity 1-6.
export const AIR_SHAFT_3LAYER_ID = "addon-air-shaft-3layer";
export const AIR_SHAFT_QTY_CHOICES = [1, 2, 3, 4, 5, 6];
export const AIR_SHAFT_DEFAULT_QTY = 4;
export const AIR_SHAFT_3LAYER_PRICES = {
  "3 inch": { "1120": 30000, "1370": 34450, "1450": 36500, "1625": 40300, "1870": 49400, "1970": 51300, "2120": 55250, "2370": 59540, "2620": 67000, "2870": 73970 },
  "6 inch": { "1120": 58500, "1370": 62400, "1450": 64700, "1625": 68300, "1870": 83890, "1970": 86320, "2120": 94875, "2370": 97800, "2620": 115225, "2870": 127000 },
};
// Roller widths that have no row of their own in the price list.
const AIR_SHAFT_ROW_FOR = { 2130: "2120", 2260: "2370", 2380: "2370", 2640: "2620" };

export function airShaftDefaultRow(rollerMm) {
  const rows = Object.keys(AIR_SHAFT_3LAYER_PRICES["3 inch"]);
  if (AIR_SHAFT_ROW_FOR[rollerMm]) return AIR_SHAFT_ROW_FOR[rollerMm];
  return rows.find((row) => Number(row) >= rollerMm) || rows[rows.length - 1];
}

const AIR_SHAFT_3LAYER_ADDON = {
  id: AIR_SHAFT_3LAYER_ID,
  name: "Air Shaft",
  category: "Winder Addons",
  machineTypes: ["3layer"],
  image: "/images/Acessories/aluminium_rollers.jpeg",
  cardDesc: "Air shaft, priced per shaft. Choose 3 inch or 6 inch, the winder size and the quantity.",
  price: 0,
  isDynamic: true,
  pricingType: "airshaft",
  techDesc: {
    "Air Shaft": "Provided for quick and easy roll changes.",
    "Benefit": "Ensures consistent tension and provides a better grip on the core.",
    "Material": "High-strength alloy or aluminum construction.",
  },
};

export const HYDRO_WEBGUIDE_PRICE = 125000;

// Idempotent, like applyLineup: once the catalog carries the new add-on (saved by the
// migration, possibly edited in admin afterwards) it is left alone.
export function applyLineupAddons(addons) {
  if (!addons) return addons;
  const winders = addons["Winder Addons"] || [];
  if (winders.some((a) => a.id === AIR_SHAFT_3LAYER_ID)) return addons;
  return {
    ...addons,
    "Winder Addons": [
      ...winders.map((a) => (a.id === "addon-air-shaft-dynamic" ? { ...a, machineTypes: ["mono", "aba", "5layer"] } : a)),
      AIR_SHAFT_3LAYER_ADDON,
    ],
    "Web Guide": (addons["Web Guide"] || []).map((a) =>
      a.id === "webguide-hydro-pneumatic-dynamic"
        ? { ...a, name: "Hydro Pneumatic Webguide (1000 mm)", price: HYDRO_WEBGUIDE_PRICE, isDynamic: false }
        : a
    ),
  };
}

// ---- models ------------------------------------------------------------------------------

// Idempotent: a catalog that already holds new records is returned untouched.
export function applyLineup(models) {
  if (!Array.isArray(models) || !models.length || models.some(isLineupModel)) return models;
  const byCode = new Map(models.map((m) => [m.code, m]));
  const added = DATA.models
    .filter((spec) => byCode.has(spec.from || spec.ref))
    .map((spec) => buildModel(byCode.get(spec.from || spec.ref), spec));
  if (!added.length) return models;
  const retired = new Set(DATA.retired);
  const taken = new Set(added.map((m) => m.code));
  // A new name can equal an old one (INNOFLEX-1970). The old record gets a distinct code but
  // keeps its label, which is what saved quotes are matched on (together with list position).
  const kept = models.map((m) => {
    if (!retired.has(m.code)) return m;
    return { ...m, retired: true, label: taken.has(m.code) ? m.code : m.label, code: taken.has(m.code) ? `${m.code} (old)` : m.code };
  });
  return [...kept, ...added];
}
