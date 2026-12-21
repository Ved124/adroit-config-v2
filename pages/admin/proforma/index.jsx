// pages/admin/proforma/index.jsx
// All proformas: open, download the PDF, start a new one. Behind the admin login.
import { useEffect, useMemo, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import AdminLayout from "../../../components/admin/AdminLayout";
import { fmtDMY, formatMoneyAuto } from "../../../src/lib/proforma/gst";
import { loadRecent } from "../../../src/lib/proforma/recent";

const BADGE = {
  draft: { bg: "#fef9c3", fg: "#854d0e", label: "Draft" },
  issued: { bg: "#dcfce7", fg: "#166534", label: "Issued" },
  cancelled: { bg: "#fee2e2", fg: "#991b1b", label: "Cancelled" },
};
const th = { textAlign: "left", fontSize: 11, fontWeight: 700, color: "#64748b", padding: "9px 12px", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e2e8f0", whiteSpace: "nowrap" };
const td = { fontSize: 13, color: "#0f172a", padding: "10px 12px", borderBottom: "1px solid #f1f5f9", verticalAlign: "middle" };

export default function ProformaListPage() {
  const [docs, setDocs] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");

  useEffect(() => {
    let alive = true;
    Promise.all([fetch("/api/admin/proforma/list").then((r) => r.json()), fetch("/api/admin/proforma/settings").then((r) => r.json())])
      .then(([l, st]) => {
        if (!alive) return;
        if (l.error) throw new Error(l.error);
        // the cloud list can lag a minute behind a save, so what this browser saved recently is merged in
        const byId = new Map((l.docs || []).map((d) => [d.id, d]));
        for (const d of loadRecent()) {
          const have = byId.get(d.id);
          if (!have || String(d.updatedAt) > String(have.updatedAt)) byId.set(d.id, { id: d.id, status: d.status, piNumber: d.piNumber || "", piDate: d.piDate || "", buyerName: d.buyer?.billing?.name || "", buyerState: d.buyer?.billing?.state || "", total: d.totals?.total ?? 0, quoteRef: d.quote?.ref || "", updatedAt: d.updatedAt || "", hasPdf: !!(d.pdfUrl || d.pdfPath) });
        }
        setDocs([...byId.values()].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))));
        setSettings(st.settings);
      })
      .catch((e) => alive && setError(e.message || "Could not load the proformas."));
    return () => { alive = false; };
  }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (docs || []).filter((d) => (status === "all" || d.status === status) && (!t || [d.piNumber, d.buyerName, d.quoteRef, d.buyerState].some((x) => String(x || "").toLowerCase().includes(t))));
  }, [docs, q, status]);

  const needsSetup = settings && (!settings.gstin || !settings.accountNo || !settings.ifsc);

  return (
    <AdminLayout title="Proforma Invoices" wide>
      <Head><title>Proforma Invoices - Machine Manager</title></Head>
      {needsSetup && (
        <div style={{ background: "#fffbeb", border: "1px solid #fde68a", color: "#92400e", padding: "12px 16px", borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
          Before you can issue a proforma, enter your GSTIN and bank account once in <Link href="/admin/proforma/settings" style={{ color: "#1d4ed8", fontWeight: 700 }}>Proforma Settings</Link>.
        </div>
      )}
      {error && <div style={{ color: "#dc2626", marginBottom: 16, padding: "10px 14px", background: "#fef2f2", borderRadius: 8, fontSize: 13 }}>{error}</div>}

      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        <Link href="/admin/proforma/edit" style={{ padding: "9px 16px", borderRadius: 8, background: "#2563eb", color: "#fff", fontWeight: 700, fontSize: 13, textDecoration: "none" }}>+ New blank proforma</Link>
        <Link href="/admin/leads" style={{ padding: "9px 16px", borderRadius: 8, background: "#fff", color: "#0f172a", border: "1px solid #cbd5e1", fontWeight: 600, fontSize: 13, textDecoration: "none" }}>From a quotation (Leads Dashboard)</Link>
        <Link href="/admin/proforma/settings" style={{ padding: "9px 16px", borderRadius: 8, background: "#fff", color: "#0f172a", border: "1px solid #cbd5e1", fontWeight: 600, fontSize: 13, textDecoration: "none" }}>⚙ Settings</Link>
        <div style={{ flex: 1 }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number, customer, quote..." style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, width: 260 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13 }}>
          <option value="all">All</option><option value="draft">Drafts</option><option value="issued">Issued</option><option value="cancelled">Cancelled</option>
        </select>
      </div>

      <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, overflow: "hidden" }}>
        {!docs ? (
          <div style={{ padding: 24, color: "#64748b", fontSize: 13 }}>{error ? "" : "Loading..."}</div>
        ) : shown.length === 0 ? (
          <div style={{ padding: 28, color: "#64748b", fontSize: 13 }}>{docs.length ? "Nothing matches your search." : "No proformas yet. Start with a blank one, or open a quotation from the Leads Dashboard and choose Proforma."}</div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr><th style={th}>PI No.</th><th style={th}>Date</th><th style={th}>Customer</th><th style={th}>State</th><th style={{ ...th, textAlign: "right" }}>Invoice total</th><th style={th}>Quotation</th><th style={th}>Status</th><th style={th} /></tr>
            </thead>
            <tbody>
              {shown.map((d) => {
                const b = BADGE[d.status] || BADGE.draft;
                return (
                  <tr key={d.id}>
                    <td style={{ ...td, fontWeight: 700 }}>{d.piNumber || <span style={{ color: "#94a3b8", fontWeight: 400 }}>not numbered yet</span>}</td>
                    <td style={td}>{fmtDMY(d.piDate)}</td>
                    <td style={td}>{d.buyerName || "-"}</td>
                    <td style={td}>{d.buyerState || "-"}</td>
                    <td style={{ ...td, textAlign: "right" }}>{d.total ? formatMoneyAuto(d.total) : "-"}</td>
                    <td style={{ ...td, color: "#475569" }}>{d.quoteRef || "-"}</td>
                    <td style={td}><span style={{ background: b.bg, color: b.fg, fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 99 }}>{b.label}</span></td>
                    <td style={{ ...td, whiteSpace: "nowrap", textAlign: "right" }}>
                      <Link href={`/admin/proforma/edit?id=${d.id}`} style={{ color: "#2563eb", fontWeight: 700, fontSize: 13, textDecoration: "none", marginRight: 14 }}>Open</Link>
                      {d.hasPdf && <a href={`/api/admin/proforma/file?id=${d.id}`} target="_blank" rel="noreferrer" style={{ color: "#0f172a", fontWeight: 600, fontSize: 13, textDecoration: "none" }}>PDF</a>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </AdminLayout>
  );
}
