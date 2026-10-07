import type { Channel, ChannelSyncState, SyncRun, SyncStatus } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";

interface StateRow {
  channel: string; enabled: boolean; cursor: string | null;
  last_run_at: string | null; last_status: string | null; last_error: string | null;
  consecutive_failures: number;
}

const toState = (r: StateRow): ChannelSyncState => ({
  channel: r.channel as Channel,
  enabled: r.enabled,
  cursor: r.cursor,
  lastRunAt: r.last_run_at,
  lastStatus: (r.last_status as SyncStatus) ?? null,
  lastError: r.last_error,
  consecutiveFailures: r.consecutive_failures,
});

export async function listSyncState(db: Queryable = pool): Promise<ChannelSyncState[]> {
  const { rows } = await db.query<StateRow>("SELECT * FROM sync_state ORDER BY channel");
  return rows.map(toState);
}

export async function setChannelEnabled(
  channel: Channel, enabled: boolean, db: Queryable = pool,
): Promise<ChannelSyncState | null> {
  const { rows } = await db.query<StateRow>(
    "UPDATE sync_state SET enabled = $2 WHERE channel = $1 RETURNING *", [channel, enabled],
  );
  return rows[0] ? toState(rows[0]) : null;
}

/**
 * Claims a channel for this instance.
 *
 * With several instances running, two schedulers will fire at the same moment.
 * The conditional update is the whole guard: exactly one caller sees a row
 * back, and the lease expires on its own if that instance dies mid-run.
 */
export async function claimChannel(
  channel: Channel, leaseSeconds: number, db: Queryable = pool,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE sync_state
     SET locked_until = now() + ($2 || ' seconds')::interval,
         last_status = 'running'
     WHERE channel = $1 AND enabled
       AND (locked_until IS NULL OR locked_until < now())`,
    [channel, String(leaseSeconds)],
  );
  return (rowCount ?? 0) > 0;
}

export async function releaseChannel(
  channel: Channel,
  outcome: { status: SyncStatus; cursor?: string | null; error?: string | null },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `UPDATE sync_state SET
       locked_until = NULL,
       last_run_at = now(),
       last_status = $2,
       last_error = $3,
       cursor = COALESCE($4, cursor),
       consecutive_failures = CASE WHEN $2 = 'error' THEN consecutive_failures + 1 ELSE 0 END
     WHERE channel = $1`,
    [channel, outcome.status, outcome.error ?? null, outcome.cursor ?? null],
  );
}

export async function startRun(
  channel: Channel, trigger: SyncRun["trigger"], db: Queryable = pool,
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO sync_runs (channel, trigger, status) VALUES ($1,$2,'running') RETURNING id`,
    [channel, trigger],
  );
  return rows[0].id;
}

export async function finishRun(
  id: number,
  result: { status: "ok" | "error"; created?: number; updated?: number; skipped?: number; error?: string | null },
  db: Queryable = pool,
): Promise<void> {
  await db.query(
    `UPDATE sync_runs SET status = $2, created = $3, updated = $4, skipped = $5,
            error = $6, finished_at = now() WHERE id = $1`,
    [id, result.status, result.created ?? 0, result.updated ?? 0,
     result.skipped ?? 0, result.error ?? null],
  );
}

export async function listRuns(limit = 25, db: Queryable = pool): Promise<SyncRun[]> {
  const { rows } = await db.query<{
    id: number; channel: string; trigger: string; status: string;
    created: number; updated: number; skipped: number; error: string | null;
    started_at: string; finished_at: string | null;
  }>("SELECT * FROM sync_runs ORDER BY started_at DESC LIMIT $1", [limit]);
  return rows.map((r) => ({
    id: r.id, channel: r.channel as Channel,
    trigger: r.trigger as SyncRun["trigger"], status: r.status as SyncRun["status"],
    created: r.created, updated: r.updated, skipped: r.skipped, error: r.error,
    startedAt: r.started_at, finishedAt: r.finished_at,
  }));
}
