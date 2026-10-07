import { useCallback, useEffect, useState } from "react";
import { ROLE_LABELS, type AuditEntry, type PublicUser, type UserRole } from "@orderwatch/shared";
import { api } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { Icon } from "../components/Icon";

const ROLES: UserRole[] = ["staff", "admin", "owner"];

const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

/** Admin-only. The route is gated server-side too; this is the UI half. */
export function Admin() {
  const { user } = useAuth();
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "staff" as UserRole });

  const load = useCallback(async () => {
    try {
      const [u, a] = await Promise.all([api.admin.users(), api.admin.audit()]);
      setUsers(u.users); setAudit(a.entries);
    } catch (e) { setError((e as Error).message); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run(label: string, work: () => Promise<unknown>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(label); await load(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    await run(`Created ${form.email}.`, async () => {
      await api.admin.createUser(form);
      setForm({ name: "", email: "", password: "", role: "staff" });
      setShowNew(false);
    });
  }

  return (
    <div className="page admin-page">
      <header className="page-head head-with-action">
        <div>
          <p className="eyebrow">Admin</p>
          <h1>Team and workspace</h1>
          <p className="sub">
            Only admins and owners can open this page. Everything here is recorded in the audit log.
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowNew((v) => !v)}>
          <Icon name="admin" size={15} /> {showNew ? "Cancel" : "Add teammate"}
        </button>
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="success" role="status">{notice}</p>}

      {showNew && (
        <section className="card">
          <h2 className="section-title">Add a teammate</h2>
          <p className="fine">
            There is no email delivery in this app, so you set the first password and
            share it with them directly.
          </p>
          <form onSubmit={createUser} className="field-grid">
            <label className="field">
              <span className="field-label">Name</span>
              <input className="input" required value={form.name}
                     onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Email</span>
              <input className="input" type="email" required value={form.email}
                     onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">Temporary password</span>
              <input className="input" type="text" required minLength={8} value={form.password}
                     onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <span className="fine">At least 8 characters.</span>
            </label>
            <label className="field">
              <span className="field-label">Role</span>
              <select className="input" value={form.role}
                      onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </label>
            <div className="actions-row">
              <button className="btn btn-primary" type="submit" disabled={busy}>Create account</button>
            </div>
          </form>
        </section>
      )}

      <section className="card">
        <h2 className="section-title">People <span className="count-label">{users.length}</span></h2>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Role</th><th>Last seen</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const self = u.id === user?.id;
                return (
                  <tr key={u.id} className={u.disabledAt ? "row-muted" : undefined}>
                    <td>{u.name}{self && <span className="pill pill-demo">You</span>}</td>
                    <td className="fine">{u.email}</td>
                    <td>
                      <select className="input input-inline" value={u.role} disabled={busy || self}
                              aria-label={`Role for ${u.email}`}
                              onChange={(e) => run(`Updated ${u.email}.`,
                                () => api.admin.setRole(u.id, e.target.value as UserRole))}>
                        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    </td>
                    <td className="fine">{when(u.lastSeenAt)}</td>
                    <td>
                      <span className={`status ${u.disabledAt ? "status-canceled" : "status-shipped"}`}>
                        {u.disabledAt ? "Disabled" : "Active"}
                      </span>
                    </td>
                    <td className="actions-cell">
                      {!self && (
                        <>
                          <button className="text-button" disabled={busy}
                                  onClick={() => run(u.disabledAt ? `Enabled ${u.email}.` : `Disabled ${u.email}.`,
                                    () => api.admin.setDisabled(u.id, !u.disabledAt))}>
                            {u.disabledAt ? "Enable" : "Disable"}
                          </button>
                          <button className="text-button danger" disabled={busy}
                                  onClick={() => {
                                    if (!window.confirm(`Delete ${u.email}? This cannot be undone.`)) return;
                                    void run(`Deleted ${u.email}.`, () => api.admin.deleteUser(u.id));
                                  }}>
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="fine">
          Disabling an account signs it out immediately. The workspace always keeps at
          least one active owner.
        </p>
      </section>

      <section className="card">
        <h2 className="section-title">Audit log</h2>
        <p className="fine">The most recent {audit.length} changes in this workspace.</p>
        <div className="table-scroll audit-scroll">
          <table className="table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th></tr></thead>
            <tbody>
              {audit.map((e) => (
                <tr key={e.id}>
                  <td className="fine">{when(e.createdAt)}</td>
                  <td className="fine">{e.actorEmail ?? "system"}</td>
                  <td className="mono">{e.action}</td>
                  <td className="fine">{e.target ?? "—"}</td>
                </tr>
              ))}
              {audit.length === 0 && <tr><td colSpan={4} className="empty">Nothing recorded yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2 className="section-title">Demo data</h2>
        <p className="fine">
          Replaces orders, products, listing mappings and action history with the shipped
          sample set. Accounts, sessions and this audit log are kept.
        </p>
        <button className="btn btn-danger" disabled={busy}
                onClick={() => {
                  if (!window.confirm("Reset all demo data to the seeded state?")) return;
                  void run("Demo data reset.", () => api.admin.resetDemo());
                }}>
          <Icon name="reset" size={15} /> Reset demo data
        </button>
      </section>
    </div>
  );
}
