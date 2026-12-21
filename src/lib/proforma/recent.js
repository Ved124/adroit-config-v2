// src/lib/proforma/recent.js   (browser only)
// The cloud file list can lag up to a minute behind a save, so the proformas this browser saved lately are kept here
// and merged into the list / used when opening one. Holds the last few only.
const KEY = "adroit_pi_recent_v1";

export function loadRecent() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function rememberDoc(doc) {
  try {
    if (!doc || !doc.id) return;
    const rest = loadRecent().filter((d) => d.id !== doc.id);
    localStorage.setItem(KEY, JSON.stringify([doc, ...rest].slice(0, 15)));
  } catch {
    /* storage full or blocked: the server copy is the real one */
  }
}

export function recentById(id) {
  return loadRecent().find((d) => d.id === id) || null;
}
