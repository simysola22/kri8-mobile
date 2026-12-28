# Reliability repair rollout

This branch contains source changes only. It does not deploy the API, alter the live database, or merge into `main`.

## Required database schema update

The API and mobile code now expect these schema changes:

- `ideas.is_profile_visible` (boolean, default false). Public profile galleries now include only ideas explicitly opted in by their owner.
- `ideas.parent_idea_id` now has a self-referential foreign key with `ON DELETE CASCADE`, plus a `(user_id, parent_idea_id)` index. This prevents orphaned branches when a parent is deleted.
- Usernames now have a case-insensitive unique index so concurrent or differently-cased registrations cannot claim the same handle.
- `push_tokens` table (user, Expo token, platform, timestamps).
- `push_receipts` table (Expo receipt ID, original recipient user, associated device token, creation timestamp) for delivery reconciliation. Receipt cleanup deletes a device token only if it is still registered to the same account that received the notification.
- `idempotency_keys` table (user, operation scope, request key, response snapshot and timestamp) to make queued idea and branch creation safe to replay.
- `user_blocks` table (blocker, blocked user, timestamp); blocking ends the friendship and prevents friend requests and messages. The authenticated `POST /api/users/me/push-token` endpoint stores device tokens; new messages trigger best-effort Expo push delivery.

Before deploying the API, review and apply the Drizzle schema changes from `kri8-main` using the repository's normal database-change procedure. The current DB package exposes:

Check for duplicate friendship rows in either direction before creating the canonical pair index:

```sql
SELECT LEAST(requester_id, addressee_id) AS user_a,
       GREATEST(requester_id, addressee_id) AS user_b,
       array_agg(id) AS friendship_ids,
       count(*) AS row_count
FROM friendships
GROUP BY LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id)
HAVING count(*) > 1;
```

Also inspect self-friend rows and invalid status values before applying the new checks:

```sql
SELECT id FROM friendships WHERE requester_id = addressee_id;
SELECT id, status FROM friendships WHERE status NOT IN ('pending', 'accepted', 'rejected');
```

Resolve duplicates and invalid rows deliberately before migration.

Check for legacy self-block records before adding the block-table check:

```sql
SELECT id FROM user_blocks WHERE blocker_id = blocked_id;
```


Check for existing case-insensitive username collisions before creating the unique index:

```sql
SELECT lower(username) AS normalized_username, array_agg(id), array_agg(username)
FROM users
WHERE username IS NOT NULL
GROUP BY lower(username)
HAVING count(*) > 1;
```

Resolve any collisions with the affected account owners before migration; do not silently rename user handles.

```sh
pnpm --filter @workspace/db push
```

Run this against a staging database first. Before applying the foreign key, check for existing orphaned branches:

```sql
SELECT child.id, child.parent_idea_id
FROM ideas AS child
LEFT JOIN ideas AS parent ON parent.id = child.parent_idea_id
WHERE child.parent_idea_id IS NOT NULL AND parent.id IS NULL;
```

Resolve any returned rows deliberately; do not delete user content automatically. Also inspect cross-owner parent links, because the self-reference alone does not enforce matching ownership:

```sql
SELECT child.id, child.user_id, child.parent_idea_id, parent.user_id AS parent_user_id
FROM ideas AS child
JOIN ideas AS parent ON parent.id = child.parent_idea_id
WHERE child.user_id <> parent.user_id;
```

Also detect pre-existing parent cycles before rollout. The runtime recursive query now has a cycle guard, but existing cycles should still be reviewed and corrected:

```sql
WITH RECURSIVE branch_walk(start_id, parent_id, path, has_cycle) AS (
  SELECT id, parent_idea_id, ARRAY[id], false
  FROM ideas
  WHERE parent_idea_id IS NOT NULL
  UNION ALL
  SELECT walk.start_id,
         parent.parent_idea_id,
         walk.path || parent.id,
         parent.id = ANY(walk.path)
  FROM branch_walk AS walk
  JOIN ideas AS parent ON parent.id = walk.parent_id
  WHERE NOT walk.has_cycle
)
SELECT DISTINCT start_id, path
FROM branch_walk
WHERE has_cycle;
```

Resolve any returned cycles deliberately before applying the migration.

Confirm the generated changes, then apply to production during a controlled deploy. Do not use `push-force`.

## Deployment configuration

- Set `ALLOWED_ORIGIN` to a comma-separated list of exact production frontend origins, including scheme (for example `https://kri8.space`). Wildcard Vercel/Replit origins are no longer accepted in production.
- Localhost remains allowed only when `NODE_ENV=development`.
- Push delivery uses Expo's public push service. Receipt reconciliation requires `PUSH_RECEIPT_SECRET` and a scheduled POST to `/api/internal/push-receipts/process` as described below.

## Scaling constraint

The current Express rate-limit store and live message-stream registry are process-local. Keep the API at a single instance until a shared Redis-compatible rate-limit store and cross-instance message fan-out are configured. Account-based keys reduce shared-IP interference but do not make the default in-memory store distributed.

## Additional reliability safeguards

- Offline sync now stops on transport failures without burning retry attempts for every queued mutation, applies exponential retry delays to transient failures, pauses permanent 4xx failures while retaining their payloads, and replays idea/branch creation with the original idempotency key so a lost response cannot create duplicates. The home-screen sync indicator links to a recovery screen where users can inspect the request method/path/time and last HTTP failure, manually retry paused operations, or explicitly discard a saved retry after a warning. Discarding removes only the local retry record; a request already processed by the server may still have taken effect.
- Message event streams are scoped to the exact conversation partner. Blocking or unfriending either participant closes the active stream for that pair.
- Friend requests, acceptance, unfriend, block and message creation serialize on a canonical user-pair advisory lock. Database constraints also prevent duplicate directional friendships, self-friendships and invalid friendship statuses.
- First-login user creation handles concurrent requests without turning a uniqueness race into a failed sign-in.
- Private idea, current-user, username-availability and user-search query keys are namespaced by Clerk account ID; the root query cache is also cleared on account changes.
- API responses now include baseline browser security headers; bearer tokens in query strings are accepted only for the legacy GET message-stream endpoint.
- Expo push sends are batched, message actions include the sender ID and category, and `DeviceNotRegistered` tickets remove stale device tokens. Successful tickets are persisted for receipt reconciliation by the protected `/api/internal/push-receipts/process` endpoint.
- Trend dashboard provider requests now use the account-aware search limiter.
- Metro is pinned as a coherent 0.83.8 patch set. That upstream release replaces `image-size` with Metro's own bounded image parsers; the 0.83.3 Expo-pinned set crashed in CI when the dependency was force-upgraded independently.
- Vite is pinned to patched 7.3.8 because Kri8's development server binds to `0.0.0.0`; the earlier 7.3.6 version had critical/high development-server advisories.
- `cross-spawn` 7.1.2 is retained for Expo's `@expo/spawn-async` CommonJS default-export contract; resolving 8.x independently broke Hermes bundling.
- Offline queue state, retry state, and sync indicators are scoped to the active Clerk account. In-flight queue/message-history requests verify their account generation before writing state, and account-specific recovery views clear before paint.
- Public profile galleries include only individually opted-in ideas, including branches; unshared ideas and private account fields remain excluded.
- Unknown `/api/*` paths return JSON 404 responses rather than falling through to the SPA HTML.

## Push receipt scheduler configuration

- Set a high-entropy `PUSH_RECEIPT_SECRET` environment variable on the API service.
- Configure a private scheduled job to POST to `/api/internal/push-receipts/process` every 15–30 minutes with `Authorization: Bearer <PUSH_RECEIPT_SECRET>`.
- The endpoint waits 15 minutes before querying Expo receipts, removes tokens reported as `DeviceNotRegistered`, retains receipts that Expo has not made available yet, and expires receipt records older than 30 days and idempotency records older than one year.
- Do not put the secret in client-side app configuration or commit it to the repository.

## Data compatibility

- Existing ideas default to `is_profile_visible = false`. Owners must explicitly enable sharing per idea from the idea detail screen. A public account profile alone no longer publishes all ideas.
- Drafts and offline mutations are now stored in per-Clerk-user namespaces. The legacy unscoped queue/draft keys are intentionally not replayed or reassigned to an account because their owner cannot be proven. They remain in local storage for manual recovery if needed.
- Offline mutations survive sign-out in their original account namespace and are only drained when that account is active.

## Verification

GitHub Actions on this repair branch is manual-dispatch only to avoid repeated notifications while the work is reviewed. A separate one-time validation branch is used to exercise the frozen dependency graph and full checks. Physical-device checks are still required for offline queue switching, biometric cold launch, Expo push receipt, and public-profile privacy.


The reliability workflow scans reachable repository history with Gitleaks and gates the full dependency tree on high-severity advisories. The latest full audit has no high/critical/moderate findings and no production advisories; one low-severity `esbuild` advisory remains. It affects the esbuild package's own Windows `--servedir` development server, not the Vite or `tsx` workflows Kri8 uses. We keep the compatible 0.27.3 toolchain rather than force 0.28.1 across Vite/Drizzle dependencies; reassess when their upstream ranges support the patched version.
