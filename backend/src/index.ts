import "./env";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import type { DemoStatus } from "@orderwatch/shared";
import { isDemoMode } from "./ai";
import { requireAuth, requireRole } from "./auth/middleware";
import { authRoutes } from "./auth/routes";
import { MODEL } from "./claude";
import { migrate } from "./data/migrate";
import { closePool, databaseUrl, pool } from "./data/pool";
import { seedIfEmpty } from "./data/seed";
import { countUsers } from "./data/users";
import { ensureLocalOwner } from "./data/localOwner";
import { requestLogger } from "./http/logger";
import { actionsRouter } from "./routes/actions";
import { adminRouter } from "./routes/admin";
import { alertsRouter } from "./routes/alerts";
import { inventoryRouter } from "./routes/inventory";
import { ordersRouter } from "./routes/orders";
import { statsRouter } from "./routes/stats";
import { syncRouter } from "./routes/sync";
import { startScheduler, stopScheduler } from "./sync/scheduler";

export function createApp() {
  const app = express();

  // Behind a TLS-terminating proxy, req.protocol and req.ip must come from
  // the forwarded headers or secure cookies and rate limiting both misfire.
  if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY);
  app.disable("x-powered-by");

  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(requestLogger);

  /** Liveness and readiness for the load balancer. Never behind auth. */
  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ ok: true, database: "up", uptimeSeconds: Math.round(process.uptime()) });
    } catch (error) {
      res.status(503).json({ ok: false, database: "down", error: (error as Error).message });
    }
  });

  app.get("/api/status", async (_req, res) => {
    const body: DemoStatus & { needsSetup: boolean } = {
      demoMode: isDemoMode(), model: MODEL, simulated: true,
      // Lets the sign-in page offer "create the first account" only when true.
      needsSetup: (await countUsers().catch(() => 1)) === 0,
    };
    res.json(body);
  });

  app.use("/api/auth", authRoutes);

  // Everything below needs a session.
  app.use("/api", requireAuth);

  app.use("/api/orders", ordersRouter);
  app.use("/api/inventory", inventoryRouter);
  app.use("/api/alerts", alertsRouter);
  app.use("/api/actions", actionsRouter);
  app.use("/api/stats", statsRouter);
  app.use("/api/sync", syncRouter);
  app.use("/api/admin", requireRole("admin"), adminRouter);

  // In production one process serves the built UI and the API, so there is
  // no second origin and the session cookie needs no CORS exception.
  const dist = fileURLToPath(new URL("../../frontend/dist", import.meta.url));
  if (existsSync(dist)) {
    app.use(express.static(dist, { maxAge: "1h", index: false }));
    // Client-side routing: anything that is not /api falls back to the shell.
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(`${dist}/index.html`));
  }

  app.use((_req, res) => res.status(404).json({ error: "Not found" }));

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error("[error]", err);
    const production = process.env.NODE_ENV === "production";
    res.status(500).json({
      error: production ? "Something went wrong. Please try again." : err.message,
    });
  });

  return app;
}

/** Boot sequence: schema first, then seed, then listen, then schedule. */
export async function start() {
  await migrate();
  await ensureLocalOwner();
  const seeded = await seedIfEmpty();

  const app = createApp();
  const port = Number(process.env.API_PORT ?? 8787);
  const server = app.listen(port, () => {
    console.log(`[db]   ${databaseUrl.replace(/:\/\/[^@]*@/, "://***@")}${seeded ? " (seeded)" : ""}`);
    console.log(`[api]  OrderSync on :${port} — ${isDemoMode() ? "AI demo mode" : `live model (${MODEL})`}`);
  });

  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.error(`Port ${port} is already in use. Stop the other process or set API_PORT.`);
      process.exit(1);
    }
    throw error;
  });

  startScheduler();

  // Drain in-flight requests before closing the pool, so a rolling deploy
  // never cuts a transaction in half.
  let closing = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (closing) return;
      closing = true;
      console.log(`[api]  ${signal} received, draining…`);
      stopScheduler();
      server.close(async () => {
        await closePool().catch(() => undefined);
        process.exit(0);
      });
      // Don't hang forever on a stuck socket.
      setTimeout(() => process.exit(0), 10_000).unref();
    });
  }
  return server;
}

// Only auto-start when run directly; tests import createApp instead.
if (process.env.NODE_ENV !== "test" && !process.env.ORDERSYNC_NO_AUTOSTART) {
  start().catch((error) => {
    console.error("[api]  failed to start:", error.message);
    process.exit(1);
  });
}
