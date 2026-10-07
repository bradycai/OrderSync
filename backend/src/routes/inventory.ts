import { CHANNELS, type InventoryRow } from "@orderwatch/shared";
import { Router } from "express";
import { z } from "zod";
import { record } from "../data/audit";
import { snapshots } from "../data/inventory";
import { channelsBySku, pendingListingMaps } from "../data/listingMaps";
import { transaction } from "../data/pool";
import { listProducts } from "../data/products";
import { getSettings } from "../data/settings";
import { confirmProductMatch, pendingReviews, rejectProductMatch } from "../productReview";

export const inventoryRouter: Router = Router();

/**
 * GET /api/inventory — recomputed on every request.
 *
 * Starting stock is never mutated by an import. Committed units are derived
 * in SQL from current orders, so importing the same notification twice cannot
 * double-deduct, and archiving or cancelling releases units immediately.
 */
inventoryRouter.get("/", async (_req, res) => {
  const [snaps, products, channels, settings, pending] = await Promise.all([
    snapshots(), listProducts(), channelsBySku(), getSettings(), pendingListingMaps(),
  ]);

  const rows: InventoryRow[] = snaps.map((s) => {
    const product = products.find((p) => p.sku === s.sku)!;
    return {
      ...s,
      title: product.title, color: product.color, size: product.size,
      isShort: s.available < 0,
      isLow: s.available >= 0 && s.available <= settings.lowStockThreshold,
      mappedChannels: channels.get(s.sku) ?? [],
    };
  });

  res.json({
    inventory: rows,
    shortages: rows.filter((r) => r.isShort).length,
    lowStock: rows.filter((r) => r.isLow).length,
    pendingMatches: pending,
    lowStockThreshold: settings.lowStockThreshold,
    calculatedAt: new Date().toISOString(),
  });
});

inventoryRouter.get("/matches", async (_req, res) => {
  res.json({ matches: await pendingReviews() });
});

const Target = z.object({ channel: z.enum(CHANNELS), listingTitle: z.string().trim().min(1) });
const ConfirmSchema = Target.extend({ sku: z.string().min(1) });

inventoryRouter.post("/matches/confirm", async (req, res) => {
  const parsed = ConfirmSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a listing and valid SKU." });
  const { channel, listingTitle, sku } = parsed.data;

  if (!(await listProducts()).some((p) => p.sku === sku)) {
    return res.status(400).json({ error: "Unknown SKU" });
  }
  try {
    const result = await transaction((tx) => confirmProductMatch(tx, channel, listingTitle, sku));
    await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                   action: "match.confirm", target: `${channel}:${listingTitle}`, detail: { sku } });
    res.json({ ...result, simulated: true });
  } catch (error) {
    res.status(409).json({ error: (error as Error).message });
  }
});

inventoryRouter.post("/matches/reject", async (req, res) => {
  const parsed = Target.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a listing to reject." });
  const { channel, listingTitle } = parsed.data;
  try {
    const result = await transaction((tx) => rejectProductMatch(tx, channel, listingTitle));
    await record({ actorId: req.user?.id, actorEmail: req.user?.email,
                   action: "match.reject", target: `${channel}:${listingTitle}` });
    res.json({ ...result, simulated: true });
  } catch (error) {
    res.status(409).json({ error: (error as Error).message });
  }
});
