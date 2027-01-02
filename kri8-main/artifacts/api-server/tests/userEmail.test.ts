import assert from "node:assert/strict";
import { test } from "node:test";
import type { db } from "@workspace/db";
import { getOrCreateUser } from "../src/routes/users.js";

function fakeDatabase(stored: { id: number; email: string; name: string | null }) {
  const updates: Record<string, unknown>[] = [];
  const database = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [stored] }) }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: () => ({ returning: async () => [{ ...stored, ...values }] }) };
      },
    }),
    insert: () => { throw new Error("must not insert an existing user"); },
  } as unknown as typeof db;
  return { database, updates };
}

test("a blank stored email is filled in once the session provides one", async () => {
  const { database, updates } = fakeDatabase({ id: 1, email: "", name: null });
  const user = await getOrCreateUser("clerk-1", "person@example.test", "Person", database);
  assert.equal(user.email, "person@example.test");
  assert.deepEqual(updates, [{ email: "person@example.test", name: "Person" }]);
});

test("stored profile details are never overwritten", async () => {
  const withEmail = fakeDatabase({ id: 1, email: "kept@example.test", name: "Kept" });
  assert.equal((await getOrCreateUser("clerk-1", "new@example.test", "New", withEmail.database)).email, "kept@example.test");
  assert.equal(withEmail.updates.length, 0);

  const withName = fakeDatabase({ id: 1, email: "", name: "Kept" });
  assert.equal((await getOrCreateUser("clerk-1", "new@example.test", "New", withName.database)).name, "Kept");
});

test("requests without an email claim do not write to the database", async () => {
  const { database, updates } = fakeDatabase({ id: 1, email: "", name: null });
  assert.equal((await getOrCreateUser("clerk-1", "", undefined, database)).email, "");
  assert.equal(updates.length, 0);
});
