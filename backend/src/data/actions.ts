import type { ActionRecord } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";
import { toAction, type ActionRow } from "./rows";

export async function listActions(limit = 200, db: Queryable = pool): Promise<ActionRecord[]> {
  const { rows } = await db.query<ActionRow>(
    "SELECT * FROM actions ORDER BY created_at DESC LIMIT $1", [limit],
  );
  return rows.map(toAction);
}

export async function insertAction(
  record: ActionRecord, decidedBy: string | null, db: Queryable = pool,
): Promise<ActionRecord> {
  const { rows } = await db.query<ActionRow>(
    `INSERT INTO actions (id, alert_id, action, draft, status, automation, decided_at, decided_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [record.id, record.alertId, JSON.stringify(record.action), record.draft, record.status,
     record.automation ? JSON.stringify(record.automation) : null,
     record.decidedAt ?? null, decidedBy],
  );
  return toAction(rows[0]);
}

/**
 * Moves an action out of `pending_review`, but only if it is still pending.
 * The row lock plus the status guard make a double-approve from two instances
 * impossible — the loser gets null and the route answers 409.
 */
export async function decideAction(
  id: string, status: "approved_simulated" | "dismissed",
  draft: string | undefined, decidedBy: string | null, db: Queryable,
): Promise<{ action: ActionRecord | null; reason?: "missing" | "already_decided" }> {
  const current = await db.query<ActionRow>(
    "SELECT * FROM actions WHERE id = $1 FOR UPDATE", [id],
  );
  if (!current.rows[0]) return { action: null, reason: "missing" };
  if (current.rows[0].status !== "pending_review") {
    return { action: toAction(current.rows[0]), reason: "already_decided" };
  }
  const { rows } = await db.query<ActionRow>(
    `UPDATE actions SET status = $2, draft = COALESCE($3, draft),
            decided_at = now(), decided_by = $4
     WHERE id = $1 RETURNING *`,
    [id, status, draft ?? null, decidedBy],
  );
  return { action: toAction(rows[0]) };
}

export async function findAction(id: string, db: Queryable = pool): Promise<ActionRecord | null> {
  const { rows } = await db.query<ActionRow>("SELECT * FROM actions WHERE id = $1", [id]);
  return rows[0] ? toAction(rows[0]) : null;
}
