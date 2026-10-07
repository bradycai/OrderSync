import { CHANNEL_LABELS, type Channel } from "@orderwatch/shared";
import type { Connector, FetchResult, RemoteOrder } from "./connector";

/**
 * Stands in for a marketplace API until real credentials exist.
 *
 * It behaves like one on purpose: it pages, it honours the cursor, it returns
 * orders the system has already seen (so dedupe is exercised on every run),
 * and it occasionally reports an order as shipped. That means the engine,
 * the cursor bookkeeping and the UI are all tested against realistic traffic
 * rather than a happy path.
 */

const FIRST_NAMES = ["Ava", "Noah", "Mia", "Liam", "Zoe", "Kai", "Iris", "Omar", "Lena", "Theo"];
const LAST_NAMES = ["Hart", "Osei", "Vance", "Nakamura", "Rossi", "Okafor", "Lind", "Costa"];

/**
 * Deliberately avoids the black medium hoodie. That SKU carries the seeded
 * shortage story, and a feed that kept selling it would bury the example
 * every time sync ran.
 */
const CATALOG: Record<Channel, string[]> = {
  shopify: ["Heavyweight Hoodie — Black / L", "Boxy Tee — White / M"],
  tiktok: ["Cord Cap Navy", "Boxy Cotton Tee White M"],
  amazon: ["Relaxed Cotton T-Shirt White M", "Corduroy Cap Navy One Size"],
  ebay: ["Heavy Hoodie Black Large", "WHITE TEE BOXY FIT SMALL"],
};

/** Deterministic PRNG so a demo replays identically. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x1_0000_0000);
}

const PAGE_SIZE = 3;

export class MockConnector implements Connector {
  readonly label: string;
  constructor(readonly channel: Channel, private readonly seed = 1) {
    this.label = `${CHANNEL_LABELS[channel]} (sample feed)`;
  }

  /** Always false: nothing here talks to a marketplace. */
  isLive() { return false; }

  async fetchOrders(cursor: string | null): Promise<FetchResult> {
    // The cursor is a page offset; a real connector would carry a token.
    const page = cursor ? Number(cursor) || 0 : 0;
    const random = rng(this.seed + page * 7919 + this.channel.length);

    // Simulate network latency so the UI's loading states are real.
    await new Promise((r) => setTimeout(r, 40));

    const titles = CATALOG[this.channel];
    const orders: RemoteOrder[] = Array.from({ length: PAGE_SIZE }, (_, i) => {
      const n = page * PAGE_SIZE + i;
      const placed = new Date(Date.now() - Math.floor(random() * 72) * 3_600_000);
      const first = FIRST_NAMES[Math.floor(random() * FIRST_NAMES.length)];
      const last = LAST_NAMES[Math.floor(random() * LAST_NAMES.length)];
      // Every third page replays the first page's ids, so the engine's dedupe
      // is exercised on a normal run rather than only in tests.
      const idSeed = page % 3 === 2 ? i : n;
      return {
        channelOrderId: `${this.channel.toUpperCase().slice(0, 2)}-SYNC-${1000 + idSeed}`,
        customerName: `${first} ${last}`,
        customerEmail: `${first.toLowerCase()}.${last.toLowerCase()}@example.com`,
        placedAt: placed.toISOString(),
        shipBy: random() > 0.3 ? new Date(placed.getTime() + 72 * 3_600_000).toISOString() : null,
        ...(random() > 0.82 ? { status: "shipped" as const } : {}),
        lines: [{
          listingTitle: titles[Math.floor(random() * titles.length)],
          quantity: 1 + Math.floor(random() * 2),
        }],
      };
    });

    return { orders, cursor: String(page + 1), hasMore: page < 1 };
  }
}

/** Swap an entry here for a real connector once credentials exist. */
export function buildConnectors(): Connector[] {
  return (Object.keys(CATALOG) as Channel[]).map((c, i) => new MockConnector(c, i + 1));
}
