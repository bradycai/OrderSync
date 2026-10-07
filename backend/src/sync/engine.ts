import {
  defaultShipBy, orderKey, resolveLine,
  type Channel, type IncomingOrder, type OrderLine,
} from "@orderwatch/shared";
import { listListingMaps } from "../data/listingMaps";
import { upsertOrder } from "../data/orders";
import { transaction } from "../data/pool";
import { getSettings } from "../data/settings";
import {
  claimChannel, finishRun, releaseChannel, startRun,
} from "../data/sync";
import type { Connector } from "./connector";

export interface SyncOutcome {
  channel: Channel;
  status: "ok" | "error" | "skipped";
  created: number;
  updated: number;
  skipped: number;
  pages: number;
  error?: string;
  reason?: string;
}

/** How long one instance may hold a channel before the lease is considered dead. */
const LEASE_SECONDS = 120;
const MAX_PAGES = 10;

/**
 * Pulls one channel.
 *
 * Everything that makes this safe lives here rather than in the connector:
 * a lease so only one instance syncs a channel, a page cap so a broken cursor
 * cannot loop forever, the existing identity rule for dedupe, and a cursor
 * that only advances when the page it describes was actually committed.
 */
export async function syncChannel(
  connector: Connector,
  trigger: "manual" | "scheduled" | "startup",
  cursor: string | null,
): Promise<SyncOutcome> {
  const { channel } = connector;

  if (!(await claimChannel(channel, LEASE_SECONDS))) {
    return { channel, status: "skipped", created: 0, updated: 0, skipped: 0, pages: 0,
             reason: "Another sync is already running for this channel." };
  }

  const runId = await startRun(channel, trigger);
  let created = 0, updated = 0, skipped = 0, pages = 0;
  let nextCursor = cursor;

  try {
    const settings = await getSettings();
    let hasMore = true;

    while (hasMore && pages < MAX_PAGES) {
      const page = await connector.fetchOrders(nextCursor);
      pages++;

      // One transaction per page: a failure halfway through a long sync keeps
      // the pages already committed and resumes from the stored cursor.
      await transaction(async (tx) => {
        const maps = await listListingMaps(tx);
        for (const remote of page.orders) {
          const lines: OrderLine[] = remote.lines.map((l) => ({
            listingTitle: l.listingTitle,
            quantity: l.quantity,
            ...resolveLine(channel, l.listingTitle, maps),
          }));

          const incoming: IncomingOrder = {
            key: orderKey(channel, remote.channelOrderId),
            channel,
            channelOrderId: remote.channelOrderId,
            customerName: remote.customerName,
            customerEmail: remote.customerEmail,
            placedAt: remote.placedAt,
            shipBy: remote.shipBy
              ?? defaultShipBy(remote.placedAt, settings.defaultShipByBusinessDays),
            // Absent means the feed said nothing — never overwrite a stored status.
            status: remote.status,
            source: "sync",
            revisions: [new Date().toISOString()],
            lines,
          };

          const { result } = await upsertOrder(incoming, tx);
          if (result === "created") created++;
          else updated++;
        }
      });

      nextCursor = page.cursor;
      hasMore = page.hasMore;
    }

    await finishRun(runId, { status: "ok", created, updated, skipped });
    await releaseChannel(channel, { status: "ok", cursor: nextCursor, error: null });
    return { channel, status: "ok", created, updated, skipped, pages };
  } catch (error) {
    const message = (error as Error).message;
    await finishRun(runId, { status: "error", created, updated, skipped, error: message });
    // The cursor is not advanced on failure, so the next pass retries the page.
    await releaseChannel(channel, { status: "error", error: message });
    return { channel, status: "error", created, updated, skipped, pages, error: message };
  }
}
