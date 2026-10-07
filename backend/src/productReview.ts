import type { Channel } from "@orderwatch/shared";
import { listListingMaps, recordDecision } from "./data/listingMaps";
import { listOrders } from "./data/orders";
import type { Queryable } from "./data/pool";

const normalize = (title: string) => title.trim().toLowerCase();

export interface PendingMatch {
  channel: Channel;
  listingTitle: string;
  suggestedSku: string | null;
  orderKeys: string[];
}

/**
 * Every listing that still needs a human decision, grouped so one answer
 * resolves all the orders that share it.
 */
export async function pendingReviews(db?: Queryable): Promise<PendingMatch[]> {
  const [{ orders }, maps] = await Promise.all([
    listOrders({ include: "active", limit: 500 }, db),
    listListingMaps(db),
  ]);

  const groups = new Map<string, PendingMatch>();
  for (const order of orders) {
    for (const line of order.lines) {
      if (line.matchStatus === "matched") continue;
      const key = JSON.stringify([order.channel, normalize(line.listingTitle)]);
      const mapping = maps.find(
        (m) => m.channel === order.channel && normalize(m.listingTitle) === normalize(line.listingTitle),
      );
      // A rejected mapping stays on file so it is not re-suggested, but it must
      // not be offered back to the founder as the proposed match.
      const suggestedSku = mapping && mapping.status !== "rejected" ? mapping.sku : null;
      const group = groups.get(key)
        ?? { channel: order.channel, listingTitle: line.listingTitle, suggestedSku, orderKeys: [] };
      if (!group.orderKeys.includes(order.key)) group.orderKeys.push(order.key);
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

/** Rewrites every pending line for this listing. Caller supplies the transaction. */
async function applyToLines(
  tx: Queryable, channel: Channel, listingTitle: string,
  sku: string | null, matchStatus: "matched" | "unmatched",
): Promise<number> {
  const { rowCount } = await tx.query(
    `UPDATE orders SET lines = (
       SELECT jsonb_agg(
         CASE WHEN lower(btrim(l->>'listingTitle')) = $2
                   AND l->>'matchStatus' <> 'matched'
              THEN l || jsonb_build_object('sku', $3::text, 'matchStatus', $4::text)
              ELSE l END)
       FROM jsonb_array_elements(lines) l
     ), updated_at = now()
     WHERE channel = $1
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements(lines) l
         WHERE lower(btrim(l->>'listingTitle')) = $2 AND l->>'matchStatus' <> 'matched')`,
    [channel, normalize(listingTitle), sku, matchStatus],
  );
  return rowCount ?? 0;
}

export async function confirmProductMatch(
  tx: Queryable, channel: Channel, listingTitle: string, sku: string,
): Promise<{ updatedOrders: number }> {
  const updatedOrders = await applyToLines(tx, channel, listingTitle, sku, "matched");
  if (!updatedOrders) throw new Error("This listing has no pending order lines. Refresh and try again.");
  await recordDecision(
    { channel, listingTitle, sku, status: "confirmed", confidence: 1, source: "manual" }, tx,
  );
  return { updatedOrders };
}

/** Records that a suggested match is wrong, so it is never proposed again. */
export async function rejectProductMatch(
  tx: Queryable, channel: Channel, listingTitle: string,
): Promise<{ clearedOrders: number }> {
  const clearedOrders = await applyToLines(tx, channel, listingTitle, null, "unmatched");
  if (!clearedOrders) throw new Error("This listing has no pending order lines. Refresh and try again.");
  await recordDecision(
    { channel, listingTitle, sku: "", status: "rejected", confidence: 0, source: "manual" }, tx,
  );
  return { clearedOrders };
}
