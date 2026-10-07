import { CHANNEL_LABELS, type Channel } from "@orderwatch/shared";
import { Router } from "express";
import { pool } from "../data/pool";

export const statsRouter: Router = Router();

/**
 * Dashboard figures, aggregated in SQL rather than by loading orders.
 * Every number here is a count of sample data in this workspace — none of it
 * is a claim about time saved or money earned.
 */
statsRouter.get("/", async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 365);

  const [totals, byChannel, byStatus, daily, topProducts, fulfilment] = await Promise.all([
    pool.query<{ total: number; active: number; archived: number; awaiting: number; synced: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE archived_at IS NULL)::int AS active,
              count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
              count(*) FILTER (WHERE status = 'awaiting_shipment' AND archived_at IS NULL)::int AS awaiting,
              count(*) FILTER (WHERE source = 'sync')::int AS synced
       FROM orders`),

    pool.query<{ channel: string; orders: number; units: number }>(
      `SELECT o.channel,
              count(DISTINCT o.key)::int AS orders,
              COALESCE(SUM((l->>'quantity')::int), 0)::int AS units
       FROM orders o LEFT JOIN LATERAL jsonb_array_elements(o.lines) l ON true
       WHERE o.archived_at IS NULL
       GROUP BY o.channel ORDER BY orders DESC`),

    pool.query<{ status: string; count: number }>(
      `SELECT status, count(*)::int FROM orders WHERE archived_at IS NULL GROUP BY status`),

    // Dense series: generate_series fills the days with no orders, so the
    // chart cannot imply a gap is a zero-width jump.
    pool.query<{ day: string; orders: number }>(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS day, COALESCE(c.orders, 0)::int AS orders
       FROM generate_series(current_date - ($1::int - 1), current_date, '1 day') d(day)
       LEFT JOIN (
         SELECT date_trunc('day', placed_at)::date AS day, count(*) AS orders
         FROM orders WHERE placed_at >= current_date - ($1::int - 1) GROUP BY 1
       ) c ON c.day = d.day
       ORDER BY d.day`, [days]),

    pool.query<{ sku: string; units: number }>(
      `SELECT l->>'sku' AS sku, SUM((l->>'quantity')::int)::int AS units
       FROM orders o CROSS JOIN LATERAL jsonb_array_elements(o.lines) l
       WHERE o.archived_at IS NULL AND l->>'sku' IS NOT NULL
       GROUP BY 1 ORDER BY units DESC LIMIT 5`),

    pool.query<{ shipped: number; late: number }>(
      `SELECT count(*) FILTER (WHERE status IN ('shipped','delivered'))::int AS shipped,
              count(*) FILTER (WHERE status = 'awaiting_shipment' AND ship_by < now())::int AS late
       FROM orders WHERE archived_at IS NULL`),
  ]);

  const t = totals.rows[0];
  res.json({
    totals: t,
    byChannel: byChannel.rows.map((r) => ({
      channel: r.channel as Channel,
      label: CHANNEL_LABELS[r.channel as Channel] ?? r.channel,
      orders: r.orders, units: r.units,
    })),
    byStatus: Object.fromEntries(byStatus.rows.map((r) => [r.status, r.count])),
    daily: daily.rows,
    topProducts: topProducts.rows,
    fulfilment: fulfilment.rows[0],
    windowDays: days,
    sampleData: true,
  });
});
