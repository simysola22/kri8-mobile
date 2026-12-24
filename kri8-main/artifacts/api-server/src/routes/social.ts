import { Router, type RequestHandler } from "express";
import { db, usersTable, friendshipsTable, messagesTable, pushTokensTable, blocksTable } from "@workspace/db";
import { eq, or, and, lt, gt, desc, sql, inArray } from "drizzle-orm";
import { z } from "zod";
import { validateBody } from "../middlewares/validate";
import { sseLimiter } from "../middlewares/rateLimit";
import { requireAuth } from "./users";

async function getDbUser(clerkUserId: string, database: typeof db = db) {
  const rows = await database.select().from(usersTable).where(eq(usersTable.clerkUserId, clerkUserId)).limit(1);
  return rows[0] ?? null;
}

async function isBlockedBetween(userA: number, userB: number, database: typeof db = db): Promise<boolean> {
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

function parsePositiveId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

interface SocialRouterDependencies {
  database?: typeof db;
  authenticate?: RequestHandler;
}

export function createSocialRouter(dependencies: SocialRouterDependencies = {}) {
const router = Router();
const database = dependencies.database ?? db;
const authenticate = dependencies.authenticate ?? requireAuth;

// GET /api/social/friends
router.get("/friends", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const rows = await database
      .select()
      .from(friendshipsTable)
      .where(or(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, me.id)));

    const userIds = new Set<number>();
    for (const r of rows) { userIds.add(r.requesterId); userIds.add(r.addresseeId); }
    userIds.delete(me.id);

    const usersMap = new Map<number, typeof usersTable.$inferSelect>();
    if (userIds.size > 0) {
      const ids = [...userIds];
      const users = await database.select().from(usersTable).where(inArray(usersTable.id, ids));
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

    res.json({ friends, pendingReceived, pendingSent });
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
    if (!addresseeRows[0] || !addresseeRows[0].isPublic || await isBlockedBetween(me.id, addresseeId, database)) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const existing = await database.select().from(friendshipsTable).where(
      or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, addresseeId)),
        and(eq(friendshipsTable.requesterId, addresseeId), eq(friendshipsTable.addresseeId, me.id)),
      )
    ).limit(1);

    if (existing[0]) {
      const prior = existing[0];
      if (prior.status !== "rejected") {
        res.status(409).json({ error: "Request already exists" });
        return;
      }

      // A rejected request may be sent again. Reuse the unique pair row and
      // normalize its direction to the new requester to avoid unique conflicts.
      const [row] = await database.update(friendshipsTable)
        .set({
          requesterId: me.id,
          addresseeId,
          status: "pending",
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(friendshipsTable.id, prior.id))
        .returning();

      res.status(201).json(toFriendRequest(row, me, addresseeRows[0]));
      return;
    }

    const [row] = await database.insert(friendshipsTable).values({
      requesterId: me.id,
      addresseeId,
      status: "pending",
    }).returning();

    res.status(201).json(toFriendRequest(row, me, addresseeRows[0]));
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

    const deleted = await database.delete(friendshipsTable).where(and(
      eq(friendshipsTable.status, "accepted"),
      or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, partnerId)),
        and(eq(friendshipsTable.requesterId, partnerId), eq(friendshipsTable.addresseeId, me.id)),
      ),
    )).returning({ id: friendshipsTable.id });

    if (!deleted.length) {
      res.status(404).json({ error: "Friendship not found" });
      return;
    }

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
      await tx.insert(blocksTable).values({ blockerId: me.id, blockedId }).onConflictDoNothing();
      await tx.delete(friendshipsTable).where(or(
        and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, blockedId)),
        and(eq(friendshipsTable.requesterId, blockedId), eq(friendshipsTable.addresseeId, me.id)),
      ));
    });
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
    const blocked = await database.select({ blockedId: blocksTable.blockedId }).from(blocksTable)
      .where(eq(blocksTable.blockerId, me.id));
    const ids = blocked.map((row) => row.blockedId);
    const users = ids.length > 0
      ? await database.select().from(usersTable).where(inArray(usersTable.id, ids))
      : [];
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
    await database.delete(blocksTable).where(and(
      eq(blocksTable.blockerId, me.id),
      eq(blocksTable.blockedId, blockedId),
    ));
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

    const [updated] = await database.update(friendshipsTable)
      .set({ status, updatedAt: new Date() })
      .where(and(
        eq(friendshipsTable.id, requestId),
        eq(friendshipsTable.addresseeId, me.id),
        eq(friendshipsTable.status, "pending"),
      ))
      .returning();
    if (!updated) { res.status(404).json({ error: "Request not found" }); return; }

    const requesterRows = await database.select().from(usersTable).where(eq(usersTable.id, updated.requesterId)).limit(1);
    res.json(toFriendRequest(updated, requesterRows[0]!, me));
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

    if (await isBlockedBetween(me.id, partnerId, database)) {
      res.status(403).json({ error: "This conversation is unavailable" });
      return;
    }

    const friendship = await database
      .select({ id: friendshipsTable.id })
      .from(friendshipsTable)
      .where(
        and(
          eq(friendshipsTable.status, "accepted"),
          or(
            and(
              eq(friendshipsTable.requesterId, me.id),
              eq(friendshipsTable.addresseeId, partnerId),
            ),
            and(
              eq(friendshipsTable.requesterId, partnerId),
              eq(friendshipsTable.addresseeId, me.id),
            ),
          ),
        ),
      )
      .limit(1);

    if (!friendship[0]) {
      res.status(403).json({ error: "You can only access messages with friends" });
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

    const conditions: any[] = [
      or(
        and(eq(messagesTable.senderId, me.id), eq(messagesTable.receiverId, partnerId)),
        and(eq(messagesTable.senderId, partnerId), eq(messagesTable.receiverId, me.id)),
      ),
    ];
    if (before !== undefined && before !== null) conditions.push(lt(messagesTable.id, before));

    const messages = await database
      .select()
      .from(messagesTable)
      .where(and(...conditions))
      .orderBy(desc(messagesTable.id))
      .limit(limit);

    // Mark received messages as read in background
    database.update(messagesTable)
      .set({ isRead: true })
      .where(and(eq(messagesTable.senderId, partnerId), eq(messagesTable.receiverId, me.id), eq(messagesTable.isRead, false)))
      .catch(() => {});

    res.json(messages.reverse().map(m => ({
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

    // A block in either direction prevents contact.
    if (await isBlockedBetween(me.id, receiverId, database)) {
      res.status(403).json({ error: "This user is unavailable" });
      return;
    }

    // Only friends may message each other
    const friendship = await database
      .select({ id: friendshipsTable.id })
      .from(friendshipsTable)
      .where(
        and(
          eq(friendshipsTable.status, "accepted"),
          or(
            and(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, receiverId)),
            and(eq(friendshipsTable.requesterId, receiverId), eq(friendshipsTable.addresseeId, me.id)),
          ),
        ),
      )
      .limit(1);
    if (!friendship[0]) {
      res.status(403).json({ error: "You can only message friends" });
      return;
    }

    const [msg] = await database.insert(messagesTable).values({
      senderId: me.id,
      receiverId,
      content: content.trim(),
      isRead: false,
    }).returning();

    // Notify any SSE listeners for this receiver
    notifySseClients(receiverId, {
      id: msg.id,
      senderId: msg.senderId,
      receiverId: msg.receiverId,
      content: msg.content,
      isRead: msg.isRead,
      createdAt: msg.createdAt.toISOString(),
    });

    // Push is best-effort and intentionally does not delay the message response.
    void sendExpoPush(receiverId, me.name || "New message", content.trim(), msg.id, database);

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
async function sendExpoPush(userId: number, senderName: string, message: string, messageId: number, database: typeof db) {
  try {
    const devices = await database.select({ token: pushTokensTable.token })
      .from(pushTokensTable)
      .where(eq(pushTokensTable.userId, userId));
    if (!devices.length) return;

    const messages = devices.map(({ token }) => ({
      to: token,
      sound: "default",
      title: senderName || "New message",
      body: message.length > 140 ? `${message.slice(0, 137)}…` : message,
      data: { category: "new_message", messageId, screen: "community" },
      channelId: "messages",
      priority: "high",
    }));

    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(messages),
    });
    if (!response.ok) {
      console.warn("[Push] Expo delivery failed:", response.status);
    }
  } catch (error) {
    console.warn("[Push] Notification delivery unavailable:", error);
  }
}

// SSE: in-memory registry of active client connections keyed by userId
const sseClients = new Map<number, Set<any>>();

function notifySseClients(userId: number, data: object) {
  const clients = sseClients.get(userId);
  if (!clients?.size) return;
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try { res.write(payload); } catch { /* ignore closed connections */ }
  }
}

// GET /api/social/messages/:userId/stream — SSE for real-time messages
router.get("/messages/:userId/stream", authenticate, sseLimiter, async (req: any, res): Promise<void> => {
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
      res.status(403).json({ error: "You can only stream messages with friends" });
      return;
    }

    // SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no"); // disable nginx buffering
    res.flushHeaders();

    // Register client
    if (!sseClients.has(me.id)) sseClients.set(me.id, new Set());
    sseClients.get(me.id)!.add(res);

    // Send heartbeat every 25s to keep the connection alive through proxies
    const heartbeat = setInterval(() => {
      try { res.write(": heartbeat\n\n"); } catch { clearInterval(heartbeat); }
    }, 25_000);

    // Cleanup on disconnect
    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.get(me.id)?.delete(res);
      if (sseClients.get(me.id)?.size === 0) sseClients.delete(me.id);
    });
  } catch (err) {
    req.log.error({ err }, "Failed to establish SSE");
    if (!res.headersSent) res.status(500).json({ error: "Internal error" });
  }
});

// GET /api/social/conversations
router.get("/conversations", authenticate, async (req: any, res): Promise<void> => {
  try {
    const me = await getDbUser(req.clerkUserId, database);
    if (!me) { res.status(401).json({ error: "User not found" }); return; }

    const rawConvos = await database.execute(sql`
      SELECT * FROM (
        SELECT DISTINCT ON (partner_id)
          partner_id,
          id, sender_id, receiver_id, content, is_read, created_at,
          unread_count
        FROM (
          SELECT
            CASE WHEN sender_id = ${me.id} THEN receiver_id ELSE sender_id END AS partner_id,
            id, sender_id, receiver_id, content, is_read, created_at,
            COUNT(*) FILTER (WHERE receiver_id = ${me.id} AND is_read = false)
              OVER (PARTITION BY CASE WHEN sender_id = ${me.id} THEN receiver_id ELSE sender_id END)
              AS unread_count
          FROM messages
          WHERE sender_id = ${me.id} OR receiver_id = ${me.id}
        ) sub
        ORDER BY partner_id, created_at DESC
      ) conversations
      ORDER BY created_at DESC
    `);

    const rows = rawConvos.rows as Array<{
      partner_id: number; id: number; sender_id: number; receiver_id: number;
      content: string; is_read: boolean; created_at: Date; unread_count: string;
    }>;

    // Conversations are visible only while the friendship is accepted.
    const accepted = await database.select({
      requesterId: friendshipsTable.requesterId,
      addresseeId: friendshipsTable.addresseeId,
    }).from(friendshipsTable).where(and(
      eq(friendshipsTable.status, "accepted"),
      or(eq(friendshipsTable.requesterId, me.id), eq(friendshipsTable.addresseeId, me.id)),
    ));
    const allowedPartnerIds = new Set(accepted.map((friendship) =>
      friendship.requesterId === me.id ? friendship.addresseeId : friendship.requesterId,
    ));
    const visibleRows = rows.filter((row) => allowedPartnerIds.has(row.partner_id));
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
