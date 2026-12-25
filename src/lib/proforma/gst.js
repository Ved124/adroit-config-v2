// src/lib/proforma/gst.js
//
// Pure logic for the proforma invoice maker (no React, no storage): GST states, GSTIN checks,
// the CGST+SGST / IGST decision, invoice totals with round-off, the amount in words
// (Indian "Lac / Crore" wording, as on the existing proforma), the PI number and date helpers.
// Kept dependency-free so the same code runs in the browser, in API routes and in tests.

// GST state / UT codes (first two digits of a GSTIN).
export const GST_STATES = [
  { code: "01", name: "JAMMU & KASHMIR" },
  { code: "02", name: "HIMACHAL PRADESH" },
  { code: "03", name: "PUNJAB" },
  { code: "04", name: "CHANDIGARH" },
  { code: "05", name: "UTTARAKHAND" },
  { code: "06", name: "HARYANA" },
  { code: "07", name: "DELHI" },
  { code: "08", name: "RAJASTHAN" },
  { code: "09", name: "UTTAR PRADESH" },
  { code: "10", name: "BIHAR" },
  { code: "11", name: "SIKKIM" },
  { code: "12", name: "ARUNACHAL PRADESH" },
  { code: "13", name: "NAGALAND" },
  { code: "14", name: "MANIPUR" },
  { code: "15", name: "MIZORAM" },
  { code: "16", name: "TRIPURA" },
  { code: "17", name: "MEGHALAYA" },
  { code: "18", name: "ASSAM" },
  { code: "19", name: "WEST BENGAL" },
  { code: "20", name: "JHARKHAND" },
  { code: "21", name: "ODISHA" },
  { code: "22", name: "CHHATTISGARH" },
  { code: "23", name: "MADHYA PRADESH" },
  { code: "24", name: "GUJARAT" },
  { code: "26", name: "DADRA & NAGAR HAVELI AND DAMAN & DIU" },
  { code: "27", name: "MAHARASHTRA" },
  { code: "29", name: "KARNATAKA" },
  { code: "30", name: "GOA" },
  { code: "31", name: "LAKSHADWEEP" },
  { code: "32", name: "KERALA" },
  { code: "33", name: "TAMIL NADU" },
  { code: "34", name: "PUDUCHERRY" },
  { code: "35", name: "ANDAMAN & NICOBAR ISLANDS" },
  { code: "36", name: "TELANGANA" },
  { code: "37", name: "ANDHRA PRADESH" },
  { code: "38", name: "LADAKH" },
  { code: "97", name: "OTHER TERRITORY" },
];

export function stateByCode(code) {
  const c = String(code || "").padStart(2, "0");
  // old codes that still appear on older GSTINs
  const legacy = { "25": "26", "28": "37" };
  return GST_STATES.find((s) => s.code === (legacy[c] || c)) || null;
}

// "Andhra Pradesh", "ANDHRA PRADESH ", "Uttarpradesh" (no space), "Orissa" ... -> state, or null.
// Also finds a state named inside longer text ("Ahmedabad, Gujarat 380001") as a whole word.
const strip = (x) => String(x || "").toUpperCase().replace(/&/g, "AND").replace(/[^A-Z]/g, "");
const STATE_ALIASES = {
  ORISSA: "21", UTTARANCHAL: "05", PONDICHERRY: "34", DAMANANDDIU: "26", DADRAANDNAGARHAVELI: "26", NEWDELHI: "07", DELHINCR: "07",
  ANISLANDS: "35", ANDAMANANDNICOBAR: "35", ANDHRA: "37", TELENGANA: "36", CHATTISGARH: "22", MAHARASTRA: "27", TAMILNAD: "33",
};
export function stateByName(name) {
  const k = strip(name);
  if (!k) return null;
  const exact = GST_STATES.find((s) => strip(s.name) === k);
  if (exact) return exact;
  if (STATE_ALIASES[k]) return stateByCode(STATE_ALIASES[k]);
  // a state name as a whole word inside longer text
  const text = ` ${String(name).toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z]+/g, " ")} `;
  const found = GST_STATES.find((s) => text.includes(` ${s.name.replace(/&/g, "AND").replace(/[^A-Z]+/g, " ").trim()} `));
  return found || null;
}

// ---------------------------------------------------------------- GSTIN
const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(first14[i]);
    if (v < 0) return null;
    const prod = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

// -> { valid, formatOk, checksumOk, stateCode, state, message }
export function checkGstin(raw) {
  const g = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (!g) return { valid: false, empty: true, message: "" };
  if (g.length !== 15) return { valid: false, formatOk: false, message: "A GSTIN has 15 characters." };
  if (!GSTIN_FORMAT.test(g)) return { valid: false, formatOk: false, message: "This is not in the GSTIN format (e.g. 24ABCDE1234F1Z5)." };
  const state = stateByCode(g.slice(0, 2));
  if (!state) return { valid: false, formatOk: false, message: `State code ${g.slice(0, 2)} does not exist.` };
  const checksumOk = gstinCheckChar(g.slice(0, 14)) === g[14];
  return {
    valid: true,
    formatOk: true,
    checksumOk,
    stateCode: state.code,
    state: state.name,
    gstin: g,
    message: checksumOk ? "" : "The last character does not match - please re-check the GSTIN.",
  };
}

// ---------------------------------------------------------------- tax
export const round2 = (x) => Math.round((Number(x) + Number.EPSILON) * 100) / 100;

// Goods: tax follows the place of supply (delivery state). Same state as the seller -> CGST + SGST, otherwise IGST.
// exportLut: export under LUT, no GST charged.
export function decideTaxMode({ sellerStateCode, supplyStateCode, exportLut = false } = {}) {
  if (exportLut) return "exempt";
  if (!sellerStateCode || !supplyStateCode) return null;
  return String(sellerStateCode) === String(supplyStateCode) ? "intra" : "inter";
}

// lines: [{ qty, rate, taxRate }]  taxRate is the full GST rate in % (e.g. 18)
export function computeInvoice(lines = [], taxMode = "inter") {
  const rows = lines.map((l) => {
    const qty = Number(l.qty) || 0;
    const rate = Number(l.rate) || 0;
    const taxRate = taxMode === "exempt" ? 0 : Number(l.taxRate) || 0;
    const taxable = round2(qty * rate);
    let cgstRate = 0, sgstRate = 0, igstRate = 0, cgst = 0, sgst = 0, igst = 0;
    if (taxMode === "intra") {
      cgstRate = sgstRate = taxRate / 2;
      cgst = round2((taxable * cgstRate) / 100);
      sgst = round2((taxable * sgstRate) / 100);
    } else if (taxMode === "inter") {
      igstRate = taxRate;
      igst = round2((taxable * igstRate) / 100);
    }
    return { qty, rate, taxRate, taxable, cgstRate, cgst, sgstRate, sgst, igstRate, igst, tax: round2(cgst + sgst + igst) };
  });
  const sum = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
  const taxable = sum("taxable"), cgst = sum("cgst"), sgst = sum("sgst"), igst = sum("igst");
  const tax = round2(cgst + sgst + igst);
  const grand = round2(taxable + tax);
  const total = Math.round(grand);
  const roundOff = round2(total - grand);
  return { rows, taxMode, qty: rows.reduce((a, r) => a + r.qty, 0), taxable, cgst, sgst, igst, tax, grand, roundOff, total, words: amountInWordsIN(total) };
}


// The totals of a proforma document, worked out exactly as the server does (see src/lib/proformaStore.js)
export function calcForDoc(doc) {
  const mode = decideTaxMode({ sellerStateCode: doc.seller?.stateCode || "", supplyStateCode: doc.exportLut ? "" : doc.placeOfSupplyStateCode, exportLut: !!doc.exportLut }) || "inter";
  return computeInvoice(doc.lines || [], mode);
}

// ---------------------------------------------------------------- formatting
// "intl": 1,681,500.00 (as on the current proforma)   "indian": 16,81,500.00
export function formatNumber(n, { grouping = "intl", decimals = 2 } = {}) {
  const v = Number(n) || 0;
  return v.toLocaleString(grouping === "indian" ? "en-IN" : "en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
// The current proforma shows amounts with the rupee sign after the number.
export function formatMoney(n, opts = {}) {
  return `${formatNumber(n, opts)}₹`;
}
// Whole amounts without decimals, others with 2 (as the totals block on the current proforma)
export function formatMoneyAuto(n, opts = {}) {
  const v = Number(n) || 0;
  return formatMoney(v, { ...opts, decimals: Math.abs(v - Math.round(v)) < 0.005 ? 0 : 2 });
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const below100 = (n) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? " " + ONES[n % 10] : ""));
const below1000 = (n) => (n >= 100 ? ONES[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + below100(n % 100) : "") : below100(n));

// "Rupees Sixteen Lac Eighty One Thousand Five Hundred Only"  (paise: "... and Fifty Paise Only")
export function amountInWordsIN(amount) {
  const total = Math.round((Number(amount) + Number.EPSILON) * 100);
  const rupees = Math.floor(total / 100);
  const paise = total % 100;
  const parts = [];
  let n = rupees;
  const crore = Math.floor(n / 10000000); n %= 10000000;
  const lac = Math.floor(n / 100000); n %= 100000;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(below1000(crore) + " Crore");
  if (lac) parts.push(below100(lac) + " Lac");
  if (thousand) parts.push(below100(thousand) + " Thousand");
  if (n) parts.push(below1000(n));
  let words = rupees === 0 ? "Zero" : parts.join(" ");
  words = "Rupees " + words;
  if (paise) words += " and " + below100(paise) + " Paise";
  return words + " Only";
}

// ---------------------------------------------------------------- dates and PI numbers
export const pad = (n, w = 2) => String(n).padStart(w, "0");

// "2026-12-16" for a Date (local time)
export function toISODate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
// "2026-12-16" -> "16/12/2026"
export function fmtDMY(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
// "16/12/2026" (or "16-12-2026") -> "2026-12-16"; unknown -> ""
export function dmyToISO(text) {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(text || "").trim());
  return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : "";
}
// Indian financial year of a date: Apr 2026 - Mar 2027 -> "2026-27"
export function financialYear(iso) {
  const m = /^(\d{4})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "";
  const y = Number(m[1]);
  const start = Number(m[2]) >= 4 ? y : y - 1;
  return `${start}-${pad((start + 1) % 100)}`;
}

export const DEFAULT_PI_PATTERN = "AE{YY}{SERIAL}{DD}{MM}";

// pattern tokens: {YY} {YYYY} {SERIAL} {DD} {MM}
export function formatPiNumber({ pattern = DEFAULT_PI_PATTERN, date, serial, serialDigits = 2 } = {}) {
  const iso = /^\d{4}-\d{2}-\d{2}/.test(String(date || "")) ? String(date) : toISODate();
  const [y, m, d] = iso.slice(0, 10).split("-");
  return String(pattern)
    .replace(/\{YYYY\}/g, y)
    .replace(/\{YY\}/g, y.slice(2))
    .replace(/\{MM\}/g, m)
    .replace(/\{DD\}/g, d)
    .replace(/\{SERIAL\}/g, pad(serial, serialDigits));
}

// ---------------------------------------------------------------- validation
// a long item list runs onto further pages; this only stops a runaway document
export const MAX_ITEMS = 100;
// settings: seller settings, doc: the proforma record. Returns { errors: [], warnings: [] }
export function validateProforma(doc, settings = {}) {
  const errors = [], warnings = [];
  const seller = doc.seller || settings || {};
  if (!seller.gstin || !checkGstin(seller.gstin).valid) errors.push("Your company GSTIN is missing or invalid - complete Proforma Settings first.");
  if (!seller.accountNo || !seller.ifsc) errors.push("Bank account details are missing - complete Proforma Settings first.");
  const b = doc.buyer || {};
  if (!String(b.billing?.name || "").trim()) errors.push("Enter the customer name.");
  if (!String(b.billing?.address || "").trim()) errors.push("Enter the customer's office address.");
  const ship = b.sameAsBilling ? b.billing : b.shipping;
  if (!String(ship?.address || "").trim()) errors.push("Enter the shipping address (or tick 'same as office').");
  const supply = doc.placeOfSupplyStateCode;
  if (!supply && !doc.exportLut) errors.push("Choose the state the machine is delivered to - it decides CGST + SGST or IGST.");
  const g = checkGstin(b.gstin);
  if (b.gstin && !g.valid) errors.push(g.message || "Customer GSTIN is not valid.");
  else if (b.gstin && g.valid && !g.checksumOk) warnings.push(g.message);
  if (!b.gstin) warnings.push("Customer GSTIN is empty - fine for an unregistered buyer, otherwise please add it.");
  if (g.valid && b.billing?.stateCode && g.stateCode !== b.billing.stateCode) warnings.push(`The GSTIN is of ${g.state}, but the office address state is different.`);
  const lines = doc.lines || [];
  if (!lines.length) errors.push("Add at least one item.");
  if (lines.length > MAX_ITEMS) errors.push(`A proforma holds up to ${MAX_ITEMS} items.`);
  lines.forEach((l, i) => {
    const n = i + 1;
    if (!String(l.description || "").trim()) errors.push(`Item ${n}: add a description.`);
    if (!(Number(l.qty) > 0)) errors.push(`Item ${n}: quantity must be more than 0.`);
    if (!(Number(l.rate) > 0)) errors.push(`Item ${n}: enter the rate.`);
    if (!/^\d{4,8}$/.test(String(l.hsn || "").trim())) errors.push(`Item ${n}: HSN/SAC code must be 4 to 8 digits.`);
    const t = Number(l.taxRate);
    if (!(t >= 0 && t <= 28)) errors.push(`Item ${n}: GST rate must be between 0 and 28.`);
  });
  const quoteDate = doc.quote?.date;
  if (quoteDate && doc.piDate && doc.piDate < quoteDate) errors.push("The proforma date is earlier than the quotation date.");
  if (!doc.piDate) errors.push("Choose the proforma date.");
  return { errors, warnings };
}
