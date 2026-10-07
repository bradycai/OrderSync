import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pool, type Queryable } from "./pool";

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations", import.meta.url));

/**
 * Numbered .sql files, applied once, in order, each in its own transaction.
 * An advisory lock means several instances booting at the same time cannot
 * race — the others wait, then find the work already done.
 */
const LOCK_ID = 8_472_001;

export async function migrate(log: (m: string) => void = console.log): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set(
      (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map(
        (r) => r.name,
      ),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(`${MIGRATIONS_DIR}/${file}`, "utf8");
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        applied.push(file);
        log(`[migrate] applied ${file}`);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
      }
    }
    if (!applied.length) log("[migrate] schema up to date");
    return applied;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => undefined);
    client.release();
  }
}

/** Drops and recreates everything. Test helper — never call it from a route. */
export async function resetSchema(db: Queryable = pool): Promise<void> {
  const { rows } = await db.query<{ database: string }>("SELECT current_database() AS database");
  if (rows[0]?.database !== "ordersync_test") {
    throw new Error("Schema reset is restricted to ordersync_test. Development accounts must be preserved.");
  }
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
}
