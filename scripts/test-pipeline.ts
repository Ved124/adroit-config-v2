// Follow-up pipeline and discount-limit rules, on a throwaway local folder (never the cloud).
// usage: npx tsx scripts/test-pipeline.ts
import fs from "fs";
import os from "os";
import path from "path";

process.env.BLOB_READ_WRITE_TOKEN = "";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipeline-test-"));
process.env.PIPELINE_LOCAL_DIR = dir;
process.env.ADMIN_PASSWORD = "adm";
process.env.STAFF_PASSWORD = "stf";

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };
const eq = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? "" : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const rejects = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); check(name, false, "did not reject"); } catch (e: any) { check(name, true, String(e.message).slice(0, 70)); } };

async function main() {
  const P = await import("../src/lib/pipeline.js");
  const S = await import("../src/lib/pipelineStore.js");
  const D = await import("../src/lib/discount.js");
  const T = await import("../src/lib/discountToken.js");

  // ---- which enquiry a saved file belongs to
  eq("a new-style file belongs to its quotation number", P.enquiryKey("AE_DOM_I2130_1003_01_Serial_One_Co_Surat_452879"), "Q1003");
  eq("...and its revision shares it", P.enquiryKey("AE_DOM_I2130_1003_02_Serial_One_Co_Surat_552879.json"), "Q1003");
  eq("a laptop number", P.enquiryKey("AE_DOM_U800_L1001_01_Acme_Pune_123456"), "QL1001");
  eq("an offline number", P.enquiryKey("AE_DOM_U800_XM3K9F2A_01_Acme_Pune_123456"), "QXM3K9F2A");
  eq("an older file is its own enquiry", P.enquiryKey("AE_DOM_1370_01_SAMPLE_CO_Kanpur_069556"), "FAE_DOM_1370_01_SAMPLE_CO_Kanpur_069556");
  eq("an older file with a double underscore in the name", P.enquiryKey("AE_DOM_1370_02_Sample_Poly_Co__Siliguri_147378"), "FAE_DOM_1370_02_Sample_Poly_Co__Siliguri_147378");
  eq("an older mixer file is not mistaken for a new one", P.enquiryKey("AE_DOM_MIXD_01_fghj_NoCity_014783").startsWith("F"), true);

  // ---- file names that carry the facts
  const rel = P.eventPath({ key: "Q1003", ts: 1797800000000, status: "negotiating", followUp: "2027-01-05", owner: "Asha Singh" });
  eq("event file name", rel, "e/Q1003~1797800000000~negotiating~20270105~Asha-Singh.json");
  eq("...reads back", P.parseEventPath(rel), { key: "Q1003", ts: 1797800000000, status: "negotiating", followUp: "2027-01-05", owner: "Asha Singh" });
  eq("no follow-up date, no owner", P.parseEventPath(P.eventPath({ key: "F_x", ts: 1797800000001, status: "new" })), { key: "F_x", ts: 1797800000001, status: "new", followUp: "", owner: "" });
  eq("a made-up status is not read", P.parseEventPath("e/Q1~1797800000000~maybe~0~.json"), null);
  eq("rubbish is not read", P.parseEventPath("e/../x"), null);
  const m = P.metaPath({ base: "AE_DOM_U800_1001_01_Co_City_1", value: 883200, discount: 8, flag: 2, currency: "INR" });
  eq("meta file name", m, "m/AE_DOM_U800_1001_01_Co_City_1~883200~80~2~I.json");
  eq("...reads back", P.parseMetaPath(m), { base: "AE_DOM_U800_1001_01_Co_City_1", value: 883200, discount: 8, flag: 2, currency: "INR" });
  eq("a fractional discount", P.parseMetaPath(P.metaPath({ base: "b", value: 1, discount: 10.5, flag: 0, currency: "USD" })).discount, 10.5);

  // ---- current state = latest change
  const evs = [
    P.parseEventPath(P.eventPath({ key: "Q1", ts: 1797800000100, status: "new", followUp: "2027-01-01", owner: "A" })),
    P.parseEventPath(P.eventPath({ key: "Q1", ts: 1797800000300, status: "proforma", followUp: "", owner: "A" })),
    P.parseEventPath(P.eventPath({ key: "Q1", ts: 1797800000200, status: "negotiating", followUp: "2027-01-03", owner: "B" })),
    P.parseEventPath(P.eventPath({ key: "Q2", ts: 1797800000050, status: "lost" })),
  ];
  const cur = P.currentByKey(evs);
  eq("the latest change wins whatever order the files are listed in", [cur.Q1.status, cur.Q1.owner, cur.Q1.count], ["proforma", "A", 3]);
  eq("another lead is separate", cur.Q2.status, "lost");

  // ---- follow-up dates
  const today = "2027-01-05";
  eq("a past date is overdue", P.followUpState("2027-01-04", "negotiating", today), "overdue");
  eq("today", P.followUpState("2027-01-05", "new", today), "today");
  eq("within 3 days", P.followUpState("2027-01-08", "new", today), "soon");
  eq("later", P.followUpState("2027-01-09", "new", today), "later");
  eq("won leads need no follow-up", P.followUpState("2027-01-01", "advance", today), "none");
  eq("lost leads need no follow-up", P.followUpState("2027-01-01", "lost", today), "none");
  eq("no date", P.followUpState("", "new", today), "none");
  eq("money in lakh", P.shortMoney(8851000), "₹ 88.5 L");
  eq("money in crore", P.shortMoney(12500000), "₹ 1.25 Cr");
  eq("small money", P.shortMoney(45000), "₹ 45,000");

  // ---- the store
  const e1 = await S.recordEvent({ key: "Q1003", status: "negotiating", followUp: "2027-02-01", owner: "Asha", note: "Wants 3-layer, asked for delivery in 2 months", by: "staff" });
  check("a change is stored", e1.status === "negotiating" && e1.ts > 0);
  const e2 = await S.recordEvent({ key: "Q1003", status: "proforma", followUp: "", owner: "Asha", note: "Proforma AE26271712 issued", by: "system" });
  check("a later change gets a later time stamp", e2.ts > e1.ts);
  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => S.recordEvent({ key: "Q2000", status: "new", note: `n${i}` })));
  check("12 changes at the same moment are all kept", new Set(burst.map((b: any) => b.ts)).size === 12);
  const sum = await S.loadSummary();
  eq("the summary shows the current state of each lead", [sum.current.Q1003.status, sum.current.Q1003.owner, sum.current.Q1003.followUp, sum.current.Q1003.count], ["proforma", "Asha", "", 2]);
  eq("...and counts every change", sum.current.Q2000.count, 12);
  const hist = await S.loadHistory("Q1003");
  eq("history is oldest first with the notes", hist.map((h: any) => [h.status, h.note]), [["negotiating", "Wants 3-layer, asked for delivery in 2 months"], ["proforma", "Proforma AE26271712 issued"]]);
  eq("history keeps who made the change", hist.map((h: any) => h.by), ["staff", "system"]);
  await rejects("a bad lead key is refused", () => S.recordEvent({ key: "../etc", status: "new" }));
  await rejects("a made-up status is refused", () => S.recordEvent({ key: "Q1", status: "maybe" }));
  await rejects("a bad date is refused", () => S.recordEvent({ key: "Q1", status: "new", followUp: "05/01/2027" }));
  await rejects("odd characters in the owner's name are refused", () => S.recordEvent({ key: "Q1", status: "new", owner: "a/b~c" }));
  await rejects("history of a bad key is refused", () => S.loadHistory("../x"));
  const noted = await S.recordEvent({ key: "Q3", status: "new", note: "line1\nline2\u0007" + "x".repeat(900) });
  check("a long note is cut and control characters removed", noted.note.length <= 600 && !/[\u0000-\u001f]/.test(noted.note));

  // ---- value and discount per saved quotation
  await S.recordMeta({ base: "AE_DOM_I2130_1003_01_Co_Surat_1", value: 8851000, discount: 12, flag: 2, currency: "INR" });
  await S.recordMeta({ base: "AE_DOM_I2130_1003_01_Co_Surat_1", value: 8851000, discount: 12, flag: 2, currency: "INR" }); // saved twice: no problem
  const sum2 = await S.loadSummary();
  eq("the summary carries value and discount flag", sum2.meta["AE_DOM_I2130_1003_01_Co_Surat_1"], { base: "AE_DOM_I2130_1003_01_Co_Surat_1", value: 8851000, discount: 12, flag: 2, currency: "INR" });
  check("a bad file name for meta is ignored", (await S.recordMeta({ base: "../bad", value: 1, discount: 0, flag: 0, currency: "INR" })) === null);

  // ---- discount limit rules
  eq("no limit set: nothing to approve", D.discountStatus({ limit: null, discount: 40 }), { limit: null, over: false, needsApproval: false, approved: false });
  eq("an empty box means no limit", D.readLimit(""), null);
  eq("a limit of 0 is a real limit", D.readLimit("0"), 0);
  eq("a silly limit is ignored", D.readLimit(150), null);
  eq("within the limit", D.discountStatus({ limit: 5, discount: 5 }).needsApproval, false);
  eq("above the limit needs approval", D.discountStatus({ limit: 5, discount: 5.1 }).needsApproval, true);
  eq("an admin needs no approval", D.discountStatus({ limit: 5, discount: 12, isAdmin: true }), { limit: 5, over: true, needsApproval: false, approved: true });
  eq("an approval of 12% covers 12%", D.discountStatus({ limit: 5, discount: 12, approval: { percent: 12, serial: "1003" }, serial: "1003" }).needsApproval, false);
  eq("...but not 13%", D.discountStatus({ limit: 5, discount: 13, approval: { percent: 12, serial: "1003" }, serial: "1003" }).needsApproval, true);
  eq("...and not another quotation", D.discountStatus({ limit: 5, discount: 12, approval: { percent: 12, serial: "1003" }, serial: "1004" }).needsApproval, true);
  eq("flag: within", D.discountFlag({ limit: 5, discount: 4, approved: false }), 0);
  eq("flag: over and approved", D.discountFlag({ limit: 5, discount: 12, approved: true }), 1);
  eq("flag: over and not approved", D.discountFlag({ limit: 5, discount: 12, approved: false }), 2);
  eq("flag: no limit", D.discountFlag({ limit: null, discount: 50, approved: false }), 0);

  // ---- approval token
  const tok = await T.signApproval({ percent: 12, serial: "1003" });
  eq("a signed approval reads back", await T.verifyApproval(tok), { ok: true, percent: 12, serial: "1003" });
  check("a tampered token is refused", (await T.verifyApproval(tok.slice(0, -4) + "AAAA")).ok === false);
  check("nonsense is refused", (await T.verifyApproval("abc")).ok === false && (await T.verifyApproval("")).ok === false);
  const { SignJWT } = await import("jose");
  const other = await new SignJWT({ kind: "discount", percent: 99, serial: "1003" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("someone-elses-key"));
  check("a token made with another key is refused", (await T.verifyApproval(other)).ok === false);
  const wrongKind = await new SignJWT({ role: "admin" }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1d").sign((await import("../src/lib/access.js")).accessSecret());
  check("a login cookie cannot be used as a discount approval", (await T.verifyApproval(wrongKind)).ok === false);
  process.env.ADMIN_PASSWORD = "changed";
  check("changing the admin password cancels earlier approvals", (await T.verifyApproval(tok)).ok === false);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
