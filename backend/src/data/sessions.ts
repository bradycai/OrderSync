import { randomUUID } from "node:crypto";
import { pool, type Queryable } from "./pool";

/**
 * Sessions live in Postgres so any instance behind the load balancer can
 * resolve any cookie. An in-memory map would sign users out on every deploy
 * and whenever the balancer moved them.
 */
export const SESSION_DAYS = Number(process.env.AUTH_SESSION_DAYS ?? 7);
export const SESSION_MAX_AGE_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;

export async function createSession(userId: string, db: Queryable = pool): Promise<string> {
  const id = randomUUID();
  await db.query(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, now() + $3::interval)",
    [id, userId, `${SESSION_DAYS} days`],
  );
  return id;
}

/** Null for unknown, expired, or disabled-owner sessions. */
export async function getSessionUserId(id: string, db: Queryable = pool): Promise<string | null> {
  if (!isUuid(id)) return null;
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT s.user_id FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now() AND u.disabled_at IS NULL`,
    [id],
  );
  return rows[0]?.user_id ?? null;
}

export async function destroySession(id: string, db: Queryable = pool): Promise<void> {
  if (!isUuid(id)) return;
  await db.query("DELETE FROM sessions WHERE id = $1", [id]);
}

export async function destroyUserSessions(userId: string, db: Queryable = pool): Promise<void> {
  await db.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

/** Housekeeping; safe to call from any instance. */
export async function purgeExpiredSessions(db: Queryable = pool): Promise<number> {
  const { rowCount } = await db.query("DELETE FROM sessions WHERE expires_at <= now()");
  return rowCount ?? 0;
}

// A malformed cookie must not raise a Postgres cast error.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: string) => UUID.test(v);
