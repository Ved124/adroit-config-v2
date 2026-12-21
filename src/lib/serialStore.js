// src/lib/serialStore.js
// Hands out the running serial number that makes every quotation number unique:  AE/DOM/U800/1001
//
// Each serial is a tiny file created "exclusively": if the file already exists the number is taken, so two people
// (or two servers) can never receive the same one, even at the same instant. Cloud: Vercel Blob under `serials/`.
// Local (exhibition laptop, no cloud token): files in .serial-data/, and the numbers carry a letter (default "L")
// so a laptop's numbers can never clash with the live site's.
import path from "path";
import { isCloud, makeBackend } from "./storeBackend";
import { httpError } from "./httpError";

const backend = makeBackend({ prefix: "serials/", localRoot: () => process.env.SERIAL_LOCAL_DIR || path.join(process.cwd(), ".serial-data") });

export const QUOTE_SERIAL_START = 1001;
let highWater = 0; // highest serial this process knows is taken: avoids listing the folder every time

export const serialPrefix = () => (isCloud() ? "" : String(process.env.QUOTE_SERIAL_PREFIX ?? "L"));

const parse = (e) => parseInt((String(e.path).match(/(\d+)\.json$/) || [])[1], 10);

async function relist(scope) {
  const taken = (await backend().list(`${scope}/`)).map(parse).filter(Number.isFinite);
  highWater = Math.max(highWater, ...taken, 0);
}

// -> { serial: "1001", n: 1001 }   (scope "quote")
export async function reserveSerial(scope = "quote") {
  if (!/^[a-z]{2,12}$/.test(scope)) throw httpError(400, "Bad serial scope.");
  if (!highWater) await relist(scope);
  let n = Math.max(highWater + 1, QUOTE_SERIAL_START);
  let misses = 0;
  for (let attempt = 0; attempt < 80; attempt++) {
    const r = await backend().putText(`${scope}/${String(n).padStart(6, "0")}.json`, JSON.stringify({ n, at: new Date().toISOString() }), { exclusive: true });
    if (r.created) {
      highWater = Math.max(highWater, n);
      return { n, serial: `${serialPrefix()}${n}` };
    }
    // taken by someone else: step forward, and after a few misses look at what is really there
    n++;
    if (++misses % 4 === 0) { await relist(scope); n = Math.max(n, highWater + 1); }
  }
  throw httpError(503, "Could not get a quotation number - please try again.");
}

// Revision counter of one quotation number: the first quotation is 01, each revision takes the next one (02, 03 ...).
// Like the serials, each revision is an exclusive file, so two people revising the same quotation never both get 02.
// live numbers are plain digits (1001), laptop numbers carry a letter (L1001), offline ones start with X (XM3K9F2A)
export const isValidSerial = (s) => /^([A-Z]{0,2}\d{3,8}|X[0-9A-Z]{7})$/.test(String(s || ""));

export async function reserveRevision(serial) {
  if (!isValidSerial(serial)) throw httpError(400, "That quotation number is not valid.");
  const folder = `rev/${serial}/`;
  const taken = (await backend().list(folder)).map(parse).filter(Number.isFinite);
  let n = Math.max(1, ...taken) + 1;
  for (let attempt = 0; attempt < 40; attempt++, n++) {
    const r = await backend().putText(`${folder}${String(n).padStart(2, "0")}.json`, JSON.stringify({ serial, rev: n, at: new Date().toISOString() }), { exclusive: true });
    if (r.created) return { serial, n, rev: String(n).padStart(2, "0") };
  }
  throw httpError(503, "Could not create the revision - please try again.");
}
