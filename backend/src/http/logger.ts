import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";

/**
 * One structured line per request. JSON in production so a log shipper can
 * parse it; a short human line in development.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const started = process.hrtime.bigint();
  const requestId = (req.headers["x-request-id"] as string) || randomUUID();
  res.setHeader("x-request-id", requestId);

  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    // Health checks every few seconds would drown everything else.
    if (req.path === "/api/health" && res.statusCode < 400) return;

    if (process.env.NODE_ENV === "production") {
      console.log(JSON.stringify({
        level: res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info",
        requestId, method: req.method, path: req.path,
        status: res.statusCode, ms: Math.round(ms), userId: req.user?.id ?? null,
      }));
    } else if (res.statusCode >= 400 || ms > 500) {
      console.log(`${req.method} ${req.path} ${res.statusCode} ${Math.round(ms)}ms`);
    }
  });
  next();
}
