import assert from "node:assert/strict";
import { test } from "node:test";
import { resetSchema } from "../src/data/migrate";
import type { Queryable } from "../src/data/pool";

test("schema reset refuses the development database before issuing destructive SQL", async () => {
  const statements: string[] = [];
  const db = { query: async (sql: string) => {
    statements.push(sql);
    return { rows: [{ database: "ordersync_dev" }] };
  } } as unknown as Queryable;
  await assert.rejects(resetSchema(db), /ordersync_test/);
  assert.equal(statements.some(sql => /DROP|TRUNCATE/i.test(sql)), false);
});
