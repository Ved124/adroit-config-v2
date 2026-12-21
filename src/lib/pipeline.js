// src/lib/pipeline.js
// Follow-up pipeline of the saved quotations: statuses, follow-up dates and how a lead's current state is read from
// its history. Pure functions (no storage, no React) used by the dashboard, the API and the tests.
//
// A lead's state is never edited in place. Every change (status, follow-up date, owner, note) is one small event file,
// and the latest event of a lead is its current state. The file NAME carries everything the dashboard needs
// (lead, time, status, follow-up date, owner), so the dashboard can show the whole pipeline from one folder listing
// without opening any file. The note text is inside the file and only read when you open a lead's history.
//
//   e/<key>~<ms>~<status>~<followUp YYYYMMDD or 0>~<owner>.json
//   m/<lead file>~<value ₹>~<discount in tenths of %>~<flag>~<I|U>.json      (what each saved quotation was worth)

export const PIPELINE_STATUSES = [
  { id: "new", label: "New", bg: "#e0f2fe", fg: "#075985" },
  { id: "negotiating", label: "Negotiating", bg: "#fef3c7", fg: "#92400e" },
  { id: "proforma", label: "Proforma sent", bg: "#ede9fe", fg: "#5b21b6" },
  { id: "advance", label: "Advance received", bg: "#dcfce7", fg: "#166534" },
  { id: "lost", label: "Lost", bg: "#fee2e2", fg: "#991b1b" },
];
export const STATUS_IDS = PIPELINE_STATUSES.map((s) => s.id);
export const statusInfo = (id) => PIPELINE_STATUSES.find((s) => s.id === id) || PIPELINE_STATUSES[0];
// won or lost: no follow-up needed any more
export const isClosed = (id) => id === "advance" || id === "lost";

const NEW_NUMBER = /^(\d{4,8}|[A-Z]{1,2}\d{3,8}|X[0-9A-Z]{7})$/;

// The enquiry a saved quotation belongs to. Quotations made since each got its own number (…_U800_1001_01_Company…)
// share the status of all their revisions (…_01, …_02): the key is the number. Older ones are their own enquiry.
export function enquiryKey(fileBase) {
  const base = String(fileBase || "").replace(/\.(json|pdf)$/i, "");
  const parts = base.split("_");
  if (parts.length > 7 && NEW_NUMBER.test(parts[3]) && /^\d{2}$/.test(parts[4])) return `Q${parts[3]}`;
  return `F${base}`;
}

// -------------------------------------------------------------- file names of events and meta
const SAFE_KEY = /^[A-Za-z0-9_.-]{1,200}$/;
export const isSafeKey = (k) => SAFE_KEY.test(String(k || ""));
const slug = (s) => String(s || "").trim().replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20);
const yyyymmdd = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? String(iso).replace(/-/g, "") : "0");
const isoOf = (d8) => (/^\d{8}$/.test(String(d8)) ? `${d8.slice(0, 4)}-${d8.slice(4, 6)}-${d8.slice(6, 8)}` : "");

export function eventPath({ key, ts, status, followUp, owner }) {
  return `e/${key}~${ts}~${status}~${yyyymmdd(followUp)}~${slug(owner)}.json`;
}
export function parseEventPath(p) {
  const m = /^e\/([A-Za-z0-9_.-]{1,200})~(\d{10,16})~([a-z]+)~(\d{1,8})~([A-Za-z0-9-]*)\.json$/.exec(String(p || ""));
  if (!m || !STATUS_IDS.includes(m[3])) return null;
  return { key: m[1], ts: Number(m[2]), status: m[3], followUp: isoOf(m[4]), owner: m[5].replace(/-/g, " ") };
}

export function metaPath({ base, value, discount, flag, currency }) {
  const v = Math.max(0, Math.round(Number(value) || 0));
  const d = Math.max(0, Math.round((Number(discount) || 0) * 10));
  return `m/${base}~${v}~${d}~${[0, 1, 2].includes(flag) ? flag : 0}~${currency === "USD" ? "U" : "I"}.json`;
}
export function parseMetaPath(p) {
  const m = /^m\/([A-Za-z0-9_.-]{1,200})~(\d{1,14})~(\d{1,4})~([012])~([IU])\.json$/.exec(String(p || ""));
  if (!m) return null;
  return { base: m[1], value: Number(m[2]), discount: Number(m[3]) / 10, flag: Number(m[4]), currency: m[5] === "U" ? "USD" : "INR" };
}

// -------------------------------------------------------------- reading the current state
// events: parsed event paths (any order). -> { [key]: { status, followUp, owner, ts, count } }
export function currentByKey(events) {
  const out = {};
  for (const e of events) {
    if (!e) continue;
    const cur = out[e.key];
    if (!cur || e.ts > cur.ts) out[e.key] = { status: e.status, followUp: e.followUp, owner: e.owner, ts: e.ts, count: (cur?.count || 0) + 1 };
    else cur.count += 1;
  }
  return out;
}

// "overdue" | "today" | "soon" (within 3 days) | "later" | "none"
export function followUpState(followUp, status, todayIso) {
  if (isClosed(status) || !followUp) return "none";
  if (followUp < todayIso) return "overdue";
  if (followUp === todayIso) return "today";
  const diff = (Date.parse(followUp) - Date.parse(todayIso)) / 864e5;
  return diff <= 3 ? "soon" : "later";
}

// ₹ 88,51,000 -> "₹ 88.5 L", 1,25,00,000 -> "₹ 1.25 Cr"
export function shortMoney(n, currency = "INR") {
  const v = Number(n) || 0;
  if (currency === "USD") return v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : `$${Math.round(v / 1000)}K`;
  if (v >= 1e7) return `₹ ${(v / 1e7).toFixed(2).replace(/\.?0+$/, "")} Cr`;
  if (v >= 1e5) return `₹ ${(v / 1e5).toFixed(1).replace(/\.0$/, "")} L`;
  return v ? `₹ ${v.toLocaleString("en-IN")}` : "-";
}
