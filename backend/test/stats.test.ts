import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closePool, freshDatabase, startApi, type TestApi } from "./helpers/db";
import { listOrders } from "../src/data/orders";
import { listProducts } from "../src/data/products";

let api: TestApi;
before(async () => { await freshDatabase(); api = await startApi(); await api.signUpOwner(); });
after(async () => { await api.close(); await closePool(); });

const stats = () => api.json<any>("/api/stats");

test("revenue is the sum of catalog price × units, excluding canceled orders", async () => {
  const [{ orders }, products] = await Promise.all([
    listOrders({ include: "active", limit: 500 }), listProducts(),
  ]);
  const price = new Map(products.map((p) => [p.sku, p.priceCents]));

  // Recompute independently of the SQL that produced it.
  const expected = orders
    .filter((o) => o.status !== "canceled")
    .flatMap((o) => o.lines)
    .reduce((sum, l) => sum + l.quantity * (price.get(l.sku ?? "") ?? 0), 0);

  const body = await stats();
  assert.equal(Number(body.totals.revenue_cents), expected);
  assert.ok(expected > 0, "the seeded catalog is priced");
});

test("a canceled order contributes no revenue", async () => {
  const before = Number((await stats()).totals.revenue_cents);
  const { orders } = await listOrders({ status: "awaiting_shipment" });
  const victim = orders.find((o) => o.lines.some((l) => l.sku))!;

  await api.request(`/api/orders/${encodeURIComponent(victim.key)}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "canceled" }),
  });

  const after = Number((await stats()).totals.revenue_cents);
  assert.ok(after < before, "cancelling an order must reduce revenue");
});

test("average order value matches revenue over active orders", async () => {
  const body = await stats();
  const expected = body.totals.active
    ? Math.round(Number(body.totals.revenue_cents) / body.totals.active) : 0;
  assert.equal(body.totals.aovCents, expected);
});

test("the daily series is dense — one row per day, no gaps", async () => {
  const body = await stats();
  assert.equal(body.daily.length, body.windowDays,
    "a missing day must be a zero, not an absent point the chart would bridge");
  const days = body.daily.map((d: any) => d.day);
  assert.deepEqual(days, [...days].sort(), "days are in order");
});

test("archived orders drop out of every figure", async () => {
  const before = await stats();
  const { orders } = await listOrders({ status: "awaiting_shipment" });
  const key = orders[0].key;

  await api.post("/api/orders/archive", { keys: [key] });
  const after = await stats();

  assert.equal(after.totals.active, before.totals.active - 1);
  assert.equal(after.totals.archived, before.totals.archived + 1);
  assert.ok(Number(after.totals.revenue_cents) <= Number(before.totals.revenue_cents));
});

test("on-time rate is a share of open orders, never above 100", async () => {
  const { fulfilment } = await stats();
  assert.ok(fulfilment.onTimeRate >= 0 && fulfilment.onTimeRate <= 100);
});

test("stock value separates what is on hand from what is committed", async () => {
  const { inventory } = await stats();
  assert.ok(inventory.onHandCents > 0);
  assert.ok(inventory.committedCents >= 0);
  assert.equal(typeof inventory.skusShort, "number");
});
