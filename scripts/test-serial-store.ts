// Quotation serial numbers: never repeated, even when many ask at once. Uses a throwaway local folder, never the cloud.
// usage: npx tsx scripts/test-serial-store.ts
import fs from "fs";
import os from "os";
import path from "path";

process.env.BLOB_READ_WRITE_TOKEN = "";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serial-test-"));
process.env.SERIAL_LOCAL_DIR = dir;

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };

async function main() {
  const { reserveSerial, serialPrefix } = await import("../src/lib/serialStore.js");
  check("on a local laptop the numbers carry a letter", serialPrefix() === "L");
  const first = await reserveSerial("quote");
  check("the first number is 1001", first.n === 1001 && first.serial === "L1001", first.serial);
  const second = await reserveSerial("quote");
  check("the next one follows", second.n === 1002, second.serial);

  const burst = await Promise.all(Array.from({ length: 25 }, () => reserveSerial("quote")));
  const nums = burst.map((b: any) => b.n).sort((a: number, b: number) => a - b);
  check("25 people asking at once get 25 different numbers", new Set(nums).size === 25, `${nums[0]}..${nums[24]}`);
  check("and no number is skipped", nums[0] === 1003 && nums[24] === 1027);

  // another server instance (fresh memory) in the same store must carry on, not restart
  const files = fs.readdirSync(path.join(dir, "quote")).sort();
  check("one small file per number on disk", files.length === 27 && files[0] === "001001.json", `${files.length} files`);
  // simulate a second instance that thinks the highest is old: it must step over what is taken
  const mod: any = await import("../src/lib/serialStore.js");
  const again = await mod.reserveSerial("quote");
  check("a later request continues after the highest", again.n === 1028);

  // a server that wakes up with an old idea of the highest number: forget the memory by loading a fresh copy
  const fresh = await import("../src/lib/serialStore.js?fresh=1");
  const viaFresh = await fresh.reserveSerial("quote");
  check("a fresh instance reads the folder and carries on", viaFresh.n === 1029, String(viaFresh.n));

  // many requests across two 'instances' at once
  const mixed = await Promise.all([...Array.from({ length: 10 }, () => mod.reserveSerial("quote")), ...Array.from({ length: 10 }, () => fresh.reserveSerial("quote"))]);
  const mixedNums = mixed.map((b: any) => b.n);
  check("two instances asking at the same time never get the same number", new Set(mixedNums).size === 20, `${Math.min(...mixedNums)}..${Math.max(...mixedNums)}`);

  // a different letter for a different laptop
  process.env.QUOTE_SERIAL_PREFIX = "H";
  const h = await mod.reserveSerial("quote");
  check("another laptop can use its own letter", h.serial.startsWith("H"), h.serial);
  delete process.env.QUOTE_SERIAL_PREFIX;

  // ---- revisions of one quotation number: 01 is the first quotation, then 02, 03 ...
  const r1 = await mod.reserveRevision("L1001");
  check("the first revision of a quotation is 02", r1.rev === "02" && r1.serial === "L1001", r1.rev);
  const r2 = await mod.reserveRevision("L1001");
  check("the next revision is 03", r2.rev === "03");
  const other = await mod.reserveRevision("L1002");
  check("each quotation counts its own revisions", other.rev === "02");
  const burstRev = await Promise.all(Array.from({ length: 8 }, () => mod.reserveRevision("L1003")));
  const revNums = burstRev.map((b: any) => b.n).sort((a: number, b: number) => a - b);
  check("8 people revising the same quotation at once get 8 different revision numbers", new Set(revNums).size === 8 && revNums[0] === 2 && revNums[7] === 9, revNums.join(","));
  const viaFreshRev = await fresh.reserveRevision("L1001");
  check("another server instance continues the count", viaFreshRev.rev === "04", viaFreshRev.rev);
  for (const bad2 of ["", "../x", "L1", "1001/01", "abc"]) {
    let refused = false;
    try { await mod.reserveRevision(bad2); } catch { refused = true; }
    check(`a bad quotation number is refused: "${bad2}"`, refused);
  }
  check("a live number (plain digits) is valid", mod.isValidSerial("1001") === true && mod.isValidSerial("12345") === true);
  check("a laptop number (letter first) and an offline number (X...) are valid", mod.isValidSerial("L1001") === true && mod.isValidSerial("XM3K9F2") === false && mod.isValidSerial("XM3K9F2A") === true);
  check("rubbish is not valid", ["1", "ab", "../1001", "1001/01", "1001 ", "L10"].every((x) => mod.isValidSerial(x) === false));
  const live = await (async () => { process.env.BLOB_READ_WRITE_TOKEN = ""; return mod.reserveRevision("1001"); })();
  check("revisions work for a live-style number too", live.rev === "02" && live.serial === "1001", live.rev);

  let bad = false;
  try { await mod.reserveSerial("../etc"); } catch { bad = true; }
  check("a bad scope name is refused", bad);

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
