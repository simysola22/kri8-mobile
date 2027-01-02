import { Router, type RequestHandler } from "express";
import { clerkClient } from "@clerk/express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { setDeletionState } from "../lib/deletedAccounts";
import { isDevMode } from "../middlewares/devAuthMiddleware";
import { validateBody } from "../middlewares/validate";
import { closeUserStreams } from "./social";
import { requireAuth } from "./users";

// Typed by the user, so a stray or replayed request cannot delete an account.
const deleteAccountSchema = z.object({ confirmation: z.literal("DELETE") }).strict();

async function deleteClerkUser(clerkUserId: string): Promise<void> {
  if (isDevMode) return;
  await clerkClient.users.deleteUser(clerkUserId);
}

interface AccountRouterDependencies {
  database?: typeof db;
  authenticate?: RequestHandler;
  deleteIdentity?: (clerkUserId: string) => Promise<void>;
  closeStreams?: (userId: number) => void;
}

export function createAccountRouter(dependencies: AccountRouterDependencies = {}) {
  const router = Router();
  const database = dependencies.database ?? db;
  const authenticate = dependencies.authenticate ?? requireAuth;
  const deleteIdentity = dependencies.deleteIdentity ?? deleteClerkUser;
  const closeStreams = dependencies.closeStreams ?? closeUserStreams;

  // Everything a user owns references users(id) with ON DELETE CASCADE.
  const deleteUserData = (clerkUserId: string) =>
    database.delete(usersTable).where(eq(usersTable.clerkUserId, clerkUserId)).returning({ id: usersTable.id });

  // DELETE /api/users/me — permanently delete the account and its content.
  router.delete("/me", authenticate, validateBody(deleteAccountSchema), async (req: any, res): Promise<void> => {
    const clerkUserId: string = req.clerkUserId;
    // requireAuth refuses this account from here on, including a second attempt.
    setDeletionState(clerkUserId, "deleting");

    // Content goes first: if a later step fails the user can still sign in and
    // retry. Removing the sign-in first could strand their data instead.
    try {
      const [removed] = await deleteUserData(clerkUserId);
      if (removed) closeStreams(removed.id);
    } catch (err) {
      setDeletionState(clerkUserId, null);
      req.log.error({ err }, "Failed to delete account data");
      res.status(500).json({ error: "Could not delete your account. Please try again.", code: "ACCOUNT_DELETION_FAILED" });
      return;
    }

    try {
      await deleteIdentity(clerkUserId);
    } catch (err) {
      // Already gone, for example when an earlier attempt lost its response.
      if ((err as { status?: unknown } | null)?.status !== 404) {
        setDeletionState(clerkUserId, null);
        req.log.error({ err }, "Account data was deleted but the sign-in was not");
        res.status(502).json({
          error: "Your content was deleted, but your sign-in was not. Please try again to finish.",
          code: "ACCOUNT_DELETION_INCOMPLETE",
        });
        return;
      }
    }

    // The shared development user has no sign-in to remove, so it may return.
    setDeletionState(clerkUserId, isDevMode ? null : "deleted");

    // A request that was already past sign-in checks may have recreated the row.
    try {
      await deleteUserData(clerkUserId);
    } catch (err) {
      req.log.error({ err }, "Final account cleanup failed");
    }
    res.status(204).send();
  });

  return router;
}

export default createAccountRouter();
