import { Router } from "express";
import { z } from "zod";
import { decideAction, findAction, listActions } from "../data/actions";
import { record } from "../data/audit";
import { snapshots } from "../data/inventory";
import { transaction } from "../data/pool";
import { adjustStartingStock } from "../data/products";

export const actionsRouter: Router = Router();

actionsRouter.get("/", async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 200, 500);
  res.json({ actions: await listActions(limit), simulated: true });
});

const ApproveSchema = z.object({ draft: z.string().min(1).optional() });

/**
 * POST /api/actions/:id/approve
 *
 * Records the decision. No email is sent and no marketplace is called. The one
 * exception is an approved stock correction, which changes starting stock —
 * the single field an import never touches — and only if the numbers it was
 * based on still hold.
 */
actionsRouter.post("/:id/approve", async (req, res) => {
  const parsed = ApproveSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid approval", detail: parsed.error.issues });
  }

  const outcome = await transaction(async (tx) => {
    const pending = await findAction(req.params.id, tx);
    if (!pending) return { status: 404, body: { error: `No action ${req.params.id}` } };

    let inventoryEffect: string | null = null;
    const proposed = pending.action;

    if (proposed.type === "adjust_inventory" && pending.status === "pending_review") {
      const snapshot = (await snapshots(tx)).find((s) => s.sku === proposed.sku);
      if (!snapshot) return { status: 404, body: { error: `No product ${proposed.sku}` } };
      if (proposed.expectedStartingStock === undefined ||
          proposed.expectedCommitted === undefined ||
          snapshot.startingStock !== proposed.expectedStartingStock ||
          snapshot.committed !== proposed.expectedCommitted) {
        return { status: 409, body: {
          error: "Inventory changed since this proposal. Close it and review a fresh correction.",
        } };
      }
      const updated = await adjustStartingStock(proposed.sku, proposed.delta, tx);
      inventoryEffect =
        `Starting stock for ${proposed.sku} changed by ` +
        `${proposed.delta >= 0 ? "+" : ""}${proposed.delta} → ${updated} (this workspace only).`;
    }

    const decided = await decideAction(
      req.params.id, "approved_simulated", parsed.data.draft, req.user?.id ?? null, tx,
    );
    if (decided.reason === "missing") {
      return { status: 404, body: { error: `No action ${req.params.id}` } };
    }
    if (decided.reason === "already_decided") {
      return { status: 409, body: {
        error: `Action ${req.params.id} is already ${decided.action!.status}`,
      } };
    }

    return { status: 200, body: {
      action: decided.action, simulated: true, inventoryEffect,
      notice: "Recorded in this workspace only. No customer email was sent and no marketplace was updated.",
    } };
  });

  if (outcome.status === 200) {
    await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                   action: "action.approve", target: req.params.id });
  }
  res.status(outcome.status).json(outcome.body);
});

actionsRouter.post("/:id/dismiss", async (req, res) => {
  const outcome = await transaction((tx) =>
    decideAction(req.params.id, "dismissed", undefined, req.user?.id ?? null, tx));

  if (outcome.reason === "missing") {
    return res.status(404).json({ error: `No action ${req.params.id}` });
  }
  if (outcome.reason === "already_decided") {
    return res.status(409).json({ error: `Action ${req.params.id} is already ${outcome.action!.status}` });
  }
  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: "action.dismiss", target: req.params.id });
  res.json({ action: outcome.action, simulated: true });
});
