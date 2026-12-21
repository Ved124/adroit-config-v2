// src/lib/pipelineStore.js
// Server-side storage of the follow-up pipeline (see src/lib/pipeline.js for the file layout).
// Cloud: Vercel Blob under `pipeline/`. Local (exhibition laptop, no token): files in .pipeline-data/.
import path from "path";
import { makeBackend } from "./storeBackend";
import { httpError } from "./httpError";
import { STATUS_IDS, currentByKey, eventPath, isSafeKey, metaPath, parseEventPath, parseMetaPath } from "./pipeline";

const backend = makeBackend({ prefix: "pipeline/", localRoot: () => process.env.PIPELINE_LOCAL_DIR || path.join(process.cwd(), ".pipeline-data") });

// Blob listings can lag a minute behind a write; what this server instance wrote itself is kept and merged in.
const recentEvents = []; // parsed event paths written by this process
const recentMeta = new Map(); // base -> parsed meta

const clean = (s, max) => String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

// one change to a lead: status, follow-up date, owner and/or a note. -> the stored event
export async function recordEvent(input) {
  const key = String(input?.key || "");
  if (!isSafeKey(key)) throw httpError(400, "Unknown lead.");
  const status = String(input?.status || "");
  if (!STATUS_IDS.includes(status)) throw httpError(400, "Unknown status.");
  const followUp = input?.followUp ? String(input.followUp) : "";
  if (followUp && !/^\d{4}-\d{2}-\d{2}$/.test(followUp)) throw httpError(400, "The follow-up date is not valid.");
  const owner = clean(input?.owner, 30);
  if (owner && !/^[A-Za-z0-9 .'-]+$/.test(owner)) throw httpError(400, "Use letters and numbers only for the owner's name.");
  const body = { key, status, followUp, owner, note: clean(input?.note, 600), by: clean(input?.by, 30) || "staff", at: new Date().toISOString() };

  let ts = Date.now();
  for (let i = 0; i < 20; i++, ts++) {
    const rel = eventPath({ key, ts, status, followUp, owner });
    const r = await backend().putText(rel, JSON.stringify(body), { exclusive: true });
    if (r.created) {
      recentEvents.push(parseEventPath(rel));
      if (recentEvents.length > 300) recentEvents.shift();
      return { ...body, ts };
    }
  }
  throw httpError(503, "Could not save the change - please try again.");
}

// what each saved quotation was worth and whether its discount was within the limit (flag 0 fine / 1 approved / 2 over limit, not approved)
export async function recordMeta({ base, value, discount, flag, currency }) {
  if (!isSafeKey(base)) return null;
  const rel = metaPath({ base, value, discount, flag, currency });
  const r = await backend().putText(rel, "{}", { exclusive: true });
  const parsed = parseMetaPath(rel);
  recentMeta.set(base, parsed);
  return r.created ? parsed : parsed; // already there with the same values: nothing to do
}

// -> { current: { key: {status, followUp, owner, ts, count} }, meta: { base: {value, discount, flag, currency} } }
export async function loadSummary() {
  const [evFiles, metaFiles] = await Promise.all([backend().list("e/"), backend().list("m/")]);
  const events = evFiles.map((f) => parseEventPath(f.path)).filter(Boolean);
  const seen = new Set(events.map((e) => `${e.key}~${e.ts}`));
  for (const e of recentEvents) if (!seen.has(`${e.key}~${e.ts}`)) events.push(e);
  const meta = {};
  for (const f of metaFiles) { const m = parseMetaPath(f.path); if (m && (!meta[m.base] || m.flag > meta[m.base].flag)) meta[m.base] = m; }
  for (const [b, m] of recentMeta) if (!meta[b]) meta[b] = m;
  return { current: currentByKey(events), meta };
}

// every change to one lead, oldest first, with the notes
export async function loadHistory(key) {
  if (!isSafeKey(key)) throw httpError(400, "Unknown lead.");
  const files = (await backend().list(`e/${key}~`)).filter((f) => parseEventPath(f.path));
  const rows = await Promise.all(files.map(async (f) => {
    const p = parseEventPath(f.path);
    let body = {};
    try { body = JSON.parse((await backend().readText(f)) || "{}"); } catch { /* keep the file name's facts */ }
    return { ...p, note: body.note || "", by: body.by || "", at: body.at || "" };
  }));
  const have = new Set(rows.map((r) => r.ts));
  for (const e of recentEvents) if (e.key === key && !have.has(e.ts)) rows.push({ ...e, note: "", by: "", at: new Date(e.ts).toISOString() });
  return rows.sort((a, b) => a.ts - b.ts);
}

// Change part of a lead's state (for example the status) and keep the rest (owner, follow-up date).
// Used for changes the system makes itself, such as "proforma sent" when a proforma is issued.
export async function recordChange(key, patch) {
  if (!isSafeKey(key)) throw httpError(400, "Unknown lead.");
  const files = (await backend().list(`e/${key}~`)).map((f) => parseEventPath(f.path)).filter(Boolean);
  for (const e of recentEvents) if (e.key === key) files.push(e);
  const cur = files.sort((a, b) => b.ts - a.ts)[0] || { status: "new", followUp: "", owner: "" };
  return recordEvent({ key, status: cur.status, followUp: cur.followUp, owner: cur.owner, ...patch });
}
