import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { db, pushReceiptsTable, pushTokensTable, idempotencyKeysTable } from "@workspace/db";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";

const router = Router();
const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const RECEIPT_BATCH_SIZE = 1000;

export function extractInternalSecret(authorization: string | undefined, cronSecret: string | undefined): string | undefined {
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  return bearer ?? cronSecret;
}

function secretMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Delete at most one bounded batch of expired receipt rows per scheduler run. */
export function expiredReceiptCleanupQuery(cutoff: Date, limit = RECEIPT_BATCH_SIZE) {
  return sql`WITH expired AS (
    SELECT id
    FROM push_receipts
    WHERE created_at < ${cutoff}
    ORDER BY created_at ASC, id ASC
    LIMIT ${limit}
  )
  DELETE FROM push_receipts AS receipt
  USING expired
  WHERE receipt.id = expired.id
  RETURNING receipt.id`;
}

/** Keep idempotency-key retention cleanup bounded as the table grows. */
export function expiredIdempotencyCleanupQuery(cutoff: Date, limit = RECEIPT_BATCH_SIZE) {
  return sql`WITH expired AS (
    SELECT id
    FROM idempotency_keys
    WHERE created_at < ${cutoff}
    ORDER BY created_at ASC, id ASC
    LIMIT ${limit}
  )
  DELETE FROM idempotency_keys AS idempotency
  USING expired
  WHERE idempotency.id = expired.id
  RETURNING idempotency.id`;
}

/** Remove invalid Expo tokens in one owner-scoped statement, not one query per receipt. */
export function invalidReceiptTokenCleanupQuery(rows: Array<{ token: string; userId: number }>) {
  const values = sql.join(rows.map((row) => sql`(${row.token}, ${row.userId})`), sql`, `);
  return sql`DELETE FROM push_tokens AS token
    USING (VALUES ${values}) AS stale(token_value, user_id)
    WHERE token.token = stale.token_value
      AND token.user_id = stale.user_id
    RETURNING token.id`;
}

// POST /api/internal/push-receipts/process
// Invoke from a private scheduled job every 15–30 minutes.
router.post("/push-receipts/process", async (req, res): Promise<void> => {
  const expectedSecret = process.env.PUSH_RECEIPT_SECRET;
  if (!expectedSecret) {
    res.status(503).json({ error: "Push receipt processing is not configured" });
    return;
  }

  const suppliedSecret = extractInternalSecret(
    req.header("authorization"),
    req.header("x-cron-secret"),
  );
  if (!secretMatches(suppliedSecret, expectedSecret)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const staleCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    // Maintenance is deliberately bounded: a large historical backlog must
    // not turn one scheduled invocation into an unbounded DELETE/RETURNING.
    const expired = await db.execute(expiredReceiptCleanupQuery(staleCutoff));
    const idempotencyCutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    const expiredIdempotencyKeys = await db.execute(expiredIdempotencyCleanupQuery(idempotencyCutoff));

    const cutoff = new Date(Date.now() - RECEIPT_DELAY_MS);
    const pending = await db.select({
      receiptId: pushReceiptsTable.receiptId,
      token: pushReceiptsTable.token,
      userId: pushReceiptsTable.userId,
    }).from(pushReceiptsTable)
      .where(and(gte(pushReceiptsTable.createdAt, staleCutoff), lt(pushReceiptsTable.createdAt, cutoff)))
      .orderBy(asc(pushReceiptsTable.createdAt))
      .limit(RECEIPT_BATCH_SIZE);

    if (!pending.length) {
      res.json({
        processed: 0,
        invalidTokensRemoved: 0,
        expiredReceiptsRemoved: expired.rows.length,
        expiredIdempotencyKeysRemoved: expiredIdempotencyKeys.rows.length,
        waiting: 0,
      });
      return;
    }

    const receiptsById = new Map<string, { status?: string; details?: { error?: string } }>();
    for (let offset = 0; offset < pending.length; offset += RECEIPT_BATCH_SIZE) {
      const batch = pending.slice(offset, offset + RECEIPT_BATCH_SIZE);
      const response = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ids: batch.map((row) => row.receiptId) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        res.status(502).json({ error: "Expo receipt service is temporarily unavailable" });
        return;
      }
      const payload = await response.json() as {
        data?: Record<string, { status?: string; details?: { error?: string } }>;
      };
      for (const [receiptId, receipt] of Object.entries(payload.data ?? {})) {
        receiptsById.set(receiptId, receipt);
      }
    }

    const completedIds: string[] = [];
    const invalidTokens: Array<{ token: string; userId: number }> = [];
    let waiting = 0;
    for (const row of pending) {
      const receipt = receiptsById.get(row.receiptId);
      if (!receipt) {
        waiting++;
        continue;
      }
      if (receipt.status === "ok") {
        completedIds.push(row.receiptId);
      } else if (receipt.status === "error") {
        completedIds.push(row.receiptId);
        if (receipt.details?.error === "DeviceNotRegistered") invalidTokens.push({ token: row.token, userId: row.userId });
      } else {
        waiting++;
      }
    }

    let invalidTokensRemoved = 0;
    if (invalidTokens.length) {
      // A device token may have been re-registered under another account
      // since this receipt was created. Delete only original owner/token pairs.
      // One statement avoids an N+1 database round-trip for a full receipt batch.
      const removed = await db.execute(invalidReceiptTokenCleanupQuery(invalidTokens));
      invalidTokensRemoved = removed.rows.length;
    }
    if (completedIds.length) {
      await db.delete(pushReceiptsTable).where(inArray(pushReceiptsTable.receiptId, completedIds));
    }

    res.json({
      processed: completedIds.length,
      invalidTokensRemoved,
      expiredReceiptsRemoved: expired.rows.length,
      expiredIdempotencyKeysRemoved: expiredIdempotencyKeys.rows.length,
      waiting,
    });
  } catch (error) {
    req.log.error({ err: error }, "Failed to process Expo push receipts");
    res.status(500).json({ error: "Could not process push receipts" });
  }
});

export default router;
