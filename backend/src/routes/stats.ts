import { CHANNEL_LABELS, type Channel } from "@orderwatch/shared";
import { Router } from "express";
import { pool } from "../data/pool";

export const statsRouter: Router = Router();

/**
 * Dashboard figures, aggregated in SQL rather than by loading orders.
 *
 * Every number is a count or a sum over sample data in this workspace. None
 * of it is a claim about time saved — the demo timer is the only place that
 * measures anything about the operator.
 *
 * Revenue is computed from the catalog price at read time rather than stored
 * on the line. That is the honest shape for a demo (no historical pricing to
 * capture) and it keeps one source of truth for what a thing costs.
 */

/** Order lines joined to their product, excluding archived orders. */
const LINE_VALUE = `
  FROM orders o
  CROSS JOIN LATERAL jsonb_array_elements(o.lines) l
  LEFT JOIN products p ON p.sku = l->>'sku'
  WHERE o.archived_at IS NULL`;

statsRouter.get("/", async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);

  const [totals, byChannel, byStatus, daily, topProducts, fulfilment, stockValue] =
    await Promise.all([
      pool.query<{
        total: number; active: number; archived: number;
        awaiting: number; synced: number; revenue_cents: number; customers: number;
      }>(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE archived_at IS NULL)::int AS active,
                count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
                count(*) FILTER (WHERE status = 'awaiting_shipment' AND archived_at IS NULL)::int AS awaiting,
                count(*) FILTER (WHERE source = 'sync')::int AS synced,
                count(DISTINCT customer_email) FILTER (WHERE archived_at IS NULL)::int AS customers,
                COALESCE((
                  SELECT SUM((l->>'quantity')::int * COALESCE(p.price_cents, 0))
                  ${LINE_VALUE} AND o.status <> 'canceled'
                ), 0)::bigint AS revenue_cents
         FROM orders`),

      pool.query<{ channel: string; orders: number; units: number; revenue_cents: number }>(
        `SELECT o.channel,
                count(DISTINCT o.key)::int AS orders,
                COALESCE(SUM((l->>'quantity')::int), 0)::int AS units,
                COALESCE(SUM((l->>'quantity')::int * COALESCE(p.price_cents, 0))
                         FILTER (WHERE o.status <> 'canceled'), 0)::bigint AS revenue_cents
         ${LINE_VALUE}
         GROUP BY o.channel`),

      pool.query<{ status: string; count: number }>(
        `SELECT status, count(*)::int FROM orders WHERE archived_at IS NULL GROUP BY status`),

      // Dense series: generate_series fills days with no orders, so a gap in
      // the data cannot read as a straight line between two distant points.
      pool.query<{ day: string; orders: number; revenue_cents: number }>(
        `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
                COALESCE(c.orders, 0)::int AS orders,
                COALESCE(c.revenue_cents, 0)::bigint AS revenue_cents
         FROM generate_series(current_date - ($1::int - 1), current_date, '1 day') d(day)
         LEFT JOIN (
           SELECT date_trunc('day', o.placed_at)::date AS day,
                  count(DISTINCT o.key) AS orders,
                  SUM((l->>'quantity')::int * COALESCE(p.price_cents, 0)) AS revenue_cents
           ${LINE_VALUE} AND o.placed_at >= current_date - ($1::int - 1)
           GROUP BY 1
         ) c ON c.day = d.day
         ORDER BY d.day`, [days]),

      pool.query<{ sku: string; title: string; units: number; revenue_cents: number; orders: number }>(
        `SELECT l->>'sku' AS sku,
                COALESCE(max(p.title || ' · ' || p.color || ' / ' || p.size), l->>'sku') AS title,
                SUM((l->>'quantity')::int)::int AS units,
                SUM((l->>'quantity')::int * COALESCE(p.price_cents, 0))::bigint AS revenue_cents,
                count(DISTINCT o.key)::int AS orders
         ${LINE_VALUE} AND l->>'sku' IS NOT NULL AND o.status <> 'canceled'
         GROUP BY 1 ORDER BY units DESC LIMIT 6`),

      pool.query<{ shipped: number; late: number; on_time: number }>(
        `SELECT count(*) FILTER (WHERE status IN ('shipped','delivered'))::int AS shipped,
                count(*) FILTER (WHERE status = 'awaiting_shipment' AND ship_by < now())::int AS late,
                count(*) FILTER (WHERE status = 'awaiting_shipment' AND ship_by >= now())::int AS on_time
         FROM orders WHERE archived_at IS NULL`),

      // What the shelf is worth, and how much of it is already spoken for.
      pool.query<{ on_hand_cents: number; committed_cents: number; skus_short: number }>(
        `WITH committed AS (
           SELECT l->>'sku' AS sku, SUM((l->>'quantity')::int)::int AS qty
           FROM orders o CROSS JOIN LATERAL jsonb_array_elements(o.lines) l
           WHERE o.status = 'awaiting_shipment' AND o.archived_at IS NULL
             AND l->>'matchStatus' = 'matched' AND l->>'sku' IS NOT NULL
           GROUP BY 1
         )
         SELECT COALESCE(SUM(p.starting_stock * p.price_cents), 0)::bigint AS on_hand_cents,
                COALESCE(SUM(COALESCE(c.qty,0) * p.price_cents), 0)::bigint AS committed_cents,
                count(*) FILTER (WHERE p.starting_stock - COALESCE(c.qty,0) < 0)::int AS skus_short
         FROM products p LEFT JOIN committed c ON c.sku = p.sku
         WHERE p.archived_at IS NULL`),
    ]);

  const t = totals.rows[0];
  const f = fulfilment.rows[0];
  const finished = f.shipped + f.late + f.on_time;

  res.json({
    totals: {
      ...t,
      /** Average order value, in cents. Zero when there are no orders. */
      aovCents: t.active ? Math.round(Number(t.revenue_cents) / t.active) : 0,
    },
    byChannel: byChannel.rows.map((r) => ({
      channel: r.channel as Channel,
      label: CHANNEL_LABELS[r.channel as Channel] ?? r.channel,
      orders: r.orders, units: r.units, revenueCents: Number(r.revenue_cents),
    })),
    byStatus: Object.fromEntries(byStatus.rows.map((r) => [r.status, r.count])),
    daily: daily.rows.map((r) => ({
      day: r.day, orders: r.orders, revenueCents: Number(r.revenue_cents),
    })),
    topProducts: topProducts.rows.map((r) => ({
      sku: r.sku, title: r.title, units: r.units,
      orders: r.orders, revenueCents: Number(r.revenue_cents),
    })),
    fulfilment: {
      ...f,
      /** Share of open orders still inside their promised window. */
      onTimeRate: finished ? Math.round(((f.shipped + f.on_time) / finished) * 100) : 100,
    },
    inventory: {
      onHandCents: Number(stockValue.rows[0].on_hand_cents),
      committedCents: Number(stockValue.rows[0].committed_cents),
      skusShort: stockValue.rows[0].skus_short,
    },
    windowDays: days,
    sampleData: true,
  });
});
