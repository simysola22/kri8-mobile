import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import express, { type Request, type RequestHandler } from "express";
import type { AddressInfo } from "node:net";
import { PgDialect, type SQL } from "drizzle-orm/pg-core";
import { createIdeasRouter, ideaSearchPattern } from "../src/routes/ideas.js";
import { createSocialRouter, conversationListQuery, invalidPushTokenCleanupCondition, parseConversationCursor } from "../src/routes/social.js";
import { requireAuth, notBlockedFromUserCondition, unregisterPushTokenSchema, usernameAvailabilityQuerySchema, parseUserSearchTerm, userSearchPattern, pushTokenCapacityQuery } from "../src/routes/users.js";
import internalRouter, { extractInternalSecret, expiredIdempotencyCleanupQuery, expiredReceiptCleanupQuery, invalidReceiptTokenCleanupQuery } from "../src/routes/internal.js";
import type { db } from "@workspace/db";

const testClerkId = "test-clerk-user";
const authenticate: RequestHandler = (req, _res, next) => {
  (req as Request & { clerkUserId?: string }).clerkUserId = testClerkId;
  next();
};

function makeApp(router: express.Router, onError: (value: unknown) => void = () => undefined) {
  const app = express();
  app.use(express.json());
  app.use((req: Request & { log?: { error: () => void } }, _res, next) => {
    req.log = { error: (value: unknown) => onError(value), warn: () => undefined };
    next();
  });
  app.use(router);
  return app;
}

async function start(app: express.Express) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    ),
  };
}

function querySql(value: SQL) {
  return new PgDialect().sqlToQuery(value);
}

function fakeSelectDatabase(
  rows: unknown[][],
  options: {
    onWhere?: (condition: SQL) => void;
    onExecute?: (query: SQL) => { rows: unknown[] };
    onUpdate?: () => void;
    onInsert?: () => void;
    onDelete?: () => void;
  } = {},
) {
  let call = 0;
  const fake: Record<string, any> = {
    select() {
      return {
        from() {
          return {
            where(condition: SQL) {
              options.onWhere?.(condition);
              const query = {
                orderBy() {
                  return query;
                },
                limit: async () => rows[call++] ?? [],
              };
              return query;
            },
          };
        },
      };
    },
    execute: async (query: SQL) => options.onExecute?.(query) ?? { rows: [] },
    update() {
      options.onUpdate?.();
      return {
        set() {
          return {
            where() {
              return {
                returning: async () => [],
              };
            },
          };
        },
      };
    },
    delete() {
      return {
        where: async () => {
          options.onDelete?.();
          return [];
        },
      };
    },
    insert() {
      options.onInsert?.();
      return {
        values() {
          return {
            returning: async () => [],
          };
        },
      };
    },
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(fake),
  };
  return fake as unknown as typeof db;
}

const getTestUser = async () => ({ id: 42 }) as Awaited<ReturnType<typeof import("../src/routes/users.js").getOrCreateUser>>;

test("username availability rejects missing, repeated and unexpected query fields", () => {
  assert.equal(usernameAvailabilityQuerySchema.safeParse({ username: "creator_1" }).success, true);
  assert.equal(usernameAvailabilityQuerySchema.safeParse({}).success, false);
  assert.equal(usernameAvailabilityQuerySchema.safeParse({ username: ["creator_1", "creator_2"] }).success, false);
  assert.equal(usernameAvailabilityQuerySchema.safeParse({ username: "creator_1", userId: 99 }).success, false);
});

test("push-token capacity query is account-scoped and bounded", () => {
  const query = querySql(pushTokenCapacityQuery(42));
  assert.match(query.sql, /FROM push_tokens/);
  assert.match(query.sql, /user_id = \$1/);
  assert.match(query.sql, /LIMIT \$2/);
  assert.deepEqual(query.params, [42, 10]);
});

test("push-token removal accepts an empty body but rejects malformed tokens and extra fields", () => {
  assert.equal(unregisterPushTokenSchema.safeParse(undefined).success, true);
  assert.equal(unregisterPushTokenSchema.safeParse({}).success, true);
  assert.equal(unregisterPushTokenSchema.safeParse({ token: "ExpoPushToken[valid]" }).success, true);
  assert.equal(unregisterPushTokenSchema.safeParse({ token: "not-a-token" }).success, false);
  assert.equal(unregisterPushTokenSchema.safeParse({ token: "ExpoPushToken[valid]", userId: 99 }).success, false);
});

test("user search rejects non-string parameters and escapes LIKE metacharacters", () => {
  assert.equal(parseUserSearchTerm(undefined), "");
  assert.equal(parseUserSearchTerm("  creator  "), "creator");
  assert.equal(parseUserSearchTerm(["one", "two"]), null);
  assert.equal(parseUserSearchTerm({ nested: "value" }), null);
  assert.equal(parseUserSearchTerm("x".repeat(61)), null);
  assert.equal(userSearchPattern("a%b_c\\d"), "%a\\%b\\_c\\\\d%");
});

test("user search excludes blocks in SQL without materializing a block list", () => {
  const query = querySql(notBlockedFromUserCondition(42));
  assert.match(query.sql, /NOT EXISTS/);
  assert.match(query.sql, /user_blocks/);
  assert.match(query.sql, /blocker_id/);
  assert.match(query.sql, /blocked_id/);
  assert.ok(query.params.includes(42));
});

test("conversation list fetches one latest message per accepted friend instead of ranking all history", () => {
  const query = querySql(conversationListQuery(42));
  assert.match(query.sql, /FROM friendships/);
  assert.match(query.sql, /status = 'accepted'/);
  assert.match(query.sql, /CROSS JOIN LATERAL/);
  assert.match(query.sql, /LIMIT/);
  assert.match(query.sql, /LEFT JOIN LATERAL/);
  assert.match(query.sql, /is_read = false/);
  assert.doesNotMatch(query.sql, /DISTINCT ON/);
  assert.match(query.sql, /LIMIT/);
  assert.ok(query.params.filter((value) => value === 42).length >= 4);

  const cursor = parseConversationCursor("2026-12-28T01:02:03.456Z~123");
  assert.deepEqual(cursor, { createdAt: "2026-12-28T01:02:03.456Z", id: 123 });
  assert.equal(parseConversationCursor(["2026-12-28T01:02:03.456Z~123"]), null);
  assert.equal(parseConversationCursor("2026-02-31T01:02:03.456Z~123"), null);
  assert.equal(parseConversationCursor("2026-12-28T01:02:03.456Z~0"), null);

  const pagedQuery = querySql(conversationListQuery(42, 11, cursor!));
  assert.match(pagedQuery.sql, /\(latest\.created_at, latest\.id\) < \(/);
  assert.match(pagedQuery.sql, /LIMIT/);
  assert.ok(pagedQuery.params.includes(11));
  assert.ok(pagedQuery.params.includes(123));
  assert.ok(pagedQuery.params.includes("2026-12-28 01:02:03.456"));
});

test("invalid Expo tokens are deleted only for the original recipient account", () => {
  const query = querySql(invalidPushTokenCleanupCondition(42, ["ExpoPushToken[stale]"]));
  assert.match(query.sql, /"push_tokens"\."user_id"/);
  assert.match(query.sql, /"push_tokens"\."token"/);
  assert.ok(query.params.includes(42));
  assert.ok(query.params.includes("ExpoPushToken[stale]"));
});

test("friend and block list pagination rejects oversized and array-shaped parameters", async () => {
  const database = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
  ]);
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));

  try {
    const oversizedFriends = await fetch(`${server.url}/friends?limit=101`);
    assert.equal(oversizedFriends.status, 400);
    const arrayBlocks = await fetch(`${server.url}/blocks?limit=10&limit=20`);
    assert.equal(arrayBlocks.status, 400);
  } finally {
    await server.close();
  }
});

test("friend and block list endpoints return stable continuation cursors", async () => {
  const friendConditions: SQL[] = [];
  const friendDatabase = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [
      { id: 49, requesterId: 42, addresseeId: 99, status: "accepted", createdAt: new Date(), updatedAt: new Date() },
      { id: 48, requesterId: 42, addresseeId: 100, status: "accepted", createdAt: new Date(), updatedAt: new Date() },
    ],
    [{ id: 99, name: "Friend", username: "friend", bio: null, avatarUrl: null }],
  ], { onWhere: (condition) => friendConditions.push(condition) });
  let friendRouteError = "No route error captured";
  const friendServer = await start(makeApp(createSocialRouter({ database: friendDatabase, authenticate }), (value) => {
    const error = (value as { err?: { stack?: string; message?: string } }).err;
    friendRouteError = error?.stack ?? error?.message ?? String(value);
  }));

  try {
    const response = await fetch(`${friendServer.url}/friends?limit=1&cursor=50`);
    assert.equal(response.status, 200, `Friend route error: ${friendRouteError}`);
    const body = await response.json() as { friends: Array<{ id: number }>; nextCursor: number | null };
    assert.deepEqual(body.friends.map((user) => user.id), [99]);
    assert.equal(body.nextCursor, 49);
    assert.match(querySql(friendConditions[1]).sql, /"friendships"\."id" < \$\d+/);
    assert.match(querySql(friendConditions[1]).sql, /"friendships"\."status" in/);
  } finally {
    await friendServer.close();
  }

  const blockConditions: SQL[] = [];
  const blockDatabase = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [{ id: 9, blockedId: 99 }, { id: 8, blockedId: 100 }],
    [{ id: 99, name: "Blocked", username: "blocked", bio: null, avatarUrl: null }],
  ], { onWhere: (condition) => blockConditions.push(condition) });
  const blockServer = await start(makeApp(createSocialRouter({ database: blockDatabase, authenticate })));

  try {
    const response = await fetch(`${blockServer.url}/blocks?limit=1&cursor=10`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-next-cursor"), "9");
    const body = await response.json() as Array<{ id: number }>;
    assert.deepEqual(body.map((user) => user.id), [99]);
    assert.match(querySql(blockConditions[1]).sql, /"user_blocks"\."id" < \$\d+/);
  } finally {
    await blockServer.close();
  }
});

test("protected API routes reject requests without a Clerk identity", async () => {
  const router = express.Router();
  router.get("/protected", requireAuth, (_req, res) => res.json({ ok: true }));
  const server = await start(makeApp(router));

  try {
    const response = await fetch(`${server.url}/protected`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "Unauthorized" });
  } finally {
    await server.close();
  }
});

test("scheduled idea auto-mark retries after a transient database failure", async () => {
  let updateAttempts = 0;
  const database = fakeSelectDatabase([[], []], {
    onUpdate: () => {
      updateAttempts += 1;
      if (updateAttempts === 1) throw new Error("temporary database failure");
    },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const first = await fetch(`${server.url}/`);
    assert.equal(first.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const second = await fetch(`${server.url}/`);
    assert.equal(second.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(updateAttempts, 2);
  } finally {
    await server.close();
  }
});

test("invalid idea-list queries do not trigger automatic idea updates", async () => {
  let updateCalled = false;
  const database = fakeSelectDatabase([[]], {
    onUpdate: () => { updateCalled = true; },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/?limit=0`);
    assert.equal(response.status, 400);
    assert.equal(updateCalled, false);
  } finally {
    await server.close();
  }
});

test("idea updates clear the used date when unmarked and reject timestamps", async () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const saved: Array<Record<string, unknown>> = [];
  const database = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ id: 7 }] }) }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        saved.push(values);
        return { where: () => ({ returning: async () => [{ id: 7, createdAt: now, updatedAt: now, ...values }] }) };
      },
    }),
  } as unknown as typeof db;
  const server = await start(makeApp(createIdeasRouter({ database, authenticate, getUser: getTestUser })));
  const patch = (body: unknown) => fetch(`${server.url}/7`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  try {
    const cleared = await patch({ isUsed: false, usedDate: null });
    assert.equal(cleared.status, 200);
    assert.equal(saved[0].isUsed, false);
    assert.equal(saved[0].usedDate, null);

    assert.equal((await patch({ isUsed: true, usedDate: "2026-01-02" })).status, 200);
    assert.equal((await patch({ isUsed: true, usedDate: "2026-01-02T10:00:00.000Z" })).status, 422);
    assert.equal(saved.length, 2);
  } finally {
    await server.close();
  }
});

test("idea search treats SQL LIKE metacharacters literally", () => {
  assert.equal(ideaSearchPattern("50%_done"), "%50\\%\\_done%");
});

test("idea list exposes a stable continuation cursor for bounded pages", async () => {
  const conditions: SQL[] = [];
  const makeIdea = (id: number) => ({
    id, userId: 42, title: `Idea ${id}`, insight: null, origin: null, notes: null,
    videoEditingNotes: null, createdDate: "2026-01-01", usedDate: null, customDate: null,
    isUsed: false, parentIdeaId: null, branchCount: 0, isProfileVisible: false,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  const database = fakeSelectDatabase([[makeIdea(9), makeIdea(8)]], {
    onWhere: (condition) => conditions.push(condition),
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/?limit=1&cursor=10`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-next-cursor"), "9");
    const body = await response.json() as Array<{ id: number }>;
    assert.deepEqual(body.map((idea) => idea.id), [9]);
    assert.match(querySql(conditions[0]).sql, /"ideas"\."id" < \$\d+/);
  } finally {
    await server.close();
  }
});

test("calendar rejects array-shaped, impossible and zero-year month parameters", async () => {
  let queryCalled = false;
  const database = fakeSelectDatabase([], { onWhere: () => { queryCalled = true; } });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    for (const query of ["month[]=2026-01", "month=0000-01", "month=2026-13"]) {
      const response = await fetch(`${server.url}/calendar?${query}`);
      assert.equal(response.status, 400, `Expected ${query} to be rejected`);
    }
    const invalidLimit = await fetch(`${server.url}/calendar?month=2026-01&limit=1&limit=2`);
    assert.equal(invalidLimit.status, 400);
    assert.equal(queryCalled, false);
  } finally {
    await server.close();
  }
});

test("calendar pages are bounded and use owner-scoped ID cursors", async () => {
  let calendarCondition: SQL | undefined;
  const makeIdea = (id: number) => ({
    id, userId: 42, title: `Idea ${id}`, insight: null, origin: null,
    notes: null, videoEditingNotes: null, createdDate: "2026-01-01", usedDate: null,
    customDate: null, isUsed: false, parentIdeaId: null, branchCount: 0,
    isProfileVisible: false, createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  const database = fakeSelectDatabase([[makeIdea(78), makeIdea(77)]], {
    onWhere: (condition) => { calendarCondition = condition; },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/calendar?month=2026-01&limit=1&cursor=80`);
    assert.equal(response.status, 200);
    const ideas = await response.json() as Array<{ id: number }>;
    assert.deepEqual(ideas.map((idea) => idea.id), [78]);
    assert.equal(response.headers.get("x-next-cursor"), "78");
    assert.ok(calendarCondition);
    const query = querySql(calendarCondition);
    assert.match(query.sql, /created_date/);
    assert.match(query.sql, /used_date/);
    assert.match(query.sql, /custom_date/);
    assert.match(query.sql, /user_id/);
    assert.ok(query.params.includes(42));
    assert.ok(query.params.includes(80));
  } finally {
    await server.close();
  }
});

test("cross-user idea reads are rejected and the SQL ownership condition is present", async () => {
  let where: SQL | undefined;
  const database = fakeSelectDatabase([[]], {
    onWhere: (condition) => { where = condition; },
  });
  const router = createIdeasRouter({ database, authenticate, getUser: getTestUser });
  const server = await start(makeApp(router));

  try {
    const response = await fetch(`${server.url}/99`);
    assert.equal(response.status, 404);
    assert.equal((await response.json() as { error: string }).error, "Idea not found");
    assert.ok(where);
    const query = querySql(where);
    assert.match(query.sql, /ideas"\."user_id"/);
    assert.ok(query.params.includes(42));
  } finally {
    await server.close();
  }
});

test("idea detail does not recursively load the full branch subtree", async () => {
  let recursiveQueryCalled = false;
  const rootIdea = {
    id: 77, userId: 42, title: "Root idea", insight: null, origin: null,
    notes: null, videoEditingNotes: null, createdDate: "2025-01-01", usedDate: null,
    customDate: null, isUsed: false, parentIdeaId: null, branchCount: 2,
    isProfileVisible: false, createdAt: new Date("2025-01-01T00:00:00.000Z"),
    updatedAt: new Date("2025-01-01T00:00:00.000Z"),
  };
  const database = fakeSelectDatabase([[rootIdea]], {
    onExecute: () => {
      recursiveQueryCalled = true;
      return { rows: [] };
    },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/77`);
    assert.equal(response.status, 200);
    const idea = await response.json() as { branches: unknown[]; branchCount: number };
    assert.deepEqual(idea.branches, []);
    assert.equal(idea.branchCount, 2);
    assert.equal(recursiveQueryCalled, false);
  } finally {
    await server.close();
  }
});

test("branch pages return bounded direct children scoped to the current owner", async () => {
  const branchConditions: SQL[] = [];
  const makeBranch = (id: number) => ({
    id, userId: 42, title: `Owned branch ${id}`, insight: null, origin: null,
    notes: null, videoEditingNotes: null, createdDate: "2025-01-01", usedDate: null,
    customDate: null, isUsed: false, parentIdeaId: 77, branchCount: 0,
    isProfileVisible: false, createdAt: new Date("2025-01-01T00:00:00.000Z"),
    updatedAt: new Date("2025-01-01T00:00:00.000Z"),
  });
  const database = fakeSelectDatabase([[{ id: 77 }], [makeBranch(78), makeBranch(77)]], {
    onWhere: (condition) => branchConditions.push(condition),
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/77/branches?limit=1&cursor=80`);
    assert.equal(response.status, 200);
    const branches = await response.json() as Array<{ id: number; userId: number; parentIdeaId: number }>;
    assert.deepEqual(branches.map((branch) => branch.id), [78]);
    assert.equal(branches[0].userId, 42);
    assert.equal(branches[0].parentIdeaId, 77);
    assert.equal(response.headers.get("x-next-cursor"), "78");
    assert.equal(branchConditions.length, 2);
    const query = querySql(branchConditions[1]);
    assert.match(query.sql, /parent_idea_id/);
    assert.match(query.sql, /user_id/);
    assert.match(query.sql, /<>/); // exclude a corrupted self-parent row
    assert.match(query.sql, /id/);
    assert.ok(query.params.includes(77));
    assert.ok(query.params.includes(42));
    assert.ok(query.params.includes(80));
    const invalid = await fetch(`${server.url}/77/branches?limit=1&limit=2`);
    assert.equal(invalid.status, 400);
  } finally {
    await server.close();
  }
});

test("an owner check also protects idea updates from cross-user writes", async () => {
  let updateCalled = false;
  const database = fakeSelectDatabase([[]], {
    onUpdate: () => { updateCalled = true; },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/99`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Unauthorized edit" }),
    });
    assert.equal(response.status, 404);
    assert.equal(updateCalled, false);
  } finally {
    await server.close();
  }
});

test("recursive idea deletion has a cycle guard for corrupted legacy branches", async () => {
  let deleteQuery: SQL | undefined;
  const database = fakeSelectDatabase([[{ id: 77, parentIdeaId: null }]], {
    onExecute: (query) => {
      deleteQuery = query;
      return { rows: [] };
    },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/77`, { method: "DELETE" });
    assert.equal(response.status, 204);
    assert.ok(deleteQuery);
    const query = querySql(deleteQuery);
    assert.match(query.sql, /WITH RECURSIVE to_delete/);
    assert.match(query.sql, /NOT i\.id = ANY\(td\.traversal_path\)/);
  } finally {
    await server.close();
  }
});

test("cross-user idea deletion never reaches the recursive delete", async () => {
  let deleteCalled = false;
  const database = fakeSelectDatabase([[]], {
    onExecute: () => {
      deleteCalled = true;
      return { rows: [] };
    },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/99`, { method: "DELETE" });
    assert.equal(response.status, 404);
    assert.equal(deleteCalled, false);
  } finally {
    await server.close();
  }
});

test("a branch cannot be created under another user's idea", async () => {
  let insertCalled = false;
  const database = fakeSelectDatabase([[]], {
    onInsert: () => { insertCalled = true; },
  });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    const response = await fetch(`${server.url}/99/branches`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Unauthorized branch" }),
    });
    assert.equal(response.status, 404);
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

test("SSE connections are capped per account and released when clients disconnect", async () => {
  const rows: unknown[][] = [];
  for (let i = 0; i < 7; i++) {
    rows.push([{ id: 42, clerkUserId: testClerkId, isPublic: true }]);
    rows.push([]);
    rows.push([{ id: 1 }]);
  }
  const database = fakeSelectDatabase(rows);
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));
  const streams: Response[] = [];

  try {
    for (let i = 0; i < 5; i++) {
      const response = await fetch(`${server.url}/messages/13/stream`);
      assert.equal(response.status, 200);
      streams.push(response);
    }
    const rejected = await fetch(`${server.url}/messages/13/stream`);
    assert.equal(rejected.status, 429);
    assert.equal(rejected.headers.get("retry-after"), "60");
    assert.deepEqual(await rejected.json(), { error: "Too many active message streams" });

    await Promise.all(streams.map((response) => response.body?.cancel()));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const reopened = await fetch(`${server.url}/messages/13/stream`);
    assert.equal(reopened.status, 200, "a disconnected stream must release its account slot");
    streams.push(reopened);
  } finally {
    await Promise.all(streams.map((response) => response.body?.cancel()));
    await server.close();
  }
});

test("messages cannot be read or sent without an accepted friendship", async () => {
  let insertCalled = false;
  let authCalls = 0;
  const testAuth: RequestHandler = (req, res, next) => {
    authCalls += 1;
    authenticate(req, res, next);
  };
  const database = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [], // no block relationship
    [], // no accepted friendship for message read
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [], // no block relationship
    [], // no accepted friendship for message send
  ], {
    onInsert: () => { insertCalled = true; },
  });
  const server = await start(makeApp(createSocialRouter({ database, authenticate: testAuth })));

  try {
    const readResponse = await fetch(`${server.url}/messages/13`);
    assert.equal(readResponse.status, 403, await readResponse.text());
    const sendResponse = await fetch(`${server.url}/messages/13`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Hello" }),
    });
    assert.equal(sendResponse.status, 403);
    assert.equal(insertCalled, false);
    assert.equal(authCalls, 2);
  } finally {
    await server.close();
  }
});

test("a block in either direction prevents messaging", async () => {
  let insertCalled = false;
  const database = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [{ id: 9 }], // block relationship exists
  ], {
    onInsert: () => { insertCalled = true; },
  });
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));

  try {
    const response = await fetch(`${server.url}/messages/13`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "Please do not send" }),
    });
    assert.equal(response.status, 403);
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

test("unblocking serializes with block and friend-request operations", async () => {
  const events: string[] = [];
  const database = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
  ], {
    onExecute: () => { events.push("pair-lock"); return { rows: [] }; },
    onDelete: () => { events.push("delete-block"); },
  });
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));

  try {
    const response = await fetch(`${server.url}/blocks/13`, { method: "DELETE" });
    assert.equal(response.status, 204);
    assert.deepEqual(events, ["pair-lock", "delete-block"]);
  } finally {
    await server.close();
  }
});

test("only a pending friend request addressed to the caller can be answered", async () => {
  let updateCalled = false;
  const database = fakeSelectDatabase([
    [{ id: 42, clerkUserId: testClerkId, isPublic: true }],
    [],
  ], {
    onUpdate: () => { updateCalled = true; },
  });
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));

  try {
    const response = await fetch(`${server.url}/friends/55/respond`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "accepted" }),
    });
    assert.equal(response.status, 404);
    assert.equal(updateCalled, false);
  } finally {
    await server.close();
  }
});
test("scheduled cleanup SQL deletes expired rows in bounded deterministic batches", () => {
  const cutoff = new Date("2026-01-01T00:00:00.000Z");
  const receiptQuery = querySql(expiredReceiptCleanupQuery(cutoff));
  assert.match(receiptQuery.sql, /WITH expired AS/);
  assert.match(receiptQuery.sql, /FROM push_receipts/);
  assert.match(receiptQuery.sql, /ORDER BY created_at ASC, id ASC/);
  assert.match(receiptQuery.sql, /LIMIT/);
  assert.match(receiptQuery.sql, /DELETE FROM push_receipts AS receipt/);
  assert.match(receiptQuery.sql, /RETURNING receipt\.id/);
  assert.ok(receiptQuery.params.includes(1000));
  assert.ok(receiptQuery.params.includes(cutoff));

  const idempotencyQuery = querySql(expiredIdempotencyCleanupQuery(cutoff, 250));
  assert.match(idempotencyQuery.sql, /WITH expired AS/);
  assert.match(idempotencyQuery.sql, /FROM idempotency_keys/);
  assert.match(idempotencyQuery.sql, /LIMIT/);
  assert.match(idempotencyQuery.sql, /DELETE FROM idempotency_keys AS idempotency/);
  assert.match(idempotencyQuery.sql, /RETURNING idempotency\.id/);
  assert.ok(idempotencyQuery.params.includes(250));
  assert.ok(idempotencyQuery.params.includes(cutoff));
});

test("invalid receipt token cleanup is one batched delete scoped to original owners", () => {
  const query = querySql(invalidReceiptTokenCleanupQuery([
    { token: "ExpoPushToken[stale-a]", userId: 42 },
    { token: "ExpoPushToken[stale-b]", userId: 77 },
  ]));
  assert.match(query.sql, /DELETE FROM push_tokens AS token/);
  assert.match(query.sql, /USING \(VALUES/);
  assert.match(query.sql, /token\.token = stale\.token_value/);
  assert.match(query.sql, /token\.user_id = stale\.user_id/);
  assert.match(query.sql, /RETURNING token\.id/);
  assert.ok(query.params.includes("ExpoPushToken[stale-a]"));
  assert.ok(query.params.includes("ExpoPushToken[stale-b]"));
  assert.ok(query.params.includes(42));
  assert.ok(query.params.includes(77));
});

test("internal scheduler accepts Bearer and fallback secret headers", () => {
  assert.equal(extractInternalSecret("Bearer test-only-secret", undefined), "test-only-secret");
  assert.equal(extractInternalSecret("bearer test-only-secret", undefined), "test-only-secret");
  assert.equal(extractInternalSecret(undefined, "test-only-secret"), "test-only-secret");
  assert.equal(extractInternalSecret("Basic ignored", "test-only-secret"), "test-only-secret");
  assert.equal(extractInternalSecret(undefined, undefined), undefined);
});

test("push receipt processing rejects requests without the internal secret", async () => {
  const previousSecret = process.env.PUSH_RECEIPT_SECRET;
  process.env.PUSH_RECEIPT_SECRET = "test-only-secret";
  const server = await start(makeApp(internalRouter));

  try {
    const response = await fetch(`${server.url}/push-receipts/process`, { method: "POST" });
    assert.equal(response.status, 401);
  } finally {
    if (previousSecret === undefined) delete process.env.PUSH_RECEIPT_SECRET;
    else process.env.PUSH_RECEIPT_SECRET = previousSecret;
    await server.close();
  }
});

test("idea creation rejects impossible calendar dates before writing", async () => {
  let insertCalled = false;
  const database = fakeSelectDatabase([], { onInsert: () => { insertCalled = true; } });
  const server = await start(makeApp(createIdeasRouter({
    database,
    authenticate,
    getUser: getTestUser,
  })));

  try {
    for (const customDate of ["2026-02-31", "0000-01-01"]) {
      const response = await fetch(`${server.url}/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Invalid date", customDate }),
      });
      assert.equal(response.status, 422, `Expected ${customDate} to be rejected`);
    }
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

test("idea creation replays the stored response for a matching idempotency key", async () => {
  const body = { title: "A reliable idea" };
  const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  let insertCalled = false;
  const storedResponse = { id: 123, title: body.title };
  const database = fakeSelectDatabase([[{
    userId: 42,
    scope: "POST:/ideas",
    key: "offline-create-123",
    requestHash,
    statusCode: 201,
    response: storedResponse,
  }]], { onInsert: () => { insertCalled = true; } });
  const server = await start(makeApp(createIdeasRouter({ database, authenticate, getUser: getTestUser })));

  try {
    const response = await fetch(`${server.url}/`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "offline-create-123" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), storedResponse);
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

test("idea creation rejects an idempotency key reused with a different body", async () => {
  const body = { title: "A different idea" };
  let insertCalled = false;
  const database = fakeSelectDatabase([[{
    userId: 42,
    scope: "POST:/ideas",
    key: "offline-create-123",
    requestHash: "different-request-hash",
    statusCode: 201,
    response: { id: 123, title: "Original idea" },
  }]], { onInsert: () => { insertCalled = true; } });
  const server = await start(makeApp(createIdeasRouter({ database, authenticate, getUser: getTestUser })));

  try {
    const response = await fetch(`${server.url}/`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "offline-create-123" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 409);
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

test("branch creation replays the stored response for a matching idempotency key", async () => {
  const body = { title: "A branch idea" };
  const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  let insertCalled = false;
  const storedResponse = { id: 456, title: body.title, parentIdeaId: 123 };
  const database = fakeSelectDatabase([[{
    userId: 42,
    scope: "POST:/ideas/123/branches",
    key: "offline-branch-123",
    requestHash,
    statusCode: 201,
    response: storedResponse,
  }]], { onInsert: () => { insertCalled = true; } });
  const server = await start(makeApp(createIdeasRouter({ database, authenticate, getUser: getTestUser })));

  try {
    const response = await fetch(`${server.url}/123/branches`, {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "offline-branch-123" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), storedResponse);
    assert.equal(insertCalled, false);
  } finally {
    await server.close();
  }
});

// [STREAM-AUTH] Stream tickets: issued only to friends, usable once, bound to one conversation.
const friendRows = () => [[{ id: 42, clerkUserId: testClerkId, isPublic: true }], [], [{ id: 1 }]];

test("a stream ticket is issued to a friend and opens that conversation's stream once", async () => {
  const issuer = await start(makeApp(createSocialRouter({ database: fakeSelectDatabase(friendRows()), authenticate })));
  let ticket = "";
  const streams: Response[] = [];
  try {
    const issued = await fetch(`${issuer.url}/messages/13/stream-ticket`, { method: "POST" });
    assert.equal(issued.status, 200);
    const body = (await issued.json()) as { ticket: string; expiresInSeconds: number };
    assert.equal(body.expiresInSeconds, 30);
    ticket = body.ticket;
  } finally {
    await issuer.close();
  }

  const reader = await start(makeApp(createSocialRouter({ database: fakeSelectDatabase(friendRows()), authenticate })));
  try {
    const opened = await fetch(`${reader.url}/messages/13/stream?ticket=${ticket}`);
    assert.equal(opened.status, 200);
    streams.push(opened);
    const replay = await fetch(`${reader.url}/messages/13/stream?ticket=${ticket}`);
    assert.equal(replay.status, 401, "a ticket must not open a second stream");
    assert.equal((await replay.json() as { code: string }).code, "STREAM_TICKET_INVALID");
  } finally {
    await Promise.all(streams.map((response) => response.body?.cancel()));
    await reader.close();
  }
});

test("a stream ticket cannot be used for a different conversation", async () => {
  const issuer = await start(makeApp(createSocialRouter({ database: fakeSelectDatabase(friendRows()), authenticate })));
  try {
    const issued = await fetch(`${issuer.url}/messages/13/stream-ticket`, { method: "POST" });
    const { ticket } = (await issued.json()) as { ticket: string };
    const wrong = await fetch(`${issuer.url}/messages/14/stream?ticket=${ticket}`);
    assert.equal(wrong.status, 401);
  } finally {
    await issuer.close();
  }
});

test("stream tickets are refused for people who are not friends or who are blocked", async () => {
  const notFriend = await start(makeApp(createSocialRouter({
    database: fakeSelectDatabase([[{ id: 42, clerkUserId: testClerkId }], [], []]),
    authenticate,
  })));
  const blocked = await start(makeApp(createSocialRouter({
    database: fakeSelectDatabase([[{ id: 42, clerkUserId: testClerkId }], [{ id: 9 }]]),
    authenticate,
  })));
  try {
    assert.equal((await fetch(`${notFriend.url}/messages/13/stream-ticket`, { method: "POST" })).status, 403);
    assert.equal((await fetch(`${blocked.url}/messages/13/stream-ticket`, { method: "POST" })).status, 403);
  } finally {
    await notFriend.close();
    await blocked.close();
  }
});

test("a message stream rejects an unknown ticket without touching the database", async () => {
  let queried = false;
  const database = fakeSelectDatabase([], { onWhere: () => { queried = true; } });
  const server = await start(makeApp(createSocialRouter({ database, authenticate })));
  try {
    const response = await fetch(`${server.url}/messages/13/stream?ticket=forged`);
    assert.equal(response.status, 401);
    assert.equal(queried, false);
  } finally {
    await server.close();
  }
});
