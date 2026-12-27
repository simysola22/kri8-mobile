import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { db, pushReceiptsTable, pushTokensTable, idempotencyKeysTable } from "@workspace/db";
import { and, asc, eq, inArray, lt } from "drizzle-orm";

const router = Router();
const RECEIPT_DELAY_MS = 15 * 60 * 1000;
const RECEIPT_BATCH_SIZE = 1000;

export function extractInternalSecret(authorization: string | undefined, cronSecret: string | undefined): string | undefined {
  const bearer = authorization?.replace(/^Bearer\\s+/i, "");
  return bearer ?? cronSecret;
}

function secretMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

// POST /api/internal/push-receipts/process
// Invoke from a private scheduled job every 15–30 minutes.
router.post("/push-receipts/process", async (req, res): Promise<void> => {
  const expectedSecret = process.env.PUSH_RECEIPT_SECRET;
  if (!expectedSecret) {
    res.status(503).json({ error: "Push receipt processing is not configured" });
    return;
  }

  const bearer = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  const suppliedSecret = bearer ?? req.header("x-cron-secret");
  if (!secretMatches(suppliedSecret, expectedSecret)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const staleCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const expired = await db.delete(pushReceiptsTable)
      .where(lt(pushReceiptsTable.createdAt, staleCutoff))
      .returning({ id: pushReceiptsTable.id });
    const idempotencyCutoff = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000);
    const expiredIdempotencyKeys = await db.delete(idempotencyKeysTable)
      .where(lt(idempotencyKeysTable.createdAt, idempotencyCutoff))
      .returning({ id: idempotencyKeysTable.id });

    const cutoff = new Date(Date.now() - RECEIPT_DELAY_MS);
    const pending = await db.select({
      receiptId: pushReceiptsTable.receiptId,
      token: pushReceiptsTable.token,
      userId: pushReceiptsTable.userId,
    }).from(pushReceiptsTable)
      .where(lt(pushReceiptsTable.createdAt, cutoff))
      .orderBy(asc(pushReceiptsTable.createdAt))
      .limit(RECEIPT_BATCH_SIZE);

    if (!pending.length) {
      res.json({
        processed: 0,
        invalidTokensRemoved: 0,
        expiredReceiptsRemoved: expired.length,
        expiredIdempotencyKeysRemoved: expiredIdempotencyKeys.length,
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
      // since this receipt was created. Delete only the original owner/token pair.
      for (const row of invalidTokens) {
        const removed = await db.delete(pushTokensTable).where(and(
          eq(pushTokensTable.token, row.token),
          eq(pushTokensTable.userId, row.userId),
        )).returning({ id: pushTokensTable.id });
        invalidTokensRemoved += removed.length;
      }
    }
    if (completedIds.length) {
      await db.delete(pushReceiptsTable).where(inArray(pushReceiptsTable.receiptId, completedIds));
    }

    res.json({
      processed: completedIds.length,
      invalidTokensRemoved,
      expiredReceiptsRemoved: expired.length,
      expiredIdempotencyKeysRemoved: expiredIdempotencyKeys.length,
      waiting,
    });
  } catch (error) {
    req.log.error({ err: error }, "Failed to process Expo push receipts");
    res.status(500).json({ error: "Could not process push receipts" });
  }
});

export default router;
