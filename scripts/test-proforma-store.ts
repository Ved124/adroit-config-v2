// Exercises the proforma store (settings, PI numbers, drafts, issuing, locking, cancelling) on a throwaway local folder.
// Never touches the cloud. usage: npx tsx scripts/test-proforma-store.ts
import fs from "fs";
import os from "os";
import path from "path";

process.env.BLOB_READ_WRITE_TOKEN = "";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proforma-test-"));
process.env.PROFORMA_LOCAL_DIR = dir;

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };

async function main() {
const store = await import("../src/lib/proformaStore.js");

const rejects = async (name: string, fn: () => Promise<unknown>, status?: number) => {
  try { await fn(); check(name, false, "did not reject"); } catch (e: any) { check(name, status ? e.status === status : true, `${e.status || ""} ${String(e.message).slice(0, 90)}`); }
};

const companySettings = {
  companyName: "ADROIT EXTRUSION", addressLines: ["Survey 822, Village Bhumapura,", "Ahmedabad - Mahemdavad Road, Dist. Kheda", "Gujarat - 387130"],
  email: "info@adroitextrusion.com", website: "www.adroitextrusion.com",
  gstin: "24ABCDE1234F1Z6", bankName: "SAMPLE BANK", accountNo: "123456789012", ifsc: "ABCD0123456", branch: "",
  signatoryLabel: "Authorised Signatory", useSignature: true, useStamp: true,
  defaultHsn: "84772000", defaultTaxRate: 18, defaultUom: "SET", piPattern: "AE{YY}{SERIAL}{DD}{MM}", serialDigits: 2, nextSerial: 1, grouping: "intl",
  presets: { paymentTerms: ["30% Advance alongwith PO and balance before Dispatch."], delivery: ["02 Months from date of Advance"], dispatchModes: ["BY ROAD"], remarks: ["Packing, Forwarding, Insurance & Transport charges extra"] },
};
const draft = (over: Record<string, unknown> = {}) => ({
  buyer: { gstin: "37AAAAA0000A1Z1", billing: { name: "SAMPLE INDUSTRIES", address: "PLOT NO. 12, INDUSTRIAL AREA,\nTOWN, DISTRICT", state: "ANDHRA PRADESH", stateCode: "37" }, shipping: { name: "SAMPLE INDUSTRIES", address: "PLOT NO. 12", state: "ANDHRA PRADESH", stateCode: "37" } },
  placeOfSupplyStateCode: "37", piDate: "2026-12-17", quote: { ref: "AE/DOM/U20/01", date: "2026-12-17" },
  terms: { paymentTerms: "30% Advance", delivery: "02 Months", dispatchMode: "BY ROAD", remarks: "x" },
  lines: [
    { description: "Blown Film Monolayer 35mm", hsn: "84772000", qty: 1, uom: "SET", rate: 840000, taxRate: 18 },
    { description: "Online Printing", hsn: "84772000", qty: 1, uom: "SET", rate: 45000, taxRate: 18 },
    { description: "Cutting Sealing Machine", hsn: "84772000", qty: 1, uom: "SET", rate: 450000, taxRate: 18 },
    { description: "Punching Machine", hsn: "84772000", qty: 1, uom: "SET", rate: 90000, taxRate: 18 },
  ],
  ...over,
});
const fakePdf = Buffer.from("%PDF-1.4 test pdf bytes");

// ---- settings
const d0 = await store.getSettings();
check("fresh settings use the default wordings", d0.presets.paymentTerms.length >= 2 && d0.defaultHsn === "84772000" && d0.gstin === "");
// on the live site several copies of the server run: this one has just looked (nothing saved yet), another one saves
fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ ...companySettings, savedAt: "2026-01-01T00:00:00.000Z" }));
const elsewhere = await store.getSettings();
check("details saved by another copy of the server are seen", elsewhere.gstin === "24ABCDE1234F1Z6" && elsewhere.accountNo === "123456789012", elsewhere.gstin || "still blank");
await rejects("bad GSTIN is refused", () => store.saveSettings({ ...companySettings, gstin: "24ABCDE1234F1ZX1" }), 400);
await rejects("bad IFSC is refused", () => store.saveSettings({ ...companySettings, ifsc: "123" }), 400);
await rejects("PI format without {SERIAL} is refused", () => store.saveSettings({ ...companySettings, piPattern: "AE{YY}" }), 400);
const saved = await store.saveSettings({ ...companySettings, nextSerial: 27 });
check("settings saved with the bank details", saved.gstin === "24ABCDE1234F1Z6" && saved.accountNo === "123456789012" && saved.ifsc === "ABCD0123456");
check("settings written to the local folder", fs.existsSync(path.join(dir, "settings.json")));

// ---- PI numbers (financial year 2026-27, floor 27)
const info0 = await store.getSerialInfo({ date: "2026-12-16" });
check("next serial shows the floor", info0.next === 27 && info0.fy === "2026-27", JSON.stringify(info0));
const n1 = await store.reserveNumber({ date: "2026-12-16" });
check("first number matches the sample proforma", n1.piNumber === "AE26271612" && n1.serial === 27, n1.piNumber);
const n2 = await store.reserveNumber({ date: "2026-12-16" });
check("next number follows", n2.serial === 28 && n2.piNumber === "AE26281612", n2.piNumber);
const burst = await Promise.all(Array.from({ length: 12 }, () => store.reserveNumber({ date: "2026-12-17" })));
const serials = burst.map((b) => b.serial);
check("12 people issuing at once get 12 different numbers", new Set(serials).size === 12, serials.sort((a, b) => a - b).join(","));
check("numbers are consecutive", Math.max(...serials) - Math.min(...serials) === 11 && Math.min(...serials) === 29);
const nextFy = await store.reserveNumber({ date: "2027-04-02" });
check("numbering restarts in the new financial year", nextFy.serial === 1 && nextFy.fy === "2027-28" && nextFy.piNumber === "AE27010204", `${nextFy.fy} ${nextFy.piNumber}`);

// ---- drafts
const dr = await store.saveDoc(draft({ tampered: true, totals: { total: 1 }, seller: { gstin: "FAKE", accountNo: "1" } }));
check("a draft gets an id and no PI number", /^pi-/.test(dr.id) && !dr.piNumber && dr.status === "draft");
check("server recalculated the totals", dr.totals.total === 1681500 && dr.totals.igst === 256500 && dr.totals.taxMode === "inter", JSON.stringify(dr.totals));
check("server restored the company block from the settings", dr.seller.gstin === "24ABCDE1234F1Z6" && dr.seller.accountNo === "123456789012");
check("amount in words stored", dr.totals.words === "Rupees Sixteen Lac Eighty One Thousand Five Hundred Only");
const gj = await store.saveDoc(draft({ id: dr.id, placeOfSupplyStateCode: "24" }));
check("same id keeps updating the draft; Gujarat buyer switches to CGST+SGST", gj.id === dr.id && gj.totals.taxMode === "intra" && gj.totals.cgst === 128250 && gj.totals.sgst === 128250 && gj.totals.igst === 0);
await rejects("issuing without a PI number is refused", () => store.saveDoc({ ...draft({ id: dr.id }), status: "issued" }, fakePdf), 400);
await rejects("issuing without a PDF is refused", () => store.saveDoc({ ...draft({ id: dr.id, piNumber: n1.piNumber }), status: "issued" }), 400);
await rejects("issuing with a missing delivery state is refused", () => store.saveDoc({ ...draft({ id: dr.id, piNumber: n1.piNumber, placeOfSupplyStateCode: "" }), status: "issued" }, fakePdf), 400);
await rejects("issuing a PI dated before the quotation is refused", () => store.saveDoc({ ...draft({ id: dr.id, piNumber: n1.piNumber, piDate: "2026-12-16" }), status: "issued" }, fakePdf), 400);

const sneaky = await store.saveDoc(draft({ pdfPath: "../../../../etc/passwd", pdfUrl: "https://evil.example/x.pdf", issuedAt: "2020-01-01" }));
check("a path, link or issue date sent from the browser is ignored", !sneaky.pdfPath && !sneaky.pdfUrl && !sneaky.issuedAt);
check("so there is no PDF to read for it", (await store.getPdf(sneaky.id)) === null);

// ---- issuing
const issued = await store.saveDoc({ ...draft({ id: dr.id, piNumber: n1.piNumber }), status: "issued" }, fakePdf);
check("issued", issued.status === "issued" && issued.piNumber === "AE26271612" && !!issued.issuedAt && issued.totals.total === 1681500);
const pdf = await store.getPdf(dr.id);
check("PDF is stored and comes back byte for byte", !!pdf && pdf.buffer && pdf.buffer.equals(fakePdf));
const again = await store.getDoc(dr.id);
check("document reads back", again.piNumber === "AE26271612" && again.lines.length === 4);
await rejects("an issued proforma cannot be edited", () => store.saveDoc(draft({ id: dr.id, piNumber: n1.piNumber })), 409);
await rejects("an issued proforma cannot be edited (even if sent as issued again)", () => store.saveDoc({ ...draft({ id: dr.id, piNumber: n1.piNumber }), status: "issued" }, fakePdf), 409);

// ---- issuing a proforma moves its lead to "Proforma sent" in the follow-up pipeline, keeping owner and follow-up date
process.env.PIPELINE_LOCAL_DIR = path.join(dir, "pipe");
const pipe = await import("../src/lib/pipelineStore.js");
await pipe.recordEvent({ key: "Q1003", status: "negotiating", followUp: "2027-02-01", owner: "Asha", note: "called" });
const n3 = await store.reserveNumber({ date: "2026-12-17" });
const linked = await store.saveDoc({ ...draft({ piNumber: n3.piNumber, quote: { ref: "AE/DOM/I2130/1003/01", date: "2026-12-17", leadUrl: "https://x.public.blob.vercel-storage.com/data/AE_DOM_I2130_1003_01_Co_City_123456.json?download=1" } }), status: "issued" }, fakePdf);
check("the linked proforma was issued", linked.status === "issued");
const pstate = (await pipe.loadSummary()).current.Q1003;
check("the lead moved to Proforma sent and kept its owner and follow-up date", pstate.status === "proforma" && pstate.owner === "Asha" && pstate.followUp === "2027-02-01", JSON.stringify(pstate));
const phist = await pipe.loadHistory("Q1003");
check("the history says which proforma, made by the system", phist.length === 2 && phist[1].note === `Proforma ${n3.piNumber} issued` && phist[1].by === "system");
const unlinked = await store.saveDoc({ ...draft({ piNumber: (await store.reserveNumber({ date: "2026-12-17" })).piNumber }), status: "issued" }, fakePdf);
check("a proforma made without a quotation touches no lead", unlinked.status === "issued" && (await pipe.loadHistory("Q1003")).length === 2);

// ---- list
const second = await store.saveDoc(draft({ buyer: { ...draft().buyer, billing: { ...draft().buyer.billing, name: "SECOND CO" } } }));
const list = await store.listDocs();
check("list shows all documents", list.length === 5 && list.some((d: any) => d.id === dr.id) && list.some((d: any) => d.id === second.id), list.map((d: any) => `${d.buyerName}:${d.status}`).join(" | "));
const row = list.find((d: any) => d.id === dr.id);
check("list row carries number, customer, total and PDF flag", row.piNumber === "AE26271612" && row.buyerName === "SAMPLE INDUSTRIES" && row.total === 1681500 && row.hasPdf === true);

// ---- cancel
const cancelled = await store.saveDoc({ id: dr.id, status: "cancelled", cancelReason: "Customer changed the order" });
check("an issued proforma can be cancelled and keeps its number", cancelled.status === "cancelled" && cancelled.piNumber === "AE26271612" && /changed the order/.test(cancelled.cancelReason));
await rejects("a cancelled proforma cannot be changed", () => store.saveDoc(draft({ id: dr.id })), 409);
await rejects("cancelling something that does not exist is refused", () => store.saveDoc({ id: "pi-doesnotexist", status: "cancelled" }), 404);
check("a bad id is not found", (await store.getDoc("../../etc/passwd")) === null);
check("the cancelled PDF is still downloadable", !!(await store.getPdf(dr.id)));

// ---- the data really is on disk, and only in the throwaway folder
check("history is kept: more than one saved version on disk", fs.readdirSync(path.join(dir, "data")).filter((f) => f.startsWith(dr.id)).length >= 3);
fs.rmSync(dir, { recursive: true, force: true });

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
