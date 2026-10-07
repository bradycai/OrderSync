import { useCallback, useEffect, useState } from "react";
import type { Channel, ChannelSyncState, SyncRun } from "@orderwatch/shared";
import { api } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { ChannelBadge } from "../components/ChannelBadge";
import { Icon } from "../components/Icon";

type ChannelRow = ChannelSyncState & { label: string; live: boolean };

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Never";

const duration = (run: SyncRun) =>
  run.finishedAt
    ? `${Math.max(1, Math.round((+new Date(run.finishedAt) - +new Date(run.startedAt)) / 1000))}s`
    : "running";

export function Sync() {
  const { can } = useAuth();
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.sync();
      setChannels(data.channels); setRuns(data.runs);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run(channel?: Channel) {
    setBusy(channel ?? "all"); setError(""); setNotice("");
    try {
      const { results } = await api.runSync(channel);
      const created = results.reduce((n, r) => n + r.created, 0);
      const updated = results.reduce((n, r) => n + r.updated, 0);
      const failed = results.filter((r) => r.status === "error");
      setNotice(failed.length
        ? `${failed.length} channel(s) failed: ${failed.map((f) => f.error).join("; ")}`
        : `Imported ${created} new order(s), updated ${updated}.`);
      await load();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  }

  async function toggle(channel: Channel, enabled: boolean) {
    setBusy(channel);
    try { await api.toggleSync(channel, enabled); await load(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(null); }
  }

  return (
    <div className="page sync-page">
      <header className="page-head head-with-action">
        <div>
          <p className="eyebrow">Sync</p>
          <h1>Channel sync</h1>
          <p className="sub">
            Incremental pulls per channel, deduped by the same channel + order ID rule
            the email import uses.
          </p>
        </div>
        {can("admin") && (
          <button className="btn btn-primary" disabled={busy !== null} onClick={() => run()}>
            <Icon name="sync" size={15} /> {busy === "all" ? "Syncing…" : "Sync all channels"}
          </button>
        )}
      </header>

      <div className="callout callout-warn">
        <strong>Sample connectors.</strong> No marketplace account is contacted and no
        credentials are configured — orders are generated locally so the pipeline can be
        exercised end to end. Each connector is one file implementing one interface, so a
        real Shopify or eBay client drops into the same engine.
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}

      <section className="card">
        <h2 className="section-title">Channels</h2>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Channel</th><th>Connection</th><th>Last run</th>
                <th>Result</th><th>Cursor</th><th />
              </tr>
            </thead>
            <tbody>
              {channels.map((c) => (
                <tr key={c.channel} className={c.lastStatus === "error" ? "row-critical" : undefined}>
                  <td><ChannelBadge channel={c.channel} /></td>
                  <td>
                    <span className={`status ${c.enabled ? "status-shipped" : "status-canceled"}`}>
                      {c.enabled ? "Enabled" : "Paused"}
                    </span>
                    {!c.live && <span className="pill pill-demo">sample feed</span>}
                  </td>
                  <td className="fine">{when(c.lastRunAt)}</td>
                  <td>
                    {c.lastStatus === "error"
                      ? <span className="error" title={c.lastError ?? ""}>
                          Failed ({c.consecutiveFailures}×)
                        </span>
                      : <span className="fine">{c.lastStatus ?? "not run yet"}</span>}
                  </td>
                  <td className="mono fine">{c.cursor ?? "—"}</td>
                  <td className="actions-cell">
                    {can("admin") && (
                      <>
                        <button className="text-button" disabled={busy !== null || !c.enabled}
                                onClick={() => run(c.channel)}>
                          {busy === c.channel ? "Syncing…" : "Sync now"}
                        </button>
                        <button className="text-button" disabled={busy !== null}
                                onClick={() => toggle(c.channel, !c.enabled)}>
                          {c.enabled ? "Pause" : "Resume"}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!can("admin") && (
          <p className="fine">Only an admin can trigger a sync or pause a channel.</p>
        )}
      </section>

      <section className="card">
        <h2 className="section-title">Recent runs</h2>
        <div className="table-scroll audit-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Started</th><th>Channel</th><th>Trigger</th><th>Status</th>
                <th className="num">New</th><th className="num">Updated</th><th>Took</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="fine">{when(r.startedAt)}</td>
                  <td><ChannelBadge channel={r.channel} /></td>
                  <td className="fine">{r.trigger}</td>
                  <td>
                    <span className={`status ${r.status === "error" ? "status-canceled" : "status-shipped"}`}>
                      {r.status}
                    </span>
                    {r.error && <div className="fine error">{r.error}</div>}
                  </td>
                  <td className="num">{r.created}</td>
                  <td className="num">{r.updated}</td>
                  <td className="fine">{duration(r)}</td>
                </tr>
              ))}
              {runs.length === 0 && <tr><td colSpan={7} className="empty">No sync runs yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
