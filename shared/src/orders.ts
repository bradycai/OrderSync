import type { ListingMap, Order, OrderLine, OrderStatus } from "./types";

/** Identity is channel + marketplace order id. Nothing else. */
export const orderKey = (channel: string, channelOrderId: string) =>
  `${channel}:${channelOrderId.trim().toUpperCase()}`;

export const findOrder = (orders: Order[], key: string) =>
  orders.find((o) => o.key === key);

/** Deterministic deadline when the notification does not state one. */
export function defaultShipBy(placedAt: string, businessDays = 2): string {
  const d = new Date(placedAt);
  let added = 0;
  while (added < businessDays) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) added += 1;
  }
  d.setUTCHours(17, 0, 0, 0);
  return d.toISOString();
}

/** Resolve a marketplace listing title to a SKU using confirmed maps only. */
export function resolveLine(
  channel: string,
  listingTitle: string,
  maps: ListingMap[],
): Pick<OrderLine, "sku" | "matchStatus"> {
  const norm = listingTitle.trim().toLowerCase();
  const hit = maps.find(
    (m) => m.channel === channel && m.listingTitle.trim().toLowerCase() === norm,
  );
  if (!hit) return { sku: null, matchStatus: "unmatched" };
  if (hit.status === "confirmed") return { sku: hit.sku, matchStatus: "matched" };
  // A rejected suggestion is worse than no suggestion: it was actively judged
  // wrong, so the line goes back to unmatched rather than re-offering it.
  if (hit.status === "rejected") return { sku: null, matchStatus: "unmatched" };
  return { sku: null, matchStatus: "pending_review" };
}

export type ImportOutcome = { orders: Order[]; result: "created" | "updated" };

/**
 * An order as a notification describes it. `status` is optional because most
 * marketplace emails say nothing about fulfilment — that is different from
 * asserting the order is unshipped, and the two must not be conflated.
 */
export type IncomingOrder = Omit<Order, "status"> & { status?: OrderStatus };

/**
 * Upsert by key: a repeated notification revises the existing order in place
 * rather than creating a second one.
 *
 * A notification that does not state a status leaves the stored one alone.
 * Without that rule a re-sent email would move a shipped order back to
 * `awaiting_shipment`, which silently re-commits stock that already left the
 * building — the exact double-count this app exists to prevent.
 */
export function upsertOrder(orders: Order[], incoming: IncomingOrder): ImportOutcome {
  const idx = orders.findIndex((o) => o.key === incoming.key);
  if (idx === -1) {
    const created: Order = { ...incoming, status: incoming.status ?? "awaiting_shipment" };
    return { orders: [created, ...orders], result: "created" };
  }

  const existing = orders[idx];
  const merged: Order = {
    ...existing,
    ...incoming,
    status: incoming.status ?? existing.status,
    source: existing.source,
    revisions: [...existing.revisions, ...incoming.revisions],
  };
  const next = orders.slice();
  next[idx] = merged;
  return { orders: next, result: "updated" };
}
