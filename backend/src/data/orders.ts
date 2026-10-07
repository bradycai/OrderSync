import { orderKey, type IncomingOrder, type Order, type OrderStatus } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";
import { toOrder, type OrderRow } from "./rows";

export type StoredOrder = Order & { archivedAt: string | null };

export interface OrderQuery {
  channel?: string;
  status?: OrderStatus;
  q?: string;
  /** Archived rows are hidden unless asked for. */
  include?: "active" | "archived" | "all";
  limit?: number;
  offset?: number;
}

/**
 * Filtering, sorting and paging happen in Postgres. Nothing loads the whole
 * table into memory — that pattern could not survive more than one instance.
 */
export async function listOrders(
  query: OrderQuery = {},
  db: Queryable = pool,
): Promise<{ orders: StoredOrder[]; total: number; filtered: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    where.push(clause.replace("?", `$${params.length}`));
  };

  const include = query.include ?? "active";
  if (include === "active") where.push("archived_at IS NULL");
  if (include === "archived") where.push("archived_at IS NOT NULL");

  if (query.channel) add("channel = ?", query.channel);
  if (query.status) add("status = ?", query.status);
  if (query.q?.trim()) {
    const needle = `%${query.q.trim().toLowerCase()}%`;
    params.push(needle);
    const p = `$${params.length}`;
    where.push(
      `(lower(channel_order_id) LIKE ${p} OR lower(customer_name) LIKE ${p}
        OR lower(customer_email) LIKE ${p}
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(lines) l
                   WHERE lower(l->>'listingTitle') LIKE ${p}))`,
    );
  }

  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(query.limit ?? 200, 500);
  const offset = Math.max(query.offset ?? 0, 0);

  const [{ rows }, counts] = await Promise.all([
    db.query<OrderRow>(
      `SELECT * FROM orders ${clause} ORDER BY placed_at DESC, key
       LIMIT ${limit} OFFSET ${offset}`,
      params,
    ),
    db.query<{ filtered: number; total: number }>(
      `SELECT (SELECT count(*) FROM orders ${clause}) AS filtered,
              (SELECT count(*) FROM orders WHERE archived_at IS NULL) AS total`,
      params,
    ),
  ]);

  return {
    orders: rows.map(toOrder),
    total: counts.rows[0].total,
    filtered: counts.rows[0].filtered,
  };
}

export async function getOrder(key: string, db: Queryable = pool): Promise<StoredOrder | null> {
  const { rows } = await db.query<OrderRow>("SELECT * FROM orders WHERE key = $1", [key]);
  return rows[0] ? toOrder(rows[0]) : null;
}

export async function getOrders(keys: string[], db: Queryable = pool): Promise<StoredOrder[]> {
  if (!keys.length) return [];
  const { rows } = await db.query<OrderRow>("SELECT * FROM orders WHERE key = ANY($1)", [keys]);
  return rows.map(toOrder);
}

/** Orders that currently hold stock. Used by alert detection. */
export async function listCommittingOrders(db: Queryable = pool): Promise<StoredOrder[]> {
  const { rows } = await db.query<OrderRow>(
    `SELECT * FROM orders
     WHERE status = 'awaiting_shipment' AND archived_at IS NULL
     ORDER BY placed_at DESC`,
  );
  return rows.map(toOrder);
}

/**
 * Upsert on the order's identity. The same rule as `upsertOrder` in shared,
 * expressed as one atomic statement: a status the notification did not state
 * leaves the stored one alone, and revisions accumulate.
 */
export async function upsertOrder(
  incoming: IncomingOrder,
  db: Queryable = pool,
): Promise<{ order: StoredOrder; result: "created" | "updated" }> {
  const key = orderKey(incoming.channel, incoming.channelOrderId);
  const { rows } = await db.query<OrderRow & { inserted: boolean }>(
    `INSERT INTO orders (key, channel, channel_order_id, customer_name, customer_email,
                         placed_at, ship_by, status, source, lines, revisions)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'awaiting_shipment'),$9,$10,$11)
     ON CONFLICT (key) DO UPDATE SET
       customer_name  = EXCLUDED.customer_name,
       customer_email = EXCLUDED.customer_email,
       placed_at      = EXCLUDED.placed_at,
       ship_by        = EXCLUDED.ship_by,
       -- An unstated status must not revive a shipped order.
       status         = COALESCE($8, orders.status),
       lines          = EXCLUDED.lines,
       revisions      = orders.revisions || EXCLUDED.revisions,
       updated_at     = now()
     RETURNING *, (xmax = 0) AS inserted`,
    [
      key, incoming.channel, incoming.channelOrderId,
      incoming.customerName, incoming.customerEmail,
      incoming.placedAt, incoming.shipBy,
      incoming.status ?? null, incoming.source,
      JSON.stringify(incoming.lines), JSON.stringify(incoming.revisions),
    ],
  );
  return { order: toOrder(rows[0]), result: rows[0].inserted ? "created" : "updated" };
}

export async function setOrderStatus(
  key: string, status: OrderStatus, db: Queryable = pool,
): Promise<StoredOrder | null> {
  const { rows } = await db.query<OrderRow>(
    "UPDATE orders SET status = $2, updated_at = now() WHERE key = $1 RETURNING *",
    [key, status],
  );
  return rows[0] ? toOrder(rows[0]) : null;
}

/** Archiving hides an order and releases any stock it held. Reversible. */
export async function setArchived(
  keys: string[], archived: boolean, db: Queryable = pool,
): Promise<number> {
  const { rowCount } = await db.query(
    `UPDATE orders SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now()
     WHERE key = ANY($1) AND (archived_at IS NULL) = $2`,
    [keys, archived],
  );
  return rowCount ?? 0;
}

export async function deleteOrders(keys: string[], db: Queryable = pool): Promise<number> {
  const { rowCount } = await db.query("DELETE FROM orders WHERE key = ANY($1)", [keys]);
  return rowCount ?? 0;
}

/** Keys of orders eligible for bulk archiving: finished and older than `days`. */
export async function completedOrderKeys(days: number, db: Queryable = pool): Promise<string[]> {
  const { rows } = await db.query<{ key: string }>(
    `SELECT key FROM orders
     WHERE archived_at IS NULL
       AND status IN ('delivered','canceled','shipped')
       AND placed_at < now() - ($1 || ' days')::interval
     ORDER BY placed_at`,
    [String(days)],
  );
  return rows.map((r) => r.key);
}
