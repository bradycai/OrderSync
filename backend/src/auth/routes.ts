import { Router, type CookieOptions } from "express";
import { z } from "zod";
import { record } from "../data/audit";
import { createSession, destroySession, SESSION_MAX_AGE_MS } from "../data/sessions";
import { getPreferences, savePreferences } from "../data/settings";
import { countUsers, findByEmail, toPublicUser } from "../data/users";
import { createUser } from "../data/users";
import { SESSION_COOKIE, currentUser, requireAuth } from "./middleware";
import { verifyPassword } from "./passwords";
import { authLimiter } from "../http/rateLimit";

/**
 * Trim and lowercase before validating, so a trailing space from autofill is
 * not reported as an invalid address.
 */
const EmailSchema = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));

const SignUpSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  email: EmailSchema,
  password: z.string()
    .min(8, "Password must be at least 8 characters")
    // Capped on sign-up only: a max on sign-in would lock out any account that
    // already registered a longer password.
    .max(128, "Password must be 128 characters or fewer"),
});

const SignInSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, "Password is required"),
});

/**
 * `secure` follows the deployment, not the build: behind a TLS-terminating
 * proxy Express reports the forwarded protocol once `trust proxy` is set.
 */
const cookieOptions = (secure: boolean): CookieOptions => ({
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  secure,
  maxAge: SESSION_MAX_AGE_MS,
});

const isSecure = (proto: string | undefined) =>
  process.env.NODE_ENV === "production" || proto === "https";

const firstIssue = (error: z.ZodError) => ({
  error: error.issues[0]?.message ?? "Invalid request",
  field: error.issues[0]?.path[0] ?? null,
});

export const authRoutes: Router = Router();

authRoutes.post("/signup", authLimiter, async (req, res) => {
  const parsed = SignUpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstIssue(parsed.error));

  // Open sign-up only while the workspace is empty; after that an admin
  // invites people, so a public URL cannot accumulate strangers.
  const existing = await countUsers();
  if (existing > 0 && process.env.ALLOW_OPEN_SIGNUP !== "true") {
    return res.status(403).json({
      error: "This workspace is set up. Ask an admin to create your account.",
      field: "email",
    });
  }

  const user = await createUser(parsed.data);
  if (!user) {
    return res.status(409)
      .json({ error: "An account with that email already exists", field: "email" });
  }

  await record({ actorId: user.id, actorEmail: user.email, action: "user.signup",
                 target: user.email, detail: { role: user.role } });
  res.cookie(SESSION_COOKIE, await createSession(user.id),
             cookieOptions(isSecure(req.protocol)));
  res.status(201).json({ user: toPublicUser(user) });
});

authRoutes.post("/signin", authLimiter, async (req, res) => {
  const parsed = SignInSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstIssue(parsed.error));

  // One generic message for both branches, so this cannot enumerate accounts.
  const reject = () => res.status(401).json({ error: "Email or password is incorrect" });

  const user = await findByEmail(parsed.data.email);
  if (!user) return reject();
  if (!(await verifyPassword(parsed.data.password, user.password_hash))) return reject();
  if (user.disabled_at) {
    return res.status(403).json({ error: "This account has been disabled by an admin." });
  }

  res.cookie(SESSION_COOKIE, await createSession(user.id),
             cookieOptions(isSecure(req.protocol)));
  res.json({ user: toPublicUser(user) });
});

authRoutes.post("/signout", async (req, res) => {
  const sessionId = req.cookies?.[SESSION_COOKIE];
  if (typeof sessionId === "string" && sessionId) await destroySession(sessionId);
  res.clearCookie(SESSION_COOKIE, { ...cookieOptions(isSecure(req.protocol)), maxAge: undefined });
  res.status(204).end();
});

/** The signed-in user plus their UI preferences, so the shell paints once. */
authRoutes.get("/me", async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.status(401).json({ error: "Not signed in" });
  res.json({ user, preferences: await getPreferences(user.id) });
});

const PreferencesSchema = z.object({
  theme: z.enum(["system", "light", "dark"]).optional(),
  density: z.enum(["comfortable", "compact"]).optional(),
  defaultChannel: z.enum(["shopify", "tiktok", "amazon", "ebay"]).nullish(),
});

authRoutes.patch("/preferences", requireAuth, async (req, res) => {
  const parsed = PreferencesSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstIssue(parsed.error));
  res.json({ preferences: await savePreferences(req.user!.id, parsed.data) });
});
