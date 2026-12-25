import { useEffect, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import AdminLayout from "../../components/admin/AdminLayout";

const FAMILY_LABELS = {
  mono: "Monolayer",
  aba: "ABA / Co-ex",
  "3layer": "3-Layer",
  "5layer": "5-Layer",
};

function StatCard({ label, value }) {
  return (
    <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: "10px", padding: "16px", minWidth: "140px" }}>
      <div style={{ fontSize: "24px", fontWeight: 800, color: "#0f172a" }}>{value}</div>
      <div style={{ fontSize: "12px", color: "#64748b", marginTop: "4px" }}>{label}</div>
    </div>
  );
}

export default function AdminDashboard() {
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState("");
  const [lineup, setLineup] = useState(null); // how the 2026 line-up stands in the live catalogue
  const [lineupBusy, setLineupBusy] = useState(false);
  const [lineupMsg, setLineupMsg] = useState("");

  const loadLineup = () =>
    fetch("/api/admin/lineup").then((r) => r.json()).then((d) => setLineup(d.error ? null : d)).catch(() => {});
  const saveLineup = async () => {
    if (!window.confirm("Save the 2026 line-up into the live catalogue?\n\nThe 40 new models and their add-on prices become editable here. A copy of the current catalogue is kept first, and the older models stay hidden but available for old quotations.")) return;
    setLineupBusy(true);
    setLineupMsg("");
    try {
      const res = await fetch("/api/admin/lineup", { method: "POST" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Could not save.");
      setLineupMsg(d.alreadySaved ? "Already saved - nothing to change." : `Saved. The catalogue now has ${d.after.models} models (${d.after.newModels} new, ${d.after.retired} kept hidden for old quotations). A copy of the previous catalogue was kept.`);
      fetch(`/api/catalog?t=${Date.now()}`).then((r) => r.json()).then(setCatalog).catch(() => {});
      loadLineup();
    } catch (e) {
      setLineupMsg(e.message);
    } finally {
      setLineupBusy(false);
    }
  };

  useEffect(() => {
    fetch(`/api/catalog?t=${Date.now()}`)
      .then((r) => r.json())
      .then(setCatalog)
      .catch(() => setError("Failed to load catalog"));
    loadLineup();
  }, []);

  const modelsByFamily = {};
  (catalog?.models || []).forEach((m) => {
    modelsByFamily[m.machineType] = (modelsByFamily[m.machineType] || 0) + 1;
  });
  const componentCategoryCount = Object.keys(catalog?.components || {}).length;
  const addonCategoryCount = Object.keys(catalog?.addons || {}).length;

  return (
    <AdminLayout title="Machine Manager">
      <Head>
        <title>Machine Manager</title>
      </Head>

      {error && <div style={{ color: "#dc2626", marginBottom: "16px" }}>{error}</div>}
      {!catalog && !error && <div style={{ color: "#64748b" }}>Loading...</div>}

      {catalog && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", marginBottom: "28px" }}>
            <StatCard label="Total Models" value={catalog.models.length} />
            {Object.entries(modelsByFamily).map(([type, count]) => (
              <StatCard key={type} label={FAMILY_LABELS[type] || type} value={count} />
            ))}
            <StatCard label="Component Categories" value={componentCategoryCount} />
            <StatCard label="Addon Categories" value={addonCategoryCount} />
          </div>

          {lineup && (
            <div style={{ background: lineup.saved ? "#f0fdf4" : "#fffbeb", border: `1px solid ${lineup.saved ? "#bbf7d0" : "#fde68a"}`, borderRadius: "10px", padding: "16px 18px", marginBottom: "24px", maxWidth: "720px" }}>
              <div style={{ fontSize: "13px", fontWeight: 800, color: "#0f172a", marginBottom: "4px" }}>2026 model line-up</div>
              <div style={{ fontSize: "12px", color: "#475569", marginBottom: lineup.saved ? 0 : "12px" }}>
                {lineup.saved
                  ? `Saved in the live catalogue: ${lineup.newModels} new models are editable here, ${lineup.retired} older models are kept hidden for old quotations.`
                  : "The new models are shown to customers already, but they are not in the live catalogue yet, so they cannot be edited here. Saving adds them (a copy of the current catalogue is kept first) and keeps the older models hidden for old quotations."}
              </div>
              {!lineup.saved && (
                <button onClick={saveLineup} disabled={lineupBusy} style={{ padding: "9px 18px", borderRadius: "8px", background: lineupBusy ? "#93c5fd" : "#2563eb", color: "#fff", border: "none", fontWeight: 700, fontSize: "13px", cursor: lineupBusy ? "not-allowed" : "pointer" }}>
                  {lineupBusy ? "Saving..." : "Save the 2026 line-up into the live catalogue"}
                </button>
              )}
              {lineupMsg && <div style={{ fontSize: "12px", marginTop: "10px", color: /^Saved|Already/.test(lineupMsg) ? "#166534" : "#b91c1c", fontWeight: 600 }}>{lineupMsg}</div>}
            </div>
          )}

          <div style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "24px" }}>
            Source: {catalog.source === "blob" ? "live catalog (admin-edited)" : "static defaults (no edits saved yet)"}
            {catalog.updatedAt && ` · last updated ${new Date(catalog.updatedAt).toLocaleString()}`}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px" }}>
            <Link
              href="/admin/models"
              style={{ display: "block", background: "#fff", border: "1px solid #e2e8f0", borderRadius: "12px", padding: "20px", textDecoration: "none" }}
            >
              <div style={{ fontSize: "16px", fontWeight: 800, color: "#0f172a", marginBottom: "4px" }}>🏭 Machine Models</div>
              <div style={{ fontSize: "13px", color: "#64748b" }}>Create, edit, duplicate, or delete machine model presets.</div>
            </Link>
            <Link
              href="/admin/components"
              style={{ display: "block", background: "#fff", border: "1px solid #e2e8f0", borderRadius: "12px", padding: "20px", textDecoration: "none" }}
            >
              <div style={{ fontSize: "16px", fontWeight: 800, color: "#0f172a", marginBottom: "4px" }}>🔧 Components & Addons</div>
              <div style={{ fontSize: "13px", color: "#64748b" }}>Edit core components and optional addons across every category.</div>
            </Link>
            <Link
              href="/admin/leads"
              style={{ display: "block", background: "#fff", border: "1px solid #e2e8f0", borderRadius: "12px", padding: "20px", textDecoration: "none" }}
            >
              <div style={{ fontSize: "16px", fontWeight: 800, color: "#0f172a", marginBottom: "4px" }}>📋 Leads Dashboard</div>
              <div style={{ fontSize: "13px", color: "#64748b" }}>View saved customer quotations and proposals.</div>
            </Link>
            <Link
              href="/admin/settings"
              style={{ display: "block", background: "#fff", border: "1px solid #e2e8f0", borderRadius: "12px", padding: "20px", textDecoration: "none" }}
            >
              <div style={{ fontSize: "16px", fontWeight: 800, color: "#0f172a", marginBottom: "4px" }}>⚙️ Settings</div>
              <div style={{ fontSize: "13px", color: "#64748b" }}>Business rules like the export price markup.</div>
            </Link>
          </div>
        </>
      )}
    </AdminLayout>
  );
}
