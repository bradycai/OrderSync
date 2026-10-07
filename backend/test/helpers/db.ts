import type { Server } from "node:http";
import { once } from "node:events";
import { migrate, resetSchema } from "../../src/data/migrate";
import { closePool, pool } from "../../src/data/pool";
import { seedIfEmpty } from "../../src/data/seed";

/**
 * Suites share one throwaway database and run serially
 * (--test-concurrency=1), so each can start from a clean schema.
 */
export async function freshDatabase(): Promise<void> {
  await resetSchema();
  await migrate(() => undefined);
  await seedIfEmpty();
}

export interface TestApi {
  url: (path: string) => string;
  /** Authenticated fetch: carries the session cookie from signUp(). */
  request: (path: string, init?: RequestInit) => Promise<Response>;
  json: <T = any>(path: string, init?: RequestInit) => Promise<T>;
  post: <T = any>(path: string, body?: unknown) => Promise<T>;
  signUpOwner: (email?: string) => Promise<{ id: string; role: string }>;
  signIn: (email: string, password: string) => Promise<Response>;
  /** Swap the active cookie, e.g. to act as a staff member. */
  useCookie: (cookie: string) => void;
  cookie: () => string;
  close: () => Promise<void>;
}

export const TEST_PASSWORD = "password12345";

/** Boots the real Express app on an ephemeral port. */
export async function startApi(): Promise<TestApi> {
  process.env.ORDERSYNC_NO_AUTOSTART = "1";
  const { createApp } = await import("../../src/index");
  const server: Server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  const base = `http://127.0.0.1:${port}`;

  let cookie = "";
  const url = (path: string) => `${base}${path}`;

  const request = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(url(path), {
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(init.headers ?? {}),
      },
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };

  const json = async <T>(path: string, init?: RequestInit) =>
    (await request(path, init)).json() as Promise<T>;

  const post = <T>(path: string, body?: unknown) =>
    json<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });

  return {
    url, request, json, post,
    useCookie: (c) => { cookie = c; },
    cookie: () => cookie,
    signUpOwner: async (email = "owner@example.com") => {
      const res = await request("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({ name: "Owner", email, password: TEST_PASSWORD }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(`signup failed: ${body.error}`);
      return body.user;
    },
    signIn: (email, password) =>
      request("/api/auth/signin", { method: "POST", body: JSON.stringify({ email, password }) }),
    close: async () => { server.close(); },
  };
}

export { pool, closePool };
