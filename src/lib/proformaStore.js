// src/lib/proformaStore.js
// Server-side storage for the proforma invoice maker. Only used by the login-protected /api/admin/proforma/* routes.
//
// Where it keeps things:
//  - cloud (BLOB_READ_WRITE_TOKEN set): Vercel Blob, under the `proforma/` prefix, completely separate from the
//    leads (`data/`, `downloads/`) and the catalog (`catalog/`).
//  - local (no token, e.g. `npm run dev` without cloud): files in `.proforma-data/` (git-ignored).
// Both sit behind the same tiny backend interface, so the numbering / saving rules below are identical and the
// local one is what the tests exercise.
//
// Layout (logical paths):
//   settings.json                          company, bank, presets, PI number format
//   reserve/<financial year>/<serial>.json  one tiny file per PI number ever handed out. Created "exclusively":
//                                           if it already exists the number is taken, so two people can never
//                                           get the same PI number.
//   data/<id>__<timestamp>.json            every saved version of a proforma (newest wins; older ones stay as history)
//   pdf/<id>.pdf                           the issued PDF
import { mergeSettings, sanitizeSettings, sellerSnapshot } from "./proforma/settings";
import { computeInvoice, decideTaxMode, financialYear, formatPiNumber, pad, toISODate, validateProforma, MAX_ITEMS } from "./proforma/gst";
import { httpError } from "./httpError";
import { isCloud, makeBackend } from "./storeBackend";
import { enquiryKey } from "./pipeline";
import { recordChange } from "./pipelineStore";
import path from "path";

// Cloud: Vercel Blob under `proforma/`. Local: files in .proforma-data/ (override with PROFORMA_LOCAL_DIR).
const backend = makeBackend({ prefix: "proforma/", localRoot: () => process.env.PROFORMA_LOCAL_DIR || path.join(process.cwd(), ".proforma-data") });


// Blob listings lag behind writes by up to a minute, so what this process wrote is remembered and merged in
// (the same trick the catalog store uses). Other instances catch up on their own.
const recentDocs = new Map(); // id -> doc
let cachedSettingsUrl = null;

// ------------------------------------------------------------------ settings
// Several copies of the server run at once on the live site and each only knows what it saved itself, so the
// settings are read from storage every time. (Remembering them for good meant that a copy which had looked before
// the details were entered went on saying "GSTIN and bank account are missing".) The newest copy seen is kept:
// storage can lag a save by up to a minute, and a read that fails must not blank the details.
let lastSettings = null;

export async function getSettings() {
  const be = backend();
  try {
    let entry = { path: "settings.json" };
    if (isCloud()) entry = cachedSettingsUrl ? { url: cachedSettingsUrl } : (await be.list("settings.json"))[0] || null;
    const text = entry ? await be.readText(entry) : null;
    if (text) {
      const saved = JSON.parse(text);
      if (entry.url) cachedSettingsUrl = entry.url;
      if (!lastSettings || String(saved.savedAt || "") >= String(lastSettings.savedAt || "")) lastSettings = saved;
    }
  } catch (e) {
    console.error("proformaStore.getSettings: could not read -", e.message);
  }
  return mergeSettings(lastSettings);
}

export async function saveSettings(input) {
  const { settings, errors } = sanitizeSettings(input);
  if (errors.length) throw httpError(400, errors.join(" "));
  // "Next serial" is a floor for the current financial year only; numbering restarts every April.
  settings.nextSerialFy = financialYear(toISODate());
  settings.savedAt = new Date().toISOString();
  const r = await backend().putText("settings.json", JSON.stringify(settings, null, 2), {});
  if (r.url) cachedSettingsUrl = r.url;
  lastSettings = settings;
  return mergeSettings(settings);
}

// ------------------------------------------------------------------ PI numbers
async function reservedSerials(fy) {
  return (await backend().list(`reserve/${fy}/`)).map((e) => parseInt((e.path.match(/(\d+)\.json$/) || [])[1], 10)).filter(Number.isFinite);
}

// Which serial is next for the financial year of `date` (shown on the settings page)
export async function getSerialInfo({ date } = {}) {
  const settings = await getSettings();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? date : toISODate();
  const fy = financialYear(iso);
  const floor = settings.nextSerialFy === fy ? Number(settings.nextSerial) || 1 : 1;
  const taken = await reservedSerials(fy);
  return { fy, next: Math.max(Math.max(0, ...taken) + 1, floor), issuedThisYear: taken.length };
}

// Hands out the next PI number. The reservation file for a serial is created exclusively, so a number can only
// ever be given out once even if two people press "Issue" at the same moment.
export async function reserveNumber({ date } = {}) {
  const settings = await getSettings();
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) ? date : toISODate();
  const { fy, next } = await getSerialInfo({ date: iso });
  const be = backend();
  let serial = next;
  for (let attempt = 0; attempt < 60; attempt++, serial++) {
    const r = await be.putText(`reserve/${fy}/${pad(serial, 4)}.json`, JSON.stringify({ serial, fy, reservedAt: new Date().toISOString() }), { exclusive: true });
    if (r.created) {
      return { serial, fy, piNumber: formatPiNumber({ pattern: settings.piPattern, date: iso, serial, serialDigits: settings.serialDigits }) };
    }
  }
  throw httpError(503, "Could not reserve a PI number - please try again.");
}

// ------------------------------------------------------------------ documents
const newId = () => `pi-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const ID_RE = /^pi-[a-z0-9]+$/;

function summaryOf(doc) {
  return {
    id: doc.id,
    status: doc.status,
    piNumber: doc.piNumber || "",
    piDate: doc.piDate || "",
    buyerName: doc.buyer?.billing?.name || "",
    buyerState: doc.buyer?.billing?.state || "",
    total: doc.totals?.total ?? 0,
    quoteRef: doc.quote?.ref || "",
    updatedAt: doc.updatedAt || "",
    issuedAt: doc.issuedAt || "",
    hasPdf: !!doc.pdfUrl || !!doc.pdfPath,
  };
}

async function latestEntries() {
  const entries = await backend().list("data/");
  const newest = new Map();
  for (const e of entries) {
    const m = /^data\/(pi-[a-z0-9]+)__(\d+)/.exec(e.path);
    if (!m) continue;
    const ts = Number(m[2]);
    if (!newest.has(m[1]) || ts > newest.get(m[1]).ts) newest.set(m[1], { ts, entry: e });
  }
  return newest;
}

async function readDoc(entry) {
  const text = await backend().readText(entry);
  return text ? JSON.parse(text) : null;
}

export async function listDocs() {
  const out = new Map();
  try {
    const newest = await latestEntries();
    const docs = await Promise.all([...newest.values()].slice(0, 400).map(({ entry }) => readDoc(entry).catch(() => null)));
    docs.filter(Boolean).forEach((d) => out.set(d.id, d));
  } catch (e) {
    console.error("proformaStore.listDocs:", e.message);
  }
  for (const [id, d] of recentDocs) if (!out.has(id) || String(d.updatedAt) >= String(out.get(id).updatedAt)) out.set(id, d);
  return [...out.values()].map(summaryOf).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

export async function getDoc(id) {
  if (!ID_RE.test(String(id || ""))) return null;
  if (recentDocs.has(id)) return recentDocs.get(id);
  const entries = await backend().list(`data/${id}__`);
  let best = null;
  for (const e of entries) {
    const ts = Number((/__(\d+)/.exec(e.path) || [])[1]);
    if (!best || ts > best.ts) best = { ts, entry: e };
  }
  return best ? readDoc(best.entry) : null;
}

// Rebuilds everything the server must not take on trust from the browser: seller block, tax mode, totals, words.
function finalise(doc, settings) {
  const seller = sellerSnapshot(settings);
  const supply = doc.exportLut ? "" : doc.placeOfSupplyStateCode || "";
  const taxMode = decideTaxMode({ sellerStateCode: seller.stateCode, supplyStateCode: supply, exportLut: !!doc.exportLut }) || "inter";
  const lines = (doc.lines || []).slice(0, MAX_ITEMS).map((l) => ({
    description: String(l.description || "").slice(0, 1200),
    hsn: String(l.hsn || "").trim(),
    qty: Number(l.qty) || 0,
    uom: String(l.uom || "SET").toUpperCase().slice(0, 12),
    rate: Number(l.rate) || 0,
    taxRate: Number(l.taxRate),
  }));
  const calc = computeInvoice(lines, taxMode);
  return { ...doc, seller, lines, totals: { taxMode, taxable: calc.taxable, cgst: calc.cgst, sgst: calc.sgst, igst: calc.igst, tax: calc.tax, roundOff: calc.roundOff, total: calc.total, words: calc.words, qty: calc.qty } };
}

// doc: the proforma from the editor. pdfBuffer: the rendered PDF (required when issuing).
export async function saveDoc(input, pdfBuffer) {
  if (!input || typeof input !== "object") throw httpError(400, "No proforma to save.");
  const settings = await getSettings();
  const now = new Date().toISOString();
  const id = input.id && ID_RE.test(input.id) ? input.id : newId();
  const existing = input.id ? await getDoc(id) : null;

  if (input.status === "cancelled" && !existing) throw httpError(404, "That proforma was not found.");
  // Issued proformas are locked: the only change allowed is cancelling them.
  if (existing && existing.status === "cancelled") throw httpError(409, "This proforma is cancelled and cannot be changed.");
  if (existing && existing.status === "issued") {
    if (input.status !== "cancelled") throw httpError(409, "An issued proforma cannot be edited. Cancel it and duplicate it as a new draft instead.");
    const cancelled = { ...existing, status: "cancelled", cancelledAt: now, cancelReason: String(input.cancelReason || "").slice(0, 300), updatedAt: now };
    await writeDoc(cancelled);
    return cancelled;
  }

  let doc = finalise({ ...input, id }, settings);
  for (const k of ["pdfUrl", "pdfPath", "issuedAt", "cancelledAt", "cancelReason"]) delete doc[k]; // set by the server only
  doc.schema = "adroit_proforma_v1";
  doc.createdAt = existing?.createdAt || input.createdAt || now;
  doc.updatedAt = now;
  doc.status = input.status === "issued" ? "issued" : "draft";

  if (doc.status === "issued") {
    const check = validateProforma(doc, settings);
    if (check.errors.length) throw httpError(400, check.errors.join(" "), { errors: check.errors });
    if (!doc.piNumber) throw httpError(400, "Reserve a PI number before issuing.");
    if (!pdfBuffer || !pdfBuffer.length) throw httpError(400, "The PDF is missing.");
    const pdf = await backend().putBuffer(`pdf/${id}.pdf`, pdfBuffer, { random: true });
    doc.pdfUrl = pdf.url || "";
    doc.pdfPath = pdf.path;
    doc.issuedAt = now;
  }
  await writeDoc(doc);
  if (doc.status === "issued") await markLeadProformaSent(doc);
  return doc;
}

// The lead this proforma was made from moves to "Proforma sent" in the follow-up pipeline.
async function markLeadProformaSent(doc) {
  try {
    const url = String(doc.quote?.leadUrl || "");
    if (!url) return;
    const base = decodeURIComponent(url.split("?")[0].split("/").pop() || "").replace(/\.json$/i, "");
    if (!base) return;
    await recordChange(enquiryKey(base), { status: "proforma", note: `Proforma ${doc.piNumber} issued`, by: "system" });
  } catch (e) {
    console.error("proformaStore: could not update the pipeline:", e.message);
  }
}

async function writeDoc(doc) {
  const r = await backend().putText(`data/${doc.id}__${Date.now()}.json`, JSON.stringify(doc, null, 2), { random: true });
  recentDocs.set(doc.id, doc);
  return r;
}

// For the file route: the issued PDF as bytes (local) or its public URL (cloud)
export async function getPdf(id) {
  const doc = await getDoc(id);
  if (!doc || !(doc.pdfPath || doc.pdfUrl)) return null;
  if (doc.pdfUrl) return { url: doc.pdfUrl, doc };
  const buffer = await backend().readBuffer({ path: doc.pdfPath });
  return buffer ? { buffer, doc } : null;
}

