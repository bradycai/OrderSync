import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { ensureOwnerAccount } from "../src/data/localOwner";
import { findByEmail } from "../src/data/users";
import { closePool, freshDatabase, startApi, type TestApi } from "./helpers/db";

let api: TestApi;
before(async () => { await freshDatabase(); api = await startApi(); });
after(async () => { await api?.close(); await closePool(); });

test("local owner can sign in and survives initialization and demo resets unchanged", async () => {
  const input = { email: "local-owner@example.test", password: "test-owner-pass", name: "Local owner" };
  await ensureOwnerAccount(input);
  const original = await findByEmail(input.email);
  assert.equal(original?.role, "owner");
  assert.equal((await api.signIn(input.email, input.password)).status, 200);
  await ensureOwnerAccount({ ...input, name: "Changed", password: "must-not-replace" });
  const unchanged = await findByEmail(input.email);
  assert.equal(unchanged?.id, original?.id);
  assert.equal(unchanged?.password_hash, original?.password_hash);
  assert.equal(unchanged?.name, original?.name);
  assert.equal((await api.request("/api/admin/reset-demo", { method: "POST" })).status, 200);
  assert.equal((await findByEmail(input.email))?.password_hash, original?.password_hash);
  assert.equal((await api.signIn(input.email, input.password)).status, 200);
});
