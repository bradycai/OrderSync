import type { AuditEntry } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";

/**
 * Who changed what. Admin-visible. Failures here are swallowed on purpose:
 * losing an audit line must never fail the action it was describing.
 */
export async function record(
  entry: { actorId?: string | null; actorEmail?: string | null;
           action: string; target?: string | null; detail?: unknown },
  db: Queryable = pool,
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO audit_log (actor_id, actor_email, action, target, detail)
       VALUES ($1,$2,$3,$4,$5)`,
      [entry.actorId ?? null, entry.actorEmail ?? null, entry.action,
       entry.target ?? null, entry.detail === undefined ? null : JSON.stringify(entry.detail)],
    );
  } catch (error) {
    console.error("[audit] could not record entry:", (error as Error).message);
  }
}

export async function listAudit(limit = 100, db: Queryable = pool): Promise<AuditEntry[]> {
  const { rows } = await db.query<{
    id: number; actor_email: string | null; action: string;
    target: string | null; detail: unknown; created_at: string;
  }>("SELECT * FROM audit_log ORDER BY created_at DESC LIMIT $1", [limit]);
  return rows.map((r) => ({
    id: r.id, actorEmail: r.actor_email, action: r.action,
    target: r.target, detail: r.detail, createdAt: r.created_at,
  }));
}
