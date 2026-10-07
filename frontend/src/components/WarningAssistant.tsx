import { useState } from "react";
import { autoResolveReason } from "@orderwatch/shared";
import { useStore } from "../store";
import "./WarningAssistant.css";

type Result = { alertId: string; title: string; status: "handled" | "skipped" | "failed"; reason: string; draft?: string; demoMode?: boolean };
export function WarningAssistant() {
  const { alerts, actions, orders, supportingOrders, refresh, demoMode } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<Result[] | null>(null);
  const allOrders = [...new Map([...orders, ...supportingOrders].map(o => [o.key, o])).values()];
  const eligible = alerts.filter(a => !autoResolveReason(a, alerts, allOrders, actions)).length;
  async function run() {
    setBusy(true); setError(""); setResults(null);
    try {
      const response = await fetch("/api/alerts/auto-resolve", { method: "POST" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Assistant failed.");
      setResults(body.results);
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="card" aria-label="Routine update assistant">
    <h2>Handle routine updates</h2>
    <p>Prepare routine overdue-order follow-ups in one click. Critical issues, stock shortages, uncertain matches, and items already under review stay with you.</p>
    <p className="fine">Simulated only: prepares and records a customer follow-up. No messages, refunds, stock changes, or fulfillment updates. Handled warnings move to resolved history; order fulfillment stays unchanged.</p>
    {demoMode && <p className="pill pill-demo">Demo mode · prepared messages, no live AI</p>}
    <div className="actions-row">
      <button className="btn btn-primary" disabled={busy || eligible === 0} onClick={() => void run()}>{busy ? "Preparing updates…" : `Prepare ${eligible} update${eligible === 1 ? "" : "s"}`}</button>
      <span className="fine">{alerts.filter(a => a.severity === "critical").length} critical issue(s) reserved for manual review</span>
    </div>
    {busy && <div className="warning-assistant-loading" role="status" aria-live="polite">
      <progress className="warning-assistant-progress" aria-label="AI is processing warnings" />
      <p className="fine">Reviewing warnings and preparing follow-ups. Results will appear when processing finishes.</p>
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    {results && <div aria-live="polite">
      <p>{results.filter(r => r.status === "handled").length} resolved · {results.filter(r => r.status === "skipped").length} left alone · {results.filter(r => r.status === "failed").length} failed</p>
      {results.some(r => r.status === "failed") && <div className="callout callout-warn" role="alert">
        {[...new Set(results.filter(r => r.status === "failed").map(r => r.reason))].map(reason => <p key={reason}>{reason}</p>)}
        <a href="https://platform.claude.com/" target="_blank" rel="noreferrer">Open Claude Console</a>
      </div>}
      {results.map(r => <details key={r.alertId}><summary>{r.title} — {r.status === "handled" ? "resolved (simulated)" : r.status}</summary><p>{r.reason}</p>{r.draft && <><p className="fine">{r.demoMode ? "Prepared demo output" : "AI-generated follow-up"} · simulated, never sent</p><p style={{ whiteSpace: "pre-wrap" }}>{r.draft}</p></>}</details>)}
    </div>}
  </section>;
}
