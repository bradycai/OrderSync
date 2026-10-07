import type { Product } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";
import { toProduct, type ProductRow } from "./rows";

export async function listProducts(db: Queryable = pool): Promise<Product[]> {
  const { rows } = await db.query<ProductRow>(
    "SELECT * FROM products WHERE archived_at IS NULL ORDER BY sku",
  );
  return rows.map(toProduct);
}

export async function getProduct(sku: string, db: Queryable = pool): Promise<Product | null> {
  const { rows } = await db.query<ProductRow>("SELECT * FROM products WHERE sku = $1", [sku]);
  return rows[0] ? toProduct(rows[0]) : null;
}

/**
 * Applies a relative change to starting stock and returns the new value.
 * `FOR UPDATE` serialises concurrent corrections from different instances;
 * the caller supplies the transaction.
 */
export async function adjustStartingStock(
  sku: string,
  delta: number,
  db: Queryable,
): Promise<number | null> {
  const locked = await db.query<{ starting_stock: number }>(
    "SELECT starting_stock FROM products WHERE sku = $1 FOR UPDATE",
    [sku],
  );
  if (!locked.rows[0]) return null;
  const { rows } = await db.query<{ starting_stock: number }>(
    `UPDATE products SET starting_stock = starting_stock + $2, updated_at = now()
     WHERE sku = $1 RETURNING starting_stock`,
    [sku, delta],
  );
  return rows[0].starting_stock;
}
