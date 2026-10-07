import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { DEMO_NOW, detectAlerts, orderKey, upsertOrder as upsertPure } from "@orderwatch/shared";
import { closePool, freshDatabase, startApi, TEST_PASSWORD, type TestApi } from "./helpers/db";
import { snapshots } from "../src/data/inventory";
import { listOrders } from "../src/data/orders";
import { createUser } from "../src/data/users";

let api: TestApi;
before(async () => { await freshDatabase(); api = await startApi(); await api.signUpOwner(); });
after(async () => { await api.close(); await closePool(); });

const hoodie = async () => (await snapshots()).find((s) => s.sku === "HOODIE-BLK-M")!;

test("a repeat notification never revives a shipped order or re-commits its stock", async () => {
  const { orders } = await listOrders({ include: "all" });
  const shipped = orders.find((o) => o.status === "shipped" && o.lines[0]?.sku)!;
  const sku = shipped.lines[0].sku!;
  const before = (await snapshots()).find((s) => s.sku === sku)!.committed;

  const body = await api.post("/api/orders", {
    channel: shipped.channel, channelOrderId: shipped.channelOrderId,
    customerName: shipped.customerName, customerEmail: shipped.customerEmail,
    placedAt: shipped.placedAt,
    lines: shipped.lines.map((l) => ({ listingTitle: l.listingTitle, quantity: l.quantity, sku: l.sku })),
  });

  assert.equal(body.result, "updated");
  assert.equal(body.order.status, "shipped", "a silent notification must not un-ship an order");
  assert.equal((await snapshots()).find((s) => s.sku === sku)!.committed, before,
    "re-importing a shipped order must not re-commit its stock");
});

test("an explicit status in the notification is still applied", async () => {
  const { orders } = await listOrders({ status: "awaiting_shipment" });
  const open = orders[0];
  const body = await api.post("/api/orders", {
    channel: open.channel, channelOrderId: open.channelOrderId,
    customerName: open.customerName, customerEmail: open.customerEmail,
    placedAt: open.placedAt, status: "canceled",
    lines: open.lines.map((l) => ({ listingTitle: l.listingTitle, quantity: l.quantity, sku: l.sku })),
  });
  assert.equal(body.order.status, "canceled", "a stated status must win");
});

test("order ids differing only in case are the same order", async () => {
  const before = (await listOrders({ include: "all" })).total;
  const payload = (id: string) => ({
    channel: "tiktok", channelOrderId: id, customerName: "Case Test",
    customerEmail: "case@example.com", placedAt: "2026-09-19T08:00:00Z",
    lines: [{ listingTitle: "Cord Cap Navy", quantity: 1, sku: "CAP-NVY-OS" }],
  });
  assert.equal((await api.post("/api/orders", payload("tt-case-1"))).result, "created");
  assert.equal((await api.post("/api/orders", payload("TT-CASE-1"))).result, "updated");
  assert.equal((await listOrders({ include: "all" })).total, before + 1, "no duplicate row");
});

test("seeded order keys match the key function that dedupes imports", async () => {
  const { orders } = await listOrders({ include: "all", limit: 500 });
  for (const o of orders.filter((x) => x.source === "seed")) {
    assert.equal(o.key, orderKey(o.channel, o.channelOrderId));
  }
});

test("upsert preserves the stored status when the incoming one is unstated", () => {
  const existing = {
    key: "tiktok:X1", channel: "tiktok" as const, channelOrderId: "X1",
    customerName: "A", customerEmail: "a@e.com",
    placedAt: "2026-09-10T00:00:00Z", shipBy: "2026-09-12T17:00:00Z",
    status: "shipped" as const, source: "seed" as const, revisions: ["2026-09-10T00:00:00Z"],
    lines: [{ listingTitle: "Cord Cap Navy", quantity: 1, sku: "CAP-NVY-OS", matchStatus: "matched" as const }],
  };
  const { orders } = upsertPure([existing], { ...existing, status: undefined, revisions: ["2026-09-20T00:00:00Z"] });
  assert.equal(orders[0].status, "shipped");
  assert.equal(orders[0].revisions.length, 2);
});

test("a shortage with no contributing orders does not crash alert detection", () => {
  const products = [{ sku: "NEG-1", title: "Ghost", color: "Black", size: "M", startingStock: -1 }];
  assert.doesNotThrow(() => detectAlerts(products, [], DEMO_NOW));
  assert.equal(detectAlerts(products, [], DEMO_NOW)[0].relatedOrderKeys.length, 0);
});

test("mappedChannels lists each channel once", async () => {
  const { inventory } = await api.json<any>("/api/inventory");
  for (const row of inventory) {
    assert.equal(new Set(row.mappedChannels).size, row.mappedChannels.length,
      `${row.sku} repeats a channel`);
  }
});

test("a rejected suggestion is not re-offered and never reserves stock", async () => {
  const { matches } = await api.json<any>("/api/inventory/matches");
  const target = matches.find((m: any) => m.suggestedSku);
  assert.ok(target, "the demo should start with a suggested match");

  const result = await api.post("/api/inventory/matches/reject",
    { channel: target.channel, listingTitle: target.listingTitle });
  assert.ok(result.clearedOrders > 0);

  const after = (await api.json<any>("/api/inventory/matches")).matches
    .find((m: any) => m.channel === target.channel && m.listingTitle === target.listingTitle);
  assert.ok(after, "the line still needs a human decision");
  assert.equal(after.suggestedSku, null, "the rejected sku must not be suggested again");
});

test("confirming a match reserves stock across every affected order", async () => {
  const { matches } = await api.json<any>("/api/inventory/matches");
  const target = matches[0];
  const before = await hoodie();

  const result = await api.post("/api/inventory/matches/confirm",
    { channel: target.channel, listingTitle: target.listingTitle, sku: "HOODIE-BLK-M" });
  assert.ok(result.updatedOrders > 0);
  assert.ok((await hoodie()).committed > before.committed, "confirmed lines reserve stock");
});

test("archiving and deleting orders", async () => {
  const { orders } = await listOrders({ status: "awaiting_shipment" });
  const key = orders[0].key;

  const archived = await api.post("/api/orders/archive", { keys: [key] });
  assert.equal(archived.archived, 1);
  assert.ok(!(await listOrders()).orders.some((o) => o.key === key), "hidden from the active list");
  assert.ok((await listOrders({ include: "archived" })).orders.some((o) => o.key === key));

  assert.equal((await api.post("/api/orders/unarchive", { keys: [key] })).restored, 1);

  const candidates = await api.json<any>("/api/orders/archive/candidates");
  assert.ok(Array.isArray(candidates.keys));

  // Deletion is admin-only and permanent.
  const deleted = await api.post("/api/orders/delete", { keys: [key] });
  assert.equal(deleted.deleted, 1);
  assert.ok(!(await listOrders({ include: "all" })).orders.some((o) => o.key === key));
});

test("staff may not delete orders or reach the admin panel", async () => {
  await createUser({ email: "staff2@example.com", name: "Staff", password: TEST_PASSWORD, role: "staff" });
  const ownerCookie = api.cookie();

  const signin = await api.signIn("staff2@example.com", TEST_PASSWORD);
  assert.equal(signin.status, 200);

  assert.equal((await api.request("/api/admin/users")).status, 403, "admin panel is admin-only");
  assert.equal((await api.request("/api/orders/delete", {
    method: "POST", body: JSON.stringify({ keys: ["x"] }) })).status, 403);
  // Staff can still do their job.
  assert.equal((await api.request("/api/orders")).status, 200);

  api.useCookie(ownerCookie);
});

test("approving a stock correction is refused when inventory moved underneath it", async () => {
  const { alerts } = await api.json<any>("/api/alerts");
  const shortage = alerts.find((a: any) => a.kind === "insufficient_inventory");
  assert.ok(shortage, "the demo has a shortage");

  const draft = await api.post(`/api/alerts/${encodeURIComponent(shortage.id)}/draft`,
    { resolution: "inventory_correction" });
  assert.equal(draft.action.status, "pending_review");
  assert.equal(draft.simulated, true);

  // Change stock behind the proposal's back.
  await api.post("/api/orders", {
    channel: "shopify", channelOrderId: "stale-check-1", customerName: "Stale",
    customerEmail: "s@e.com", placedAt: "2026-09-18T08:00:00Z",
    lines: [{ listingTitle: "Heavyweight Hoodie — Black / M", quantity: 1, sku: "HOODIE-BLK-M" }],
  });

  const res = await api.request(`/api/actions/${draft.action.id}/approve`,
    { method: "POST", body: JSON.stringify({}) });
  assert.equal(res.status, 409, "a stale correction must be refused");
});

test("approval is idempotent and clearly simulated", async () => {
  const { alerts } = await api.json<any>("/api/alerts");
  const overdue = alerts.find((a: any) => a.kind === "overdue_shipment");
  assert.ok(overdue);

  const draft = await api.post(`/api/alerts/${encodeURIComponent(overdue.id)}/draft`,
    { resolution: "delay_and_apologize" });
  const first = await api.post(`/api/actions/${draft.action.id}/approve`, { draft: "edited by hand" });
  assert.equal(first.action.status, "approved_simulated");
  assert.equal(first.action.draft, "edited by hand");
  assert.match(first.notice, /No customer email was sent/);

  const second = await api.request(`/api/actions/${draft.action.id}/approve`,
    { method: "POST", body: JSON.stringify({}) });
  assert.equal(second.status, 409, "double approval must be refused");
});
