import React, { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '../../components/ui/Modal';
import { normalizeWhatsAppPhone } from '../../src/utils/whatsapp';
import { enquiryKey, followUpState, shortMoney } from '../../src/lib/pipeline';
import { FollowUpInput, HistoryModal, OwnerInput, PipelineStrip, StatusSelect, todayIso, usePipeline } from '../../components/leads/Pipeline';

function buildFollowUpMessage({ name, model }) {
  return `Hi ${name || "there"}, just following up on the quotation we shared for the Adroit Extrusion ${model || "machine"}. Wanted to check if you had a chance to go through it — happy to answer any questions or make changes if needed.

Let us know how you'd like to proceed.

Regards,
Adroit Extrusion`;
}

function parseFilename(filename) {
  // Expected: AE_DOM_MIX_01_fghj_NoCity_992337.json  →  ref=AE_DOM_MIX_01, company=fghj, city=NoCity, ts=992337
  const base = filename.replace(/\.(json|pdf)$/, '');
  const parts = base.split('_');
  // Last part is timestamp (6 digits), second-to-last is city
  const ts = parts[parts.length - 1];
  const city = parts[parts.length - 2] === 'NoCity' ? '—' : parts[parts.length - 2];
  
  // A quotation number made since each quotation got its own number has 5 parts:
  // AE_DOM_U800_1001_01 (number, then the revision 01/02...). Older ones have 4: AE_DOM_U800_01.
  const newStyle = parts.length > 7 && /^(\d{4,8}|[A-Z]{1,2}\d{3,8}|X[0-9A-Z]{7})$/.test(parts[3]) && /^\d{2}$/.test(parts[4]);
  const refParts = newStyle ? 5 : 4;

  // The user explicitly requested not to change Quote Ref, so we keep the legacy extraction for older files.
  const ref = newStyle ? parts.slice(0, refParts).join('_') : parts.slice(0, parts.length - 3).join('_');
  
  // Fix the company extraction: we know Quote Ref standard format is usually 4 parts (e.g. AE_DOM_XXXX_XX).
  // Everything between the end of the reference and the city is the actual company name.
  let company = '—';
  if (parts.length > refParts + 1) {
    company = parts.slice(refParts, parts.length - 2).join(' ').trim() || '—';
  } else {
    company = parts[parts.length - 3] || '—';
  }

  return { ref, company, city, ts };
}

export default function LeadsDashboard() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [serverInfo, setServerInfo] = useState(null);
  const [search, setSearch] = useState('');
  const [backingUp, setBackingUp] = useState(false);
  const [backupResult, setBackupResult] = useState(null);
  const [backupError, setBackupError] = useState('');
  const [waFollowUp, setWaFollowUp] = useState(null); // { waPhone, phoneDisplay, message } once a lead's data is fetched
  const [followUpLoadingUrl, setFollowUpLoadingUrl] = useState(null); // blob.url currently being fetched
  const [followUpError, setFollowUpError] = useState('');

  useEffect(() => {
    fetch('/api/server-info')
      .then(res => res.json())
      .then(setServerInfo)
      .catch(e => console.error("Server Info Error:", e));

    fetch('/api/list-leads')
      .then(res => res.json())
      .then(data => {
        if (data.error && data.blobs?.length === 0) {
          setError(data.error);
        } else {
          setLeads(data.blobs || []);
        }
      })
      .catch(() => setError('Failed to load leads'))
      .finally(() => setLoading(false));
  }, []);

  // follow-up pipeline: status, follow-up date and owner of each quotation
  const pipe = usePipeline();
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | a status | 'due'
  const [historyFor, setHistoryFor] = useState(null); // { key, title }
  const today = todayIso();
  const baseOf = (b) => (b.pathname || '').replace(/^data\//, '').replace(/\.json$/, '');
  const stateOf = (b) => pipe.current[enquiryKey(baseOf(b))] || { status: 'new', followUp: '', owner: '' };
  const isDue = (b) => { const st = stateOf(b); const f = followUpState(st.followUp, st.status, today); return f === 'overdue' || f === 'today'; };

  // saved file names have "_" where a company name has spaces or a quote number has "/": compare words only
  const words = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const query = words(search);
  const filtered = leads.filter(b => {
    if (search.trim() && !(query && words(b.pathname).includes(query))) return false;
    if (statusFilter === 'all') return true;
    if (statusFilter === 'due') return isDue(b);
    return stateOf(b).status === statusFilter;
  });
  const statusCounts = {};
  let dueCount = 0, overdueCount = 0;
  for (const b of leads) {
    const st = stateOf(b);
    statusCounts[st.status] = (statusCounts[st.status] || 0) + 1;
    const f = followUpState(st.followUp, st.status, today);
    if (f === 'overdue') { dueCount++; overdueCount++; } else if (f === 'today') dueCount++;
  }
  const owners = [...new Set(Object.values(pipe.current).map(c => c.owner).filter(Boolean))].sort();

  const handleBackup = async () => {
    setBackingUp(true);
    setBackupError('');
    setBackupResult(null);
    try {
      const res = await fetch('/api/backup-leads', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup failed');
      setBackupResult(data);
    } catch (e) {
      setBackupError(e.message);
    } finally {
      setBackingUp(false);
    }
  };

  const handleFollowUp = async (blob) => {
    setFollowUpError('');
    setFollowUpLoadingUrl(blob.url);
    try {
      const res = await fetch(blob.url);
      if (!res.ok) throw new Error('Failed to load lead data');
      const data = await res.json();
      const c = data.customer || {};
      const name = c.contact_name || c.name || '';
      const phone = c.phone || c.mobile || '';
      const model =
        data._restore?.selectedMachineModelLabel ||
        data.machine?.label ||
        data.selectedMachine?.label ||
        '';

      const waPhone = normalizeWhatsAppPhone(phone);
      if (!waPhone) {
        setFollowUpError('This lead has no usable phone number saved — follow up manually.');
        return;
      }

      setWaFollowUp({
        waPhone,
        phoneDisplay: '+' + waPhone,
        message: buildFollowUpMessage({ name, model }),
      });
    } catch (e) {
      setFollowUpError('Could not load this lead\'s details — try again.');
    } finally {
      setFollowUpLoadingUrl(null);
    }
  };

  return (
    <div className="leads-page" style={{ padding: '32px 40px', fontFamily: "'Inter', system-ui, sans-serif", maxWidth: '1500px', margin: '0 auto', background: '#f8fafc', minHeight: '100vh' }}>
      <Head>
        <title>Exhibition Leads — Adroit Configurator</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap" rel="stylesheet" />
      </Head>

      {/* on a phone: less side space, and the wide table scrolls sideways on its own */}
      <style>{`@media (max-width: 760px) { .leads-page { padding: 20px 14px !important; } }`}</style>

      {/* Header */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
        <div>
          <h1 style={{ color: '#0f172a', margin: 0, fontSize: '22px', fontWeight: '800', letterSpacing: '-0.02em' }}>
            Exhibition Leads
          </h1>
          <p style={{ color: '#64748b', margin: '4px 0 0', fontSize: '13px' }}>
            All JSON configurations auto-saved during the exhibition
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>

          <a href="/api/export-contacts" style={{
            textDecoration: 'none', color: 'white', fontWeight: '700',
            fontSize: '13px', padding: '8px 18px',
            border: '1.5px solid #0f172a', borderRadius: '8px',
            background: '#0f172a', transition: 'all 0.15s'
          }}>
            📇 Export All Contacts (VCF)
          </a>

          <Link href="/customer" style={{
            textDecoration: 'none', color: '#0f172a', fontWeight: '700',
            fontSize: '13px', padding: '8px 18px',
            border: '1.5px solid #cbd5e1', borderRadius: '8px',
            background: 'white', transition: 'all 0.15s'
          }}>
            ← Back to Configurator
          </Link>
          <button
            onClick={async () => {
              await fetch('/api/access/logout', { method: 'POST' });
              window.location.assign('/login');
            }}
            title="Sign out of this browser"
            style={{
              color: '#b91c1c', fontWeight: '700', fontSize: '13px', padding: '8px 16px',
              border: '1.5px solid #fecaca', borderRadius: '8px', background: 'white', cursor: 'pointer'
            }}
          >
            Log out
          </button>
        </div>
      </div>


      {/* Server info banner */}
      {serverInfo && (
        serverInfo.mode === 'local' ? (
          <div style={{
            background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '10px',
            padding: '16px 20px', marginBottom: '24px'
          }}>
            <div style={{ display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 260px' }}>
                <p style={{ margin: '0 0 6px', fontWeight: '700', color: '#1e40af', fontSize: '14px' }}>
                  📡 Exhibition WiFi Mode — Local Server
                </p>
                <p style={{ margin: '0 0 8px', color: '#1e3a8a', fontSize: '13px' }}>
                  Open this URL on any device connected to the same WiFi:
                </p>
                <code style={{
                  background: 'white', padding: '6px 14px', borderRadius: '6px',
                  fontSize: '17px', fontWeight: '800', color: '#1e40af',
                  border: '1px solid #bfdbfe', display: 'inline-block'
                }}>
                  {serverInfo.url}
                </code>
                <p style={{ margin: '8px 0 0', color: '#64748b', fontSize: '11px', fontStyle: 'italic' }}>
                  Keep this laptop running. Leads are stored locally and will not be lost on refresh.
                </p>
              </div>
              <div style={{
                background: 'white', border: '1px solid #bfdbfe', borderRadius: '10px',
                padding: '10px', textAlign: 'center', flex: '0 0 auto'
              }}>
                <QRCodeSVG value={serverInfo.url} size={110} />
                <p style={{ margin: '6px 0 0', color: '#1e40af', fontSize: '10px', fontWeight: '700' }}>
                  Scan to open on a device
                </p>
              </div>
            </div>
            <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #bfdbfe' }}>
              <button
                onClick={handleBackup}
                disabled={backingUp}
                style={{
                  background: backingUp ? '#93c5fd' : '#1e40af', color: 'white',
                  border: 'none', borderRadius: '8px', padding: '8px 16px',
                  fontSize: '13px', fontWeight: '700', cursor: backingUp ? 'not-allowed' : 'pointer'
                }}
              >
                {backingUp ? 'Backing up…' : '☁️ Backup Leads to Cloud'}
              </button>
              <p style={{ margin: '8px 0 0', color: '#64748b', fontSize: '11px' }}>
                Leads only live on this laptop until backed up — run this at the end of each day (or anytime) to copy everything to Vercel Blob. Safe to click repeatedly; already-backed-up leads are skipped.
              </p>
              {backupResult && (
                <p style={{ margin: '8px 0 0', color: '#166534', fontSize: '12px', fontWeight: '700' }}>
                  ✓ Backed up {backupResult.uploaded} new lead{backupResult.uploaded === 1 ? '' : 's'}
                  {backupResult.skipped > 0 ? ` (${backupResult.skipped} already backed up)` : ''}.
                </p>
              )}
              {backupError && (
                <p style={{ margin: '8px 0 0', color: '#dc2626', fontSize: '12px', fontWeight: '700' }}>
                  {backupError}
                </p>
              )}
            </div>
          </div>
        ) : (
          <div style={{
            background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px',
            padding: '12px 20px', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '10px'
          }}>
            <span style={{ fontSize: '20px' }}>☁️</span>
            <p style={{ fontSize: '13px', margin: 0, color: '#166534', fontWeight: '600' }}>
              Connected to <strong>Vercel Cloud Storage</strong> — leads sync across all devices globally.
            </p>
          </div>
        )
      )}

      {/* Follow-up pipeline */}
      {pipe.problem && <p style={{ color: '#b91c1c', fontWeight: '600', fontSize: '13px', marginBottom: '10px' }}>{pipe.problem}</p>}
      {!loading && leads.length > 0 && (
        <PipelineStrip counts={statusCounts} dueCount={dueCount} overdueCount={overdueCount} filter={statusFilter} setFilter={setStatusFilter} />
      )}
      <datalist id="lead-owners">{owners.map(o => <option key={o} value={o} />)}</datalist>

      {/* Search */}
      <input
        placeholder="Search by company name, ref no, or city…"
        value={search}
        onChange={e => setSearch(e.target.value)}
        style={{
          width: '100%', padding: '10px 14px', marginBottom: '20px',
          border: '1.5px solid #e2e8f0', borderRadius: '8px',
          fontSize: '13px', background: 'white', boxSizing: 'border-box',
          outline: 'none', fontFamily: 'inherit'
        }}
      />

      {loading && <p style={{ color: '#64748b' }}>Loading leads…</p>}
      {error && <p style={{ color: '#dc2626', fontWeight: '600' }}>{error}</p>}

      {!loading && filtered.length === 0 && !error && (
        <div style={{ textAlign: 'center', padding: '60px 0', color: '#94a3b8' }}>
          <div style={{ fontSize: '40px', marginBottom: '12px' }}>📭</div>
          <p style={{ fontWeight: '600', fontSize: '15px' }}>No leads found yet.</p>
          <p style={{ fontSize: '13px' }}>Leads will appear here after visitors scan their QR flyers.</p>
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <>
          <p style={{ fontSize: '12px', color: '#94a3b8', marginBottom: '10px' }}>{filtered.length} lead{filtered.length !== 1 ? 's' : ''} found</p>
          <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: '0 6px' }}>
            <thead>
              <tr style={{ textAlign: 'left' }}>
                {['Date / Time', 'Company', 'City', 'Quote Ref', 'Value', 'Status', 'Follow-up', 'Owner', 'Actions'].map(h => (
                  <th key={h} style={{
                    padding: '8px 12px', color: '#64748b', fontWeight: '700',
                    fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.06em',
                    borderBottom: '1.5px solid #e2e8f0'
                  }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((blob) => {
                const filename = blob.pathname.replace('data/', '');
                const { ref, company, city } = parseFilename(filename);
                const downloadUrl = `${blob.url}?download=1`;
                const dateObj = new Date(blob.uploadedAt);
                const dateStr = dateObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                const timeStr = dateObj.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
                // Detect machine type from ref prefix
                const base = baseOf(blob);
                const key = enquiryKey(base);
                const st = pipe.current[key] || { status: 'new', followUp: '', owner: '' };
                const meta = pipe.meta[base];
                const due = followUpState(st.followUp, st.status, today);
                const isMixer = ref.toLowerCase().includes('mix');
                const machineTag = isMixer ? 'MIXER' : 'EXTRUSION';
                const tagColor = isMixer ? '#7c3aed' : '#dc2626';
                const tagBg = isMixer ? '#f5f3ff' : '#fef2f2';

                return (
                  <tr key={blob.url} style={{ background: 'white', borderRadius: '10px', boxShadow: due === 'overdue' ? 'inset 4px 0 0 #ef4444, 0 1px 2px rgba(0,0,0,0.05)' : due === 'today' ? 'inset 4px 0 0 #f59e0b, 0 1px 2px rgba(0,0,0,0.05)' : '0 1px 2px rgba(0,0,0,0.05)' }}>
                    <td style={{ padding: '12px 12px', fontSize: '12px', color: '#475569', whiteSpace: 'nowrap' }}>
                      <strong style={{ display: 'block', color: '#0f172a', fontSize: '13px' }}>{dateStr}</strong>
                      {timeStr}
                    </td>
                    <td style={{ padding: '12px', fontSize: '14px', fontWeight: '700', color: '#0f172a' }}>
                      {company}
                      <span style={{
                        marginLeft: '8px', fontSize: '9px', fontWeight: '800',
                        background: tagBg, color: tagColor,
                        padding: '2px 6px', borderRadius: '4px', verticalAlign: 'middle',
                        textTransform: 'uppercase', letterSpacing: '0.05em'
                      }}>{machineTag}</span>
                    </td>
                    <td style={{ padding: '12px', fontSize: '13px', color: '#64748b' }}>{city}</td>
                    <td style={{ padding: '12px', fontSize: '12px', color: '#334155', fontFamily: 'monospace', fontWeight: '600' }}>{ref}</td>
                    <td style={{ padding: '12px', fontSize: '12px', color: '#334155', whiteSpace: 'nowrap' }}>
                      {meta ? (
                        <>
                          <strong style={{ display: 'block', color: '#0f172a', fontSize: '13px' }}>{shortMoney(meta.value, meta.currency)}</strong>
                          {meta.discount > 0 && (
                            <span style={{ fontSize: '11px', fontWeight: '700', color: meta.flag === 2 ? '#b91c1c' : meta.flag === 1 ? '#166534' : '#64748b' }}
                              title={meta.flag === 2 ? 'Discount above the limit and not approved' : meta.flag === 1 ? 'Discount above the limit, approved' : 'Discount'}>
                              {meta.discount}% off{meta.flag === 2 ? ' ⚠ not approved' : meta.flag === 1 ? ' ✓ approved' : ''}
                            </span>
                          )}
                        </>
                      ) : <span style={{ color: '#cbd5e1' }}>-</span>}
                    </td>
                    <td style={{ padding: '12px' }}>
                      <StatusSelect value={st.status} onChange={(v) => pipe.change(key, { status: v })} />
                    </td>
                    <td style={{ padding: '12px' }}>
                      <FollowUpInput value={st.followUp} status={st.status} onChange={(v) => pipe.change(key, { followUp: v })} />
                    </td>
                    <td style={{ padding: '12px' }}>
                      <OwnerInput value={st.owner} listId="lead-owners" onCommit={(v) => pipe.change(key, { owner: v })} />
                    </td>
                    <td style={{ padding: '12px' }}>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <Link
                          href={`/customer?loadUrl=${encodeURIComponent(blob.url)}`}
                          style={{
                            background: '#10b981', color: 'white',
                            padding: '6px 14px', borderRadius: '6px',
                            textDecoration: 'none', fontSize: '12px', fontWeight: '700',
                            display: 'inline-block', whiteSpace: 'nowrap'
                          }}
                        >
                          ✎ Fill Lead
                        </Link>
                        <button
                          onClick={() => setHistoryFor({ key, title: `${company} - ${ref}` })}
                          title="Notes and history of this lead"
                          style={{
                            background: '#fff', color: '#334155', border: '1.5px solid #cbd5e1',
                            padding: '6px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: '700',
                            cursor: 'pointer', whiteSpace: 'nowrap'
                          }}
                        >
                          💬 Notes{st.count ? ` (${st.count})` : ''}
                        </button>
                        <Link
                          href={`/admin/proforma/edit?lead=${encodeURIComponent(blob.url)}`}
                          title="Make a proforma invoice from this quotation"
                          style={{
                            background: '#7c3aed', color: 'white',
                            padding: '6px 14px', borderRadius: '6px',
                            textDecoration: 'none', fontSize: '12px', fontWeight: '700',
                            display: 'inline-block', whiteSpace: 'nowrap'
                          }}
                        >
                          🧾 Proforma
                        </Link>
                        <a
                          href={downloadUrl}
                          download={filename}
                          style={{
                            background: '#0f172a', color: 'white',
                            padding: '6px 14px', borderRadius: '6px',
                            textDecoration: 'none', fontSize: '12px', fontWeight: '700',
                            display: 'inline-block', whiteSpace: 'nowrap'
                          }}
                        >
                          ↓ JSON
                        </a>
                        {/* PDF link — same base name but .pdf extension */}
                        <a
                          href={blob.url.replace('.json', '.pdf').replace('?download=1', '')}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            background: '#dc2626', color: 'white',
                            padding: '6px 14px', borderRadius: '6px',
                            textDecoration: 'none', fontSize: '12px', fontWeight: '700',
                            display: 'inline-block', whiteSpace: 'nowrap'
                          }}
                        >
                          ↗ PDF
                        </a>
                        <button
                          onClick={() => handleFollowUp(blob)}
                          disabled={followUpLoadingUrl === blob.url}
                          style={{
                            background: followUpLoadingUrl === blob.url ? '#86efac' : '#16a34a',
                            color: 'white', border: 'none',
                            padding: '6px 14px', borderRadius: '6px',
                            fontSize: '12px', fontWeight: '700',
                            cursor: followUpLoadingUrl === blob.url ? 'not-allowed' : 'pointer',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {followUpLoadingUrl === blob.url ? '…' : '📱 Follow Up'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        </>
      )}

      {followUpError && (
        <div
          onClick={() => setFollowUpError('')}
          style={{
            position: 'fixed', bottom: '20px', right: '20px', maxWidth: '320px',
            background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b',
            padding: '12px 16px', borderRadius: '10px', fontSize: '13px',
            fontWeight: '600', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
            zIndex: 200,
          }}
        >
          {followUpError} <span style={{ opacity: 0.6 }}>(tap to dismiss)</span>
        </div>
      )}

      <HistoryModal
        open={!!historyFor}
        onClose={() => setHistoryFor(null)}
        leadKey={historyFor?.key}
        title={historyFor?.title}
        current={historyFor ? pipe.current[historyFor.key] : null}
        onAddNote={(key, note) => pipe.change(key, {}, note)}
      />

      <Modal open={!!waFollowUp} onClose={() => setWaFollowUp(null)} title="Follow Up via WhatsApp">
        <div className="flex flex-col p-2">
          <a
            href={waFollowUp ? `https://wa.me/${waFollowUp.waPhone}?text=${encodeURIComponent(waFollowUp.message)}` : "#"}
            target="_blank"
            rel="noreferrer"
            className="w-full text-center bg-green-600 hover:bg-green-500 text-white font-bold py-3 rounded-xl mb-3"
          >
            📱 Open WhatsApp Chat
          </a>
          <p className="text-xs text-gray-500 mb-4 text-center">
            If that doesn't open a chat, copy the message below and paste it manually — click a box to select all, then Ctrl+C (Cmd+C on Mac).
          </p>

          <label className="text-xs font-semibold text-gray-500 uppercase mb-1">Customer's number</label>
          <input
            readOnly
            value={waFollowUp?.phoneDisplay || ""}
            onClick={(e) => e.target.select()}
            className="w-full font-mono font-bold text-sm border border-gray-300 rounded-lg px-3 py-2 mb-4 bg-gray-50"
          />

          <label className="text-xs font-semibold text-gray-500 uppercase mb-1">Message</label>
          <textarea
            readOnly
            rows={6}
            value={waFollowUp?.message || ""}
            onClick={(e) => e.target.select()}
            className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 mb-2 bg-gray-50 leading-relaxed"
          />

          <button onClick={() => setWaFollowUp(null)} className="text-indigo-600 font-bold self-center mt-2">Close</button>
        </div>
      </Modal>

      <div style={{ marginTop: '40px', textAlign: 'center', color: '#cbd5e1', fontSize: '11px', fontWeight: '600' }}>
        ADROIT EXTRUSION © {new Date().getFullYear()}
      </div>
    </div>
  );
}
