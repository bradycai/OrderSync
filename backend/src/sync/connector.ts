import type { Channel, OrderStatus } from "@orderwatch/shared";

/**
 * What a marketplace must provide to be syncable.
 *
 * This is the seam. `MockConnector` implements it today; a real
 * `ShopifyConnector` implements the same three members and nothing else in
 * the pipeline changes — the engine owns cursors, retries, dedupe and
 * bookkeeping so a connector only has to fetch and translate.
 */
export interface RemoteOrder {
  channelOrderId: string;
  customerName: string;
  customerEmail: string;
  placedAt: string;
  /** Null when the marketplace states no deadline; the engine derives one. */
  shipBy: string | null;
  /** Omitted when the notification says nothing about fulfilment. */
  status?: OrderStatus;
  lines: { listingTitle: string; quantity: number }[];
}

export interface FetchResult {
  orders: RemoteOrder[];
  /**
   * Opaque to the engine; handed back verbatim on the next pass. A real
   * connector puts a page token or an updated_at watermark here.
   */
  cursor: string | null;
  hasMore: boolean;
}

export interface Connector {
  readonly channel: Channel;
  /** Human-readable name for the sync UI. */
  readonly label: string;
  /** True when real credentials are configured. Mocks report false. */
  isLive(): boolean;
  fetchOrders(cursor: string | null): Promise<FetchResult>;
}
