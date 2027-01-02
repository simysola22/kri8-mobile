import { Router, type RequestHandler } from "express";
import { db, usersTable, friendshipsTable, messagesTable, pushTokensTable, pushReceiptsTable, blocksTable } from "@workspace/db";
import { eq, or, and, lt, gt, desc, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import { validateBody } from "../middlewares/validate";
import { sseLimiter } from "../middlewares/rateLimit";
import { requireAuth } from "./users";
import { getDeletionState } from "../lib/deletedAccounts";
import { consumeStreamTicket, issueStreamTicket } from "../lib/streamTickets";

async function getDbUser(clerkUserId: string, database: typeof db = db) {
  const rows = await database.select().from(usersTable).where(eq(usersTable.clerkUserId, clerkUserId)).limit(1);
  return rows[0] ?? null;
}

async function isBlockedBetween(userA: number, userB: number, database: Pick<typeof db, "select"> = db): Promise<boolean> {
  const rows = await database.select({ id: blocksTable.id }).from(blocksTable).where(or(
    and(eq(blocksTable.blockerId, userA), eq(blocksTable.blockedId, userB)),
    and(eq(blocksTable.blockerId, userB), eq(blocksTable.blockedId, userA)),
  )).limit(1);
  return rows.length > 0;
}

function toPublic(u: typeof usersTable.$inferSelect) {
  return { id: u.id, name: u.name, username: u.username, bio: u.bio, avatarUrl: u.avatarUrl };
}

function toFriendRequest(row: typeof friendshipsTable.$inferSelect, requester: any, addressee: any) {
  return {
    id: row.id,
    requester: toPublic(requester),
    addressee: toPublic(addressee),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(2000),
}).strict();

const respondSchema = z.object({
  status: z.enum(["accepted", "rejected"]),
}).strict();

function pairLockKey(userA: number, userB: number): string {
  const first = Math.min(userA, userB);
  const second = Math.max(userA, userB);
  return `kri8-social:${first}:${second}`;
}

function parsePositiveId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

// Keep token cleanup tied to the account that received the failed ticket.
// Expo responses can arrive after a device token has been reassigned.
// Build the conversation list from accepted friendships, fetching only the latest
// message per partner. The previous DISTINCT ON query ranked the user's entire
// message history before discarding all but one row per conversation.
export interface ConversationCursor {
  createdAt: string;
  id: number;
}

export function parseConversationCursor(value: unknown): ConversationCursor | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~([1-9]\d*)$/.exec(value);
  if (!match) return null;
  const timestamp = new Date(match[1]);
  const id = Number(match[2]);
  if (
    Number.isNaN(timestamp.getTime()) ||
    timestamp.toISOString() !== match[1] ||
    !Number.isSafeInteger(id)
  ) return null;
  return { createdAt: match[1], id };
}

export function conversationListQuery(userId: number, limit = 51, cursor?: ConversationCursor) {
  // messages.created_at is a PostgreSQL timestamp without time zone.
  const cursorTimestamp = cursor?.createdAt.replace("T", " ").replace("Z", "");
  const cursorClause = cursor
    ? sql`WHERE (latest.created_at, latest.id) < (${cursorTimestamp}::timestamp, ${cursor.id})`
    : sql``;
  return sql`SELECT
    friendship.partner_id,
    latest.id,
    latest.sender_id,
    latest.receiver_id,
    latest.content,
    latest.is_read,
    latest.created_at,
    COALESCE(unread.unread_count, 0)::text AS unread_count
  FROM (
    SELECT
      CASE WHEN requester_id = ${userId} THEN addressee_id ELSE requester_id END AS partner_id
    FROM friendships
    WHERE status = 'accepted'
      AND (requester_id = ${userId} OR addressee_id = ${userId})
  ) friendship
  CROSS JOIN LATERAL (
    SELECT id, sender_id, receiver_id, content, is_read, created_at
    FROM messages
    WHERE (sender_id = ${userId} AND receiver_id = friendship.partner_id)
       OR (sender_id = friendship.partner_id AND receiver_id = ${userId})
    ORDER BY created_at DESC, id DESC
    LIMIT 1
  ) latest
  LEFT JOIN LATERAL (
    SELECT COUNT(*) AS unread_count
    FROM messages
    WHERE sender_id = friendship.partner_id
      AND receiver_id = ${userId}
      AND is_read = false
  ) unread ON TRUE
  ${cursorClause}
  ORDER BY latest.created_at DESC, latest.id DESC
  LIMIT ${limit}`;
}

export function invalidPushTokenCleanupCondition(userId: number, tokens: string[]) {
  return and(
    eq(pushTokensTable.userId, userId),
    inArray(pushTokensTable.token, tokens),
  )!;
}

interface SocialRouterDependencies {
  database?: typeof db;
  authenticate?: RequestHandler;
}

// TODO(production-scale): this registry is process-local. Blocking/unfriending can
// close streams only on this API instance. Add shared pub/sub or enforce a single
// API instance before horizontal scaling; cover cross-instance delivery in tests.
// SSE: in-memory registry of active client connections keyed by userId
type SseClient = { res: any; partnerId: number };
const MAX_ACTIVE_SSE_PER_USER = 5;
const sseClients = new Map<number, Set<SseClient>>();

/** End every live message stream to or about a user whose account is gone. */
export function closeUserStreams(userId: number): void {
  for (const [ownerId, clients] of sseClients) {
    for (const client of clients) {
      if (ownerId !== userId && client.partnerId !== userId) continue;
      try { client.res.end(); } catch { /* connection already closed */ }
    }
  }
}

export function createSocialRouter(dependencies: SocialRouterDependencies = {}) {
const router = Router();
const database = dependencies.database ?? db;
const authenticate = dependencies.authenticate ?? requireAuth;

// [STREAM-AUTH] Message streams accept either a normal Authorization header or a
// single-use ticket from POST .../stream-ticket. Tickets exist because EventSource
// cannot send headers; the login token never goes in the URL.
const streamAuth: RequestHandler = (req: any, res, next) => {
  const ticket = req.query.ticket;
  if (ticket === undefined) {
    authenticate(req, res, next);
    return;
  }
  const partnerId = parsePositiveId(req.params.userId);
  const clerkUserId = typeof ticket === "string" && ticket.length <= 100 && partnerId !== null
    ? consumeStreamTicket(ticket, partnerId)
    : null;
  if (!clerkUserId) {
    res.status(401).json({ error: "Invalid or expired stream ticket", code: "STREAM_TICKET_INVALID" });
    return;
  }
  if (getDeletionState(clerkUserId)) {
    res.status(401).json({ error: "Account unavailable", code: "ACCOUNT_UNAVAILABLE" });
    return;
  }
  req.clerkUserId = clerkUserId;
  next();
};

// GET /api/social/friends
router.get("/friends", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const limit = req.query.limit === undefined ? 50 : parsePositiveId(req.query.limit);
    const cursor = req.query.cursor === undefined ? undefined : parsePositiveId(req.query.cursor);
    if (
      limit === null || limit > 100 ||
      (req.query.cursor !== undefined && cursor === null) ||
      Array.isArray(req.query.limit) || Array.isArray(req.query.cursor)
    ) {
      res.status(400).json({ error: "Invalid pagination parameters" });
      return;
    }

    // Bound relationship reads before hydrating user profiles. The cursor is
    // the stable friendship primary key, so new requests do not shift pages.
    const conditions = [
      or(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, me.id)),
      inArray(friendshipsTable.status, ["accepted", "pending"]),
    ];
    if (cursor !== undefined && cursor !== null) conditions.push(lt(friendshipsTable.id, cursor));
    const pageRows = await database
      .select()
      .from(friendshipsTable)
      .where(and(...conditions))
      .orderBy(desc(friendshipsTable.id))
      .limit(limit + 1);
    const hasMore = pageRows.length > limit;
    const rows = pageRows.slice(0, limit);
    const nextCursor = hasMore ? rows[rows.length - 1]?.id ?? null : null;

    const userIds = new Set<number>();
    for (const r of rows) { userIds.add(r.requesterId); userIds.add(r.addresseeId); }
    userIds.delete(me.id);

    const usersMap = new Map<number, typeof usersTable.$inferSelect>();
    if (userIds.size > 0) {
      const ids = [...userIds];
      const users = await database.select().from(usersTable).where(inArray(usersTable.id, ids)).limit(ids.length);
      for (const u of users) usersMap.set(u.id, u);
    }
    usersMap.set(me.id, me);

    const friends: ReturnType<typeof toPublic>[] = [];
    const pendingReceived: ReturnType<typeof toFriendRequest>[] = [];
    const pendingSent: ReturnType<typeof toFriendRequest>[] = [];

    for (const row of rows) {
      const requester = usersMap.get(row.requesterId);
      const addressee = usersMap.get(row.addresseeId);
      if (!requester || !addressee) continue;

      if (row.status === "accepted") {
        const partner = row.requesterId === me.id ? addressee : requester;
        friends.push(toPublic(partner));
      } else if (row.status === "pending") {
        const fr = toFriendRequest(row, requester, addressee);
        if (row.addresseeId === me.id) pendingReceived.push(fr);
        else pendingSent.push(fr);
      }
    }

    res.json({ friends, pendingReceived, pendingSent, nextCursor });
  } catch (err) {
    req.log.error({ err }, "Failed to list friends");
    res.status(500).json({ error: "Internal error" });
  }
});

// POST /api/social/friends/:userId
router.post("/friends/:userId", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const addresseeId = parsePositiveId(req.params.userId);
    if (addresseeId === null || addresseeId === me.id) { res.status(400).json({ error: "Invalid user" }); return; }

    const addresseeRows = await database.select().from(usersTable).where(eq(usersTable.id, addresseeId)).limit(1);
    if (!addresseeRows[0] || !addresseeRows[0].isPublic) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Serialize friend-request creation against block and other relationship changes.
    const result = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, addresseeId)}))`);
      if (await isBlockedBetween(me.id, addresseeId, tx)) return { kind: "blocked" as const };

      const existing = await tx.select().from(friendshipsTable).where(or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, addresseeId)),
        and(eq(friendshipsTable.requesterId, addresseeId), eq(friendshipsTable.addresseeId, me.id)),
      )).limit(1);

      if (existing[0]) {
        const prior = existing[0];
        if (prior.status !== "rejected") return { kind: "exists" as const };

        // Reuse the rejected row so the request direction is normalized.
        const [row] = await tx.update(friendshipsTable)
          .set({
            requesterId: me.id,
            addresseeId,
            status: "pending",
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(friendshipsTable.id, prior.id))
          .returning();
        if (!row) return { kind: "exists" as const };
        return { kind: "created" as const, row };
      }

      const [row] = await tx.insert(friendshipsTable).values({
        requesterId: me.id,
        addresseeId,
        status: "pending",
      }).returning();
      return { kind: "created" as const, row };
    });

    if (result.kind === "blocked") {
      res.status(404).json({ error: "User not found" });
      return;
    }
    if (result.kind === "exists") {
      res.status(409).json({ error: "Request already exists" });
      return;
    }
    res.status(201).json(toFriendRequest(result.row, me, addresseeRows[0]));
  } catch (err) {
    req.log.error({ err }, "Failed to send friend request");
    res.status(500).json({ error: "Internal error" });
  }
});

// DELETE /api/social/friends/:userId — end an accepted friendship.
router.delete("/friends/:userId", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const partnerId = parsePositiveId(req.params.userId);
    if (partnerId === null || partnerId === me.id) {
      res.status(400).json({ error: "Invalid user" });
      return;
    }

    const deleted = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, partnerId)}))`);
      return tx.delete(friendshipsTable).where(and(
        eq(friendshipsTable.status, "accepted"),
        or(
          and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, partnerId)),
          and(eq(friendshipsTable.requesterId, partnerId), eq(friendshipsTable.addresseeId, me.id)),
        ),
      )).returning({ id: friendshipsTable.id });
    });

    if (!deleted.length) {
      res.status(404).json({ error: "Friendship not found" });
      return;
    }

    closeSsePair(me.id, partnerId);
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to remove friend");
    res.status(500).json({ error: "Internal error" });
  }
});

// POST /api/social/blocks/:userId — block a user and end any existing relationship.
router.post("/blocks/:userId", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }
    const blockedId = parsePositiveId(req.params.userId);
    if (blockedId === null || blockedId === me.id) { res.status(400).json({ error: "Invalid user" }); return; }
    const target = await database.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, blockedId)).limit(1);
    if (!target[0]) { res.status(404).json({ error: "User not found" }); return; }
    await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, blockedId)}))`);
      await tx.insert(blocksTable).values({ blockerId: me.id, blockedId }).onConflictDoNothing();
      await tx.delete(friendshipsTable).where(or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, blockedId)),
        and(eq(friendshipsTable.requesterId, blockedId), eq(friendshipsTable.addresseeId, me.id)),
      ));
    });
    // Immediately terminate existing streams for this pair. The registry
    // tracks the partner so unrelated conversations remain connected.
    closeSsePair(me.id, blockedId);
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to block user");
    res.status(500).json({ error: "Internal error" });
  }
});

// GET /api/social/blocks — list accounts blocked by the current user.
router.get("/blocks", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }
    const limit = req.query.limit === undefined ? 50 : parsePositiveId(req.query.limit);
    const cursor = req.query.cursor === undefined ? undefined : parsePositiveId(req.query.cursor);
    if (
      limit === null || limit > 100 ||
      (req.query.cursor !== undefined && cursor === null) ||
      Array.isArray(req.query.limit) || Array.isArray(req.query.cursor)
    ) {
      res.status(400).json({ error: "Invalid pagination parameters" });
      return;
    }

    const conditions = [eq(blocksTable.blockerId, me.id)];
    if (cursor !== undefined && cursor !== null) conditions.push(lt(blocksTable.id, cursor));
    const pageRows = await database.select({ id: blocksTable.id, blockedId: blocksTable.blockedId })
      .from(blocksTable)
      .where(and(...conditions))
      .orderBy(desc(blocksTable.id))
      .limit(limit + 1);
    const hasMore = pageRows.length > limit;
    const rows = pageRows.slice(0, limit);
    const ids = rows.map((row) => row.blockedId);
    const users = ids.length > 0
      ? await database.select().from(usersTable).where(inArray(usersTable.id, ids)).limit(ids.length)
      : [];
    const nextCursor = hasMore ? rows[rows.length - 1]?.id ?? null : null;
    res.setHeader("X-Next-Cursor", nextCursor === null ? "" : String(nextCursor));
    res.json(users.map(toPublic));
  } catch (err) {
    req.log.error({ err }, "Failed to list blocked users");
    res.status(500).json({ error: "Internal error" });
  }
});

// DELETE /api/social/blocks/:userId — unblock a user.
router.delete("/blocks/:userId", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }
    const blockedId = parsePositiveId(req.params.userId);
    if (blockedId === null || blockedId === me.id) { res.status(400).json({ error: "Invalid user" }); return; }
    // Serialize unblocking against block and friend-request creation so a
    // concurrent block cannot be accidentally removed by a stale unblock.
    await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, blockedId)}))`);
      await tx.delete(blocksTable).where(and(
        eq(blocksTable.blockerId, me.id),
        eq(blocksTable.blockedId, blockedId),
      ));
    });
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to unblock user");
    res.status(500).json({ error: "Internal error" });
  }
});
// PATCH /api/social/friends/:requestId/respond
router.patch("/friends/:requestId/respond", authenticate, validateBody(respondSchema), async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const requestId = parsePositiveId(req.params.requestId);
    if (requestId === null) { res.status(400).json({ error: "Invalid requestId" }); return; }
    const { status } = req.body as { status: "accepted" | "rejected" };

    const rows = await database.select().from(friendshipsTable).where(
      and(eq(friendshipsTable.id, requestId), eq(friendshipsTable.addresseeId, me.id), eq(friendshipsTable.status, "pending"))
    ).limit(1);

    if (!rows[0]) { res.status(404).json({ error: "Request not found" }); return; }

    const requesterId = rows[0].requesterId;
    const result = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, requesterId)}))`);
      if (await isBlockedBetween(me.id, requesterId, tx)) return null;
      const [updated] = await tx.update(friendshipsTable)
        .set({ status, updatedAt: new Date() })
        .where(and(
          eq(friendshipsTable.id, requestId),
          eq(friendshipsTable.addresseeId, me.id),
          eq(friendshipsTable.status, "pending"),
        ))
        .returning();
      return updated ?? null;
    });
    if (!result) { res.status(404).json({ error: "Request not found" }); return; }

    const requesterRows = await database.select().from(usersTable).where(eq(usersTable.id, result.requesterId)).limit(1);
    res.json(toFriendRequest(result, requesterRows[0]!, me));
  } catch (err) {
    req.log.error({ err }, "Failed to respond to friend request");
    res.status(500).json({ error: "Internal error" });
  }
});

// GET /api/social/messages/:userId — paginated, cursor-based
router.get("/messages/:userId", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const partnerId = parsePositiveId(req.params.userId);
    if (partnerId === null || partnerId === me.id) {
      res.status(400).json({ error: "Invalid userId" });
      return;
    }

    const limit = req.query.limit === undefined ? 50 : parsePositiveId(req.query.limit);
    const before = req.query.before === undefined ? undefined : parsePositiveId(req.query.before);
    if (
      limit === null || limit > 100 ||
      (req.query.before !== undefined && before === null) ||
      Array.isArray(req.query.limit) || Array.isArray(req.query.before)
    ) {
      res.status(400).json({ error: "Invalid pagination parameters" });
      return;
    }

    // Serialize reads against block/unfriend so a conversation cannot be
    // opened after a relationship has been revoked.
    const result = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, partnerId)}))`);
      if (await isBlockedBetween(me.id, partnerId, tx)) return { kind: "blocked" as const };

      const friendship = await tx
        .select({ id: friendshipsTable.id })
        .from(friendshipsTable)
        .where(and(
          eq(friendshipsTable.status, "accepted"),
          or(
            and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, partnerId)),
            and(eq(friendshipsTable.requesterId, partnerId), eq(friendshipsTable.addresseeId, me.id)),
          ),
        ))
        .limit(1);
      if (!friendship[0]) return { kind: "not_friends" as const };

      const conditions: any[] = [
        or(
          and(eq(messagesTable.senderId, me.id), eq(messagesTable.receiverId, partnerId)),
          and(eq(messagesTable.senderId, partnerId), eq(messagesTable.receiverId, me.id)),
        ),
      ];
      if (before !== undefined && before !== null) conditions.push(lt(messagesTable.id, before));

      const messages = await tx
        .select()
        .from(messagesTable)
        .where(and(...conditions))
        .orderBy(desc(messagesTable.id))
        .limit(limit);

      await tx.update(messagesTable)
        .set({ isRead: true })
        .where(and(
          eq(messagesTable.senderId, partnerId),
          eq(messagesTable.receiverId, me.id),
          eq(messagesTable.isRead, false),
        ));
      return { kind: "ok" as const, messages };
    });

    if (result.kind === "blocked") {
      res.status(403).json({ error: "This conversation is unavailable" });
      return;
    }
    if (result.kind === "not_friends") {
      res.status(403).json({ error: "You can only access messages with friends" });
      return;
    }
    res.json(result.messages.reverse().map((m) => ({
      id: m.id,
      senderId: m.senderId,
      receiverId: m.receiverId,
      content: m.content,
      isRead: m.isRead,
      createdAt: m.createdAt.toISOString(),
    })));
  } catch (err) {
    req.log.error({ err }, "Failed to get messages");
    res.status(500).json({ error: "Internal error" });
  }
});

// POST /api/social/messages/:userId
router.post("/messages/:userId", authenticate, validateBody(sendMessageSchema), async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const receiverId = parsePositiveId(req.params.userId);
    if (receiverId === null || receiverId === me.id) { res.status(400).json({ error: "Invalid userId" }); return; }
    const { content } = req.body as { content: string };

    // Serialize message creation against block/unfriend operations for this pair.
    const result = await database.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, receiverId)}))`);
      if (await isBlockedBetween(me.id, receiverId, tx)) return { kind: "blocked" as const };

      const friendship = await tx
        .select({ id: friendshipsTable.id })
        .from(friendshipsTable)
        .where(and(
          eq(friendshipsTable.status, "accepted"),
          or(
            and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, receiverId)),
            and(eq(friendshipsTable.requesterId, receiverId), eq(friendshipsTable.addresseeId, me.id)),
          ),
        ))
        .limit(1);
      if (!friendship[0]) return { kind: "not_friends" as const };

      const [created] = await tx.insert(messagesTable).values({
        senderId: me.id,
        receiverId,
        content: content.trim(),
        isRead: false,
      }).returning();
      return { kind: "sent" as const, message: created };
    });

    if (result.kind === "blocked") {
      res.status(403).json({ error: "This user is unavailable" });
      return;
    }
    if (result.kind === "not_friends") {
      res.status(403).json({ error: "You can only message friends" });
      return;
    }
    const msg = result.message;
    // Notify any SSE listeners for this receiver
    notifySseClients(receiverId, me.id, {
      id: msg.id,
      senderId: msg.senderId,
      receiverId: msg.receiverId,
      content: msg.content,
      isRead: msg.isRead,
      createdAt: msg.createdAt.toISOString(),
    });

    // Push is best-effort and intentionally does not delay the message response.
    void sendExpoPush(receiverId, me.id, me.name || "New message", content.trim(), msg.id, database);

    res.status(201).json({
      id: msg.id,
      senderId: msg.senderId,
      receiverId: msg.receiverId,
      content: msg.content,
      isRead: msg.isRead,
      createdAt: msg.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to send message");
    res.status(500).json({ error: "Internal error" });
  }
});

// Best-effort Expo push delivery. Messaging must still succeed if Expo is unavailable.
async function sendExpoPush(userId: number, senderId: number, senderName: string, message: string, messageId: number, database: typeof db) {
  try {
    const devices = await database.select({ token: pushTokensTable.token })
      .from(pushTokensTable)
      .where(eq(pushTokensTable.userId, userId));
    if (!devices.length) return;

    const messages = devices.map(({ token }) => ({
      to: token,
      sound: "default",
      title: senderName || "New message",
      body: message.length > 140 ? message.slice(0, 137) + "…" : message,
      data: { category: "new_message", messageId, senderId, screen: "community" },
      categoryId: "new_message",
      channelId: "messages",
      priority: "high",
    }));

    // Expo accepts batches of at most 100 notifications. Process tickets so
    // permanently invalid device tokens are removed instead of retried forever.
    for (let offset = 0; offset < messages.length; offset += 100) {
      const batch = messages.slice(offset, offset + 100);
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        console.warn("[Push] Expo delivery failed:", response.status);
        continue;
      }

      const payload = await response.json() as {
        data?: Array<{ id?: string; status?: string; details?: { error?: string } }>;
      };
      const invalidTokens: string[] = [];
      const pendingReceipts: Array<{ userId: number; receiptId: string; token: string }> = [];
      batch.forEach((item, index) => {
        const ticket = payload.data?.[index];
        if (ticket?.status === "error" && ticket.details?.error === "DeviceNotRegistered") {
          invalidTokens.push(item.to);
        } else if (ticket?.status === "ok" && ticket.id) {
          pendingReceipts.push({ userId, receiptId: ticket.id, token: item.to });
        } else if (ticket?.status === "error") {
          console.warn("[Push] Expo rejected a notification:", ticket.details?.error ?? "unknown error");
        }
      });

      if (invalidTokens.length) {
        // A token can be reassigned while an Expo request is in flight. Scope
        // cleanup to this recipient so a stale ticket cannot delete another
        // account's newly registered device token.
        await database.delete(pushTokensTable).where(
          invalidPushTokenCleanupCondition(userId, invalidTokens),
        );
      }
      if (pendingReceipts.length) {
        await database.insert(pushReceiptsTable).values(pendingReceipts).onConflictDoNothing({
          target: pushReceiptsTable.receiptId,
        });
      }
    }
  } catch (error) {
    console.warn("[Push] Notification delivery unavailable:", error);
  }
}

function notifySseClients(userId: number, senderId: number, data: object) {
  const clients = sseClients.get(userId);
  if (!clients?.size) return;
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    if (client.partnerId !== senderId) continue;
    try { client.res.write(payload); } catch { /* ignore closed connections */ }
  }
}

function closeSsePair(userA: number, userB: number): void {
  for (const [ownerId, clients] of sseClients) {
    for (const client of clients) {
      if ((ownerId === userA && client.partnerId === userB) ||
          (ownerId === userB && client.partnerId === userA)) {
        try { client.res.end(); } catch { /* connection already closed */ }
      }
    }
  }
}

// [STREAM-AUTH] POST /api/social/messages/:userId/stream-ticket — issue a 30-second,
// single-use ticket for one conversation. Only friends who are not blocked get one.
router.post("/messages/:userId/stream-ticket", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }
    const partnerId = parsePositiveId(req.params.userId);
    if (partnerId === null || partnerId === me.id) {
      res.status(400).json({ error: "Invalid userId" });
      return;
    }
    if (await isBlockedBetween(me.id, partnerId, database)) {
      res.status(403).json({ error: "This conversation is unavailable" });
      return;
    }
    const friendship = await database.select({ id: friendshipsTable.id }).from(friendshipsTable).where(and(
      eq(friendshipsTable.status, "accepted"),
      or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, partnerId)),
        and(eq(friendshipsTable.requesterId, partnerId), eq(friendshipsTable.addresseeId, me.id)),
      ),
    )).limit(1);
    if (!friendship[0]) {
      res.status(403).json({ error: "This conversation is unavailable" });
      return;
    }
    const ticket = issueStreamTicket(req.clerkUserId, partnerId);
    if (!ticket) {
      res.setHeader("Retry-After", "5");
      res.status(429).json({ error: "Too many stream requests, please try again shortly" });
      return;
    }
    res.json({ ticket, expiresInSeconds: 30 });
  } catch (err) {
    req.log.error({ err }, "Failed to issue stream ticket");
    res.status(500).json({ error: "Internal error" });
  }
});

// GET /api/social/messages/:userId/stream — SSE for real-time messages
router.get("/messages/:userId/stream", streamAuth, sseLimiter, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const partnerId = parsePositiveId(req.params.userId);
    if (partnerId === null || partnerId === me.id) {
      res.status(400).json({ error: "Invalid userId" });
      return;
    }
    const client: SseClient = { res, partnerId };
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const cleanup = () => {
      if (heartbeat) clearInterval(heartbeat);
      sseClients.get(me.id)?.delete(client);
      if (sseClients.get(me.id)?.size === 0) sseClients.delete(me.id);
    };

    // Register the stream while holding the same pair lock used by block and
    // unfriend. A block cannot slip between authorization and registration.
    const outcome = await database.transaction(async (tx): Promise<"connected" | "unavailable" | "capacity"> => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${pairLockKey(me.id, partnerId)}))`);
      if (await isBlockedBetween(me.id, partnerId, tx)) return "unavailable";
      const friendship = await tx.select({ id: friendshipsTable.id }).from(friendshipsTable).where(and(
        eq(friendshipsTable.status, "accepted"),
        or(
          and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, partnerId)),
          and(eq(friendshipsTable.requesterId, partnerId), eq(friendshipsTable.addresseeId, me.id)),
        ),
      )).limit(1);
      if (!friendship[0]) return "unavailable";
      if ((sseClients.get(me.id)?.size ?? 0) >= MAX_ACTIVE_SSE_PER_USER) return "capacity";

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      if (!sseClients.has(me.id)) sseClients.set(me.id, new Set());
      sseClients.get(me.id)!.add(client);
      res.on("close", cleanup);
      res.on("error", cleanup);
      res.write(": connected\n\n");
      heartbeat = setInterval(() => {
        try { res.write(": heartbeat\n\n"); } catch { cleanup(); }
      }, 25_000);
      return "connected";
    });

    if (outcome === "capacity") {
      res.setHeader("Retry-After", "60");
      res.status(429).json({ error: "Too many active message streams" });
      return;
    }
    if (outcome !== "connected") {
      if (!res.headersSent) res.status(403).json({ error: "This conversation is unavailable" });
      else res.end();
      return;
    }
  } catch (err) {
    req.log.error({ err }, "Failed to establish SSE");
    if (!res.headersSent) res.status(500).json({ error: "Internal error" });
    else res.end();
  }
});

// GET /api/social/conversations
router.get("/conversations", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const limit = req.query.limit === undefined ? 50 : parsePositiveId(req.query.limit);
    const cursor = req.query.cursor === undefined ? undefined : parseConversationCursor(req.query.cursor);
    if (
      limit === null || limit > 100 ||
      (req.query.cursor !== undefined && cursor === null) ||
      Array.isArray(req.query.limit) || Array.isArray(req.query.cursor)
    ) {
      res.status(400).json({ error: "Invalid pagination parameters" });
      return;
    }

    const rawConvos = await database.execute(conversationListQuery(me.id, limit + 1, cursor ?? undefined));
    const rows = rawConvos.rows as Array<{
      partner_id: number; id: number; sender_id: number; receiver_id: number;
      content: string; is_read: boolean; created_at: Date; unread_count: string;
    }>;
    const hasMore = rows.length > limit;
    const visibleRows = rows.slice(0, limit);
    const lastRow = visibleRows[visibleRows.length - 1];
    const nextCursor = hasMore && lastRow
      ? `${new Date(lastRow.created_at).toISOString()}~${lastRow.id}`
      : null;
    res.setHeader("X-Next-Cursor", nextCursor ?? "");
    const partnerIds = visibleRows.map(r => r.partner_id);
    const partnerUsers = partnerIds.length > 0
      ? await database.select().from(usersTable).where(inArray(usersTable.id, partnerIds))
      : [];

    const userMap = new Map(partnerUsers.map(u => [u.id, u]));

    res.json(visibleRows.map(r => ({
      partner: toPublic(userMap.get(r.partner_id)!),
      lastMessage: {
        id: r.id, senderId: r.sender_id, receiverId: r.receiver_id,
        content: r.content, isRead: r.is_read, createdAt: new Date(r.created_at).toISOString(),
      },
      unreadCount: Number(r.unread_count ?? 0),
    })).filter(c => c.partner));
  } catch (err) {
    req.log.error({ err }, "Failed to list conversations");
    res.status(500).json({ error: "Internal error" });
  }
});

return router;
}

const router = createSocialRouter();
export default router;
