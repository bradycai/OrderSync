import {
  activeAlerts, autoResolveReason, detectAlerts, orderSnapshot,
  type Alert, type Order,
} from "@orderwatch/shared";
import { aiFailureReason } from "./aiErrors";
import { insertAction, listActions } from "./data/actions";
import { getOrder, listCommittingOrders } from "./data/orders";
import { transaction } from "./data/pool";
import { listProducts } from "./data/products";
import { nextId } from "./ids";

type Draft = (alert: Alert, order: Order) => Promise<{ body: string; demoMode: boolean }>;


export interface AssistantResult {
  alertId: string; title: string;
  status: "handled" | "skipped" | "failed";
  reason: string; draft?: string; demoMode?: boolean;
}

/**
 * Handles routine overdue warnings. The allowlist in
 * `shared/src/autoResolve.ts` decides what it may touch, and it is re-checked
 * inside the write — between generating a message and saving it, another
 * instance may have changed the order or handled the same alert.
 */
export async function autoResolveWarnings(
  now: Date, actorId: string | null, draft: Draft,
): Promise<{ simulated: true; results: AssistantResult[] }> {
  const [products, orders, actions] = await Promise.all([
    listProducts(), listCommittingOrders(), listActions(),
  ]);
  const alerts = activeAlerts(detectAlerts(products, orders, now), orders, actions);
  const results: AssistantResult[] = [];

  for (const alert of alerts) {
    const reason = autoResolveReason(alert, alerts, orders, actions);
    if (reason) {
      results.push({ alertId: alert.id, title: alert.title, status: "skipped", reason });
      continue;
    }

    const order = orders.find((o) => o.key === alert.relatedOrderKeys[0]);
    if (!order) {
      results.push({ alertId: alert.id, title: alert.title, status: "skipped",
                     reason: "The order behind this warning is no longer open." });
      continue;
    }
    // Storage-only fields must not take part in the comparison.
    const original = orderSnapshot(order);

    try {
      const message = await draft(alert, order);
      if (!message.body.trim()) throw new Error("AI returned an empty message.");

      const saved = await transaction(async (tx) => {
        // Re-derive from committed state inside the transaction.
        // Sequential on purpose: these share one client, and a pg client
        // cannot have two queries in flight at once.
        const freshProducts = await listProducts(tx);
        const freshOrders = await listCommittingOrders(tx);
        const freshActions = await listActions(200, tx);
        const freshAlerts = detectAlerts(freshProducts, freshOrders, now);
        const stillOpen = freshAlerts.find((a) => a.id === alert.id);
        const current = await getOrder(order.key, tx);

        if (!stillOpen || !current) return false;
        // The order must be identical to what the message describes.
        if (orderSnapshot(current) !== original) return false;
        if (autoResolveReason(stillOpen, freshAlerts, freshOrders, freshActions)) return false;

        await insertAction({
          id: nextId("auto"),
          alertId: alert.id,
          action: { type: "message_customer", orderKey: order.key,
                    label: "AI warning follow-up (simulated)" },
          draft: message.body,
          status: "approved_simulated",
          decidedAt: new Date().toISOString(),
          automation: { source: "warning_assistant", demoMode: message.demoMode,
                        orderSnapshot: original, alertTitle: alert.title },
        }, actorId, tx);
        return true;
      });

      results.push({
        alertId: alert.id, title: alert.title,
        status: saved ? "handled" : "skipped",
        reason: saved
          ? "Warning resolved in the demo queue. No email sent; shipment still requires fulfillment."
          : "Issue changed or was handled while AI was working.",
        ...(saved ? { draft: message.body, demoMode: message.demoMode } : {}),
      });
    } catch (error) {
      // 23505: another instance committed the same follow-up first. That is
      // the guard working, not a failure.
      if ((error as { code?: string }).code === "23505") {
        results.push({ alertId: alert.id, title: alert.title, status: "skipped",
                       reason: "Issue changed or was handled while AI was working." });
        continue;
      }
      results.push({ alertId: alert.id, title: alert.title, status: "failed",
                     reason: aiFailureReason(error) });
    }
  }
  return { simulated: true, results };
}
