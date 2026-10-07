import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { DEMO_NOW, detectAlerts } from "@orderwatch/shared";
import { autoResolveWarnings } from "../src/autoResolve";
import { listActions, insertAction } from "../src/data/actions";
import { listCommittingOrders, upsertOrder } from "../src/data/orders";
import { listProducts } from "../src/data/products";
import { pool, closePool, freshDatabase } from "./helpers/db";

const draft = async () => ({ body: "Sorry for the delay. We're checking your order.", demoMode: true });

/** One overdue, fully matched order — the only shape the assistant may touch. */
async function onlyOneOverdueOrder(overrides: Record<string, unknown> = {}) {
  await pool.query("TRUNCATE orders, actions RESTART IDENTITY");
  await upsertOrder({
    key: "shopify:WARNING-TEST",
    channel: "shopify", channelOrderId: "warning-test",
    customerName: "Warn Test", customerEmail: "warn@example.com",
    placedAt: new Date(+DEMO_NOW - 96 * 3_600_000).toISOString(),
    shipBy: new Date(+DEMO_NOW - 12 * 3_600_000).toISOString(),
    status: "awaiting_shipment", source: "seed",
    revisions: [new Date().toISOString()],
    lines: [{ listingTitle: "Navy cap", quantity: 1, sku: "CAP-NVY-OS", matchStatus: "matched" }],
    ...overrides,
  });
}

const stateSnapshot = async () =>
  JSON.stringify({ products: await listProducts(), orders: await listCommittingOrders() });

before(async () => { await freshDatabase(); });
beforeEach(async () => { await onlyOneOverdueOrder(); });
after(async () => { await closePool(); });

test("warning follow-ups are simulated, persistent, and idempotent", async () => {
  const before = await stateSnapshot();

  const result = await autoResolveWarnings(DEMO_NOW, null, draft);
  assert.equal(result.results[0].status, "handled");
  assert.equal(result.simulated, true);

  const actions = await listActions();
  assert.equal(actions[0].automation?.demoMode, true);
  assert.equal(actions[0].status, "approved_simulated");
  assert.equal(await stateSnapshot(), before, "no order or product may change");

  // A second pass must not call the model again.
  await autoResolveWarnings(DEMO_NOW, null, async () => { throw new Error("Must not call AI again"); });
  assert.equal((await listActions()).length, 1);

  const alerts = detectAlerts(await listProducts(), await listCommittingOrders(), DEMO_NOW);
  assert.equal(alerts.length, 1, "the physical problem remains visible");
});

test("critical, shortage, uncertain and pending-review cases never call AI", async () => {
  const never = async () => { throw new Error("Must not call AI"); };

  for (const kind of ["critical", "shortage", "uncertain", "pending"] as const) {
    if (kind === "critical") {
      await onlyOneOverdueOrder({ shipBy: new Date(+DEMO_NOW - 72 * 3_600_000).toISOString() });
    } else if (kind === "shortage") {
      await onlyOneOverdueOrder({
        lines: [{ listingTitle: "Navy cap", quantity: 100, sku: "CAP-NVY-OS", matchStatus: "matched" }],
      });
    } else if (kind === "uncertain") {
      await onlyOneOverdueOrder({
        lines: [{ listingTitle: "Navy cap", quantity: 1, sku: null, matchStatus: "pending_review" }],
      });
    } else {
      await onlyOneOverdueOrder();
      await insertAction({
        id: "manual-1", alertId: "overdue:shopify:WARNING-TEST", status: "pending_review",
        draft: "Manual draft",
        action: { type: "message_customer", orderKey: "shopify:WARNING-TEST", label: "Review" },
      }, null);
    }

    const result = await autoResolveWarnings(DEMO_NOW, null, never);
    assert.ok(
      result.results.every((r) => r.status === "skipped"),
      `${kind}: every alert must be left for a human (got ${JSON.stringify(result.results.map((r) => r.status))})`,
    );
  }
});

test("AI failure leaves warnings untouched and retryable", async () => {
  const before = await stateSnapshot();
  const result = await autoResolveWarnings(DEMO_NOW, null, async () => {
    throw Object.assign(new Error("overloaded"), { status: 529 });
  });

  assert.equal(result.results[0].status, "failed");
  assert.match(result.results[0].reason, /temporarily unavailable|Could not prepare/);
  assert.equal((await listActions()).length, 0, "nothing is recorded on failure");
  assert.equal(await stateSnapshot(), before);

  // Still retryable afterwards.
  const retry = await autoResolveWarnings(DEMO_NOW, null, draft);
  assert.equal(retry.results[0].status, "handled");
});

test("an empty draft is treated as a failure, not a follow-up", async () => {
  const result = await autoResolveWarnings(DEMO_NOW, null, async () => ({ body: "   ", demoMode: true }));
  assert.equal(result.results[0].status, "failed");
  assert.equal((await listActions()).length, 0);
});

test("the order is rechecked after generation, so a late change wins", async () => {
  // The draft call mutates the order mid-flight; the write must notice.
  const result = await autoResolveWarnings(DEMO_NOW, null, async (_alert, order) => {
    await upsertOrder({ ...order, status: "shipped", revisions: [new Date().toISOString()] });
    return { body: "Drafted against stale state", demoMode: true };
  });
  assert.equal(result.results[0].status, "skipped");
  assert.match(result.results[0].reason, /changed|handled/i);
  assert.equal((await listActions()).length, 0);
});

test("concurrent runs record at most one follow-up", async () => {
  const [a, b] = await Promise.all([
    autoResolveWarnings(DEMO_NOW, null, draft),
    autoResolveWarnings(DEMO_NOW, null, draft),
  ]);
  const handled = [...a.results, ...b.results].filter((r) => r.status === "handled");
  assert.equal(handled.length, 1, "two instances must not both answer the same warning");
  assert.equal((await listActions()).length, 1);
});

test("resolved warnings leave the queue but reopen when the order changes", async () => {
  await autoResolveWarnings(DEMO_NOW, null, draft);

  const { activeAlerts } = await import("@orderwatch/shared");
  const quiet = activeAlerts(
    detectAlerts(await listProducts(), await listCommittingOrders(), DEMO_NOW),
    await listCommittingOrders(), await listActions(),
  );
  assert.equal(quiet.length, 0, "a handled warning leaves the active queue");

  // The order changes — the warning is no longer answered by that follow-up.
  await upsertOrder({
    key: "shopify:WARNING-TEST", channel: "shopify", channelOrderId: "warning-test",
    customerName: "Warn Test RENAMED", customerEmail: "warn@example.com",
    placedAt: new Date(+DEMO_NOW - 96 * 3_600_000).toISOString(),
    shipBy: new Date(+DEMO_NOW - 12 * 3_600_000).toISOString(),
    source: "seed", revisions: [new Date().toISOString()],
    lines: [{ listingTitle: "Navy cap", quantity: 2, sku: "CAP-NVY-OS", matchStatus: "matched" }],
  });

  const reopened = activeAlerts(
    detectAlerts(await listProducts(), await listCommittingOrders(), DEMO_NOW),
    await listCommittingOrders(), await listActions(),
  );
  assert.equal(reopened.length, 1, "a changed order reopens the warning");
});
