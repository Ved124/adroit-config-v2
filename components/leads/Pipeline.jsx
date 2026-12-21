// components/leads/Pipeline.jsx
// The follow-up pipeline on the leads dashboard: status, follow-up date and owner of every quotation, the counts strip,
// and the history / notes window. The data comes from /api/pipeline (see src/lib/pipeline.js).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Modal } from "../ui/Modal";
import { PIPELINE_STATUSES, followUpState, isClosed, statusInfo } from "../../src/lib/pipeline";

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// -------------------------------------------------------------- data
export function usePipeline() {
  const [current, setCurrent] = useState({});
  const [meta, setMeta] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/pipeline");
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not load the follow-up pipeline.");
      // keep what this browser has just changed: the stored list can take a moment to catch up
      setCurrent((prev) => {
        const next = { ...d.current };
        for (const [k, v] of Object.entries(prev)) if (v.local && (!next[k] || v.ts >= next[k].ts)) next[k] = v;
        return next;
      });
      setMeta(d.meta || {});
      setProblem("");
    } catch (e) {
      setProblem(e.message);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // one change to a lead; shown at once, saved in the background, put back if the save fails
  const change = useCallback(async (key, patch, note = "") => {
    const before = current[key];
    const base = before || { status: "new", followUp: "", owner: "" };
    const next = { ...base, ...patch, ts: Date.now(), local: true, count: (base.count || 0) + 1 };
    setCurrent((c) => ({ ...c, [key]: next }));
    try {
      const res = await fetch("/api/pipeline", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, status: next.status, followUp: next.followUp, owner: next.owner, note }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save the change.");
      setProblem("");
      return true;
    } catch (e) {
      setCurrent((c) => { const n = { ...c }; if (before) n[key] = before; else delete n[key]; return n; });
      setProblem(e.message);
      return false;
    }
  }, [current]);

  return { current, meta, loaded, problem, change, reload: load };
}

// -------------------------------------------------------------- small controls
const sel = { fontSize: 12, fontWeight: 700, borderRadius: 6, padding: "5px 6px", border: "1.5px solid transparent", cursor: "pointer", fontFamily: "inherit" };

export function StatusSelect({ value, onChange }) {
  const s = statusInfo(value);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ ...sel, background: s.bg, color: s.fg }} aria-label="Status">
      {PIPELINE_STATUSES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
    </select>
  );
}

const DUE = {
  overdue: { border: "#fca5a5", bg: "#fef2f2", fg: "#b91c1c", label: "Overdue" },
  today: { border: "#fcd34d", bg: "#fffbeb", fg: "#92400e", label: "Today" },
  soon: { border: "#cbd5e1", bg: "#fff", fg: "#334155", label: "" },
  later: { border: "#e2e8f0", bg: "#fff", fg: "#334155", label: "" },
  none: { border: "#e2e8f0", bg: "#fff", fg: "#94a3b8", label: "" },
};
export function FollowUpInput({ value, status, onChange }) {
  const st = followUpState(value, status, todayIso());
  const c = DUE[st];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <input type="date" value={value || ""} disabled={isClosed(status)} onChange={(e) => onChange(e.target.value)} aria-label="Next follow-up"
        style={{ fontSize: 12, padding: "4px 6px", borderRadius: 6, border: `1.5px solid ${c.border}`, background: c.bg, color: c.fg, fontFamily: "inherit", width: 124 }} />
      {c.label && <span style={{ fontSize: 10, fontWeight: 800, color: c.fg, textTransform: "uppercase", letterSpacing: "0.05em" }}>{c.label}</span>}
    </div>
  );
}

export function OwnerInput({ value, onCommit, listId }) {
  const [text, setText] = useState(value || "");
  useEffect(() => setText(value || ""), [value]);
  return (
    <input
      list={listId}
      value={text}
      placeholder="who follows up"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { const t = text.trim(); if (t !== (value || "")) onCommit(t); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      aria-label="Owner"
      style={{ fontSize: 12, padding: "5px 7px", borderRadius: 6, border: "1.5px solid #e2e8f0", width: 110, fontFamily: "inherit" }}
    />
  );
}

// -------------------------------------------------------------- the strip of counts that also filters
export function PipelineStrip({ counts, dueCount, overdueCount, filter, setFilter }) {
  const chip = (id, label, n, bg, fg, extra = "") => {
    const on = filter === id;
    return (
      <button key={id} onClick={() => setFilter(on ? "all" : id)} title={extra}
        style={{ border: on ? `2px solid ${fg}` : "2px solid transparent", background: bg, color: fg, borderRadius: 10, padding: "8px 14px", cursor: "pointer", textAlign: "left", fontFamily: "inherit", minWidth: 92 }}>
        <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>{n}</div>
        <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.9 }}>{label}</div>
      </button>
    );
  };
  return (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
      {chip("due", "Follow-ups due", dueCount, overdueCount ? "#fef2f2" : "#fffbeb", overdueCount ? "#b91c1c" : "#92400e", `${overdueCount} overdue`)}
      {PIPELINE_STATUSES.map((s) => chip(s.id, s.label, counts[s.id] || 0, s.bg, s.fg))}
      {filter !== "all" && (
        <button onClick={() => setFilter("all")} style={{ alignSelf: "center", background: "none", border: "none", color: "#2563eb", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>Show all</button>
      )}
    </div>
  );
}

// -------------------------------------------------------------- history and notes
export function HistoryModal({ open, onClose, leadKey, title, current, onAddNote }) {
  const [rows, setRows] = useState(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    if (!leadKey) return;
    try {
      const res = await fetch(`/api/pipeline?key=${encodeURIComponent(leadKey)}`);
      const d = await res.json();
      setRows(d.history || []);
    } catch { setRows([]); }
  }, [leadKey]);
  useEffect(() => { if (open) { setRows(null); setNote(""); load(); } }, [open, load]);
  const submit = async () => {
    if (!note.trim()) return;
    setSaving(true);
    const ok = await onAddNote(leadKey, note.trim());
    setSaving(false);
    if (ok) { setNote(""); setTimeout(load, 400); }
  };
  const when = (r) => { const d = new Date(r.at || r.ts); return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); };
  return (
    <Modal open={open} onClose={onClose} title={title || "History"}>
      <div style={{ padding: 8 }}>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (e.g. called, wants 3-layer)" maxLength={600}
            onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
            style={{ flex: 1, padding: "9px 12px", borderRadius: 8, border: "1.5px solid #cbd5e1", fontSize: 13, fontFamily: "inherit" }} />
          <button onClick={submit} disabled={saving || !note.trim()} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: saving || !note.trim() ? "#93c5fd" : "#2563eb", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Add note</button>
        </div>
        <div style={{ maxHeight: 340, overflowY: "auto" }}>
          {rows === null ? <p style={{ color: "#64748b", fontSize: 13 }}>Loading...</p> : rows.length === 0 ? <p style={{ color: "#94a3b8", fontSize: 13 }}>No changes yet. The lead is still "New".</p> : (
            [...rows].reverse().map((r, i) => {
              const s = statusInfo(r.status);
              return (
                <div key={`${r.ts}-${i}`} style={{ borderBottom: "1px solid #f1f5f9", padding: "9px 2px" }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ background: s.bg, color: s.fg, fontSize: 11, fontWeight: 800, padding: "2px 8px", borderRadius: 99 }}>{s.label}</span>
                    {r.followUp && <span style={{ fontSize: 11, color: "#475569" }}>follow up {r.followUp}</span>}
                    {r.owner && <span style={{ fontSize: 11, color: "#475569" }}>· {r.owner}</span>}
                    <span style={{ marginLeft: "auto", fontSize: 11, color: "#94a3b8" }}>{when(r)}{r.by ? ` · ${r.by}` : ""}</span>
                  </div>
                  {r.note && <div style={{ fontSize: 13, color: "#0f172a", marginTop: 4, whiteSpace: "pre-wrap" }}>{r.note}</div>}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
