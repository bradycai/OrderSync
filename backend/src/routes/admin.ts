import { ROLE_RANK, type UserRole } from "@orderwatch/shared";
import { Router } from "express";
import { z } from "zod";
import { listAudit, record } from "../data/audit";
import { destroyUserSessions } from "../data/sessions";
import { getSettings, saveSettings } from "../data/settings";
import {
  countOwners, createUser, deleteUser, findById,
  listUsers, setDisabled, setRole, toPublicUser,
} from "../data/users";
import { resetDemoData } from "../data/seed";

/** Everything here is already behind requireRole("admin") in index.ts. */
export const adminRouter: Router = Router();

adminRouter.get("/users", async (_req, res) => {
  res.json({ users: await listUsers() });
});

const NewUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required"),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  role: z.enum(["owner", "admin", "staff"]).default("staff"),
});

/** Admins add teammates directly; there is no email delivery in this app. */
adminRouter.post("/users", async (req, res) => {
  const parsed = NewUserSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message,
                                  field: parsed.error.issues[0].path[0] ?? null });
  }
  // Nobody may mint a role above their own.
  if (ROLE_RANK[parsed.data.role] > ROLE_RANK[req.user!.role]) {
    return res.status(403).json({ error: `You cannot create a ${parsed.data.role} account.` });
  }

  const user = await createUser(parsed.data);
  if (!user) return res.status(409).json({ error: "That email is already in use", field: "email" });

  await record({ actorId: req.user!.id, actorEmail: req.user!.email,
                 action: "admin.user.create", target: user.email, detail: { role: user.role } });
  res.status(201).json({ user: toPublicUser(user) });
});

const RoleSchema = z.object({ role: z.enum(["owner", "admin", "staff"]) });

adminRouter.patch("/users/:id/role", async (req, res) => {
  const parsed = RoleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Pick a valid role." });

  const target = await findById(req.params.id);
  if (!target) return res.status(404).json({ error: "No such user" });

  const actor = req.user!;
  if (target.id === actor.id) {
    return res.status(400).json({ error: "You cannot change your own role." });
  }
  // You may not promote above yourself, nor demote someone ranked above you.
  if (ROLE_RANK[parsed.data.role] > ROLE_RANK[actor.role] ||
      ROLE_RANK[target.role] > ROLE_RANK[actor.role]) {
    return res.status(403).json({ error: "That change is above your access level." });
  }
  // The workspace must always keep one active owner.
  if (target.role === "owner" && parsed.data.role !== "owner" && (await countOwners()) <= 1) {
    return res.status(400).json({ error: "The workspace needs at least one owner." });
  }

  const updated = await setRole(target.id, parsed.data.role as UserRole);
  await record({ actorId: actor.id, actorEmail: actor.email, action: "admin.user.role",
                 target: target.email, detail: { from: target.role, to: parsed.data.role } });
  res.json({ user: updated });
});

adminRouter.patch("/users/:id/disabled", async (req, res) => {
  const parsed = z.object({ disabled: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid request" });

  const target = await findById(req.params.id);
  if (!target) return res.status(404).json({ error: "No such user" });
  if (target.id === req.user!.id) {
    return res.status(400).json({ error: "You cannot disable your own account." });
  }
  if (ROLE_RANK[target.role] > ROLE_RANK[req.user!.role]) {
    return res.status(403).json({ error: "That account is above your access level." });
  }
  if (parsed.data.disabled && target.role === "owner" && (await countOwners()) <= 1) {
    return res.status(400).json({ error: "The workspace needs at least one active owner." });
  }

  const updated = await setDisabled(target.id, parsed.data.disabled);
  await record({ actorId: req.user!.id, actorEmail: req.user!.email,
                 action: parsed.data.disabled ? "admin.user.disable" : "admin.user.enable",
                 target: target.email });
  res.json({ user: updated });
});

adminRouter.delete("/users/:id", async (req, res) => {
  const target = await findById(req.params.id);
  if (!target) return res.status(404).json({ error: "No such user" });
  if (target.id === req.user!.id) {
    return res.status(400).json({ error: "You cannot delete your own account." });
  }
  if (ROLE_RANK[target.role] > ROLE_RANK[req.user!.role]) {
    return res.status(403).json({ error: "That account is above your access level." });
  }
  if (target.role === "owner" && (await countOwners()) <= 1) {
    return res.status(400).json({ error: "The workspace needs at least one owner." });
  }

  await destroyUserSessions(target.id);
  await deleteUser(target.id);
  await record({ actorId: req.user!.id, actorEmail: req.user!.email,
                 action: "admin.user.delete", target: target.email });
  res.json({ deleted: true });
});

/* ── Workspace settings ──────────────────────────────────────────────── */
const SettingsSchema = z.object({
  workspaceName: z.string().trim().min(1).max(60).optional(),
  currency: z.string().trim().length(3).optional(),
  lowStockThreshold: z.number().int().min(0).max(1000).optional(),
  defaultShipByBusinessDays: z.number().int().min(0).max(30).optional(),
  autoAcceptConfidence: z.number().min(0.5).max(1).optional(),
  syncIntervalMinutes: z.number().int().min(0).max(1440).optional(),
  archiveAfterDays: z.number().int().min(1).max(3650).optional(),
}).strict();

adminRouter.get("/settings", async (_req, res) => {
  res.json({ settings: await getSettings() });
});

adminRouter.patch("/settings", async (req, res) => {
  const parsed = SettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0].message,
                                  field: parsed.error.issues[0].path[0] ?? null });
  }
  const settings = await saveSettings(parsed.data, req.user!.id);
  await record({ actorId: req.user!.id, actorEmail: req.user!.email,
                 action: "admin.settings", detail: parsed.data });
  res.json({ settings });
});

adminRouter.get("/audit", async (req, res) => {
  res.json({ entries: await listAudit(Math.min(Number(req.query.limit) || 100, 500)) });
});

/** Destructive: wipes operational data but keeps accounts and the audit trail. */
adminRouter.post("/reset-demo", async (req, res) => {
  await resetDemoData();
  await record({ actorId: req.user!.id, actorEmail: req.user!.email, action: "admin.reset" });
  res.json({ ok: true, message: "Demo data reset to the seeded state." });
});
