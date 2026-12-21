// pages/admin/proforma/settings.jsx
// One-time setup for the proforma maker: company details printed on it, GSTIN, bank account, wordings, PI number format.
// Behind the admin login. Saved in the proforma store, never in the public catalogue.
import { useEffect, useMemo, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import AdminLayout from "../../../components/admin/AdminLayout";
import { checkGstin, financialYear, formatPiNumber, toISODate } from "../../../src/lib/proforma/gst";

const card = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: 22, marginBottom: 18, maxWidth: 780 };
const h2 = { fontSize: 14, fontWeight: 700, color: "#0f172a", marginBottom: 4 };
const hint = { fontSize: 12, color: "#64748b", marginBottom: 14 };
const label = { display: "block", fontSize: 12, fontWeight: 700, color: "#64748b", margin: "12px 0 5px" };
const input = { width: "100%", padding: "8px 10px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 14, boxSizing: "border-box" };
const lines = (t) => String(t || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

export default function ProformaSettingsPage() {
  const [s, setS] = useState(null);
  const [serial, setSerial] = useState(null);
  const [text, setText] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // a late answer must never overwrite what the person has already started typing (React may run this effect twice)
    let alive = true;
    fetch("/api/admin/proforma/settings")
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.error) throw new Error(d.error);
        const st = d.settings;
        setS({ ...st, nextSerial: d.serial?.next ?? st.nextSerial });
        setSerial(d.serial);
        setText({
          address: (st.addressLines || []).join("\n"),
          paymentTerms: (st.presets?.paymentTerms || []).join("\n"),
          delivery: (st.presets?.delivery || []).join("\n"),
          dispatchModes: (st.presets?.dispatchModes || []).join("\n"),
          remarks: (st.presets?.remarks || []).join("\n"),
        });
      })
      .catch((e) => alive && setError(e.message || "Could not load the settings."));
    return () => { alive = false; };
  }, []);

  const set = (k, v) => { setS((p) => ({ ...p, [k]: v })); setSaved(false); };
  const setT = (k, v) => { setText((p) => ({ ...p, [k]: v })); setSaved(false); };
  const g = useMemo(() => (s ? checkGstin(s.gstin) : null), [s]);
  const example = useMemo(() => {
    if (!s) return "";
    try { return formatPiNumber({ pattern: s.piPattern, date: toISODate(), serial: Number(s.nextSerial) || 1, serialDigits: Number(s.serialDigits) || 2 }); } catch { return ""; }
  }, [s]);

  const save = async () => {
    setSaving(true); setError(""); setSaved(false);
    try {
      const payload = {
        ...s,
        addressLines: lines(text.address),
        presets: { paymentTerms: lines(text.paymentTerms), delivery: lines(text.delivery), dispatchModes: lines(text.dispatchModes), remarks: lines(text.remarks) },
      };
      const res = await fetch("/api/admin/proforma/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ settings: payload }) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Save failed");
      setS({ ...d.settings, nextSerial: d.serial?.next ?? d.settings.nextSerial });
      setSerial(d.serial);
      setSaved(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout title="Proforma Settings">
      <Head><title>Proforma Settings - Machine Manager</title></Head>
      <div style={{ marginBottom: 16 }}>
        <Link href="/admin/proforma" style={{ fontSize: 13, color: "#2563eb", textDecoration: "none" }}>← Proforma Invoices</Link>
      </div>
      {error && <div style={{ color: "#dc2626", marginBottom: 16, padding: "10px 14px", background: "#fef2f2", borderRadius: 8, fontSize: 13, maxWidth: 780 }}>{error}</div>}
      {!s ? (
        <div style={{ color: "#64748b" }}>{error ? "" : "Loading..."}</div>
      ) : (
        <>
          <div style={card}>
            <div style={h2}>Company details on the proforma</div>
            <div style={hint}>Printed at the top of every proforma.</div>
            <label style={label}>Company name</label>
            <input style={input} value={s.companyName} onChange={(e) => set("companyName", e.target.value)} />
            <label style={label}>Address (one line per row)</label>
            <textarea style={{ ...input, minHeight: 80 }} value={text.address} onChange={(e) => setT("address", e.target.value)} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div><label style={label}>Email</label><input style={input} value={s.email} onChange={(e) => set("email", e.target.value)} /></div>
              <div><label style={label}>Website</label><input style={input} value={s.website} onChange={(e) => set("website", e.target.value)} /></div>
            </div>
          </div>

          <div style={card}>
            <div style={h2}>GSTIN and bank account</div>
            <div style={hint}>Printed at the bottom of every proforma. Your state is read from the GSTIN and decides CGST + SGST or IGST.</div>
            <label style={label}>Company GSTIN</label>
            <input style={{ ...input, textTransform: "uppercase" }} value={s.gstin} maxLength={15} onChange={(e) => set("gstin", e.target.value.toUpperCase())} />
            {s.gstin && g && (
              <div style={{ fontSize: 12, marginTop: 5, color: g.valid && g.checksumOk ? "#166534" : "#b91c1c" }}>
                {g.valid && g.checksumOk ? `Valid - state: ${g.state} (${g.stateCode})` : g.message || "Check the last character."}
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div><label style={label}>Bank name</label><input style={input} value={s.bankName} onChange={(e) => set("bankName", e.target.value)} placeholder="e.g. KOTAK BANK" /></div>
              <div><label style={label}>Branch (optional)</label><input style={input} value={s.branch} onChange={(e) => set("branch", e.target.value)} /></div>
              <div><label style={label}>Account number</label><input style={input} value={s.accountNo} onChange={(e) => set("accountNo", e.target.value)} /></div>
              <div><label style={label}>IFSC code</label><input style={{ ...input, textTransform: "uppercase" }} value={s.ifsc} maxLength={11} onChange={(e) => set("ifsc", e.target.value.toUpperCase())} /></div>
            </div>
          </div>

          <div style={card}>
            <div style={h2}>Signature and stamp</div>
            <div style={hint}>Shown at the bottom right, next to the signatory line.</div>
            <div style={{ display: "flex", gap: 28, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={!!s.useSignature} onChange={(e) => set("useSignature", e.target.checked)} /> Signature
                <img src={s.signatureImage} alt="" style={{ height: 40 }} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={!!s.useStamp} onChange={(e) => set("useStamp", e.target.checked)} /> Company stamp
                <img src={s.stampImage} alt="" style={{ height: 44 }} />
              </label>
            </div>
            <label style={label}>Text under the signature</label>
            <input style={{ ...input, maxWidth: 300 }} value={s.signatoryLabel} onChange={(e) => set("signatoryLabel", e.target.value)} />
          </div>

          <div style={card}>
            <div style={h2}>Defaults for new items</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 12 }}>
              <div><label style={label}>HSN/SAC code</label><input style={input} value={s.defaultHsn} onChange={(e) => set("defaultHsn", e.target.value)} /></div>
              <div><label style={label}>GST %</label><input style={input} type="number" min="0" max="28" step="0.5" value={s.defaultTaxRate} onChange={(e) => set("defaultTaxRate", e.target.value)} /></div>
              <div><label style={label}>Unit</label><input style={input} value={s.defaultUom} onChange={(e) => set("defaultUom", e.target.value)} /></div>
              <div>
                <label style={label}>Amounts shown as</label>
                <select style={input} value={s.grouping} onChange={(e) => set("grouping", e.target.value)}>
                  <option value="intl">1,681,500.00 (as now)</option>
                  <option value="indian">16,81,500.00</option>
                </select>
              </div>
            </div>
          </div>

          <div style={card}>
            <div style={h2}>PI numbering</div>
            <div style={hint}>Every number is handed out once by the server, so two people can never get the same one. The serial restarts at 1 each April (financial year).</div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 12 }}>
              <div><label style={label}>Number format</label><input style={input} value={s.piPattern} onChange={(e) => set("piPattern", e.target.value)} /></div>
              <div><label style={label}>Serial digits</label><input style={input} type="number" min="1" max="6" value={s.serialDigits} onChange={(e) => set("serialDigits", e.target.value)} /></div>
              <div><label style={label}>Next serial {serial?.fy ? `(FY ${serial.fy})` : ""}</label><input style={input} type="number" min="1" value={s.nextSerial} onChange={(e) => set("nextSerial", e.target.value)} /></div>
            </div>
            <div style={{ fontSize: 12, color: "#64748b", marginTop: 8 }}>
              Use {"{YY}"} year, {"{YYYY}"} full year, {"{DD}"} day, {"{MM}"} month, {"{SERIAL}"} running number. The next proforma issued today would be <b style={{ color: "#0f172a" }}>{example}</b>
              {serial ? ` (${serial.issuedThisYear} issued so far this financial year).` : "."}
            </div>
          </div>

          <div style={card}>
            <div style={h2}>Wordings to pick from</div>
            <div style={hint}>One wording per line. The first line of each is used for a new proforma; the others appear as suggestions you can pick, and you can always type something different on the proforma.</div>
            {[["paymentTerms", "Payment terms"], ["delivery", "Delivery"], ["dispatchModes", "Dispatch mode"], ["remarks", "Remarks"]].map(([k, l]) => (
              <div key={k}>
                <label style={label}>{l}</label>
                <textarea style={{ ...input, minHeight: 60 }} value={text[k] || ""} onChange={(e) => setT(k, e.target.value)} />
              </div>
            ))}
          </div>

          <div style={{ maxWidth: 780, display: "flex", alignItems: "center", gap: 12 }}>
            <button onClick={save} disabled={saving} style={{ padding: "10px 22px", borderRadius: 8, background: saving ? "#93c5fd" : "#2563eb", color: "#fff", border: "none", fontWeight: 700, fontSize: 14, cursor: saving ? "not-allowed" : "pointer" }}>
              {saving ? "Saving..." : "Save settings"}
            </button>
            {saved && <span style={{ fontSize: 13, color: "#166534", fontWeight: 700 }}>✓ Saved</span>}
          </div>
        </>
      )}
    </AdminLayout>
  );
}
