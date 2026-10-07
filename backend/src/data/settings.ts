import {
  DEFAULT_PREFERENCES, DEFAULT_SETTINGS,
  type UserPreferences, type WorkspaceSettings,
} from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";

const SETTINGS_KEY = "workspace";

/**
 * Stored as one JSONB row and merged over the defaults on read, so adding a
 * setting needs no migration and old rows stay valid.
 */
export async function getSettings(db: Queryable = pool): Promise<WorkspaceSettings> {
  const { rows } = await db.query<{ value: Partial<WorkspaceSettings> }>(
    "SELECT value FROM settings WHERE key = $1", [SETTINGS_KEY],
  );
  return { ...DEFAULT_SETTINGS, ...(rows[0]?.value ?? {}) };
}

export async function saveSettings(
  patch: Partial<WorkspaceSettings>, actorId: string | null, db: Queryable = pool,
): Promise<WorkspaceSettings> {
  const next = { ...(await getSettings(db)), ...patch };
  await db.query(
    `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
       updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [SETTINGS_KEY, JSON.stringify(next), actorId],
  );
  return next;
}

export async function getPreferences(
  userId: string, db: Queryable = pool,
): Promise<UserPreferences> {
  const { rows } = await db.query<{ theme: string; density: string; default_channel: string | null }>(
    "SELECT theme, density, default_channel FROM user_preferences WHERE user_id = $1", [userId],
  );
  if (!rows[0]) return { ...DEFAULT_PREFERENCES };
  return {
    theme: rows[0].theme as UserPreferences["theme"],
    density: rows[0].density as UserPreferences["density"],
    defaultChannel: rows[0].default_channel as UserPreferences["defaultChannel"],
  };
}

export async function savePreferences(
  userId: string, patch: Partial<UserPreferences>, db: Queryable = pool,
): Promise<UserPreferences> {
  const next = { ...(await getPreferences(userId, db)), ...patch };
  await db.query(
    `INSERT INTO user_preferences (user_id, theme, density, default_channel)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id) DO UPDATE SET theme = EXCLUDED.theme,
       density = EXCLUDED.density, default_channel = EXCLUDED.default_channel,
       updated_at = now()`,
    [userId, next.theme, next.density, next.defaultChannel],
  );
  return next;
}
