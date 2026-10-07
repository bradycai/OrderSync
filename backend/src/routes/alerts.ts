import {
  DEMO_NOW, activeAlerts, detectAlerts, type Alert, type AlertsResponse,
  type ActionRecord, type Resolution,
} from "@orderwatch/shared";
import { Router } from "express";
import { z } from "zod";
import { draftMessage } from "../ai";
import { autoResolveWarnings } from "../autoResolve";
import { listActions, insertAction } from "../data/actions";
import { record } from "../data/audit";
import { snapshots } from "../data/inventory";
import { getOrder, getOrders, listCommittingOrders } from "../data/orders";
import { listProducts } from "../data/products";
import { aiLimiter } from "../http/rateLimit";
import { nextId } from "../ids";

export const alertsRouter: Router = Router();

/** Fixed clock keeps the demo reproducible — overdue orders stay overdue. */
const now = () => DEMO_NOW;

export async function currentAlerts(): Promise<Alert[]> {
  const [products, orders, actions] = await Promise.all([
    listProducts(), listCommittingOrders(), listActions(),
  ]);
  return activeAlerts(detectAlerts(products, orders, now()), orders, actions);
}

alertsRouter.get("/", async (_req, res) => {
  const alerts = await currentAlerts();
  const keys = [...new Set(alerts.flatMap((a) => a.relatedOrderKeys))];
  const body: AlertsResponse = {
    alerts,
    supportingOrders: await getOrders(keys),
    generatedAt: new Date().toISOString(),
  };
  res.json(body);
});

const DraftSchema = z.object({
  resolution: z.enum([
    "delay_and_apologize", "offer_refund", "partial_shipment",
    "cancel_and_refund", "inventory_correction",
  ]),
  orderKey: z.string().optional(),
});

alertsRouter.post("/:id/draft", aiLimiter, async (req, res) => {
  const parsed = DraftSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid draft request", detail: parsed.error.issues });
  }
  const { resolution, orderKey } = parsed.data as { resolution: Resolution; orderKey?: string };

  const alert = (await currentAlerts()).find((a) => a.id === req.params.id);
  if (!alert) return res.status(404).json({ error: `No open alert ${req.params.id}` });

  const targetKey = orderKey
    ?? (alert.suggestedAction.type === "message_customer"
        ? alert.suggestedAction.orderKey : alert.relatedOrderKeys[0]);

  const order = targetKey ? await getOrder(targetKey) : null;
  if (!order) return res.status(404).json({ error: `No order ${targetKey}` });
  if (!alert.relatedOrderKeys.includes(order.key)) {
    return res.status(400).json({ error: `Order ${order.key} is not part of alert ${alert.id}` });
  }
  if (resolution === "inventory_correction" && !alert.calculation) {
    return res.status(400).json({ error: "Stock corrections require an inventory shortage." });
  }

  try {
    const draft = resolution === "inventory_correction"
      ? { subject: "Review inventory correction",
          body: "Correct the demo stock count after verifying physical inventory.",
          demoMode: false }
      : await draftMessage(alert, order, resolution);

    // Re-read the snapshot now, so the proposal carries the numbers it was
    // based on and approval can refuse if stock moved underneath it.
    const snapshot = alert.calculation
      ? (await snapshots()).find((s) => s.sku === alert.calculation!.sku)
      : undefined;

    const candidate: ActionRecord = {
      id: nextId("act"),
      alertId: alert.id,
      action: resolution === "inventory_correction" && snapshot
        ? {
            type: "adjust_inventory", sku: snapshot.sku,
            delta: Math.abs(snapshot.available),
            expectedStartingStock: snapshot.startingStock,
            expectedCommitted: snapshot.committed,
            label: `Add ${Math.abs(snapshot.available)} to ${snapshot.sku}`,
          }
        : { type: "message_customer", orderKey: order.key, label: alert.suggestedAction.label },
      draft: draft.body,
      status: "pending_review",
    };
    const saved = await insertAction(candidate, req.user?.id ?? null);

    res.status(201).json({
      action: saved, subject: draft.subject, order, resolution,
      demoMode: draft.demoMode, simulated: true,
      notice: "Draft only. Nothing is sent until you approve, and approval is simulated.",
    });
  } catch (err) {
    res.status(502).json({ error: `Drafting failed: ${(err as Error).message}` });
  }
});

let assistantRunning = false;
/** Explicit button invocation only; all outward actions remain simulated. */
alertsRouter.post("/auto-resolve", aiLimiter, async (req, res, next) => {
  if (assistantRunning) {
    return res.status(409).json({ error: "The warning assistant is already running. Please wait." });
  }
  assistantRunning = true;
  try {
    const result = await autoResolveWarnings(now(), req.user?.id ?? null,
      (alert, order) => draftMessage(alert, order, "delay_and_apologize"));
    await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                   action: "assistant.run",
                   detail: { handled: result.results.filter((r) => r.status === "handled").length } });
    res.json(result);
  } catch (error) { next(error); }
  finally { assistantRunning = false; }
});
