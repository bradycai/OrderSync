import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_PREFERENCES, atLeast,
  type PublicUser, type UserPreferences, type UserRole,
} from "@orderwatch/shared";
import { api } from "../api";

/** Field-scoped failure, so a form can highlight the input that caused it. */
export interface AuthError { error: string; field?: string }
export type AuthResult = { ok: true } | ({ ok: false } & AuthError);

/**
 * "loading" is a distinct state on purpose: without it the sign-in page
 * flashes on every reload while GET /api/auth/me is still in flight.
 */
type Status = "loading" | "authed" | "anon";

interface Auth {
  user: PublicUser | null;
  status: Status;
  /** True while the workspace has no accounts — the first visitor sets it up. */
  needsSetup: boolean;
  preferences: UserPreferences;
  /** Role check, e.g. can("admin"). */
  can: (minimum: UserRole) => boolean;
  signIn: (email: string, password: string) => Promise<AuthResult>;
  signUp: (name: string, email: string, password: string) => Promise<AuthResult>;
  signOut: () => Promise<void>;
  markSignedOut: () => void;
  setPreferences: (patch: Partial<UserPreferences>) => Promise<void>;
}

const AuthContext = createContext<Auth | null>(null);

async function post(path: string, body: unknown) {
  return fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [needsSetup, setNeedsSetup] = useState(false);
  const [preferences, setPrefs] = useState<UserPreferences>(DEFAULT_PREFERENCES);

  // Restore an existing session on first mount.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [me, status] = await Promise.allSettled([
        fetch("/api/auth/me", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)),
        api.status(),
      ]);
      if (cancelled) return;
      const data = me.status === "fulfilled" ? me.value : null;
      setUser(data?.user ?? null);
      setPrefs(data?.preferences ?? DEFAULT_PREFERENCES);
      setStatus(data?.user ? "authed" : "anon");
      setNeedsSetup(status.status === "fulfilled" ? status.value.needsSetup : false);
    })();
    return () => { cancelled = true; };
  }, []);

  const submit = useCallback(async (path: string, body: unknown): Promise<AuthResult> => {
    let res: Response;
    try {
      res = await post(path, body);
    } catch {
      return { ok: false, error: "Could not reach the server. Is the API running?" };
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, error: data?.error ?? "Something went wrong. Please try again.",
               field: data?.field ?? undefined };
    }
    setUser(data.user);
    setStatus("authed");
    setNeedsSetup(false);
    // Preferences arrive with /me; fetch them so the theme applies immediately.
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.preferences && setPrefs(d.preferences))
      .catch(() => undefined);
    return { ok: true };
  }, []);

  const signIn = useCallback(
    (email: string, password: string) => submit("/api/auth/signin", { email, password }), [submit]);
  const signUp = useCallback(
    (name: string, email: string, password: string) =>
      submit("/api/auth/signup", { name, email, password }), [submit]);

  const markSignedOut = useCallback(() => { setUser(null); setStatus("anon"); }, []);

  const signOut = useCallback(async () => {
    // Clear locally even if the request fails, so nobody is stuck signed in.
    try { await post("/api/auth/signout", {}); } finally { markSignedOut(); }
  }, [markSignedOut]);

  const setPreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    // Optimistic: the theme should flip the instant it is clicked.
    setPrefs((p) => ({ ...p, ...patch }));
    try {
      const { preferences } = await api.preferences(patch);
      setPrefs(preferences);
    } catch { /* The optimistic value stands; it re-syncs on next load. */ }
  }, []);

  const value = useMemo<Auth>(() => ({
    user, status, needsSetup, preferences,
    can: (minimum) => Boolean(user && atLeast(user.role, minimum)),
    signIn, signUp, signOut, markSignedOut, setPreferences,
  }), [user, status, needsSetup, preferences, signIn, signUp, signOut, markSignedOut, setPreferences]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const a = useContext(AuthContext);
  if (!a) throw new Error("useAuth must be used inside <AuthProvider>");
  return a;
}
