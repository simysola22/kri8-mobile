import { Router, type RequestHandler } from "express";
import { createHash } from "node:crypto";

import { db, usersTable, ideasTable, idempotencyKeysTable } from "@workspace/db";
import { eq, and, isNull, sql, desc, ilike, or, lte, lt, ne } from "drizzle-orm";
import { z } from "zod";
import { requireAuth, getOrCreateUser } from "./users";
import { validateBody } from "../middlewares/validate";

function serializeIdea(idea: typeof ideasTable.$inferSelect) {
  return {
    id: idea.id,
    userId: idea.userId,
    title: idea.title,
    insight: idea.insight,
    origin: idea.origin,
    notes: idea.notes,
    videoEditingNotes: idea.videoEditingNotes,
    createdDate: idea.createdDate,
    usedDate: idea.usedDate,
    customDate: idea.customDate,
    isUsed: idea.isUsed,
    parentIdeaId: idea.parentIdeaId,
    branchCount: idea.branchCount,
    isProfileVisible: idea.isProfileVisible,
    createdAt: idea.createdAt.toISOString(),
    updatedAt: idea.updatedAt.toISOString(),
  };
}

// Per-user autoMarkUsed cooldown (in-memory, resets on server restart)
const autoMarkCooldown = new Map<number, number>();
const AUTO_MARK_INTERVAL_MS = 60_000; // run at most once per minute per user

async function autoMarkUsed(userId: number, database: typeof db = db) {
  const last = autoMarkCooldown.get(userId) ?? 0;
  if (Date.now() - last < AUTO_MARK_INTERVAL_MS) return;

  const today = new Date().toISOString().split("T")[0];
  await database
    .update(ideasTable)
    .set({ isUsed: true, usedDate: today, updatedAt: new Date() })
    .where(
      and(
        eq(ideasTable.userId, userId),
        eq(ideasTable.isUsed, false),
        sql`${ideasTable.customDate} IS NOT NULL`,
        lte(ideasTable.customDate, today),
      ),
    );
  // Record the cooldown only after a successful DB write, so transient DB
  // failures do not suppress the next retry for a full minute.
  autoMarkCooldown.set(userId, Date.now());
}

// Date-only values are persisted as YYYY-MM-DD. Regex validation alone
// accepts impossible dates (for example 2026-02-31), which then disappear or
// shift unexpectedly in calendar views.
const dateOnlySchema = z.string().regex(/^(?!0000)\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Date must be a real calendar date");

// Validation schemas
const createIdeaSchema = z.object({
  title: z.string().min(1).max(500),
  insight: z.string().max(2000).optional(),
  origin: z.string().max(500).optional(),
  notes: z.string().max(10000).optional(),
  videoEditingNotes: z.string().max(10000).optional(),
  customDate: dateOnlySchema.optional(),
  isProfileVisible: z.boolean().optional(),
}).strict();

const updateIdeaSchema = z.object({
  title: z.string().min(1).max(500).optional(),
  insight: z.string().max(2000).nullable().optional(),
  origin: z.string().max(500).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
  videoEditingNotes: z.string().max(10000).nullable().optional(),
  customDate: dateOnlySchema.nullable().optional(),
  usedDate: dateOnlySchema.nullable().optional(),
  isUsed: z.boolean().optional(),
  isProfileVisible: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "At least one field is required");

const createBranchSchema = z.object({
  title: z.string().min(1).max(500),
  insight: z.string().max(2000).optional(),
  notes: z.string().max(10000).optional(),
  videoEditingNotes: z.string().max(10000).optional(),
}).strict();

const markUsedSchema = z.object({
  usedDate: dateOnlySchema.optional(),
}).strict();

/** Treat SQL LIKE metacharacters as literal search input. */
export function ideaSearchPattern(query: string): string {
  const escaped = query.replace(/[\\%_]/g, "\\$&");
  return "%" + escaped + "%";
}

function parsePositiveId(value: unknown): number | null {");
  return "%" + escaped + "%";
}

function parsePositiveId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

interface IdeasRouterDependencies {
  database?: typeof db;
  authenticate?: RequestHandler;
  getUser?: typeof getOrCreateUser;
}

export function createIdeasRouter(dependencies: IdeasRouterDependencies = {}) {
const router = Router();
const database = dependencies.database ?? db;
const authenticate = dependencies.authenticate ?? requireAuth;
const getUser = dependencies.getUser ?? getOrCreateUser;

// GET /api/ideas — paginated, DB-level search and filter
router.get("/", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const { search, is_used, parent_id } = req.query;
    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 100 : parsePositiveId(rawLimit);
    const cursor = req.query.cursor === undefined ? undefined : parsePositiveId(req.query.cursor);
    if (
      limit === null || limit > 200 ||
      (req.query.cursor !== undefined && cursor === null) ||
      (is_used !== undefined && is_used !== "true" && is_used !== "false") ||
      (search !== undefined && (typeof search !== "string" || search.length > 200)) ||
      Array.isArray(parent_id) || Array.isArray(rawLimit) || Array.isArray(req.query.cursor)
    ) {
      res.status(400).json({ error: "Invalid query parameters" });
      return;
    }
    if (
      parent_id !== undefined && parent_id !== null &&
      parent_id !== "" && parent_id !== "null" &&
      parsePositiveId(parent_id) === null
    ) {
      res.status(400).json({ error: "Invalid parent_id" });
      return;
    }

    // Only perform the automatic date transition after the request is valid.
    // Invalid client input must not trigger a write as a side effect of a failed read.
    autoMarkUsed(user.id, database).catch((err) => {
      req.log.warn({ err }, "Could not auto-mark scheduled ideas as used");
    });

    const conditions: ReturnType<typeof eq>[] = [eq(ideasTable.userId, user.id) as any];

    if (is_used !== undefined) {
      conditions.push(eq(ideasTable.isUsed, is_used === "true") as any);
    }
    if (parent_id === "null" || parent_id === "") {
      conditions.push(isNull(ideasTable.parentIdeaId) as any);
    } else if (parent_id !== undefined && parent_id !== null) {
      conditions.push(eq(ideasTable.parentIdeaId, parsePositiveId(parent_id)!) as any);
    }

    // Push search down to DB — avoids fetching all rows
    if (search && typeof search === "string" && search.trim()) {
      const pattern = ideaSearchPattern(search.trim());
      conditions.push(
        or(
          ilike(ideasTable.title, pattern),
          ilike(ideasTable.insight, pattern),
          ilike(ideasTable.notes, pattern),
        ) as any,
      );
    }

    // Cursor-based pagination using idea id
    if (cursor) {
      conditions.push(lt(ideasTable.id, cursor) as any);
    }

    const pageRows = await database
      .select()
      .from(ideasTable)
      .where(and(...(conditions as any[])))
      .orderBy(desc(ideasTable.id))
      .limit(limit + 1);
    const hasMore = pageRows.length > limit;
    const ideas = pageRows.slice(0, limit);
    const nextCursor = hasMore ? ideas[ideas.length - 1]?.id ?? null : null;
    res.setHeader("X-Next-Cursor", nextCursor === null ? "" : String(nextCursor));
    res.json(ideas.map(serializeIdea));
  } catch (err) {
    req.log.error({ err }, "Failed to list ideas");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/ideas
router.post("/", authenticate, validateBody(createIdeaSchema), async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const { title, insight, origin, notes, videoEditingNotes, customDate, isProfileVisible } = req.body;
    const rawIdempotencyKey = req.get("Idempotency-Key");
    const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : undefined;
    if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      res.status(400).json({ error: "Invalid Idempotency-Key" });
      return;
    }
    const requestHash = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
    const today = new Date().toISOString().split("T")[0];

    const result = await database.transaction(async (tx) => {
      if (idempotencyKey) {
        const lockKey = `idempotency:ideas:${user.id}:${idempotencyKey}`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
        const existing = await tx.select().from(idempotencyKeysTable).where(and(
          eq(idempotencyKeysTable.userId, user.id),
          eq(idempotencyKeysTable.scope, "POST:/ideas"),
          eq(idempotencyKeysTable.key, idempotencyKey),
        )).limit(1);
        if (existing[0]) {
          if (existing[0].requestHash !== requestHash) return { kind: "mismatch" as const };
          return {
            kind: "replay" as const,
            statusCode: existing[0].statusCode,
            response: existing[0].response,
          };
        }
      }

      const [idea] = await tx.insert(ideasTable).values({
        userId: user.id,
        title,
        insight: insight || null,
        origin: origin || null,
        notes: notes || null,
        videoEditingNotes: videoEditingNotes || null,
        createdDate: today,
        customDate: customDate || null,
        isProfileVisible: isProfileVisible ?? false,
      }).returning();
      const response = serializeIdea(idea);

      if (idempotencyKey) {
        await tx.insert(idempotencyKeysTable).values({
          userId: user.id,
          scope: "POST:/ideas",
          key: idempotencyKey,
          requestHash,
          statusCode: 201,
          response,
        });
      }
      return { kind: "created" as const, statusCode: 201, response };
    });

    if ("kind" in result && result.kind === "mismatch") {
      res.status(409).json({ error: "Idempotency-Key was already used with a different request body" });
      return;
    }
    res.status(result.statusCode).json(result.response);
  } catch (err) {
    req.log.error({ err }, "Failed to create idea");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/ideas/stats — push aggregates to SQL
router.get("/stats", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const today = new Date();
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];

    const statsResult = await database.execute(sql`
      SELECT
        COUNT(*)::int                                              AS total,
        COUNT(*) FILTER (WHERE is_used = true)::int               AS used,
        COUNT(*) FILTER (WHERE is_used = false)::int              AS unused,
        COUNT(*) FILTER (WHERE branch_count > 0)::int             AS with_branches,
        COALESCE(SUM(branch_count), 0)::int                       AS total_branches,
        COUNT(*) FILTER (WHERE created_date >= ${weekAgo})::int   AS created_this_week,
        COUNT(*) FILTER (WHERE created_date >= ${monthAgo})::int  AS created_this_month
      FROM ideas
      WHERE user_id = ${user.id}
    `);

    const row = (statsResult.rows[0] as any) ?? {};
    res.json({
      total: row.total ?? 0,
      used: row.used ?? 0,
      unused: row.unused ?? 0,
      withBranches: row.with_branches ?? 0,
      totalBranches: row.total_branches ?? 0,
      createdThisWeek: row.created_this_week ?? 0,
      createdThisMonth: row.created_this_month ?? 0,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get stats");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/ideas/recent
router.get("/recent", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const limit = req.query.limit === undefined ? 5 : parsePositiveId(req.query.limit);
    if (limit === null || limit > 20) {
      res.status(400).json({ error: "Invalid limit" });
      return;
    }

    const ideas = await database
      .select()
      .from(ideasTable)
      .where(eq(ideasTable.userId, user.id))
      .orderBy(desc(ideasTable.createdAt))
      .limit(limit);

    res.json(ideas.map(serializeIdea));
  } catch (err) {
    req.log.error({ err }, "Failed to get recent ideas");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/ideas/calendar?month=YYYY-MM
router.get("/calendar", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const month = req.query.month;
    if (typeof month !== "string" || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      res.status(400).json({ error: "month must be a valid YYYY-MM string" }); return;
    }

    const rawLimit = req.query.limit;
    const limit = rawLimit === undefined ? 200 : parsePositiveId(rawLimit);
    const cursor = req.query.cursor === undefined ? undefined : parsePositiveId(req.query.cursor);
    if (
      limit === null || limit > 500 ||
      (req.query.cursor !== undefined && cursor === null) ||
      Array.isArray(rawLimit) || Array.isArray(req.query.cursor)
    ) {
      res.status(400).json({ error: "Invalid calendar pagination parameters" });
      return;
    }

    const start = `${month}-01`;
    // Parse the ISO date instead of Date(year, month, day), which silently
    // remaps years 0001–0099 to 1901–1999 in JavaScript.
    const endDate = new Date(`${start}T00:00:00.000Z`);
    endDate.setUTCMonth(endDate.getUTCMonth() + 1);
    endDate.setUTCDate(0);
    const end = endDate.toISOString().slice(0, 10);

    const conditions = [
      eq(ideasTable.userId, user.id),
      sql`(
        (${ideasTable.createdDate} >= ${start} AND ${ideasTable.createdDate} <= ${end})
        OR (${ideasTable.usedDate} >= ${start} AND ${ideasTable.usedDate} <= ${end})
        OR (${ideasTable.customDate} >= ${start} AND ${ideasTable.customDate} <= ${end})
      )`,
      ...(cursor === undefined || cursor === null ? [] : [lt(ideasTable.id, cursor)]),
    ];
    const pageRows = await database
      .select()
      .from(ideasTable)
      .where(and(...conditions))
      .orderBy(desc(ideasTable.id))
      .limit(limit + 1);
    const hasMore = pageRows.length > limit;
    const page = pageRows.slice(0, limit);
    const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;
    res.setHeader("X-Next-Cursor", nextCursor === null ? "" : String(nextCursor));
    res.json(page.map(serializeIdea));
  } catch (err) {
    req.log.error({ err }, "Failed to get calendar ideas");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/ideas/:id
router.get("/:id", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const id = parsePositiveId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

    const ideas = await database
      .select()
      .from(ideasTable)
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .limit(1);

    if (!ideas.length) {
      res.status(404).json({ error: "Idea not found" }); return;
    }

    const idea = ideas[0];
    // Branches are loaded separately, one direct-child page at a time. Returning
    // the full recursive tree here made a single idea read proportional to the
    // entire subtree and could overwhelm clients with deeply nested content.
    res.json({ ...serializeIdea(idea), branches: [] });
  } catch (err) {
    req.log.error({ err }, "Failed to get idea");
    res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /api/ideas/:id
router.patch("/:id", authenticate, validateBody(updateIdeaSchema), async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const id = parsePositiveId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

    const existing = await database
      .select({ id: ideasTable.id })
      .from(ideasTable)
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .limit(1);

    if (!existing.length) {
      res.status(404).json({ error: "Idea not found" }); return;
    }

    const { title, insight, origin, notes, videoEditingNotes, customDate, usedDate, isUsed, isProfileVisible } = req.body;

    const updates: Partial<typeof ideasTable.$inferInsert> & { updatedAt?: Date } = { updatedAt: new Date() };
    if (title !== undefined) updates.title = title;
    if (insight !== undefined) updates.insight = insight ?? null;
    if (origin !== undefined) updates.origin = origin ?? null;
    if (notes !== undefined) updates.notes = notes ?? null;
    if (videoEditingNotes !== undefined) updates.videoEditingNotes = videoEditingNotes ?? null;
    if (customDate !== undefined) updates.customDate = customDate ?? null;
    if (usedDate !== undefined) updates.usedDate = usedDate ?? null;
    if (isUsed !== undefined) updates.isUsed = isUsed;
    if (isProfileVisible !== undefined) updates.isProfileVisible = isProfileVisible;

    const [updated] = await database
      .update(ideasTable)
      .set(updates)
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .returning();

    res.json(serializeIdea(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to update idea");
    res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /api/ideas/:id
router.delete("/:id", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const id = parsePositiveId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

    const existing = await database
      .select({ id: ideasTable.id, parentIdeaId: ideasTable.parentIdeaId })
      .from(ideasTable)
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .limit(1);

    if (!existing.length) {
      res.status(404).json({ error: "Idea not found" }); return;
    }

    // Keep subtree deletion and parent count maintenance atomic.
    await database.transaction(async (tx) => {
      await tx.execute(sql`
        WITH RECURSIVE to_delete AS (
          -- Carry the visited path so legacy/corrupt cycles cannot recurse forever.
          SELECT id, ARRAY[id] AS traversal_path
          FROM ideas
          WHERE id = ${id} AND user_id = ${user.id}
          UNION ALL
          SELECT i.id, td.traversal_path || i.id
          FROM ideas i
          INNER JOIN to_delete td ON i.parent_idea_id = td.id
          WHERE i.user_id = ${user.id}
            AND NOT i.id = ANY(td.traversal_path)
        )
        DELETE FROM ideas
        WHERE user_id = ${user.id}
          AND id IN (SELECT id FROM to_delete)
      `);

      if (existing[0].parentIdeaId) {
        await tx
          .update(ideasTable)
          .set({ branchCount: sql`GREATEST(${ideasTable.branchCount} - 1, 0)`, updatedAt: new Date() })
          .where(and(
            eq(ideasTable.id, existing[0].parentIdeaId),
            eq(ideasTable.userId, user.id),
          ));
      }
    });

    res.status(204).send();
  } catch (err) {
    req.log.error({ err }, "Failed to delete idea");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/ideas/:id/branches — bounded direct-child page; nested children load on their own detail route.
router.get("/:id/branches", authenticate, async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const id = parsePositiveId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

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

    // Verify the parent belongs to this user before reading its children.
    const root = await database
      .select({ id: ideasTable.id })
      .from(ideasTable)
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .limit(1);
    if (!root.length) {
      res.status(404).json({ error: "Idea not found" });
      return;
    }

    const conditions = [
      eq(ideasTable.parentIdeaId, id),
      eq(ideasTable.userId, user.id),
      ne(ideasTable.id, id),
      ...(cursor === undefined || cursor === null ? [] : [lt(ideasTable.id, cursor)]),
    ];
    const pageRows = await database
      .select()
      .from(ideasTable)
      .where(and(...conditions))
      .orderBy(desc(ideasTable.id))
      .limit(limit + 1);
    const hasMore = pageRows.length > limit;
    const page = pageRows.slice(0, limit);
    const nextCursor = hasMore ? page[page.length - 1]?.id ?? null : null;
    res.setHeader("X-Next-Cursor", nextCursor === null ? "" : String(nextCursor));
    res.json(page.map(serializeIdea));
  } catch (err) {
    req.log.error({ err }, "Failed to list idea branches");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/ideas/:id/branches
router.post("/:id/branches", authenticate, validateBody(createBranchSchema), async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const parentId = parsePositiveId(req.params.id);
    if (parentId === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

    const { title, insight, notes, videoEditingNotes } = req.body;
    const rawIdempotencyKey = req.get("Idempotency-Key");
    const idempotencyKey = typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : undefined;
    if (idempotencyKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)) {
      res.status(400).json({ error: "Invalid Idempotency-Key" });
      return;
    }
    const requestHash = createHash("sha256").update(JSON.stringify(req.body)).digest("hex");
    const today = new Date().toISOString().split("T")[0];

    const result = await database.transaction(async (tx) => {
      if (idempotencyKey) {
        const lockKey = `idempotency:branches:${user.id}:${parentId}:${idempotencyKey}`;
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
        const existing = await tx.select().from(idempotencyKeysTable).where(and(
          eq(idempotencyKeysTable.userId, user.id),
          eq(idempotencyKeysTable.scope, `POST:/ideas/${parentId}/branches`),
          eq(idempotencyKeysTable.key, idempotencyKey),
        )).limit(1);
        if (existing[0]) {
          if (existing[0].requestHash !== requestHash) return { kind: "mismatch" as const };
          return {
            kind: "replay" as const,
            statusCode: existing[0].statusCode,
            response: existing[0].response,
          };
        }
      }

      const [parentUpdated] = await tx.update(ideasTable)
        .set({ branchCount: sql`${ideasTable.branchCount} + 1`, updatedAt: new Date() })
        .where(and(eq(ideasTable.id, parentId), eq(ideasTable.userId, user.id)))
        .returning({ id: ideasTable.id });
      if (!parentUpdated) return { kind: "missing" as const };

      const [created] = await tx.insert(ideasTable).values({
        userId: user.id,
        title,
        insight: insight || null,
        notes: notes || null,
        videoEditingNotes: videoEditingNotes || null,
        createdDate: today,
        parentIdeaId: parentId,
      }).returning();
      const response = serializeIdea(created);

      if (idempotencyKey) {
        await tx.insert(idempotencyKeysTable).values({
          userId: user.id,
          scope: `POST:/ideas/${parentId}/branches`,
          key: idempotencyKey,
          requestHash,
          statusCode: 201,
          response,
        });
      }
      return { kind: "created" as const, statusCode: 201, response };
    });

    if (result.kind === "missing") {
      res.status(404).json({ error: "Parent idea not found" });
      return;
    }
    if (result.kind === "mismatch") {
      res.status(409).json({ error: "Idempotency-Key was already used with a different request body" });
      return;
    }
    res.status(result.statusCode).json(result.response);
  } catch (err) {
    req.log.error({ err }, "Failed to create branch");
    res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/ideas/:id/mark-used
router.post("/:id/mark-used", authenticate, validateBody(markUsedSchema), async (req: any, res): Promise<void> => {
  try {
    const clerkUserId = req.clerkUserId as string;
    const user = await getUser(clerkUserId, "");

    const id = parsePositiveId(req.params.id);
    if (id === null) { res.status(400).json({ error: "Invalid idea id" }); return; }

    const { usedDate } = req.body;
    const today = new Date().toISOString().split("T")[0];

    const [updated] = await database
      .update(ideasTable)
      .set({ isUsed: true, usedDate: usedDate || today, updatedAt: new Date() })
      .where(and(eq(ideasTable.id, id), eq(ideasTable.userId, user.id)))
      .returning();

    if (!updated) {
      res.status(404).json({ error: "Idea not found" }); return;
    }

    res.json(serializeIdea(updated));
  } catch (err) {
    req.log.error({ err }, "Failed to mark idea as used");
    res.status(500).json({ error: "Internal server error" });
  }
});

return router;
}

const router = createIdeasRouter();
export default router;
