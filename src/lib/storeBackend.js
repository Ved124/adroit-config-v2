// src/lib/storeBackend.js
// The tiny storage layer shared by the server-side stores (proformas, quote serial numbers):
//  - cloud (BLOB_READ_WRITE_TOKEN set): Vercel Blob, every path under a prefix of its own
//  - local (no token): plain files in a folder (git-ignored)
// Same interface for both, so the rules built on top (exclusive "reserve this number" files, newest-version-wins
// documents) are identical and can be tested on the local one.
import fs from "fs";
import path from "path";
import { put, list } from "@vercel/blob";

export const isCloud = () => !!process.env.BLOB_READ_WRITE_TOKEN;

export function makeBackend({ prefix: PREFIX, localRoot }) {
  // ------------------------------------------------------------------ local backend (files)
  const localFile = (p) => {
    const root = path.resolve(localRoot());
    const full = path.resolve(root, ...String(p).split("/"));
    if (full !== root && !full.startsWith(root + path.sep)) throw new Error("Invalid path.");
    return full;
  };
  const ensureDir = (file) => fs.mkdirSync(path.dirname(file), { recursive: true });

  const fsBackend = {
    async putText(p, text, { exclusive = false } = {}) {
      const file = localFile(p);
      ensureDir(file);
      try {
        fs.writeFileSync(file, text, exclusive ? { flag: "wx" } : undefined);
      } catch (e) {
        if (exclusive && e.code === "EEXIST") return { created: false };
        throw e;
      }
      return { created: true, path: p, url: null };
    },
    async putBuffer(p, buf) {
      const file = localFile(p);
      ensureDir(file);
      fs.writeFileSync(file, buf);
      return { created: true, path: p, url: null };
    },
    async list(prefix) {
      const base = localFile(prefix.replace(/\/$/, ""));
      const out = [];
      const walk = (dir, rel) => {
        if (!fs.existsSync(dir)) return;
        for (const name of fs.readdirSync(dir)) {
          const full = path.join(dir, name);
          const r = rel ? `${rel}/${name}` : name;
          if (fs.statSync(full).isDirectory()) walk(full, r);
          else out.push({ path: `${prefix.replace(/\/$/, "")}/${r}`, url: null, uploadedAt: fs.statSync(full).mtime.toISOString() });
        }
      };
      // a prefix may be a folder ("reserve/2026-27/") or the start of file names ("data/pi-abc__")
      if (fs.existsSync(base) && fs.statSync(base).isDirectory() && prefix.endsWith("/")) walk(base, "");
      else {
        const dir = path.dirname(localFile(prefix));
        const stem = path.basename(prefix);
        if (fs.existsSync(dir)) for (const name of fs.readdirSync(dir)) if (name.startsWith(stem) && fs.statSync(path.join(dir, name)).isFile()) out.push({ path: `${path.posix.dirname(prefix)}/${name}`, url: null, uploadedAt: fs.statSync(path.join(dir, name)).mtime.toISOString() });
      }
      return out;
    },
    async readText(entry) {
      const file = localFile(entry.path || entry);
      return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
    },
    async readBuffer(entry) {
      const file = localFile(entry.path || entry);
      return fs.existsSync(file) ? fs.readFileSync(file) : null;
    },
  };

  // ------------------------------------------------------------------ cloud backend (Vercel Blob)
  const bust = (url) => `${url}${url.includes("?") ? "&" : "?"}_cb=${Date.now()}`;
  const cloudBackend = {
    async putText(p, text, { exclusive = false, random = false } = {}) {
      try {
        const b = await put(PREFIX + p, text, {
          access: "public",
          contentType: "application/json",
          addRandomSuffix: random,
          allowOverwrite: !exclusive && !random,
        });
        return { created: true, path: b.pathname.slice(PREFIX.length), url: b.url };
      } catch (e) {
        if (exclusive && /already exists|exist/i.test(String(e && e.message))) return { created: false };
        throw e;
      }
    },
    async putBuffer(p, buf, { random = true } = {}) {
      const b = await put(PREFIX + p, buf, { access: "public", contentType: "application/pdf", addRandomSuffix: random, allowOverwrite: !random });
      return { created: true, path: b.pathname.slice(PREFIX.length), url: b.url };
    },
    async list(prefix) {
      const out = [];
      let cursor;
      for (let page = 0; page < 8; page++) {
        const r = await list({ prefix: PREFIX + prefix, limit: 1000, cursor });
        for (const b of r.blobs || []) out.push({ path: b.pathname.slice(PREFIX.length), url: b.url, uploadedAt: new Date(b.uploadedAt).toISOString() });
        if (!r.hasMore) break;
        cursor = r.cursor;
      }
      return out;
    },
    async readText(entry) {
      if (!entry.url) return null;
      const res = await fetch(bust(entry.url), { cache: "no-store" });
      return res.ok ? res.text() : null;
    },
    async readBuffer(entry) {
      if (!entry.url) return null;
      const res = await fetch(bust(entry.url), { cache: "no-store" });
      return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
    },
  };


  return () => (isCloud() ? cloudBackend : fsBackend);
}
