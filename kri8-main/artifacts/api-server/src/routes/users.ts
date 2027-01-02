import { Router } from "express";
import { getAuth } from "@clerk/express";
import { db, usersTable, pushTokensTable } from "@workspace/db";
import { eq, or, ilike, ne, and, sql } from "drizzle-orm";
import { z } from "zod";
import { isDevMode } from "../middlewares/devAuthMiddleware";
import { validateBody } from "../middlewares/validate";
import { searchLimiter } from "../middlewares/rateLimit";
import { getDeletionState } from "../lib/deletedAccounts";

const router = Router();
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;
const profileUpdateSchema = z.object({
  name: z.string().max(120).nullable().optional(),
  username: z.string().trim().toLowerCase().regex(USERNAME_PATTERN).optional(),
  themePreference: z.string().min(1).max(32).optional(),
  bio: z.string().max(500).nullable().optional(),
  avatarUrl: z.string().max(2048).nullable().optional(),
  isPublic: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "At least one field is required");

// Exclude blocked relationships in the search statement itself. A NOT EXISTS
// predicate avoids loading an unbounded block list into application memory or
// generating a potentially huge NOT IN parameter list.
export function notBlockedFromUserCondition(userId: number) {
  return sql`NOT EXISTS (
    SELECT 1 FROM user_blocks b
    WHERE (b.blocker_id = ${userId} AND b.blocked_id = ${usersTable.id})
       OR (b.blocker_id = ${usersTable.id} AND b.blocked_id = ${userId})
  )`;
}

const MAX_PUSH_TOKENS_PER_USER = 10;

/** Bound device-token fan-out so one account cannot grow unbounded push work. */
export function pushTokenCapacityQuery(userId: number) {
  return sql`SELECT id FROM push_tokens WHERE user_id = ${userId} LIMIT ${MAX_PUSH_TOKENS_PER_USER}`;
}

export const usernameAvailabilityQuerySchema = z.object({
  username: z.string().trim().min(1).max(30),
}).strict();

/** Reject repeated/object-shaped search parameters instead of coercing them to "[object Object]". */
export function parseUserSearchTerm(value: unknown): string | null {
  if (value === undefined) return "";
  if (typeof value !== "string") return null;
  const query = value.trim();
  return query.length <= 60 ? query : null;
}

/** Treat SQL LIKE metacharacters as literal user input. */
export function userSearchPattern(query: string): string {
  const escaped = query.replace(/[\\%_]/g, "\\$&");
  return "%" + escaped + "%";
}

function normalizeUsername(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function usernameValidationError(username: string): string | null {
  if (!username) return "Username is required";
  if (username.length < 3) return "Username must be at least 3 characters";
  if (username.length > 30) return "Username must be 30 characters or fewer";
  if (!USERNAME_PATTERN.test(username)) {
    return "Username can only contain letters, numbers, and underscores";
  }
  return null;
}

function safeGetAuth(req: any): { userId: string | null; sessionClaims: Record<string, unknown> } {
  if (isDevMode) return { userId: null, sessionClaims: {} };
  try {
    // Use the ESM import directly. A dynamic CommonJS require here depends on
    // the build-time global require shim and can silently disable auth if absent.
    const auth = getAuth(req);
    return { userId: auth?.userId ?? null, sessionClaims: (auth?.sessionClaims ?? {}) as Record<string, unknown> };
  } catch {
    // Requests outside Clerk middleware (for example isolated route tests) are unauthenticated.
    return { userId: null, sessionClaims: {} };
  }
}

export const requireAuth = (req: any, res: any, next: any) => {
  const { userId } = safeGetAuth(req);
  const devUserId: string | undefined = req.__devUserId;
  const effective = userId || devUserId || null;
  if (!effective) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  // Some routes create the user on first use, which would undo a deletion.
  const deletion = getDeletionState(effective);
  if (deletion) {
    res.status(401).json(deletion === "deleted"
      ? { error: "This account has been deleted", code: "ACCOUNT_DELETED" }
      : { error: "This account is being deleted", code: "ACCOUNT_DELETION_IN_PROGRESS" });
    return;
  }
  req.clerkUserId = effective;
  next();
};

async function getOrCreateUser(
  clerkUserId: string,
  email: string,
  name?: string,
  database: typeof db = db,
) {
  const existing = await database
    .select()
    .from(usersTable)
    .where(eq(usersTable.clerkUserId, clerkUserId))
    .limit(1);

  if (existing.length > 0) {
    // Most routes create users without profile claims, so whichever request
    // arrives first may store a blank email. Fill it in once it is known.
    if (existing[0].email || !email) return existing[0];
    const [updated] = await database
      .update(usersTable)
      .set({ email, name: existing[0].name ?? (name || null) })
      .where(and(eq(usersTable.id, existing[0].id), eq(usersTable.email, "")))
      .returning();
    return updated ?? { ...existing[0], email };
  }

  const [newUser] = await database
    .insert(usersTable)
    .values({ clerkUserId, email: email || "", name: name || null })
    .onConflictDoNothing({ target: usersTable.clerkUserId })
    .returning();

  if (newUser) return newUser;

  // Another request may have created this Clerk user between the initial
  // lookup and insert. Re-read the winner instead of failing sign-in.
  const [concurrentUser] = await database
    .select()
    .from(usersTable)
    .where(eq(usersTable.clerkUserId, clerkUserId))
    .limit(1);
  if (!concurrentUser) throw new Error("User creation conflicted but no user was found");
  return concurrentUser;
}

export { getOrCreateUser };

// GET /api/users/me
router.get("/me", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId: string = req.clerkUserId;
    const { sessionClaims } = safeGetAuth(req);
    const email = (sessionClaims?.email as string) || "";
    const name = (sessionClaims?.name as string) || undefined;

    const user = await getOrCreateUser(clerkUserId, email, name);

    res.json({
      id: user.id,
      clerkUserId: user.clerkUserId,
      email: user.email,
      name: user.name,
      username: user.username,
      bio: user.bio,
      avatarUrl: user.avatarUrl,
      isPublic: user.isPublic,
      themePreference: user.themePreference,
      createdAt: user.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get user");
    res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /api/users/me
router.patch("/me", requireAuth, validateBody(profileUpdateSchema), async (req: any, res): Promise<void> => {
  try {
    const clerkUserId: string = req.clerkUserId;
    const existing = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.clerkUserId, clerkUserId))
      .limit(1);

    if (!existing.length) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const { name, username, themePreference, bio, avatarUrl, isPublic } = req.body;
    const updates: Partial<typeof usersTable.$inferInsert> = {};
    if (name !== undefined) updates.name = name;
    if (username !== undefined) {
      const normalizedUsername = normalizeUsername(username);
      const validationError = usernameValidationError(normalizedUsername);
      if (validationError) {
        res.status(400).json({ error: validationError, code: "INVALID_USERNAME" });
        return;
      }

      const duplicate = await db
        .select({ id: usersTable.id })
        .from(usersTable)
        .where(
          and(
            sql`lower(${usersTable.username}) = ${normalizedUsername}`,
            ne(usersTable.id, existing[0].id),
          ),
        )
        .limit(1);
      if (duplicate.length > 0) {
        res.status(409).json({ error: "That username is already taken", code: "USERNAME_TAKEN" });
        return;
      }
      updates.username = normalizedUsername;
    }
    if (bio !== undefined) updates.bio = bio;
    if (avatarUrl !== undefined) updates.avatarUrl = avatarUrl;
    if (isPublic !== undefined) updates.isPublic = isPublic;
    if (themePreference !== undefined) updates.themePreference = themePreference;

    const [updated] = await db
      .update(usersTable)
      .set(updates)
      .where(eq(usersTable.clerkUserId, clerkUserId))
      .returning();

    res.json({
      id: updated.id,
      clerkUserId: updated.clerkUserId,
      email: updated.email,
      name: updated.name,
      username: updated.username,
      bio: updated.bio,
      avatarUrl: updated.avatarUrl,
      isPublic: updated.isPublic,
      themePreference: updated.themePreference,
      createdAt: updated.createdAt.toISOString(),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to update user");
    if (err && typeof err === "object" && "code" in err && err.code === "23505") {
      res.status(409).json({ error: "That username is already taken", code: "USERNAME_TAKEN" });
      return;
    }
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/users/username-availability?username=
router.get("/username-availability", requireAuth, async (req: any, res): Promise<void> => {
  try {
    const parsedQuery = usernameAvailabilityQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: "Invalid username query" });
      return;
    }
    const username = normalizeUsername(parsedQuery.data.username);
    const validationError = usernameValidationError(username);
    if (validationError) {
      res.json({ available: false, username, reason: validationError });
      return;
    }

    const clerkUserId: string = req.clerkUserId;
    const meRows = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.clerkUserId, clerkUserId))
      .limit(1);

    const matches = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(
        and(
          sql`lower(${usersTable.username}) = ${username}`,
          meRows[0] ? ne(usersTable.id, meRows[0].id) : undefined,
        ),
      )
      .limit(1);

    res.json({
      available: matches.length === 0,
      username,
      ...(matches.length > 0 ? { reason: "That username is already taken" } : {}),
    });
  } catch (err) {
    req.log.error({ err }, "Failed to check username availability");
    res.status(500).json({ error: "Could not check username availability" });
  }
});

// POST /api/users/me/push-token
const pushTokenSchema = z.object({
  token: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/).max(256),
  platform: z.enum(["ios", "android", "web"]),
}).strict();

router.post("/me/push-token", requireAuth, validateBody(pushTokenSchema), async (req: any, res): Promise<void> => {
  try {
    const { sessionClaims } = safeGetAuth(req);
    const user = await getOrCreateUser(
      req.clerkUserId,
      (sessionClaims?.email as string) || "",
      (sessionClaims?.name as string) || undefined,
    );
    const { token, platform } = req.body as { token: string; platform: string };
    const registered = await db.transaction(async (tx) => {
      // Serialize registrations for this account so concurrent devices cannot
      // bypass the per-account cap.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`push-token-registration:${user.id}`}))`);
      const existing = await tx.select({ id: pushTokensTable.id }).from(pushTokensTable).where(and(
        eq(pushTokensTable.userId, user.id),
        eq(pushTokensTable.token, token),
      )).limit(1);
      if (!existing.length) {
        const current = await tx.execute(pushTokenCapacityQuery(user.id));
        if (current.rows.length >= MAX_PUSH_TOKENS_PER_USER) return false;
      }
      await tx.insert(pushTokensTable).values({
        userId: user.id,
        token,
        platform,
        updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: pushTokensTable.token,
        set: { userId: user.id, platform, updatedAt: new Date() },
      });
      return true;
    });
    if (!registered) {
      res.status(409).json({
        error: `A maximum of ${MAX_PUSH_TOKENS_PER_USER} devices can be registered per account`,
        code: "PUSH_TOKEN_LIMIT_REACHED",
      });
      return;
    }
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to register push token");
    res.status(500).json({ error: "Could not register push token" });
  }
});

export const unregisterPushTokenSchema = z.preprocess(
  (value) => value ?? {},
  z.object({ token: pushTokenSchema.shape.token.optional() }).strict(),
);

router.delete("/me/push-token", requireAuth, validateBody(unregisterPushTokenSchema), async (req: any, res): Promise<void> => {
  try {
    const rows = await db.select({ id: usersTable.id }).from(usersTable)
      .where(eq(usersTable.clerkUserId, req.clerkUserId)).limit(1);
    if (!rows[0]) { res.status(204).send(); return; }
    const token = (req.body as { token?: string }).token ?? null;
    if (token) {
      await db.delete(pushTokensTable).where(and(
        eq(pushTokensTable.userId, rows[0].id),
        eq(pushTokensTable.token, token),
      ));
    }
    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to unregister push token");
    res.status(500).json({ error: "Could not unregister push token" });
  }
});

// GET /api/users/search?q=
router.get("/search", requireAuth, searchLimiter, async (req: any, res): Promise<void> => {
  try {
    const q = parseUserSearchTerm(req.query.q);
    if (q === null) {
      res.status(400).json({ error: "Search query must be a single string of 60 characters or fewer" });
      return;
    }
    if (q.length < 2) {
      res.json([]);
      return;
    }

    const clerkUserId: string = req.clerkUserId;
    const me = await getOrCreateUser(clerkUserId, "");
    const myId = me.id;
    const users = await db
      .select()
      .from(usersTable)
      .where(
        and(
          or(
            ilike(usersTable.name, userSearchPattern(q)),
            ilike(usersTable.username, userSearchPattern(q)),
          ),
          eq(usersTable.isPublic, true),
          myId !== undefined ? ne(usersTable.id, myId) : undefined,
          notBlockedFromUserCondition(myId),
        ),
      )
      .limit(20);

    res.json(
      users.map((u) => ({
        id: u.id,
        name: u.name,
        username: u.username,
        bio: u.bio,
        avatarUrl: u.avatarUrl,
      })),
    );
  } catch (err) {
    req.log.error({ err }, "Failed to search users");
    res.status(500).json({ error: "Internal error" });
  }
});

export default router;
