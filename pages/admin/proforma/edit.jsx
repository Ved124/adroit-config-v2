// pages/admin/proforma/edit.jsx
// Create / open / issue a proforma invoice. Behind the admin login.
//   /admin/proforma/edit                 blank proforma
//   /admin/proforma/edit?lead=<url>      prefilled from a saved quotation (opened from the Leads Dashboard)
//   /admin/proforma/edit?id=<id>         an existing draft / issued / cancelled proforma
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import AdminLayout from "../../../components/admin/AdminLayout";
import ProformaPreview from "../../../components/proforma/ProformaPreview";
import { GST_STATES, MAX_ITEMS, calcForDoc, checkGstin, formatMoneyAuto, stateByCode, validateProforma } from "../../../src/lib/proforma/gst";
import { sellerSnapshot } from "../../../src/lib/proforma/settings";
import { blankDoc, blankLine, docFromLead, duplicateOf } from "../../../src/lib/proforma/fromQuote";
import { buildProformaPdf, downloadBlob } from "../../../src/lib/proforma/pdf";
import { recentById, rememberDoc } from "../../../src/lib/proforma/recent";

const card = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: 16, marginBottom: 14 };
const h3 = { fontSize: 13, fontWeight: 800, color: "#0f172a", marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.04em" };
const lab = { display: "block", fontSize: 11, fontWeight: 700, color: "#64748b", margin: "9px 0 4px" };
const inp = { width: "100%", padding: "7px 9px", borderRadius: 6, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box", background: "#fff" };
const btn = (bg, fg = "#fff", extra = {}) => ({ padding: "10px 18px", borderRadius: 8, background: bg, color: fg, border: "none", fontWeight: 700, fontSize: 13, cursor: "pointer", ...extra });
const STATUS = { draft: ["Draft", "#fef9c3", "#854d0e"], issued: ["Issued", "#dcfce7", "#166534"], cancelled: ["Cancelled", "#fee2e2", "#991b1b"] };

function isAllowedLeadUrl(u) {
  if (/^\/api\/downloads\/[^/]+\.json$/.test(u)) return true;
  try { return /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\//i.test(u); } catch { return false; }
}

// Keeps the delivery state (which decides the tax split) in step with the addresses
function normalize(d) {
  const b = d.buyer || {};
  const supply = b.sameAsBilling ? b.billing?.stateCode : b.shipping?.stateCode;
  return { ...d, placeOfSupplyStateCode: supply || "" };
}

export default function ProformaEditPage() {
  const router = useRouter();
  const [settings, setSettings] = useState(null);
  const [doc, setDoc] = useState(null);
  const [notes, setNotes] = useState([]);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState(null);
  const [loadError, setLoadError] = useState("");
  const loadedFor = useRef("");

  // ---------------------------------------------------------------- load
  useEffect(() => {
    if (!router.isReady) return;
    const { id, lead } = router.query;
    const key = `${id || ""}|${lead || ""}`;
    if (loadedFor.current === key) return;
    if (id && doc && doc.id === id) { loadedFor.current = key; return; }
    loadedFor.current = key;
    (async () => {
      try {
        const sres = await (await fetch("/api/admin/proforma/settings")).json();
        if (sres.error) throw new Error(sres.error);
        const st = sres.settings;
        setSettings(st);
        if (id) {
          let d = null;
          try { const r = await fetch(`/api/admin/proforma/get?id=${encodeURIComponent(id)}`); if (r.ok) d = (await r.json()).doc; } catch {}
          d = d || recentById(id);
          if (!d) throw new Error("This proforma was not found.");
          setDoc(normalize(d));
        } else if (lead) {
          const url = String(lead);
          if (!isAllowedLeadUrl(url)) throw new Error("That quotation link is not allowed.");
          const lr = await fetch(url);
          if (!lr.ok) throw new Error("Could not open the quotation.");
          const { doc: d, notes: n } = docFromLead(await lr.json(), st, { leadUrl: url });
          setDoc(normalize({ ...d, seller: sellerSnapshot(st) }));
          setNotes(n);
        } else {
          setDoc(normalize(blankDoc(st)));
        }
      } catch (e) {
        setLoadError(e.message || "Could not load.");
      }
    })();
  }, [router.isReady, router.query]); // eslint-disable-line react-hooks/exhaustive-deps

  const locked = !!doc && doc.status !== "draft";
  const viewDoc = useMemo(() => (doc && settings ? (locked ? doc : { ...doc, seller: sellerSnapshot(settings) }) : null), [doc, settings, locked]);
  const check = useMemo(() => (viewDoc ? validateProforma(viewDoc, viewDoc.seller) : { errors: [], warnings: [] }), [viewDoc]);
  const calc = useMemo(() => (viewDoc ? calcForDoc(viewDoc) : null), [viewDoc]);

  // ---------------------------------------------------------------- editing helpers
  const edit = useCallback((fn) => { setDoc((d) => normalize(fn(d))); setMsg(null); }, []);
  const setTop = (patch) => edit((d) => ({ ...d, ...patch }));
  const setBuyer = (patch) => edit((d) => ({ ...d, buyer: { ...d.buyer, ...patch } }));
  const setAddr = (which, patch) => edit((d) => ({ ...d, buyer: { ...d.buyer, [which]: { ...d.buyer[which], ...patch } } }));
  const setTerms = (patch) => edit((d) => ({ ...d, terms: { ...d.terms, ...patch } }));
  const setLine = (i, patch) => edit((d) => ({ ...d, lines: d.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));
  const addLine = () => edit((d) => ({ ...d, lines: [...d.lines, blankLine(settings)] }));
  const removeLine = (i) => edit((d) => ({ ...d, lines: d.lines.filter((_, k) => k !== i) }));
  const pickState = (which, code) => { const s = stateByCode(code); setAddr(which, { state: s ? s.name : "", stateCode: s ? s.code : "" }); };
  const onGstin = (v) => {
    const gstin = v.toUpperCase().replace(/\s+/g, "");
    const g = checkGstin(gstin);
    edit((d) => {
      const billing = { ...d.buyer.billing };
      if (g.valid && !billing.stateCode) { billing.stateCode = g.stateCode; billing.state = g.state; }
      return { ...d, buyer: { ...d.buyer, gstin, billing } };
    });
  };
  const toggleSame = (same) => edit((d) => ({ ...d, buyer: { ...d.buyer, sameAsBilling: same, shipping: same ? d.buyer.shipping : { ...d.buyer.billing } } }));

  // ---------------------------------------------------------------- saving
  const post = async (body, pdfBase64) => {
    const res = await fetch("/api/admin/proforma/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doc: body, pdfBase64 }) });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || "Save failed");
    return d.doc;
  };
  const adopt = (saved) => {
    loadedFor.current = `${saved.id}|`;
    setDoc(normalize(saved));
    rememberDoc(saved);
    if (router.query.id !== saved.id) router.replace(`/admin/proforma/edit?id=${saved.id}`, undefined, { shallow: true });
  };
  const run = async (kind, fn) => {
    setBusy(kind); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ type: "err", text: e.message || "Something went wrong." }); } finally { setBusy(""); }
  };

  const saveDraft = () => run("save", async () => {
    const saved = await post({ ...doc, seller: viewDoc.seller, status: "draft" });
    adopt(saved);
    setMsg({ type: "ok", text: "Draft saved." });
  });

  const issue = () => run("issue", async () => {
    if (check.errors.length) throw new Error("Please fix the points in red first.");
    let working = { ...doc, seller: viewDoc.seller };
    if (!working.piNumber) {
      const r = await fetch("/api/admin/proforma/reserve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: doc.piDate }) });
      const rd = await r.json();
      if (!r.ok) throw new Error(rd.error || "Could not get a PI number.");
      working = { ...working, piNumber: rd.piNumber };
      setDoc(normalize(working));
    }
    // keep the number with a saved draft first: if anything below fails, a retry reuses the same number
    working = await post({ ...working, status: "draft" });
    setDoc(normalize(working));
    const { blob, base64 } = await buildProformaPdf({ ...working, seller: viewDoc.seller }, { grouping: settings.grouping });
    const issued = await post({ ...working, status: "issued" }, base64);
    adopt(issued);
    downloadBlob(blob, `Proforma_${issued.piNumber}.pdf`);
    setMsg({ type: "ok", text: `Issued as ${issued.piNumber}. The PDF has been downloaded.` });
  });

  const cancelDoc = () => run("cancel", async () => {
    const reason = window.prompt(`Cancel proforma ${doc.piNumber}? It stays in the list as cancelled.\n\nReason (optional):`, "");
    if (reason === null) return;
    const saved = await post({ id: doc.id, status: "cancelled", cancelReason: reason });
    adopt(saved);
    setMsg({ type: "ok", text: "Proforma cancelled." });
  });

  const duplicate = () => run("save", async () => {
    const saved = await post(duplicateOf(doc, settings));
    loadedFor.current = "";
    adopt(saved);
    setMsg({ type: "ok", text: "A new draft was created from this proforma. Its PI number is given when you issue it." });
  });

  // ---------------------------------------------------------------- preview sizing
  const holder = useRef(null);
  const [previewW, setPreviewW] = useState(560);
  useEffect(() => {
    if (!holder.current || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setPreviewW(Math.max(360, Math.min(820, Math.floor(e.contentRect.width)))));
    ro.observe(holder.current);
    return () => ro.disconnect();
  }, [doc && true]);

  // ---------------------------------------------------------------- render
  if (loadError) {
    return (
      <AdminLayout title="Proforma">
        <div style={{ color: "#b91c1c", background: "#fef2f2", padding: 14, borderRadius: 8, fontSize: 14, marginBottom: 14 }}>{loadError}</div>
        <Link href="/admin/proforma" style={{ color: "#2563eb", fontWeight: 700 }}>← Back to Proforma Invoices</Link>
      </AdminLayout>
    );
  }
  if (!doc || !settings || !viewDoc) return <AdminLayout title="Proforma"><div style={{ color: "#64748b" }}>Loading...</div></AdminLayout>;

  const st = STATUS[doc.status] || STATUS.draft;
  const b = doc.buyer;
  const same = !!b.sameAsBilling;
  const supplyState = stateByCode(doc.placeOfSupplyStateCode);
  const taxText = !supplyState
    ? "Choose the delivery state to see the tax split."
    : calc.taxMode === "intra"
      ? `Delivery in ${supplyState.name} - same state as you, so CGST + SGST.`
      : `Delivery in ${supplyState.name} - another state, so IGST.`;
  const quoteDiff = doc.quote?.total > 0 && Math.abs(calc.taxable - doc.quote.total) > 1;
  const gstinInfo = checkGstin(b.gstin);
  const setupMissing = !settings.gstin || !settings.accountNo || !settings.ifsc;

  const presetSelect = (value, options, onPick) => (
    <select style={{ ...inp, marginBottom: 5 }} value="" onChange={(e) => e.target.value && onPick(e.target.value)}>
      <option value="">Pick a saved wording...</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );

  return (
    <AdminLayout title="" wide>
      <Head><title>{doc.piNumber ? `Proforma ${doc.piNumber}` : "New proforma"} - Machine Manager</title></Head>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
        <Link href="/admin/proforma" style={{ fontSize: 13, color: "#2563eb", textDecoration: "none" }}>← Proforma Invoices</Link>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: "#0f172a", margin: 0 }}>{doc.piNumber ? `Proforma ${doc.piNumber}` : "New proforma"}</h1>
        <span style={{ background: st[1], color: st[2], fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 99 }}>{st[0]}</span>
        <div style={{ flex: 1 }} />
        {doc.status === "draft" && (
          <>
            <button style={btn("#fff", "#0f172a", { border: "1px solid #cbd5e1" })} disabled={!!busy} onClick={saveDraft}>{busy === "save" ? "Saving..." : "Save draft"}</button>
            <button style={btn(check.errors.length || setupMissing ? "#94a3b8" : "#16a34a", "#fff", { cursor: check.errors.length || setupMissing ? "not-allowed" : "pointer" })} disabled={!!busy || check.errors.length > 0 || setupMissing} onClick={issue} title={check.errors.length ? "Fix the points in red first" : ""}>
              {busy === "issue" ? "Issuing..." : "Issue proforma & download PDF"}
            </button>
          </>
        )}
        {doc.status === "issued" && (
          <>
            <a style={{ ...btn("#2563eb"), textDecoration: "none" }} href={`/api/admin/proforma/file?id=${doc.id}`} target="_blank" rel="noreferrer">Download PDF</a>
            <button style={btn("#fff", "#0f172a", { border: "1px solid #cbd5e1" })} disabled={!!busy} onClick={duplicate}>Duplicate as new draft</button>
            <button style={btn("#fff", "#b91c1c", { border: "1px solid #fecaca" })} disabled={!!busy} onClick={cancelDoc}>Cancel proforma</button>
          </>
        )}
        {doc.status === "cancelled" && (
          <>
            <a style={{ ...btn("#fff", "#0f172a", { border: "1px solid #cbd5e1" }), textDecoration: "none" }} href={`/api/admin/proforma/file?id=${doc.id}`} target="_blank" rel="noreferrer">Download PDF</a>
            <button style={btn("#2563eb")} disabled={!!busy} onClick={duplicate}>Duplicate as new draft</button>
          </>
        )}
      </div>

      {msg && <div style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 8, fontSize: 13, background: msg.type === "ok" ? "#dcfce7" : "#fef2f2", color: msg.type === "ok" ? "#166534" : "#b91c1c" }}>{msg.text}</div>}
      {setupMissing && doc.status === "draft" && <div style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 8, fontSize: 13, background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a" }}>Your GSTIN and bank account are not set yet. <Link href="/admin/proforma/settings" style={{ color: "#1d4ed8", fontWeight: 700 }}>Open Proforma Settings</Link> to enter them once - you can still prepare the draft.</div>}
      {doc.status === "cancelled" && <div style={{ marginBottom: 12, padding: "10px 14px", borderRadius: 8, fontSize: 13, background: "#fef2f2", color: "#991b1b" }}>Cancelled{doc.cancelReason ? `: ${doc.cancelReason}` : ""}. The number {doc.piNumber} is kept for your records.</div>}
      {doc.duplicatedFrom && doc.status === "draft" && !doc.piNumber && <div style={{ marginBottom: 12, padding: "8px 14px", borderRadius: 8, fontSize: 12, background: "#eff6ff", color: "#1e40af" }}>Copied from {doc.duplicatedFrom}.</div>}
      {notes.map((n, i) => <div key={i} style={{ marginBottom: 8, padding: "8px 14px", borderRadius: 8, fontSize: 13, background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a" }}>{n}</div>)}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(430px, 560px) minmax(380px, 1fr)", gap: 22, alignItems: "start" }}>
        {/* ------------------------------------------------ form */}
        <fieldset disabled={locked || !!busy} style={{ border: "none", padding: 0, margin: 0, minWidth: 0 }}>
          <div style={card}>
            <div style={h3}>Proforma details</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label style={lab}>Proforma date</label><input style={inp} type="date" value={doc.piDate || ""} onChange={(e) => setTop({ piDate: e.target.value })} /></div>
              <div><label style={lab}>PI number</label><input style={{ ...inp, background: "#f8fafc" }} value={doc.piNumber || ""} placeholder="given when you issue" readOnly /></div>
              <div><label style={lab}>Quotation no.</label><input style={inp} value={doc.quote?.ref || ""} onChange={(e) => edit((d) => ({ ...d, quote: { ...d.quote, ref: e.target.value } }))} /></div>
              <div><label style={lab}>Quotation date</label><input style={inp} type="date" value={doc.quote?.date || ""} onChange={(e) => edit((d) => ({ ...d, quote: { ...d.quote, date: e.target.value } }))} /></div>
              <div><label style={lab}>Customer PO no. (optional)</label><input style={inp} value={doc.poNo || ""} onChange={(e) => setTop({ poNo: e.target.value })} /></div>
              <div><label style={lab}>PO date</label><input style={inp} type="date" value={doc.poDate || ""} onChange={(e) => setTop({ poDate: e.target.value })} /></div>
            </div>
            <div style={{ fontSize: 11, color: "#64748b", marginTop: 6 }}>The sheet prints "Order No" and its date from the customer PO when there is one, otherwise from the quotation.</div>
          </div>

          <div style={card}>
            <div style={h3}>Customer</div>
            <label style={lab}>Customer name</label>
            <input style={inp} value={b.billing.name} onChange={(e) => edit((d) => ({ ...d, buyer: { ...d.buyer, billing: { ...d.buyer.billing, name: e.target.value }, shipping: d.buyer.sameAsBilling ? d.buyer.shipping : d.buyer.shipping } }))} />
            <label style={lab}>GSTIN</label>
            <input style={{ ...inp, textTransform: "uppercase" }} value={b.gstin} maxLength={15} onChange={(e) => onGstin(e.target.value)} placeholder="e.g. 27AAAAA0000A1Z5" />
            {b.gstin && !gstinInfo.empty && (
              <div style={{ fontSize: 11, marginTop: 4, color: gstinInfo.valid && gstinInfo.checksumOk ? "#166534" : gstinInfo.valid ? "#92400e" : "#b91c1c" }}>
                {gstinInfo.valid ? (gstinInfo.checksumOk ? `Valid - ${gstinInfo.state}` : gstinInfo.message) : gstinInfo.message}
              </div>
            )}
            <label style={lab}>Office address</label>
            <textarea style={{ ...inp, minHeight: 70 }} value={b.billing.address} onChange={(e) => setAddr("billing", { address: e.target.value })} placeholder={"Plot no., road, area\nTown, district"} />
            <label style={lab}>Office state</label>
            <select style={inp} value={b.billing.stateCode || ""} onChange={(e) => pickState("billing", e.target.value)}>
              <option value="">Choose state...</option>
              {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </select>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "14px 0 4px" }}>
              <input type="checkbox" checked={same} onChange={(e) => toggleSame(e.target.checked)} /> Shipping address is the same as the office address
            </label>
            {!same && (
              <>
                <label style={lab}>Shipping name</label>
                <input style={inp} value={b.shipping.name} onChange={(e) => setAddr("shipping", { name: e.target.value })} />
                <label style={lab}>Shipping address</label>
                <textarea style={{ ...inp, minHeight: 70 }} value={b.shipping.address} onChange={(e) => setAddr("shipping", { address: e.target.value })} />
                <label style={lab}>Delivery state</label>
                <select style={inp} value={b.shipping.stateCode || ""} onChange={(e) => pickState("shipping", e.target.value)}>
                  <option value="">Choose state...</option>
                  {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
                </select>
              </>
            )}
            <div style={{ marginTop: 10, padding: "8px 10px", borderRadius: 6, background: supplyState ? "#eff6ff" : "#fffbeb", color: supplyState ? "#1e40af" : "#92400e", fontSize: 12 }}>{taxText}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div><label style={lab}>Contact person (not printed)</label><input style={inp} value={b.contact || ""} onChange={(e) => setBuyer({ contact: e.target.value })} /></div>
              <div><label style={lab}>Phone (not printed)</label><input style={inp} value={b.phone || ""} onChange={(e) => setBuyer({ phone: e.target.value })} /></div>
            </div>
          </div>

          <div style={card}>
            <div style={h3}>Items</div>
            {doc.lines.map((l, i) => {
              const row = calc.rows[i];
              return (
                <div key={i} style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, marginBottom: 10, background: "#f8fafc" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                    <span style={{ fontSize: 12, fontWeight: 800, color: "#475569" }}>Item {i + 1}</span>
                    {doc.lines.length > 1 && <button type="button" onClick={() => removeLine(i)} style={{ background: "none", border: "none", color: "#b91c1c", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>Remove</button>}
                  </div>
                  <textarea style={{ ...inp, minHeight: 56 }} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Description" />
                  <div style={{ display: "grid", gridTemplateColumns: "1.3fr 0.7fr 0.7fr 1.3fr 0.8fr", gap: 8 }}>
                    <div><label style={lab}>HSN/SAC</label><input style={inp} value={l.hsn} onChange={(e) => setLine(i, { hsn: e.target.value.replace(/\D/g, "") })} /></div>
                    <div><label style={lab}>Qty</label><input style={inp} type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></div>
                    <div><label style={lab}>Unit</label><input style={inp} value={l.uom} onChange={(e) => setLine(i, { uom: e.target.value.toUpperCase() })} /></div>
                    <div><label style={lab}>Rate (₹)</label><input style={inp} type="number" min="0" step="any" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></div>
                    <div><label style={lab}>GST %</label><input style={inp} type="number" min="0" max="28" step="any" value={l.taxRate} onChange={(e) => setLine(i, { taxRate: e.target.value })} /></div>
                  </div>
                  <div style={{ textAlign: "right", fontSize: 12, color: "#475569", marginTop: 6 }}>Taxable value: <b>{formatMoneyAuto(row ? row.taxable : 0, { grouping: settings.grouping })}</b></div>
                </div>
              );
            })}
            <button type="button" style={btn("#fff", "#2563eb", { border: "1px dashed #93c5fd", width: "100%" })} disabled={doc.lines.length >= MAX_ITEMS} onClick={addLine}>+ Add item</button>
            {quoteDiff && <div style={{ marginTop: 10, fontSize: 12, color: "#92400e", background: "#fffbeb", padding: "8px 10px", borderRadius: 6 }}>The quotation total was {formatMoneyAuto(doc.quote.total, { grouping: settings.grouping })} (before GST). This proforma's taxable total is {formatMoneyAuto(calc.taxable, { grouping: settings.grouping })}.</div>}
          </div>

          <div style={card}>
            <div style={h3}>Terms</div>
            <label style={lab}>Payment terms</label>
            {presetSelect(doc.terms.paymentTerms, settings.presets.paymentTerms, (v) => setTerms({ paymentTerms: v }))}
            <textarea style={{ ...inp, minHeight: 44 }} value={doc.terms.paymentTerms} onChange={(e) => setTerms({ paymentTerms: e.target.value })} />
            <label style={lab}>Delivery</label>
            {presetSelect(doc.terms.delivery, settings.presets.delivery, (v) => setTerms({ delivery: v }))}
            <input style={inp} value={doc.terms.delivery} onChange={(e) => setTerms({ delivery: e.target.value })} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 0 }}>
              <label style={lab}>Dispatch mode</label>
              {presetSelect(doc.terms.dispatchMode, settings.presets.dispatchModes, (v) => setTerms({ dispatchMode: v }))}
              <input style={inp} value={doc.terms.dispatchMode} onChange={(e) => setTerms({ dispatchMode: e.target.value.toUpperCase() })} />
              <label style={lab}>Remarks</label>
              {presetSelect(doc.terms.remarks, settings.presets.remarks, (v) => setTerms({ remarks: v }))}
              <textarea style={{ ...inp, minHeight: 44 }} value={doc.terms.remarks} onChange={(e) => setTerms({ remarks: e.target.value })} />
            </div>
          </div>
        </fieldset>

        {/* ------------------------------------------------ totals + preview */}
        <div style={{ position: "sticky", top: 12, maxHeight: "calc(100vh - 24px)", overflowY: "auto" }}>
          {doc.status === "draft" && (check.errors.length > 0 || check.warnings.length > 0) && (
            <div style={{ ...card, padding: 12 }}>
              {check.errors.map((e, i) => <div key={"e" + i} style={{ fontSize: 12, color: "#b91c1c", marginBottom: 3 }}>● {e}</div>)}
              {check.warnings.map((w, i) => <div key={"w" + i} style={{ fontSize: 12, color: "#92400e", marginBottom: 3 }}>▲ {w}</div>)}
            </div>
          )}
          <div style={{ ...card, padding: 12, display: "grid", gridTemplateColumns: "repeat(4, auto)", gap: "4px 18px", fontSize: 12, color: "#475569", justifyContent: "space-between" }}>
            <div>Taxable<br /><b style={{ color: "#0f172a", fontSize: 14 }}>{formatMoneyAuto(calc.taxable, { grouping: settings.grouping })}</b></div>
            <div>{calc.taxMode === "intra" ? "CGST + SGST" : "IGST"}<br /><b style={{ color: "#0f172a", fontSize: 14 }}>{formatMoneyAuto(calc.tax, { grouping: settings.grouping })}</b></div>
            <div>Round off<br /><b style={{ color: "#0f172a", fontSize: 14 }}>{calc.roundOff ? calc.roundOff.toFixed(2) : "0"}</b></div>
            <div>Invoice total<br /><b style={{ color: "#166534", fontSize: 15 }}>{formatMoneyAuto(calc.total, { grouping: settings.grouping })}</b></div>
          </div>
          <div ref={holder} style={{ width: "100%" }}>
            <div style={{ width: previewW, boxShadow: "0 2px 14px rgba(15,23,42,0.18)", background: "#fff", overflow: "hidden" }}>
              <ProformaPreview doc={viewDoc} grouping={settings.grouping} width={previewW} watermark={doc.status === "cancelled" ? "CANCELLED" : doc.status === "draft" && !doc.piNumber ? "DRAFT" : ""} />
            </div>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
