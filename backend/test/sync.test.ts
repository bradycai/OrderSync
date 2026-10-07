import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { listOrders } from "../src/data/orders";
import { claimChannel, listRuns, listSyncState, releaseChannel } from "../src/data/sync";
import { syncChannel } from "../src/sync/engine";
import { MockConnector } from "../src/sync/mock";
import { syncAll } from "../src/sync/scheduler";
import { closePool, freshDatabase } from "./helpers/db";

before(async () => {
  await freshDatabase();
  // Channels ship paused so the seeded demo is not buried on first boot;
  // these tests are about the engine, so turn them on explicitly.
  const { setChannelEnabled } = await import("../src/data/sync");
  for (const c of ["shopify", "amazon", "ebay", "tiktok"] as const) {
    await setChannelEnabled(c, true);
  }
});
after(async () => { await closePool(); });

test("a sync pass imports orders and records a run", async () => {
  const before = (await listOrders({ include: "all" })).total;
  const result = await syncChannel(new MockConnector("shopify"), "manual", null);

  assert.equal(result.status, "ok");
  assert.ok(result.created > 0, "the first pass creates orders");
  assert.ok(result.pages > 1, "it follows the cursor across pages");
  assert.ok((await listOrders({ include: "all" })).total > before);

  const run = (await listRuns(1))[0];
  assert.equal(run.status, "ok");
  assert.equal(run.channel, "shopify");
  assert.ok(run.finishedAt, "the run is closed out");
});

test("re-syncing the same feed updates rather than duplicates", async () => {
  const before = (await listOrders({ include: "all" })).total;
  const second = await syncChannel(new MockConnector("shopify"), "manual", null);

  assert.equal(second.status, "ok");
  assert.equal(second.created, 0, "every order was already known");
  assert.ok(second.updated > 0);
  assert.equal((await listOrders({ include: "all" })).total, before,
    "a repeated feed must not create a single duplicate");
});

test("synced orders are deduped against email imports by the same rule", async () => {
  const { orders } = await listOrders({ include: "all", limit: 500 });
  const keys = orders.map((o) => o.key);
  assert.equal(new Set(keys).size, keys.length, "every order key is unique");
  assert.ok(orders.some((o) => o.source === "sync"), "synced orders are labelled");
});

test("a channel is synced by one instance at a time", async () => {
  // First claim wins; the second finds the lease held.
  assert.equal(await claimChannel("amazon", 60), true);
  assert.equal(await claimChannel("amazon", 60), false, "a held channel cannot be claimed twice");
  await releaseChannel("amazon", { status: "ok" });
  assert.equal(await claimChannel("amazon", 60), true, "the lease is released");
  await releaseChannel("amazon", { status: "ok" });
});

test("a failing connector records the error and does not advance the cursor", async () => {
  const before = (await listSyncState()).find((s) => s.channel === "ebay")!;
  const broken = new MockConnector("ebay");
  broken.fetchOrders = async () => { throw new Error("marketplace timeout"); };

  const result = await syncChannel(broken, "manual", before.cursor);
  assert.equal(result.status, "error");
  assert.match(result.error!, /marketplace timeout/);

  const after = (await listSyncState()).find((s) => s.channel === "ebay")!;
  assert.equal(after.lastStatus, "error");
  assert.equal(after.cursor, before.cursor, "a failed page is retried, not skipped");
  assert.equal(after.consecutiveFailures, 1);
  assert.equal(after.lastError, "marketplace timeout");
});

test("a disabled channel is skipped without contacting the connector", async () => {
  const { setChannelEnabled } = await import("../src/data/sync");
  await setChannelEnabled("tiktok", false);
  const results = await syncAll("manual", "tiktok");
  assert.equal(results[0].status, "skipped");
  assert.match(results[0].reason!, /turned off/);
  await setChannelEnabled("tiktok", true);
});

test("channel sync is paused until someone turns it on", async () => {
  await freshDatabase();
  const state = await listSyncState();
  assert.ok(state.length > 0);
  assert.ok(state.every((c) => !c.enabled),
    "a fresh workspace must not start pulling orders before anyone has looked");
});

test("a sync pass never disturbs the seeded shortage example", async () => {
  await freshDatabase();
  const { setChannelEnabled } = await import("../src/data/sync");
  const { snapshots } = await import("../src/data/inventory");

  const before = (await snapshots()).find((s) => s.sku === "HOODIE-BLK-M")!;
  assert.equal(before.available, -1, "the demo starts one unit short");

  for (const c of ["shopify", "amazon", "ebay", "tiktok"] as const) {
    await setChannelEnabled(c, true);
    await syncChannel(new MockConnector(c), "manual", null);
  }

  const after = (await snapshots()).find((s) => s.sku === "HOODIE-BLK-M")!;
  assert.equal(after.available, -1,
    "the sample feed must not sell the SKU the core example depends on");
  assert.equal(after.committed, before.committed);
});

test("connectors report that they are not live", async () => {
  assert.equal(new MockConnector("shopify").isLive(), false,
    "nothing here contacts a real marketplace, and the UI says so");
});
