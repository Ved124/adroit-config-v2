// pages/login.jsx
// Sign in with a staff password, the kiosk PIN or the admin password (the code decides what you can open).
import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Head from "next/head";
import Link from "next/link";

// only a path on this site may be the "go back to" address
const safeNext = (n, fallback) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") ? n : fallback);

export default function Login() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);

  // Offer the way back only when it works. This route is locked by the same rule as the customer page, so a refusal
  // here means that link would only bring the visitor straight back to this screen.
  useEffect(() => {
    fetch("/api/access/me").then((r) => setCanGoBack(r.ok)).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/access/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Sign in failed.");
        setLoading(false);
        return;
      }
      const fallback = data.role === "admin" ? "/admin" : "/customer";
      window.location.assign(safeNext(router.query.next, fallback));
    } catch {
      setError("Network error - please try again.");
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "linear-gradient(160deg,#0f172a 0%,#1e293b 100%)", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'Inter', system-ui, sans-serif", padding: 16 }}>
      <Head><title>Sign in - Adroit Extrusion</title><meta name="robots" content="noindex" /></Head>
      <form onSubmit={submit} style={{ background: "#1e293b", border: "1px solid #334155", borderRadius: 16, padding: 32, width: 340, maxWidth: "100%" }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: "#94a3b8", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 6 }}>Adroit Extrusion</div>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: "#f8fafc", margin: "0 0 6px" }}>Machine Configurator</h1>
        <p style={{ color: "#94a3b8", fontSize: 13, marginBottom: 22 }}>Enter your staff password or kiosk PIN to continue.</p>
        <input
          type="password"
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Password / PIN"
          autoComplete="current-password"
          style={{ width: "100%", boxSizing: "border-box", padding: "11px 14px", borderRadius: 8, border: "1px solid #334155", background: "#0f172a", color: "#fff", fontSize: 15, marginBottom: 12 }}
        />
        {error && <div style={{ color: "#f87171", fontSize: 13, marginBottom: 12 }}>{error}</div>}
        <button
          type="submit"
          disabled={loading || !code}
          style={{ width: "100%", padding: "11px 14px", borderRadius: 8, border: "none", background: loading || !code ? "#334155" : "#2563eb", color: "#fff", fontWeight: 700, fontSize: 15, cursor: loading || !code ? "not-allowed" : "pointer" }}
        >
          {loading ? "Signing in..." : "Sign in"}
        </button>
        {canGoBack && (
          <Link href="/customer" style={{ display: "block", textAlign: "center", marginTop: 16, color: "#94a3b8", fontSize: 13, textDecoration: "none" }}>
            ← Back to Customer Details
          </Link>
        )}
      </form>
    </div>
  );
}
