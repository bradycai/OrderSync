import type { ActionRecord, Alert, ListingMap, Order, OrderLine, Product } from "@orderwatch/shared";

/** Postgres row shapes and the mappers to and from the domain model. */

export interface OrderRow {
  key: string; channel: string; channel_order_id: string;
  customer_name: string; customer_email: string;
  placed_at: string; ship_by: string; status: string; source: string;
  lines: OrderLine[]; revisions: string[];
  archived_at: string | null;
}

export const toOrder = (r: OrderRow): Order & { archivedAt: string | null } => ({
  key: r.key,
  channel: r.channel as Order["channel"],
  channelOrderId: r.channel_order_id,
  customerName: r.customer_name,
  customerEmail: r.customer_email,
  placedAt: r.placed_at,
  shipBy: r.ship_by,
  status: r.status as Order["status"],
  source: r.source as Order["source"],
  lines: r.lines ?? [],
  revisions: r.revisions ?? [],
  archivedAt: r.archived_at,
});

export interface ProductRow {
  sku: string; title: string; color: string; size: string;
  starting_stock: number; price_cents: number; archived_at: string | null;
}

export const toProduct = (r: ProductRow): Product => ({
  sku: r.sku, title: r.title, color: r.color, size: r.size,
  startingStock: r.starting_stock, priceCents: r.price_cents,
});

export interface ListingMapRow {
  id: string; channel: string; listing_title: string; sku: string;
  confidence: number; status: string; source: string;
}

export const toListingMap = (r: ListingMapRow): ListingMap => ({
  id: r.id,
  channel: r.channel as ListingMap["channel"],
  listingTitle: r.listing_title,
  sku: r.sku,
  confidence: r.confidence,
  status: r.status as ListingMap["status"],
  source: r.source as ListingMap["source"],
});

export interface ActionRow {
  id: string; alert_id: string; action: ActionRecord["action"];
  draft: string; status: string;
  automation: ActionRecord["automation"] | null;
  decided_at: string | null; decided_by: string | null;
}

export const toAction = (r: ActionRow): ActionRecord => ({
  id: r.id,
  alertId: r.alert_id,
  action: r.action,
  draft: r.draft,
  status: r.status as ActionRecord["status"],
  ...(r.automation ? { automation: r.automation } : {}),
  ...(r.decided_at ? { decidedAt: r.decided_at } : {}),
});

export type AlertKind = Alert["kind"];
