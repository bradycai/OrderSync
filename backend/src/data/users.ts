import { randomUUID } from "node:crypto";
import type { PublicUser, UserRole } from "@orderwatch/shared";
import { hashPassword } from "../auth/passwords";
import { pool, transaction, type Queryable } from "./pool";

export interface UserRow {
  id: string; email: string; name: string; password_hash: string;
  role: UserRole; disabled_at: string | null; last_seen_at: string | null;
  created_at: string;
}

export const toPublicUser = (r: UserRow): PublicUser => ({
  id: r.id, email: r.email, name: r.name, role: r.role,
  disabledAt: r.disabled_at, lastSeenAt: r.last_seen_at, createdAt: r.created_at,
});

/** citext column, so comparison is already case-insensitive. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function findByEmail(email: string, db: Queryable = pool): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>("SELECT * FROM users WHERE email = $1", [
    normalizeEmail(email),
  ]);
  return rows[0] ?? null;
}

export async function findById(id: string, db: Queryable = pool): Promise<UserRow | null> {
  const { rows } = await db.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function listUsers(db: Queryable = pool): Promise<PublicUser[]> {
  const { rows } = await db.query<UserRow>(
    "SELECT * FROM users ORDER BY created_at",
  );
  return rows.map(toPublicUser);
}

export async function countUsers(db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ count: number }>("SELECT count(*) FROM users");
  return rows[0].count;
}

/**
 * Creates an account. The very first person to sign up owns the workspace;
 * everyone after them joins as staff and an admin can promote them.
 * Returns null when the address is taken — the unique index decides, so two
 * simultaneous sign-ups cannot both win.
 */
export async function createUser(
  input: { email: string; name: string; password: string; role?: UserRole },
): Promise<UserRow | null> {
  const passwordHash = await hashPassword(input.password);
  return transaction(async (tx) => {
    // Lock the table's identity so the first-user decision is not racy.
    await tx.query("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    const role = input.role ?? ((await countUsers(tx)) === 0 ? "owner" : "staff");
    try {
      const { rows } = await tx.query<UserRow>(
        `INSERT INTO users (id, email, name, password_hash, role)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [randomUUID(), normalizeEmail(input.email), input.name.trim(), passwordHash, role],
      );
      return rows[0];
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return null; // unique_violation
      throw error;
    }
  });
}

export async function setRole(
  id: string, role: UserRole, db: Queryable = pool,
): Promise<PublicUser | null> {
  const { rows } = await db.query<UserRow>(
    "UPDATE users SET role = $2 WHERE id = $1 RETURNING *", [id, role],
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function setDisabled(
  id: string, disabled: boolean, db: Queryable = pool,
): Promise<PublicUser | null> {
  const { rows } = await db.query<UserRow>(
    `UPDATE users SET disabled_at = ${disabled ? "now()" : "NULL"} WHERE id = $1 RETURNING *`,
    [id],
  );
  // A disabled account must not keep working until its cookie expires.
  if (disabled) await db.query("DELETE FROM sessions WHERE user_id = $1", [id]);
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export async function deleteUser(id: string, db: Queryable = pool): Promise<boolean> {
  const { rowCount } = await db.query("DELETE FROM users WHERE id = $1", [id]);
  return (rowCount ?? 0) > 0;
}

/** How many owners remain. Guards against removing the last one. */
export async function countOwners(db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    "SELECT count(*) FROM users WHERE role = 'owner' AND disabled_at IS NULL",
  );
  return rows[0].count;
}

export const touchLastSeen = (id: string, db: Queryable = pool) =>
  db.query("UPDATE users SET last_seen_at = now() WHERE id = $1", [id]);
