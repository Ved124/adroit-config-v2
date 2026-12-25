// src/lib/catalogStore.js
// Server-side read/write helper for the admin-editable catalog, backed by
// Vercel Blob (the same storage already used by pages/api/save-kiosk.js /
// pages/api/list-leads.js for lead PDFs — reused here rather than standing up
// a separate database). Catalog blobs live under the `catalog/` prefix, kept
// completely separate from the `data/`/`downloads/` prefixes leads already use.
//
// Every write snapshots the current catalog to `catalog/history/<timestamp>.json`
// first, so a bad edit is always one blob download away from being undone.
//
// SEVERAL COPIES OF THE SERVER run at once on the live site, each knowing only
// what it read or wrote itself. So:
//  - reading: a copy reuses what it last read for a few seconds only, then reads
//    again. (Keeping it for good meant a price or discount-limit change never
//    reached the other copies.)
//  - changing: the change must be made on exactly what is stored now, or saving
//    would throw away somebody's earlier edit. See currentForWrite().
//
// Storage can keep serving the previous version of a replaced file for up to a
// minute, even with a cache-busting query. head() is not affected: it always
// says which version is current, and put() can be told to overwrite only that
// version (ifMatch).
//
// The catalog blob's pathname is stable (addRandomSuffix: false), so its URL is
// looked up once with list() — which has its own lag of 30-40 seconds — and
// reused after that.

import { put, list, head, BlobPreconditionFailedError } from "@vercel/blob";
import { getStaticCatalog } from "../data/catalogRegistry";

const CATALOG_PATH = "catalog/catalog.json";
const HISTORY_PREFIX = "catalog/history/";

const REFRESH_MS = 15000; // how long a server copy reuses what it last read
const PROPAGATION_MS = 90000; // after this long a replaced file is sure to be the new one everywhere
const RETRY_WAIT_MS = 2000;

let cachedCatalogUrl = null;
let known = null; // { catalog, etag, readAt } - etag only when it is certain which stored version this is

function isCloudConfigured() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

function bust(url) {
  return `${url}${url.includes("?") ? "&" : "?"}_cb=${Date.now()}`;
}

const timestamp = () => new Date(Date.now()).toISOString();
const fromCode = () => ({ ...getStaticCatalog(), source: "static", updatedAt: null });
const plainTag = (tag) => String(tag || "").replace(/^W\//, "").replace(/"/g, "");
const userError = (status, message) => Object.assign(new Error(message), { status });
const BUSY = "The catalogue was saved a moment ago and the new copy has not arrived yet, so nothing was changed. Try again in a minute.";

// Resolves the catalog blob's current URL. Uses the cached value if present;
// otherwise falls back to list() once to bootstrap it. Returns null if the
// blob genuinely doesn't exist yet (first-ever run before any save).
async function resolveCatalogUrl({ forceRefresh = false } = {}) {
  if (cachedCatalogUrl && !forceRefresh) return cachedCatalogUrl;

  const { blobs } = await list({ prefix: CATALOG_PATH, limit: 1 });
  if (!blobs || blobs.length === 0) {
    cachedCatalogUrl = null;
    return null;
  }
  cachedCatalogUrl = blobs[0].url;
  return cachedCatalogUrl;
}

// -> { data, etag } as storage serves it right now (maybe a slightly old version), or null if never saved
async function fetchStored() {
  let url = await resolveCatalogUrl();
  if (!url) return null;
  let res = await fetch(bust(url), { cache: "no-store" });
  if (!res.ok) {
    // Cached URL may be stale (e.g. store recreated) — re-bootstrap once
    // via list() before giving up.
    url = await resolveCatalogUrl({ forceRefresh: true });
    if (!url) return null;
    res = await fetch(bust(url), { cache: "no-store" });
    if (!res.ok) throw new Error(`Blob fetch failed: ${res.status}`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data.models)) {
    throw new Error("Malformed catalog blob (missing models array)");
  }
  return { data, etag: res.headers.get("etag") };
}

function remember(data, etag = null) {
  // storage can still hand out the previous version for a short while after a save: do not go backwards then
  const seen = String(known?.catalog.savedAt || "");
  if (seen > String(data.savedAt || "") && Date.now() - Date.parse(seen) < PROPAGATION_MS) {
    known.readAt = Date.now();
    return;
  }
  known = { catalog: { ...data, source: "blob", updatedAt: data.savedAt || timestamp() }, etag, readAt: Date.now() };
}

// Reads the current catalog. Falls back to what was last read, and further to
// the static .ts files (via getStaticCatalog()) if blob storage isn't
// configured, the blob doesn't exist yet, or nothing could ever be read — the
// app must never hard-fail just because the catalog blob had a bad moment. The
// static fallback is never remembered, so the next call tries the real read.
export async function getCatalog() {
  if (!isCloudConfigured()) return fromCode();
  if (known && Date.now() - known.readAt < REFRESH_MS) return known.catalog;

  try {
    const stored = await fetchStored();
    if (!stored) return known ? known.catalog : fromCode();
    remember(stored.data);
    return known.catalog;
  } catch (err) {
    console.error("catalogStore.getCatalog: could not read the catalog —", err.message);
    return known ? known.catalog : fromCode();
  }
}

// The version a change has to be made on: exactly what is stored now. -> { catalog, etag }
// Refuses (rather than guesses) when that cannot be had, so nothing is ever saved over a newer or unread catalogue.
async function currentForWrite() {
  if (!isCloudConfigured()) return { catalog: fromCode(), etag: null };

  const url = await resolveCatalogUrl();
  if (!url) return { catalog: fromCode(), etag: null }; // the first save ever

  for (let attempt = 0; ; attempt++) {
    const meta = await head(url);
    if (known?.etag === meta.etag) return { catalog: known.catalog, etag: meta.etag }; // this copy wrote it

    const stored = await fetchStored();
    if (!stored) throw userError(503, "The catalogue could not be read, so nothing was changed. Try again in a minute.");
    const current =
      plainTag(stored.etag) === plainTag(meta.etag) || Date.now() - new Date(meta.uploadedAt).getTime() > PROPAGATION_MS;
    if (current) return { catalog: { ...stored.data, source: "blob" }, etag: meta.etag };

    if (attempt >= 3) throw userError(409, BUSY);
    await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
  }
}

// Overwrites the live catalog, but only the version the change was based on.
async function writeCatalog(catalog, base) {
  if (!isCloudConfigured()) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not configured — cannot save catalog edits.");
  }
  if (!catalog || !Array.isArray(catalog.models)) {
    throw new Error("Refusing to save malformed catalog (missing models array).");
  }

  if (base.etag) {
    try {
      const stamp = timestamp().replace(/[:.]/g, "-");
      await put(`${HISTORY_PREFIX}${stamp}.json`, JSON.stringify(base.catalog, null, 2), {
        access: "public",
        contentType: "application/json",
      });
    } catch (err) {
      // Don't let a failed snapshot block the save itself, but make it loud.
      console.error("catalogStore: failed to snapshot previous version —", err.message);
    }
  }

  const savedAt = timestamp();
  const body = { ...catalog, savedAt };
  const blob = await put(CATALOG_PATH, JSON.stringify(body, null, 2), {
    access: "public",
    contentType: "application/json",
    addRandomSuffix: false,
    ...(base.etag ? { allowOverwrite: true, ifMatch: base.etag } : { allowOverwrite: false }),
  });

  cachedCatalogUrl = blob.url;
  known = { catalog: { ...body, source: "blob", updatedAt: savedAt }, etag: blob.etag, readAt: Date.now() };
}

// Serializes every catalog mutation through this in-process queue, so two
// near-simultaneous admin writes on this server copy can't race each other.
// Across server copies the ifMatch condition does that job: if somebody else
// saved in between, the change is made again on top of their version.
let writeQueue = Promise.resolve();

// mutator receives the current catalog (its own copy, so a failed change leaves
// nothing behind) and returns the changed catalog, or throws — e.g. a
// validation/conflict error. It can be called again if the save has to be
// redone. Resolves with what mutator returned; rejects with whatever it throws.
export function mutateCatalog(mutator) {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const base = await currentForWrite();
      const result = await mutator(JSON.parse(JSON.stringify(base.catalog)));
      try {
        await writeCatalog(result, base);
        return result;
      } catch (err) {
        if (!(err instanceof BlobPreconditionFailedError)) throw err;
        if (attempt >= 2) throw userError(409, BUSY);
      }
    }
  };
  const resultPromise = writeQueue.then(run, run);
  // Keep the queue alive even if this mutation fails, so later queued
  // mutations still run instead of getting stuck behind a rejected promise.
  writeQueue = resultPromise.then(
    () => undefined,
    () => undefined
  );
  return resultPromise;
}
