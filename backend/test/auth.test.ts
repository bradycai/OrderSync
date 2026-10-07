import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { closePool, freshDatabase, startApi, TEST_PASSWORD, type TestApi } from "./helpers/db";
import { createUser, countOwners, listUsers } from "../src/data/users";
import { createSession, getSessionUserId, destroySession } from "../src/data/sessions";

let api: TestApi;
before(async () => { await freshDatabase(); api = await startApi(); });
after(async () => { await api.close(); await closePool(); });

test("the first account owns the workspace; later ones join as staff", async () => {
  const owner = await api.signUpOwner("first@example.com");
  assert.equal(owner.role, "owner");

  // Open signup closes once the workspace exists.
  const second = await api.request("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name: "Two", email: "two@example.com", password: TEST_PASSWORD }),
  });
  assert.equal(second.status, 403, "a public URL must not accumulate strangers");

  const staff = await createUser({ email: "staff@example.com", name: "Staff", password: TEST_PASSWORD });
  assert.equal(staff!.role, "staff");
});

test("simultaneous sign-ups all persist and an email cannot be taken twice", async () => {
  const people = [1, 2, 3, 4, 5];
  const created = await Promise.all(
    people.map((n) => createUser({ email: `u${n}@example.com`, name: `U${n}`, password: TEST_PASSWORD })),
  );
  assert.equal(created.filter(Boolean).length, people.length, "no sign-up may be lost");

  const dupes = await Promise.all(
    [1, 2, 3].map(() => createUser({ email: "dupe@example.com", name: "D", password: TEST_PASSWORD })),
  );
  assert.equal(dupes.filter(Boolean).length, 1, "exactly one attempt may win");

  const emails = (await listUsers()).map((u) => u.email);
  assert.equal(new Set(emails).size, emails.length);
});

test("simultaneous sign-ins keep every session, and signing out one keeps the rest", async () => {
  const user = (await listUsers()).find((u) => u.email === "u1@example.com")!;
  const ids = await Promise.all([1, 2, 3, 4].map(() => createSession(user.id)));
  for (const id of ids) assert.equal(await getSessionUserId(id), user.id);

  await destroySession(ids[0]);
  assert.equal(await getSessionUserId(ids[0]), null);
  assert.equal(await getSessionUserId(ids[1]), user.id);
});

test("a malformed session cookie is rejected without a database error", async () => {
  assert.equal(await getSessionUserId("not-a-uuid"), null);
  assert.equal(await getSessionUserId(""), null);
});

test("operational routes require a session", async () => {
  const anon = await fetch(api.url("/api/orders"));
  assert.equal(anon.status, 401);
  const health = await fetch(api.url("/api/health"));
  assert.equal(health.status, 200, "health must stay public for the load balancer");
});

test("the workspace always keeps one owner", async () => {
  assert.ok((await countOwners()) >= 1);
});
