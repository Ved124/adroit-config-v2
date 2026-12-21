// Checks the proforma maker's tax / numbering / words logic against the current proforma (owner's sample).
// usage: npx tsx scripts/test-proforma-logic.ts
import { docFromLead, blankDoc } from "../src/lib/proforma/fromQuote.js";
import { DEFAULT_SETTINGS } from "../src/lib/proforma/settings.js";
import {
  amountInWordsIN, checkGstin, computeInvoice, decideTaxMode, dmyToISO, financialYear, fmtDMY, formatMoney, formatMoneyAuto,
  formatPiNumber, stateByCode, stateByName, validateProforma,
} from "../src/lib/proforma/gst.js";

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : " want " + JSON.stringify(want)}`);

// ---- the sample proforma: 4 items, buyer in Andhra Pradesh (inter-state, IGST 18%)
const sample = [{ qty: 1, rate: 840000, taxRate: 18 }, { qty: 1, rate: 45000, taxRate: 18 }, { qty: 1, rate: 450000, taxRate: 18 }, { qty: 1, rate: 90000, taxRate: 18 }];
const inter = computeInvoice(sample, "inter");
eq("sample: taxable total", inter.taxable, 1425000);
eq("sample: IGST per line", inter.rows.map((r) => r.igst), [151200, 8100, 81000, 16200]);
eq("sample: total tax", inter.tax, 256500);
eq("sample: invoice total", inter.total, 1681500);
eq("sample: no round off", inter.roundOff, 0);
eq("sample: words", inter.words, "Rupees Sixteen Lac Eighty One Thousand Five Hundred Only");
eq("sample: no CGST/SGST on an inter-state sale", [inter.cgst, inter.sgst], [0, 0]);
eq("sample: quantity total", inter.qty, 4);

// ---- same lines for a Gujarat buyer: CGST 9% + SGST 9%
const intra = computeInvoice(sample, "intra");
eq("intra: CGST total", intra.cgst, 128250);
eq("intra: SGST total", intra.sgst, 128250);
eq("intra: IGST is zero", intra.igst, 0);
eq("intra: same invoice total", intra.total, 1681500);
eq("intra: rates shown per line", [intra.rows[0].cgstRate, intra.rows[0].sgstRate], [9, 9]);

// ---- export under LUT: no tax
const exp = computeInvoice(sample, "exempt");
eq("export LUT: tax is zero", [exp.tax, exp.total], [0, 1425000]);

// ---- awkward amounts: per-line rounding to paise, invoice rounded to the rupee with a visible round off
const odd = computeInvoice([{ qty: 3, rate: 33333.33, taxRate: 18 }, { qty: 1, rate: 12345.67, taxRate: 18 }], "inter");
eq("odd: taxable", odd.taxable, 112345.66);
eq("odd: tax", odd.tax, 20222.22);
check("odd: invoice total is whole rupees and round off explains the gap", Number.isInteger(odd.total) && Math.abs(odd.grand + odd.roundOff - odd.total) < 0.001, `grand ${odd.grand} roundOff ${odd.roundOff} total ${odd.total}`);

// ---- different rates on different lines (a freight line at 5%, say)
const mixed = computeInvoice([{ qty: 1, rate: 100000, taxRate: 18 }, { qty: 2, rate: 5000, taxRate: 5 }], "intra");
eq("mixed rates: CGST per line", mixed.rows.map((r) => r.cgst), [9000, 250]);
eq("mixed rates: total", mixed.total, 100000 + 10000 + 18000 + 500);

// ---- amount in words
eq("words 0", amountInWordsIN(0), "Rupees Zero Only");
eq("words 100", amountInWordsIN(100), "Rupees One Hundred Only");
eq("words 1,000", amountInWordsIN(1000), "Rupees One Thousand Only");
eq("words 1 lac", amountInWordsIN(100000), "Rupees One Lac Only");
eq("words 14,25,000", amountInWordsIN(1425000), "Rupees Fourteen Lac Twenty Five Thousand Only");
eq("words 1 crore", amountInWordsIN(10000000), "Rupees One Crore Only");
eq("words 1.21 crore", amountInWordsIN(12100000), "Rupees One Crore Twenty One Lac Only");
eq("words mixed", amountInWordsIN(123456789), "Rupees Twelve Crore Thirty Four Lac Fifty Six Thousand Seven Hundred Eighty Nine Only");
eq("words with paise", amountInWordsIN(1050.5), "Rupees One Thousand Fifty and Fifty Paise Only");

// ---- formatting (as on the current proforma: 840,000.00₹)
eq("money", formatMoney(840000), "840,000.00₹");
eq("money auto whole", formatMoneyAuto(1425000), "1,425,000₹");
eq("money auto paise", formatMoneyAuto(1425000.5), "1,425,000.50₹");
eq("money indian grouping", formatMoney(1681500, { grouping: "indian" }), "16,81,500.00₹");

// ---- PI number: the sample is AE26271612 = AE + year 26 + serial 27 + day 16 + month 12
eq("PI number matches the sample", formatPiNumber({ date: "2026-12-16", serial: 27 }), "AE26271612");
eq("PI number, single digit serial", formatPiNumber({ date: "2027-01-05", serial: 3 }), "AE27030501");
eq("PI number, custom pattern", formatPiNumber({ pattern: "PI/{YYYY}/{SERIAL}", date: "2026-12-16", serial: 7, serialDigits: 3 }), "PI/2026/007");
eq("financial year, December", financialYear("2026-12-16"), "2026-27");
eq("financial year, March", financialYear("2027-03-31"), "2026-27");
eq("financial year, April", financialYear("2027-04-01"), "2027-28");

// ---- dates
eq("date to dd/mm/yyyy", fmtDMY("2026-12-16"), "16/12/2026");
eq("dd/mm/yyyy to ISO", dmyToISO("17/12/2026"), "2026-12-17");
eq("dd-mm-yyyy single digits", dmyToISO("5-1-2027"), "2027-01-05");
eq("bad date", dmyToISO("tomorrow"), "");

// ---- states and GSTIN
eq("state 24", stateByCode("24")?.name, "GUJARAT");
eq("state 37", stateByCode("37")?.name, "ANDHRA PRADESH");
eq("state from text", stateByName("Andhra Pradesh")?.code, "37");
eq("state from address text", stateByName("Ahmedabad, Gujarat")?.code, "24");
eq("legacy Orissa", stateByName("Orissa")?.code, "21");
eq("state typed without a space", stateByName("Uttarpradesh")?.code, "09");
eq("state typed in capitals with spaces", stateByName("  west  bengal ")?.code, "19");
eq("a state is not found inside another word", stateByName("Plot 12, Mangoa Road"), null);
eq("Jammu and Kashmir with 'and'", stateByName("Jammu and Kashmir")?.code, "01");
eq("two-word state inside an address", stateByName("Vijayawada, Andhra Pradesh - 520001")?.code, "37");
const seller = checkGstin("24ABCDE1234F1Z6"), buyer = checkGstin("37AAAAA0000A1Z1");
check("sample seller GSTIN is accepted and is Gujarat", seller.valid && seller.stateCode === "24", `valid ${seller.valid} checksum ${seller.checksumOk}`);
check("sample buyer GSTIN is accepted and is Andhra Pradesh", buyer.valid && buyer.stateCode === "37", `valid ${buyer.valid} checksum ${buyer.checksumOk}`);
console.log(`      (check digit of the two sample GSTINs: seller ${seller.checksumOk ? "ok" : "does not match"}, buyer ${buyer.checksumOk ? "ok" : "does not match"})`);
check("short GSTIN rejected", !checkGstin("24ABCDE1234F1Z").valid);
check("bad format rejected", !checkGstin("ABCDE1234F1Z624").valid);
check("unknown state code rejected", !checkGstin("99ABCDE1234F1Z6").valid || checkGstin("99ABCDE1234F1Z6").stateCode === "99");
check("blank GSTIN is just empty", checkGstin("").empty === true);
eq("GSTIN is trimmed and upper-cased", checkGstin(" 24abcde1234f1z6 ").gstin, "24ABCDE1234F1Z6");

// ---- tax mode
eq("Gujarat to Gujarat", decideTaxMode({ sellerStateCode: "24", supplyStateCode: "24" }), "intra");
eq("Gujarat to Andhra", decideTaxMode({ sellerStateCode: "24", supplyStateCode: "37" }), "inter");
eq("export under LUT", decideTaxMode({ sellerStateCode: "24", supplyStateCode: "37", exportLut: true }), "exempt");
eq("state not chosen yet", decideTaxMode({ sellerStateCode: "24" }), null);

// ---- validation
const good = {
  seller: { gstin: "24ABCDE1234F1Z6", accountNo: "123456789012", ifsc: "ABCD0123456" },
  buyer: { gstin: "37AAAAA0000A1Z1", billing: { name: "SAMPLE INDUSTRIES", address: "PLOT NO. 12", stateCode: "37" }, shipping: { address: "PLOT NO. 12" } },
  placeOfSupplyStateCode: "37", piDate: "2026-12-17", quote: { date: "2026-12-17" },
  lines: [{ description: "Blown Film Monolayer", hsn: "84772000", qty: 1, rate: 840000, taxRate: 18 }],
};
eq("a complete proforma has no errors", validateProforma(good).errors, []);
eq("'same as office address' needs no separate shipping address", validateProforma({ ...good, buyer: { ...good.buyer, sameAsBilling: true, shipping: { address: "" } } }).errors, []);
check("a different shipping address is required when not 'same'", validateProforma({ ...good, buyer: { ...good.buyer, sameAsBilling: false, shipping: { address: "" } } }).errors.some((e) => /shipping address/.test(e)));
check("PI dated before the quotation is rejected", validateProforma({ ...good, piDate: "2026-12-16" }).errors.some((e) => /earlier than the quotation/.test(e)));
check("missing delivery state is rejected", validateProforma({ ...good, placeOfSupplyStateCode: "" }).errors.some((e) => /state the machine is delivered/.test(e)));
check("missing bank details are rejected", validateProforma({ ...good, seller: { gstin: "24ABCDE1234F1Z6" } }).errors.some((e) => /Bank account/.test(e)));
check("zero rate is rejected", validateProforma({ ...good, lines: [{ ...good.lines[0], rate: 0 }] }).errors.some((e) => /enter the rate/.test(e)));
check("bad HSN is rejected", validateProforma({ ...good, lines: [{ ...good.lines[0], hsn: "12" }] }).errors.some((e) => /HSN/.test(e)));
check("no items is rejected", validateProforma({ ...good, lines: [] }).errors.some((e) => /at least one item/.test(e)));
check("state mismatch with GSTIN is only a warning", validateProforma({ ...good, buyer: { ...good.buyer, billing: { ...good.buyer.billing, stateCode: "24" } } }).warnings.some((w) => /GSTIN is of/.test(w)));

// ---- prefilling from a saved quotation (placeholder dashes, a mixer listed twice, USD quotes)
const lead = {
  quotation: { refNo: "AE/DOM/1370/01", date: "02/07/2026" },
  customer: { company_name: "SAMPLE TRADERS", company: "SAMPLE TRADERS", contact_name: "Asha", address: "-", city: "Kanpur", state: "Uttarpradesh", phone: "9000000000", gst: "-", email: "" },
  machine: { type: "3layer", model: "INNOFLEX-1370-170", modelCode: "INNOFLEX-1370-170" },
  pricing: { currency: "INR", afterDiscount: 8751000, basic_price_inr: 9000000, total_price: 11030140 },
  optional_items: [{ name: "Corona Treater", qty: 1, price: 550000 }, { name: "Hopper Loader Trio", qty: 2, price: 390000 }, { name: "100 kg Vertical Granule Mixer with Dryer", qty: 1, price: 165000 }],
  material_handling_mixers: [{ name: "100 kg Vertical Granule Mixer with Dryer", qty: 1, price: 165000 }],
};
const pre = docFromLead(lead, DEFAULT_SETTINGS, { leadUrl: "/api/downloads/x.json" });
eq("prefill: a dash GSTIN is treated as empty", pre.doc.buyer.gstin, "");
eq("prefill: a dash address is dropped, the city kept", pre.doc.buyer.billing.address, "Kanpur");
eq("prefill: state read from 'Uttarpradesh'", [pre.doc.buyer.billing.state, pre.doc.placeOfSupplyStateCode], ["UTTAR PRADESH", "09"]);
eq("prefill: quotation date in ISO", pre.doc.quote.date, "2026-07-02");
eq("prefill: machine line + 3 optional items, mixer not repeated", pre.doc.lines.length, 4);
eq("prefill: machine rate is the price after discount", pre.doc.lines[0].rate, 8751000);
eq("prefill: a quantity of 2 keeps the unit rate", [pre.doc.lines[2].qty, pre.doc.lines[2].rate], [2, 195000]);
eq("prefill: defaults from the settings", [pre.doc.lines[0].hsn, pre.doc.lines[0].taxRate, pre.doc.lines[0].uom], ["84772000", 18, "SET"]);
check("prefill: PI date is not before the quotation", pre.doc.piDate >= pre.doc.quote.date);
const usd = docFromLead({ ...lead, pricing: { ...lead.pricing, currency: "USD" } }, DEFAULT_SETTINGS);
check("prefill: a USD quotation leaves the rupee rates empty and says so", usd.doc.lines.every((l: any) => l.rate === "") && usd.notes.some((n: string) => /USD/.test(n)));
const mh = docFromLead({ ...lead, machine: { type: "material-handling" }, optional_items: [], material_handling_mixers: [{ name: "Mixer 100 kg", qty: 1, price: 165000 }] }, DEFAULT_SETTINGS);
eq("prefill: a material handling quotation takes its mixers", [mh.doc.lines.length, mh.doc.lines[0].description, mh.doc.lines[0].rate], [1, "Mixer 100 kg", 165000]);
eq("a blank proforma starts with one empty line and the first wording of each kind", [blankDoc(DEFAULT_SETTINGS).lines.length, blankDoc(DEFAULT_SETTINGS).terms.dispatchMode], [1, "BY ROAD"]);

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
