import type { NextFunction, Request, Response } from "express";

/**
 * Small fixed-window limiter for the credential endpoints.
 *
 * Deliberately per-instance: it is a brute-force speed bump, not a quota, and
 * a shared counter would add a Redis dependency for very little. Behind a
 * load balancer each instance enforces its own share.
 */
interface Window { count: number; resetAt: number }

export function rateLimit(opts: { windowMs: number; max: number; message?: string }) {
  const hits = new Map<string, Window>();

  // Bounded cleanup so the map cannot grow without limit.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, w] of hits) if (w.resetAt <= now) hits.delete(key);
  }, opts.windowMs);
  sweep.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip ?? "unknown";
    const now = Date.now();
    const current = hits.get(key);

    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      return next();
    }
    current.count++;
    if (current.count > opts.max) {
      const retryAfter = Math.ceil((current.resetAt - now) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({
        error: opts.message ?? `Too many attempts. Try again in ${retryAfter}s.`,
      });
    }
    next();
  };
}

/** Sign-in and sign-up: slow enough to stop guessing, loose enough for typos. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  max: 20,
  message: "Too many sign-in attempts. Wait a few minutes and try again.",
});

/** Model-backed endpoints cost money; cap accidental hammering. */
export const aiLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  message: "Too many AI requests in a row. Give it a minute.",
});
