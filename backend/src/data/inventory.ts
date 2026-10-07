import type { InventorySnapshot } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";

/**
 * The commitment aggregate, in SQL.
 *
 * This is the same rule as `snapshotAll` in @orderwatch/shared — starting
 * stock minus the quantities on matched lines of unarchived, unshipped orders.
 * The shared function remains the written specification and a test asserts the
 * two agree; this version exists so the query does not have to pull every
 * order into a single process.
 */
export async function snapshots(db: Queryable = pool): Promise<InventorySnapshot[]> {
  const { rows } = await db.query<{
    sku: string; starting_stock: number; committed: number; order_keys: string[] | null;
  }>(
    `SELECT p.sku,
            p.starting_stock,
            COALESCE(c.committed, 0)::int AS committed,
            c.order_keys
     FROM products p
     LEFT JOIN (
       SELECT l->>'sku' AS sku,
              SUM((l->>'quantity')::int) AS committed,
              array_agg(DISTINCT o.key ORDER BY o.key) AS order_keys
       FROM orders o
       CROSS JOIN LATERAL jsonb_array_elements(o.lines) AS l
       WHERE o.status = 'awaiting_shipment'
         AND o.archived_at IS NULL
         AND l->>'matchStatus' = 'matched'
         AND l->>'sku' IS NOT NULL
       GROUP BY 1
     ) c ON c.sku = p.sku
     WHERE p.archived_at IS NULL
     ORDER BY p.sku`,
  );

  return rows.map((r) => ({
    sku: r.sku,
    startingStock: r.starting_stock,
    committed: r.committed,
    available: r.starting_stock - r.committed,
    contributingOrderKeys: r.order_keys ?? [],
  }));
}

export async function snapshotForSku(
  sku: string, db: Queryable = pool,
): Promise<InventorySnapshot | null> {
  return (await snapshots(db)).find((s) => s.sku === sku) ?? null;
}
