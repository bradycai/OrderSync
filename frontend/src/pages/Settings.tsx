import { useEffect, useState } from "react";
import {
  CHANNELS, CHANNEL_LABELS, DEFAULT_SETTINGS, type WorkspaceSettings,
} from "@orderwatch/shared";
import { api } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { Icon } from "../components/Icon";

/**
 * Two kinds of setting, kept visibly apart: your own appearance choices,
 * which affect nobody else, and workspace rules, which change how the app
 * behaves for the whole team and are therefore admin-only.
 */
export function Settings() {
  const { user, preferences, setPreferences, can } = useAuth();
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
  const [draft, setDraft] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!can("admin")) return;
    api.admin.settings()
      .then(({ settings }) => { setSettings(settings); setDraft(settings); })
      .catch((e) => setError(e.message));
  }, [can]);

  const dirty = settings && JSON.stringify(settings) !== JSON.stringify(draft);

  async function save() {
    setSaving(true); setError(""); setNotice("");
    try {
      const { settings } = await api.admin.saveSettings(draft);
      setSettings(settings); setDraft(settings);
      setNotice("Saved. These rules apply to everyone in the workspace.");
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }

  const num = (key: keyof WorkspaceSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setDraft((d) => ({ ...d, [key]: Number(e.target.value) }));

  return (
    <div className="page settings-page">
      <header className="page-head">
        <p className="eyebrow">Settings</p>
        <h1>Settings</h1>
        <p className="sub">Signed in as {user?.name} · {user?.email}</p>
      </header>

      <section className="card">
        <h2 className="section-title">Appearance</h2>
        <p className="fine">Your choices only. Nobody else in the workspace sees them.</p>

        <div className="field">
          <span className="field-label">Theme</span>
          <div className="segmented" role="group" aria-label="Theme">
            {([["system", "monitor", "System"], ["light", "sun", "Light"], ["dark", "moon", "Dark"]] as const)
              .map(([value, icon, label]) => (
                <button key={value}
                        className={preferences.theme === value ? "segment active" : "segment"}
                        aria-pressed={preferences.theme === value}
                        onClick={() => void setPreferences({ theme: value })}>
                  <Icon name={icon} size={15} /> {label}
                </button>
              ))}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Table density</span>
          <div className="segmented" role="group" aria-label="Density">
            {(["comfortable", "compact"] as const).map((value) => (
              <button key={value}
                      className={preferences.density === value ? "segment active" : "segment"}
                      aria-pressed={preferences.density === value}
                      onClick={() => void setPreferences({ density: value })}>
                {value === "comfortable" ? "Comfortable" : "Compact"}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="defaultChannel">Channel to open on</label>
          <select id="defaultChannel" className="input"
                  value={preferences.defaultChannel ?? ""}
                  onChange={(e) => void setPreferences({
                    defaultChannel: (e.target.value || null) as never })}>
            <option value="">All channels</option>
            {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABELS[c]}</option>)}
          </select>
        </div>
      </section>

      {can("admin") ? (
        <section className="card">
          <h2 className="section-title">Workspace rules</h2>
          <p className="fine">
            These change how the app behaves for everyone. They are the thresholds the
            deterministic logic reads — not suggestions.
          </p>

          <div className="field-grid">
            <label className="field">
              <span className="field-label">Workspace name</span>
              <input className="input" value={draft.workspaceName}
                     onChange={(e) => setDraft((d) => ({ ...d, workspaceName: e.target.value }))} />
            </label>

            <label className="field">
              <span className="field-label">Low stock threshold</span>
              <input className="input" type="number" min={0} value={draft.lowStockThreshold}
                     onChange={num("lowStockThreshold")} />
              <span className="fine">Available stock at or below this reads as “running low”.</span>
            </label>

            <label className="field">
              <span className="field-label">Default ship-by (business days)</span>
              <input className="input" type="number" min={0} max={30}
                     value={draft.defaultShipByBusinessDays} onChange={num("defaultShipByBusinessDays")} />
              <span className="fine">Used when a notification states no deadline.</span>
            </label>

            <label className="field">
              <span className="field-label">Auto-accept confidence</span>
              <input className="input" type="number" min={0.5} max={1} step={0.05}
                     value={draft.autoAcceptConfidence} onChange={num("autoAcceptConfidence")} />
              <span className="fine">
                A suggested SKU below this always waits for a human. Lowering it lets the
                model reserve stock on its own judgement.
              </span>
            </label>

            <label className="field">
              <span className="field-label">Sync interval (minutes)</span>
              <input className="input" type="number" min={0} max={1440}
                     value={draft.syncIntervalMinutes} onChange={num("syncIntervalMinutes")} />
              <span className="fine">0 turns the scheduler off; manual sync still works.</span>
            </label>

            <label className="field">
              <span className="field-label">Archive completed after (days)</span>
              <input className="input" type="number" min={1} value={draft.archiveAfterDays}
                     onChange={num("archiveAfterDays")} />
            </label>
          </div>

          <div className="actions-row">
            <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>
              {saving ? "Saving…" : "Save workspace rules"}
            </button>
            {dirty && <button className="text-button" onClick={() => setDraft(settings!)}>Discard</button>}
            {notice && <span className="success">{notice}</span>}
            {error && <span className="error">{error}</span>}
          </div>
        </section>
      ) : (
        <section className="card">
          <h2 className="section-title">Workspace rules</h2>
          <p className="fine">
            Stock thresholds, deadlines and sync settings are managed by an admin.
            You are signed in as {user?.role}.
          </p>
        </section>
      )}
    </div>
  );
}
