import {
  CHANNELS, SEED_LISTING_MAPS, SEED_ORDERS, SEED_PRODUCTS,
} from "@orderwatch/shared";
import { pool, transaction, type Queryable } from "./pool";

/**
 * Demo data lives in the same tables as everything else. Seeding is idempotent
 * and only fills an empty catalog, so a restart never overwrites real work.
 */
async function insertSeed(tx: Queryable): Promise<void> {
  for (const p of SEED_PRODUCTS) {
    await tx.query(
      `INSERT INTO products (sku, title, color, size, starting_stock, price_cents)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (sku) DO UPDATE SET title = EXCLUDED.title, color = EXCLUDED.color,
         size = EXCLUDED.size, starting_stock = EXCLUDED.starting_stock,
         price_cents = EXCLUDED.price_cents, archived_at = NULL, updated_at = now()`,
      [p.sku, p.title, p.color, p.size, p.startingStock, p.priceCents],
    );
  }
  for (const m of SEED_LISTING_MAPS) {
    await tx.query(
      `INSERT INTO listing_maps (id, channel, listing_title, sku, confidence, status, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (channel, lower(btrim(listing_title))) DO UPDATE SET
         sku = EXCLUDED.sku, confidence = EXCLUDED.confidence,
         status = EXCLUDED.status, source = EXCLUDED.source`,
      [m.id, m.channel, m.listingTitle, m.sku, m.confidence, m.status, m.source],
    );
  }
  for (const o of SEED_ORDERS) {
    await tx.query(
      `INSERT INTO orders (key, channel, channel_order_id, customer_name, customer_email,
                           placed_at, ship_by, status, source, lines, revisions)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (key) DO NOTHING`,
      [o.key, o.channel, o.channelOrderId, o.customerName, o.customerEmail,
       o.placedAt, o.shipBy, o.status, o.source,
       JSON.stringify(o.lines), JSON.stringify(o.revisions)],
    );
  }
  for (const channel of CHANNELS) {
    await tx.query(
      "INSERT INTO sync_state (channel) VALUES ($1) ON CONFLICT (channel) DO NOTHING",
      [channel],
    );
  }
}

/** Fills an empty database on boot. Does nothing once there is a catalog. */
export async function seedIfEmpty(db = pool): Promise<boolean> {
  const { rows } = await db.query<{ count: number }>("SELECT count(*) FROM products");
  if (rows[0].count > 0) {
    // Still make sure every channel has a sync row; channels can be added later.
    for (const channel of CHANNELS) {
      await db.query(
        "INSERT INTO sync_state (channel) VALUES ($1) ON CONFLICT (channel) DO NOTHING",
        [channel],
      );
    }
    return false;
  }
  await transaction(insertSeed);
  return true;
}

/**
 * Back to the shipped demo. Clears operational data but deliberately keeps
 * accounts, sessions, settings and the audit trail — resetting the demo should
 * not sign everyone out or erase who did what.
 */
export async function resetDemoData(): Promise<void> {
  await transaction(async (tx) => {
    await tx.query("TRUNCATE actions, orders, listing_maps, products, sync_runs RESTART IDENTITY");
    await tx.query("UPDATE sync_state SET cursor = NULL, last_run_at = NULL, last_status = NULL, last_error = NULL, consecutive_failures = 0, locked_until = NULL");
    await insertSeed(tx);
  });
}
