import { randomUUID } from "node:crypto";
import type { Channel, ListingMap } from "@orderwatch/shared";
import { pool, type Queryable } from "./pool";
import { toListingMap, type ListingMapRow } from "./rows";

export async function listListingMaps(db: Queryable = pool): Promise<ListingMap[]> {
  const { rows } = await db.query<ListingMapRow>("SELECT * FROM listing_maps ORDER BY id");
  return rows.map(toListingMap);
}

export async function pendingListingMaps(db: Queryable = pool): Promise<ListingMap[]> {
  const { rows } = await db.query<ListingMapRow>(
    "SELECT * FROM listing_maps WHERE status = 'pending' ORDER BY id",
  );
  return rows.map(toListingMap);
}

/** Which channels sell a SKU — one entry per channel, however many listings. */
export async function channelsBySku(db: Queryable = pool): Promise<Map<string, Channel[]>> {
  const { rows } = await db.query<{ sku: string; channels: Channel[] }>(
    `SELECT sku, array_agg(DISTINCT channel ORDER BY channel) AS channels
     FROM listing_maps WHERE status = 'confirmed' GROUP BY sku`,
  );
  return new Map(rows.map((r) => [r.sku, r.channels]));
}

/**
 * Records a decision about a listing. The unique index is on
 * (channel, lowercased title), so this is upsert-by-identity.
 */
export async function recordDecision(
  input: { channel: Channel; listingTitle: string; sku: string;
           status: ListingMap["status"]; confidence: number; source: ListingMap["source"] },
  db: Queryable = pool,
): Promise<ListingMap> {
  const { rows } = await db.query<ListingMapRow>(
    `INSERT INTO listing_maps (id, channel, listing_title, sku, confidence, status, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (channel, lower(btrim(listing_title))) DO UPDATE SET
       sku = EXCLUDED.sku, confidence = EXCLUDED.confidence,
       status = EXCLUDED.status, source = EXCLUDED.source, updated_at = now()
     RETURNING *`,
    [`lm-${randomUUID()}`, input.channel, input.listingTitle.trim(),
     input.sku, input.confidence, input.status, input.source],
  );
  return toListingMap(rows[0]);
}
