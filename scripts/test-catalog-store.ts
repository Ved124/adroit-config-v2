// The live catalogue and discount limit are read and changed by several copies of the server at once.
// Stand-in storage that behaves like the real one: a replaced file may still serve the old version for a while,
// head() knows which version is current, and put() can refuse to overwrite a version it was not based on.
// Never touches the cloud. usage: npx tsx scripts/test-catalog-store.ts
process.env.BLOB_READ_WRITE_TOKEN = "test-only-not-a-real-token";

let now = Date.parse("2026-01-01T10:00:00Z");
Date.now = () => now;
const later = (seconds: number) => { now += seconds * 1000; };

type Version = { text: string; etag: string; uploadedAt: Date };
const store = { current: null as Version | null, previous: null as Version | null, history: [] as string[], lagUntil: 0, lagMs: 40000, failReads: false, n: 0 };
class BlobPreconditionFailedError extends Error {}
const URL_ = "https://fake.blob/catalog/catalog.json";
const replace = (text: string) => {
  store.previous = store.current;
  store.current = { text, etag: `"v${++store.n}"`, uploadedAt: new Date(now) };
  store.lagUntil = store.previous ? now + store.lagMs : 0;
};
const fake = {
  BlobPreconditionFailedError,
  async list() { return { blobs: store.current ? [{ url: URL_ }] : [] }; },
  async head() { if (!store.current) throw new Error("not found"); return { url: URL_, etag: store.current.etag, uploadedAt: store.current.uploadedAt }; },
  async put(path: string, body: string, opts: any = {}) {
    if (path.startsWith("catalog/history/")) { store.history.push(body); return { url: path, etag: '"h"' }; }
    if (opts.ifMatch && opts.ifMatch !== store.current?.etag) throw new BlobPreconditionFailedError("changed");
    if (!opts.allowOverwrite && store.current) throw new Error("already exists");
    replace(body);
    return { url: URL_, etag: store.current!.etag };
  },
};
const blobPath = require.resolve("@vercel/blob");
require.cache[blobPath] = { id: blobPath, filename: blobPath, loaded: true, exports: fake } as any;
globalThis.fetch = (async () => {
  if (store.failReads) return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}), text: async () => "" };
  const v = now < store.lagUntil && store.previous ? store.previous : store.current!;
  return { ok: true, status: 200, headers: { get: (h: string) => (h.toLowerCase() === "etag" ? v.etag : null) }, json: async () => JSON.parse(v.text), text: async () => v.text };
}) as any;
console.error = () => {};

let pass = 0, total = 0;
const check = (name: string, ok: boolean, detail = "") => { total++; if (ok) pass++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  - " + detail : ""}`); };
const modPath = require.resolve("../src/lib/catalogStore");
const serverCopy = () => { delete require.cache[modPath]; return require(modPath); };
const live = () => JSON.parse(store.current!.text);
const set = (s: any, patch: Record<string, unknown>) => s.mutateCatalog((c: any) => { c.settings = { ...(c.settings || {}), ...patch }; return c; });
const attempt = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return e; } };

async function main() {
  replace(JSON.stringify({ models: [{ code: "M1" }], settings: { discountLimitPercent: 10 } }));
  later(3600);
  const A = serverCopy(), B = serverCopy();

  check("first read", (await A.getCatalog()).settings.discountLimitPercent === 10);
  await set(B, { discountLimitPercent: 5 });
  later(300);
  const seen = (await A.getCatalog()).settings.discountLimitPercent;
  check("a change saved by another server copy is picked up", seen === 5, `sees ${seen}%`);
  await set(A, { note: "x" });
  check("an edit keeps what another copy saved earlier", live().settings.discountLimitPercent === 5 && live().settings.note === "x", JSON.stringify(live().settings));

  // straight after a save, storage may still hand out the previous version
  later(300);
  await set(B, { discountLimitPercent: 7 });
  later(1);
  const early = await attempt(set(A, { note: "y" }));
  check("an edit made while storage still shows the old version never undoes the last save", live().settings.discountLimitPercent === 7, early ? `refused: ${early.status} ${early.message}` : JSON.stringify(live().settings));
  check("...and says so plainly when it has to refuse", !early || (early.status === 409 && /try again/i.test(early.message)), String(early?.message || "not refused"));
  later(20);
  check("reading during that time does not go backwards on the copy that saved", (await B.getCatalog()).settings.discountLimitPercent === 7);
  later(120);
  await set(A, { note: "z" });
  check("a little later the same edit goes through", live().settings.note === "z" && live().settings.discountLimitPercent === 7);

  // two copies saving at the very same moment
  later(300);
  store.lagMs = 0;
  let once = false;
  const clash = await attempt(A.mutateCatalog(async (c: any) => {
    if (!once) { once = true; await set(B, { fromB: 1 }); }
    c.settings = { ...c.settings, fromA: 1 };
    return c;
  }));
  check("two saves at the same moment keep both changes", !clash && live().settings.fromA === 1 && live().settings.fromB === 1, clash ? clash.message : JSON.stringify(live().settings));

  const before = store.current!.text;
  await set(A, { note: "history" });
  check("the version before each save is kept", JSON.stringify(JSON.parse(store.history[store.history.length - 1]).settings) === JSON.stringify(JSON.parse(before).settings));

  later(300);
  const kept = store.current!.text;
  store.failReads = true;
  const C = serverCopy();
  const bad = await attempt(set(C, { discountLimitPercent: 50 }));
  check("if the catalogue cannot be read, nothing is saved over it", !!bad && store.current!.text === kept, bad ? "refused" : "saved built-in defaults over the live catalogue");
  store.failReads = false;

  store.current = store.previous = null;
  const D = serverCopy();
  await set(D, { discountLimitPercent: 12 });
  check("the very first save works", !!store.current && live().settings.discountLimitPercent === 12 && live().models.length > 0);

  console.log(`\n${pass}/${total} passed`);
  process.exit(pass === total ? 0 : 1);
}
main().catch((e) => { process.stdout.write("STOPPED " + e.stack + "\n"); process.exit(1); });
