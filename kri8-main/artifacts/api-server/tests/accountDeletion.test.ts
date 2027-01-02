import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import type { db } from "@workspace/db";
import { getDeletionState, setDeletionState } from "../src/lib/deletedAccounts.js";
import { createAccountRouter } from "../src/routes/account.js";
import { requireAuth } from "../src/routes/users.js";

const ACCOUNT = "clerk-delete-me";

afterEach(() => {
  setDeletionState(ACCOUNT, null);
  mock.timers.reset();
});

/** Runs the real sign-in check against a fake database that records each step. */
async function withServer(
  options: { failData?: boolean; identityError?: unknown; duringIdentity?: () => Promise<void> },
  run: (api: { remove: (body?: unknown) => Promise<Response>; visit: () => Promise<Response>; steps: string[] }) => Promise<void>,
) {
  const steps: string[] = [];
  let rows = [{ id: 7 }];
  const database = {
    delete: () => ({ where: () => ({ returning: async () => {
      steps.push("data");
      if (options.failData) throw new Error("database unavailable");
      const removed = rows;
      rows = [];
      return removed;
    } }) }),
  } as unknown as typeof db;

  const app = express();
  app.use(express.json());
  app.use((req: any, _res, next) => {
    req.__devUserId = req.headers["x-user"];
    req.log = { error() {} };
    next();
  });
  app.use("/users", createAccountRouter({
    database,
    closeStreams: (userId) => { steps.push(`streams:${userId}`); },
    deleteIdentity: async (id) => {
      steps.push(`identity:${id}`);
      await options.duringIdentity?.();
      if (options.identityError) throw options.identityError;
    },
  }));
  app.get("/private", requireAuth, (_req, res) => { res.json({ ok: true }); });

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const headers = { "content-type": "application/json", "x-user": ACCOUNT };
  try {
    await run({
      steps,
      remove: (body = { confirmation: "DELETE" }) =>
        fetch(`${base}/users/me`, { method: "DELETE", headers, body: JSON.stringify(body) }),
      visit: () => fetch(`${base}/private`, { headers }),
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("deletes content, then the sign-in, and refuses leftover sessions", async () => {
  await withServer({}, async ({ remove, visit, steps }) => {
    assert.equal((await visit()).status, 200);
    assert.equal((await remove()).status, 204);
    assert.deepEqual(steps, ["data", "streams:7", `identity:${ACCOUNT}`, "data"]);

    for (const response of [await visit(), await remove()]) {
      assert.equal(response.status, 401);
      assert.equal(((await response.json()) as { code: string }).code, "ACCOUNT_DELETED");
    }
  });
});

test("nothing is deleted without the exact confirmation", async () => {
  await withServer({}, async ({ remove, visit, steps }) => {
    for (const body of [{}, { confirmation: "delete" }, { confirmation: "DELETE", userId: 8 }]) {
      assert.equal((await remove(body)).status, 422);
    }
    assert.deepEqual(steps, []);
    assert.equal((await visit()).status, 200);
  });
});

test("a database failure keeps the sign-in so the user can retry", async () => {
  await withServer({ failData: true }, async ({ remove, visit, steps }) => {
    const response = await remove();
    assert.equal(response.status, 500);
    assert.equal(((await response.json()) as { code: string }).code, "ACCOUNT_DELETION_FAILED");
    assert.deepEqual(steps, ["data"]);
    assert.equal((await visit()).status, 200);
  });
});

test("a sign-in failure is reported as incomplete and can be retried", async () => {
  const options: { identityError?: unknown } = { identityError: Object.assign(new Error("down"), { status: 503 }) };
  await withServer(options, async ({ remove }) => {
    const response = await remove();
    assert.equal(response.status, 502);
    assert.equal(((await response.json()) as { code: string }).code, "ACCOUNT_DELETION_INCOMPLETE");
    options.identityError = undefined;
    assert.equal((await remove()).status, 204);
  });
});

test("a sign-in that is already gone counts as deleted", async () => {
  await withServer({ identityError: Object.assign(new Error("missing"), { status: 404 }) }, async ({ remove }) => {
    assert.equal((await remove()).status, 204);
  });
});

test("other requests are refused while deletion is running", async () => {
  let during: Response | undefined;
  let visit: () => Promise<Response>;
  await withServer({ duringIdentity: async () => { during = await visit(); } }, async (api) => {
    visit = api.visit;
    assert.equal((await api.remove()).status, 204);
  });
  assert.equal(during?.status, 401);
  assert.equal(((await during!.json()) as { code: string }).code, "ACCOUNT_DELETION_IN_PROGRESS");
});

test("deletion records expire so memory does not grow", () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000 });
  setDeletionState(ACCOUNT, "deleted");
  assert.equal(getDeletionState(ACCOUNT), "deleted");
  mock.timers.tick(60 * 60 * 1000);
  assert.equal(getDeletionState(ACCOUNT), null);
});
