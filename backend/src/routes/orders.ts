import {
  CHANNELS, defaultShipBy, orderKey, resolveLine,
  type IncomingOrder, type OrderLine, type ParsePreview, type PreviewLine,
} from "@orderwatch/shared";
import { Router } from "express";
import { z } from "zod";
import { extractOrder, suggestMatch } from "../ai";
import { requireRole } from "../auth/middleware";
import { record } from "../data/audit";
import { listListingMaps, recordDecision } from "../data/listingMaps";
import {
  completedOrderKeys, deleteOrders, getOrder, listOrders,
  setArchived, setOrderStatus, upsertOrder,
} from "../data/orders";
import { transaction } from "../data/pool";
import { listProducts } from "../data/products";
import { getSettings } from "../data/settings";
import { aiLimiter } from "../http/rateLimit";

export const ordersRouter: Router = Router();

const ChannelEnum = z.enum(CHANNELS);
const StatusEnum = z.enum(["awaiting_shipment", "shipped", "delivered", "canceled"]);

/* ── GET /api/orders ─────────────────────────────────────────────────── */
const FiltersSchema = z.object({
  channel: ChannelEnum.optional(),
  status: StatusEnum.optional(),
  q: z.string().optional(),
  include: z.enum(["active", "archived", "all"]).optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

ordersRouter.get("/", async (req, res) => {
  const parsed = FiltersSchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid filters", detail: parsed.error.issues });
  }
  res.json(await listOrders(parsed.data));
});

ordersRouter.get("/:key", async (req, res) => {
  const order = await getOrder(req.params.key);
  if (!order) return res.status(404).json({ error: `No order ${req.params.key}` });
  res.json({ order });
});

/* ── POST /api/orders/parse-email ────────────────────────────────────── */
const ParseEmailSchema = z.object({ email: z.string().min(1, "email body is required") });

ordersRouter.post("/parse-email", aiLimiter, async (req, res) => {
  const parsed = ParseEmailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  try {
    const [extracted, settings, products, maps] = await Promise.all([
      extractOrder(parsed.data.email), getSettings(), listProducts(), listListingMaps(),
    ]);

    const warnings: string[] = [];
    if (extracted.notes) warnings.push(extracted.notes);

    const key = orderKey(extracted.channel, extracted.channelOrderId);
    const existing = await getOrder(key);
    if (existing) {
      warnings.push(
        `An order with this channel and ID already exists (seen ${existing.revisions.length}× ` +
          `so far). Importing will update it in place — no duplicate will be created.`,
      );
    }

    // Each unresolved line is an independent model call, so they go together.
    const lines: PreviewLine[] = await Promise.all(
      extracted.lines.map(async (line): Promise<PreviewLine> => {
        const resolved = resolveLine(extracted.channel, line.listingTitle, maps);
        const base: PreviewLine = {
          listingTitle: line.listingTitle, quantity: line.quantity, ...resolved,
        };
        if (resolved.matchStatus === "matched") return base;

        const s = await suggestMatch(line.listingTitle, products);
        const known = s.sku ? products.some((p) => p.sku === s.sku) : false;
        const needsConfirmation = !known || s.confidence < settings.autoAcceptConfidence;
        return {
          ...base,
          sku: needsConfirmation ? null : s.sku,
          matchStatus: needsConfirmation ? "pending_review" : "matched",
          suggestion: {
            sku: known ? s.sku : null, confidence: s.confidence,
            reasoning: s.reasoning, needsConfirmation,
          },
        };
      }),
    );

    for (const line of lines) {
      if (line.suggestion?.needsConfirmation) {
        warnings.push(`“${line.listingTitle}” needs a confirmed SKU before it affects stock.`);
      }
    }

    const preview: ParsePreview = {
      extracted, key,
      willResult: existing ? "update" : "create",
      existing, lines,
      demoMode: extracted.demoMode, warnings,
    };
    res.json(preview);
  } catch (err) {
    res.status(502).json({ error: `Extraction failed: ${(err as Error).message}` });
  }
});

/* ── POST /api/orders ────────────────────────────────────────────────── */
const ConfirmedOrderSchema = z.object({
  channel: ChannelEnum,
  channelOrderId: z.string().min(1),
  customerName: z.string().min(1),
  customerEmail: z.string().min(1),
  placedAt: z.iso.datetime({ offset: true }),
  shipBy: z.iso.datetime({ offset: true }).nullish(),
  // Not defaulted: an absent status means "the notification did not say",
  // which the upsert treats differently from an explicit value.
  status: StatusEnum.optional(),
  lines: z.array(z.object({
    listingTitle: z.string().min(1),
    quantity: z.number().int().positive(),
    sku: z.string().nullish(),
  })).min(1, "an order needs at least one line"),
});

ordersRouter.post("/", async (req, res) => {
  const parsed = ConfirmedOrderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid order", detail: parsed.error.issues });
  }
  const input = parsed.data;

  const products = await listProducts();
  const unknown = input.lines
    .map((l) => l.sku).filter((s): s is string => Boolean(s))
    .filter((sku) => !products.some((p) => p.sku === sku));
  if (unknown.length) {
    return res.status(400).json({ error: `Unknown SKU(s): ${unknown.join(", ")}` });
  }

  const settings = await getSettings();

  const saved = await transaction(async (tx) => {
    const maps = await listListingMaps(tx);
    const lines: OrderLine[] = [];

    for (const l of input.lines) {
      if (l.sku) {
        // Confirming a match teaches the mapping for next time.
        await recordDecision({
          channel: input.channel, listingTitle: l.listingTitle, sku: l.sku,
          status: "confirmed", confidence: 1, source: "manual",
        }, tx);
        lines.push({ listingTitle: l.listingTitle, quantity: l.quantity, sku: l.sku, matchStatus: "matched" });
        continue;
      }
      // An explicit null is a deliberate "leave it pending".
      if (l.sku === null) {
        lines.push({ listingTitle: l.listingTitle, quantity: l.quantity, sku: null, matchStatus: "pending_review" });
        continue;
      }
      lines.push({
        listingTitle: l.listingTitle, quantity: l.quantity,
        ...resolveLine(input.channel, l.listingTitle, maps),
      });
    }

    const incoming: IncomingOrder = {
      key: orderKey(input.channel, input.channelOrderId),
      channel: input.channel,
      channelOrderId: input.channelOrderId,
      customerName: input.customerName,
      customerEmail: input.customerEmail,
      placedAt: input.placedAt,
      shipBy: input.shipBy ?? defaultShipBy(input.placedAt, settings.defaultShipByBusinessDays),
      status: input.status,
      source: "email_import",
      revisions: [new Date().toISOString()],
      lines,
    };
    return upsertOrder(incoming, tx);
  });

  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: `order.${saved.result}`, target: saved.order.key });

  res.status(saved.result === "created" ? 201 : 200).json({
    ...saved,
    message: saved.result === "updated"
      ? "Existing order updated in place — no duplicate created."
      : "Order imported.",
  });
});

/* ── Fulfilment and lifecycle ────────────────────────────────────────── */
ordersRouter.patch("/:key/status", async (req, res) => {
  const parsed = z.object({ status: StatusEnum }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid status" });

  const order = await setOrderStatus(req.params.key, parsed.data.status);
  if (!order) return res.status(404).json({ error: `No order ${req.params.key}` });

  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: "order.status", target: order.key, detail: { status: parsed.data.status } });
  res.json({ order, simulated: true,
             notice: "Recorded in this workspace only. No marketplace was updated." });
});

const KeysSchema = z.object({ keys: z.array(z.string().min(1)).min(1).max(500) });

ordersRouter.post("/archive", async (req, res) => {
  const parsed = KeysSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Select at least one order." });
  const count = await setArchived(parsed.data.keys, true);
  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: "order.archive", detail: { count } });
  res.json({ archived: count,
             notice: "Archived orders are hidden and release any stock they held. Reversible." });
});

ordersRouter.post("/unarchive", async (req, res) => {
  const parsed = KeysSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Select at least one order." });
  const count = await setArchived(parsed.data.keys, false);
  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: "order.unarchive", detail: { count } });
  res.json({ restored: count });
});

/** Everything finished and older than the configured window. */
ordersRouter.get("/archive/candidates", async (_req, res) => {
  const { archiveAfterDays } = await getSettings();
  const keys = await completedOrderKeys(archiveAfterDays);
  res.json({ keys, count: keys.length, olderThanDays: archiveAfterDays });
});

/** Deletion is permanent, so it is the one order action admins alone may take. */
ordersRouter.post("/delete", requireRole("admin"), async (req, res) => {
  const parsed = KeysSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Select at least one order." });
  const count = await deleteOrders(parsed.data.keys);
  await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                 action: "order.delete", detail: { count, keys: parsed.data.keys.slice(0, 20) } });
  res.json({ deleted: count, notice: "Permanently removed from this workspace." });
});
