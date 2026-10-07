import "../env";
import { Pool, types } from "pg";

/**
 * One pool per process. Horizontal scaling means several processes share the
 * database, so nothing may be cached in memory across requests — every read
 * goes to Postgres and every multi-step change runs inside a transaction.
 */

// timestamptz → ISO string. The domain model speaks ISO strings everywhere,
// and letting pg hand back Date objects would silently change payload shapes.
types.setTypeParser(types.builtins.TIMESTAMPTZ, (v) => new Date(v).toISOString());
// int8 (counts from aggregates) → number rather than string.
types.setTypeParser(types.builtins.INT8, (v) => Number(v));

export const databaseUrl =
  process.env.DATABASE_URL ?? "postgres://localhost:5432/ordersync_dev";

export const pool = new Pool({
  connectionString: databaseUrl,
  max: Number(process.env.PG_POOL_MAX ?? 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ...(process.env.PGSSLMODE === "require" ? { ssl: { rejectUnauthorized: false } } : {}),
});

// A pool error must not take the process down; the pool replaces the client.
pool.on("error", (err) => console.error("[pg] idle client error", err.message));

export type Queryable = Pick<Pool, "query">;

/**
 * Runs `work` inside a single transaction on a single client.
 * Every repository function takes a `Queryable` so it can be composed into one
 * of these — that is what replaced the old read-everything/write-everything
 * callback, which could not be safe across processes.
 */
export async function transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export const closePool = () => pool.end();
