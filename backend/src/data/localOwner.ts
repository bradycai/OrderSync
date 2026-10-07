import { createUser, findByEmail } from "./users";
import { databaseUrl } from "./pool";

/** Initial creation only. Restarts must never reset an existing account. */
export async function ensureOwnerAccount(input: { email: string; password: string; name: string }): Promise<void> {
  if (await findByEmail(input.email)) return;
  await createUser({ ...input, role: "owner" });
}

/** Optional personal development account, configured only in ignored .env.local. */
export async function ensureLocalOwner(): Promise<void> {
  if (process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test") return;
  const url = new URL(databaseUrl);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.pathname !== "/ordersync_dev") return;
  const email = process.env.LOCAL_OWNER_EMAIL;
  const password = process.env.LOCAL_OWNER_PASSWORD;
  if (!email || !password) return;
  await ensureOwnerAccount({ email, password, name: process.env.LOCAL_OWNER_NAME ?? "Owner" });
}
