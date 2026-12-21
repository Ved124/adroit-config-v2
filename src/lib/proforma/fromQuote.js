// src/lib/proforma/fromQuote.js
// Builds the starting point of a proforma: from a saved quotation (the lead JSON) or from nothing.
import { dmyToISO, stateByName, toISODate } from "./gst";
import { sellerSnapshot } from "./settings";

const TYPE_NAMES = {
  mono: "Monolayer Blown Film Line",
  aba: "ABA / AB Co-Extrusion Blown Film Line",
  "3layer": "Three Layer Co-Extrusion Blown Film Line",
  "5layer": "Five Layer Co-Extrusion Blown Film Line",
};
// Saved quotations often hold a dash or a dot where the field was left empty
const clean = (v) => { const t = String(v ?? "").trim(); return /^[-–—_.,\s]*$/.test(t) ? "" : t; };
const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1).toLowerCase();

export function emptyAddress() {
  return { name: "", address: "", state: "", stateCode: "" };
}

export function blankDoc(settings) {
  const p = settings.presets || {};
  return {
    id: "",
    status: "draft",
    piNumber: "",
    piDate: toISODate(),
    quote: { ref: "", date: "", leadUrl: "", total: 0 },
    poNo: "",
    poDate: "",
    seller: sellerSnapshot(settings),
    buyer: { gstin: "", contact: "", phone: "", email: "", billing: emptyAddress(), shipping: emptyAddress(), sameAsBilling: true },
    placeOfSupplyStateCode: "",
    exportLut: false,
    lines: [blankLine(settings)],
    terms: {
      paymentTerms: p.paymentTerms?.[0] || "",
      delivery: p.delivery?.[0] || "",
      dispatchMode: p.dispatchModes?.[0] || "",
      remarks: p.remarks?.[0] || "",
    },
  };
}

export function blankLine(settings, over = {}) {
  return { description: "", hsn: settings.defaultHsn || "84772000", qty: 1, uom: settings.defaultUom || "SET", rate: "", taxRate: settings.defaultTaxRate ?? 18, ...over };
}

// lead: the saved quotation JSON (see saveLeadWithBase64Pdf). Returns { doc, notes[] }
export function docFromLead(lead, settings, { leadUrl = "" } = {}) {
  const notes = [];
  const doc = blankDoc(settings);
  const c = lead.customer || {};
  const q = lead.quotation || {};
  const pricing = lead.pricing || {};
  const machine = lead.machine || {};
  const inr = !pricing.currency || pricing.currency === "INR";

  const quoteDate = dmyToISO(q.date) || String(lead.generated_at || "").slice(0, 10);
  doc.quote = { ref: q.refNo || q.ref_no || c.quotationRef || "", date: quoteDate, leadUrl, total: Number(pricing.total_price) || 0 };
  // a proforma cannot be dated before the quotation it follows
  const today = toISODate();
  doc.piDate = quoteDate && today < quoteDate ? quoteDate : today;

  const state = stateByName(clean(c.state)) || stateByName(clean(c.address)) || stateByName(clean(c.city));
  const name = clean(c.company_name) || clean(c.company);
  const address = [clean(c.address), clean(c.city)].filter(Boolean).join(",\n");
  const gst = clean(c.gst).toUpperCase().replace(/\s+/g, "");
  doc.buyer = {
    gstin: gst.length >= 10 ? gst : "",
    contact: clean(c.contact_name),
    phone: clean(c.phone),
    email: clean(c.email),
    billing: { name, address, state: state?.name || "", stateCode: state?.code || "" },
    shipping: { name, address, state: state?.name || "", stateCode: state?.code || "" },
    sameAsBilling: true,
  };
  doc.placeOfSupplyStateCode = state?.code || "";
  if (!state) notes.push("The quotation has no usable state - choose the state the machine is delivered to.");
  if (!address) notes.push("The quotation has no address - enter the customer's address.");

  const lines = [];
  const model = machine.model || machine.modelCode || "";
  if (machine.type && machine.type !== "material-handling") {
    const series = String(machine.modelCode || machine.model || "").match(/^(uno|duo|eco|inno)flex/i);
    const head = `AE ${series ? cap(series[0]) + " " : ""}${TYPE_NAMES[machine.type] || "Blown Film Line"}`;
    lines.push(blankLine(settings, { description: model ? `${head}\nModel: ${model}` : head, rate: inr ? Number(pricing.afterDiscount) || Number(pricing.basic_price_inr) || "" : "" }));
  }
  for (const it of lead.optional_items || []) {
    const qty = Number(it.qty) || 1;
    lines.push(blankLine(settings, { description: String(it.name || "").trim(), qty, rate: inr ? Math.round(((Number(it.price) || 0) / qty) * 100) / 100 : "" }));
  }
  // Material handling quotes list their mixers here; on machine quotes the same mixers already appear as optional items.
  const mixers = machine.type === "material-handling" || !machine.type ? lead.material_handling_mixers || [] : [];
  for (const m of mixers) {
    const qty = Number(m.qty) || 1;
    lines.push(blankLine(settings, { description: String(m.name || "").trim(), qty, rate: inr ? Number(m.price) || "" : "" }));
  }
  doc.lines = lines.length ? lines : [blankLine(settings)];
  if (!inr) notes.push(`This quotation is in ${pricing.currency}. Amounts were left empty - enter the rupee rates for the proforma.`);
  return { doc, notes };
}

// A copy of an issued / cancelled proforma as a fresh draft (new number is reserved when it is issued)
export function duplicateOf(doc, settings) {
  const copy = JSON.parse(JSON.stringify(doc));
  const today = toISODate();
  return {
    ...copy,
    id: "",
    status: "draft",
    piNumber: "",
    piDate: copy.quote?.date && today < copy.quote.date ? copy.quote.date : today,
    issuedAt: undefined,
    cancelledAt: undefined,
    cancelReason: undefined,
    pdfUrl: undefined,
    pdfPath: undefined,
    createdAt: undefined,
    updatedAt: undefined,
    totals: undefined,
    seller: sellerSnapshot(settings),
    duplicatedFrom: doc.piNumber || doc.id,
  };
}
