import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { snapshotAll } from "@orderwatch/shared";
import { freshDatabase } from "./helpers/db";
import { listProducts } from "../src/data/products";
import { listCommittingOrders, listOrders, upsertOrder, setArchived } from "../src/data/orders";
import { snapshots } from "../src/data/inventory";
import { closePool } from "../src/data/pool";

before(async () => { await freshDatabase(); });
after(async () => { await closePool(); });

test("the SQL commitment aggregate agrees with the shared specification", async () => {
  const [products, committing, sql] = await Promise.all([
    listProducts(), listCommittingOrders(), snapshots(),
  ]);
  const spec = snapshotAll(products, committing);

  assert.equal(sql.length, spec.length);
  for (const expected of spec) {
    const actual = sql.find((s) => s.sku === expected.sku)!;
    assert.deepEqual(
      { sku: actual.sku, startingStock: actual.startingStock, committed: actual.committed, available: actual.available },
      { sku: expected.sku, startingStock: expected.startingStock, committed: expected.committed, available: expected.available },
      `${expected.sku} must match the shared rule`,
    );
    assert.deepEqual([...actual.contributingOrderKeys].sort(), [...expected.contributingOrderKeys].sort());
  }
});

test("the core hoodie demo survives the move to Postgres", async () => {
  const hoodie = (await snapshots()).find((s) => s.sku === "HOODIE-BLK-M")!;
  assert.equal(hoodie.startingStock, 5);
  assert.equal(hoodie.committed, 6);
  assert.equal(hoodie.available, -1);
  assert.equal(hoodie.contributingOrderKeys.length, 3);
});

test("upsert dedupes on identity and never revives a shipped order", async () => {
  const before = (await listOrders()).total;
  const base = {
    key: "", channel: "tiktok" as const, channelOrderId: "pg-dupe-1",
    customerName: "Pg Test", customerEmail: "pg@example.com",
    placedAt: "2026-09-19T08:00:00Z", shipBy: "2026-09-22T17:00:00Z",
    source: "sync" as const, revisions: ["2026-09-19T08:00:00Z"],
    lines: [{ listingTitle: "Cord Cap Navy", quantity: 1, sku: "CAP-NVY-OS", matchStatus: "matched" as const }],
  };

  const first = await upsertOrder({ ...base, status: "shipped" });
  assert.equal(first.result, "created");

  // Same order, different case, no status stated.
  const second = await upsertOrder({ ...base, channelOrderId: "PG-DUPE-1", status: undefined });
  assert.equal(second.result, "updated");
  assert.equal(second.order.status, "shipped", "an unstated status must not un-ship");
  assert.equal(second.order.revisions.length, 2, "revisions accumulate");
  assert.equal((await listOrders()).total, before + 1, "no duplicate row");
});

test("archiving releases committed stock and hides the order", async () => {
  const sku = "HOODIE-BLK-M";
  const before = (await snapshots()).find((s) => s.sku === sku)!;
  const victim = before.contributingOrderKeys[0];

  await setArchived([victim], true);
  const during = (await snapshots()).find((s) => s.sku === sku)!;
  assert.ok(during.committed < before.committed, "archived orders stop holding stock");
  assert.ok(!(await listOrders()).orders.some((o) => o.key === victim), "hidden from the default list");
  assert.ok((await listOrders({ include: "archived" })).orders.some((o) => o.key === victim));

  await setArchived([victim], false);
  const after = (await snapshots()).find((s) => s.sku === sku)!;
  assert.equal(after.committed, before.committed, "unarchiving restores the commitment");
});

test("filters and paging run in SQL", async () => {
  const ebay = await listOrders({ channel: "ebay" });
  assert.ok(ebay.orders.length > 0);
  assert.ok(ebay.orders.every((o) => o.channel === "ebay"));
  assert.ok(ebay.filtered <= ebay.total);

  const search = await listOrders({ q: "priya" });
  assert.ok(search.orders.some((o) => o.customerName.toLowerCase().includes("priya")));

  const page = await listOrders({ limit: 3 });
  assert.equal(page.orders.length, 3);
  const next = await listOrders({ limit: 3, offset: 3 });
  assert.notEqual(page.orders[0].key, next.orders[0].key);
});
