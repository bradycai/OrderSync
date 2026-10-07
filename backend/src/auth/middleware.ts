import { atLeast, type PublicUser, type UserRole } from "@orderwatch/shared";
import type { NextFunction, Request, Response } from "express";
import { getSessionUserId } from "../data/sessions";
import { findById, toPublicUser, touchLastSeen } from "../data/users";

export const SESSION_COOKIE = "ordersync_session";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

/** Resolves the session cookie to a user, or null. Never throws. */
export async function currentUser(req: Request): Promise<PublicUser | null> {
  const sessionId = req.cookies?.[SESSION_COOKIE];
  if (typeof sessionId !== "string" || !sessionId) return null;

  try {
    const userId = await getSessionUserId(sessionId);
    if (!userId) return null;
    const user = await findById(userId);
    if (!user || user.disabled_at) return null;
    return toPublicUser(user);
  } catch (error) {
    console.error("[auth] session lookup failed:", (error as Error).message);
    return null;
  }
}

/** Gate for everything behind the login. Attaches req.user on success. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "Not signed in" });
  req.user = user;
  // Cheap presence tracking for the admin panel; never blocks the request.
  void touchLastSeen(user.id).catch(() => undefined);
  next();
}

/**
 * Role gate. Returns 403 rather than 404 on purpose — the caller is a known
 * member of the workspace, so hiding the route's existence buys nothing.
 */
export function requireRole(minimum: UserRole) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Not signed in" });
    if (!atLeast(req.user.role, minimum)) {
      return res.status(403).json({
        error: `This needs ${minimum} access. You are signed in as ${req.user.role}.`,
      });
    }
    next();
  };
}
