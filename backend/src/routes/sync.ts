import { CHANNELS } from "@orderwatch/shared";
import { Router } from "express";
import { z } from "zod";
import { record } from "../data/audit";
import { listRuns, listSyncState, setChannelEnabled } from "../data/sync";
import { requireRole } from "../auth/middleware";
import { allConnectors, syncAll } from "../sync/scheduler";

export const syncRouter: Router = Router();

/** Everyone can see sync health; only admins can change or trigger it. */
syncRouter.get("/", async (_req, res) => {
  const [state, runs] = await Promise.all([listSyncState(), listRuns(25)]);
  res.json({
    channels: state.map((s) => {
      const connector = allConnectors().find((c) => c.channel === s.channel);
      return { ...s, label: connector?.label ?? s.channel, live: connector?.isLive() ?? false };
    }),
    runs,
    // Honest about what this is: no marketplace is actually contacted.
    live: allConnectors().some((c) => c.isLive()),
    notice: "Sample connectors. No marketplace account is contacted; orders are generated locally.",
  });
});

const RunSchema = z.object({ channel: z.enum(CHANNELS).optional() });

syncRouter.post("/run", requireRole("admin"), async (req, res, next) => {
  const parsed = RunSchema.safeParse(req.body ?? {});
  if (!parsed.success) return res.status(400).json({ error: "Unknown channel" });
  try {
    const results = await syncAll("manual", parsed.data.channel);
    await record({ actorId: req.user!.id, actorEmail: req.user!.email, action: "sync.run",
                   target: parsed.data.channel ?? "all",
                   detail: { created: results.reduce((n, r) => n + r.created, 0) } });
    res.json({ results, simulated: true });
  } catch (error) { next(error); }
});

syncRouter.patch("/:channel", requireRole("admin"), async (req, res) => {
  const channel = z.enum(CHANNELS).safeParse(req.params.channel);
  const body = z.object({ enabled: z.boolean() }).safeParse(req.body);
  if (!channel.success || !body.success) return res.status(400).json({ error: "Invalid request" });

  const updated = await setChannelEnabled(channel.data, body.data.enabled);
  if (!updated) return res.status(404).json({ error: "Unknown channel" });
  await record({ actorId: req.user!.id, actorEmail: req.user!.email,
                 action: "sync.toggle", target: channel.data, detail: body.data });
  res.json({ channel: updated });
});
