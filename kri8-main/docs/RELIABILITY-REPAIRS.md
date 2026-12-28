# Reliability repair rollout

This branch contains source changes only. It does not deploy the API, alter the live database, or merge into `main`.

## Required database schema update

The API and mobile code now expect these schema changes:

- `ideas.is_profile_visible` (boolean, default false). Public profile galleries now include only ideas explicitly opted in by their owner.
- `ideas.parent_idea_id` now has a self-referential foreign key with `ON DELETE CASCADE`, plus a `(user_id, parent_idea_id, id)` index for owner-scoped direct-child pagination. This prevents orphaned branches when a parent is deleted.
- Usernames now have a case-insensitive unique index so concurrent or differently-cased registrations cannot claim the same handle.
- `push_tokens` table (user, Expo token, platform, timestamps).
- `push_receipts` table (Expo receipt ID, original recipient user, associated device token, creation timestamp) for delivery reconciliation. Receipt cleanup deletes a device token only if it is still registered to the same account that received the notification.
- `idempotency_keys` table (user, operation scope, request key, response snapshot and timestamp) to make queued idea and branch creation safe to replay.
- Composite calendar indexes on `(user_id, created_date, id)`, `(user_id, used_date, id)` and `(user_id, custom_date, id)` to support date-window filtering and stable ID pagination.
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

**Migration safety gate — do not apply schema changes to production yet.**

The repository currently has schema declarations but no checked-in, baseline-aware migration history for the existing database. The schema indexes and constraints described here are not live until a reviewed migration is generated and rehearsed. Do not use `pnpm --filter @workspace/db push` or `push-force` against production; schema push is not a reviewed, reversible production migration.

Before any migration:
1. Provision an isolated staging database from a recent backup or a scrubbed production snapshot.
2. Introspect/baseline the current database schema so the first migration does not attempt to recreate existing tables.
3. Generate and review explicit SQL migration files for the intended differences only.
4. Run the prechecks below, apply the migration to staging, verify constraints and indexes, and rehearse rollback/restore.
5. Capture `EXPLAIN (ANALYZE, BUFFERS)` for branch pages, calendar month pages, conversations, friend/block lists and public profile galleries using representative high-volume data.
6. Only after staging sign-off, schedule a production backup, migration window and post-deploy integrity checks.

No production migration has been run. Before applying the foreign key, check for existing orphaned branches:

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

Also detect pre-existing parent cycles before rollout. Branch reads now fetch only direct children and no longer run an unbounded recursive subtree query; recursive deletion still uses a cycle guard. Existing cycles should still be reviewed and corrected:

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

Do not proceed to production until the baseline-aware migration and staging rehearsal above are complete.

## Deployment configuration

- Set `ALLOWED_ORIGIN` to a comma-separated list of exact production frontend origins, including scheme (for example `https://kri8.space`). Wildcard Vercel/Replit origins are no longer accepted in production.
- Localhost remains allowed only when `NODE_ENV=development`.
- Set web build variable `VITE_API_BASE_URL` to the API origin (for example the Render API URL). Web pagination and Messages SSE use this configured origin; do not assume the web frontend and API share a host.
- Push delivery uses Expo's public push service. Receipt reconciliation requires `PUSH_RECEIPT_SECRET` and a scheduled POST to `/api/internal/push-receipts/process` as described below.

## Bounded list and branch/calendar behavior

- `GET /api/ideas/:id` returns the idea without recursively loading its branch subtree; `branches` remains an empty array for response compatibility.
- `GET /api/ideas/:id/branches` returns owner-scoped direct children with a 50-row default, 100-row maximum and stable ID cursor. Web and mobile clients load more pages and navigate into a branch to load that branch's children. Nesting depth is not capped.
- `GET /api/ideas/calendar` returns 200 rows by default, 500 maximum, with a stable ID cursor. The web calendar exposes a load-more control and labels its summary as loaded data, not a total.
- Conversation, friend/block, idea and message list APIs are cursor/limit bounded; both web and mobile screens expose continuation controls for the supported lists.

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

GitHub Actions now runs the reliability workflow on pushes to the working branch and pull requests to `main`. Full verification passed on commit `69fce66876272b41e9c6560b23527d346ce45108` (workflow run 52249236595): workspace/API/mobile typechecks, API regression tests, API/web builds, Android/iOS/mobile-web exports, Gitleaks history scans and dependency audit. Physical-device checks are still required for offline queue switching, biometric cold launch, Expo push receipt, and public-profile privacy.


The reliability workflow scans reachable repository history with Gitleaks and gates the full dependency tree on high-severity advisories. The latest full audit has no high/critical/moderate findings and no production advisories; one low-severity `esbuild` advisory remains. It affects the esbuild package's own Windows `--servedir` development server, not the Vite or `tsx` workflows Kri8 uses. We keep the compatible 0.27.3 toolchain rather than force 0.28.1 across Vite/Drizzle dependencies; reassess when their upstream ranges support the patched version.


## Bounded internal maintenance (2026-12-28)

The protected Expo receipt reconciliation endpoint now applies bounded maintenance on every invocation:

- Expired push receipts are deleted in deterministic oldest-first batches capped at 1,000 rows.
- Expired idempotency keys are deleted in deterministic oldest-first batches capped at 1,000 rows.
- Pending receipt polling is limited to receipts within the 30-day retention window and a maximum of 1,000 rows per invocation.
- Invalid Expo device tokens are deleted with one batched SQL statement, matched on both token and original user ID so a token re-registered to another account is not removed.
- Regression tests assert the SQL batch limits, deterministic ordering, and owner/token matching.

The cleanup result counts use Drizzle's returned `.rows.length`, not an array `.length` on the result wrapper. The exact branch head `de88c972a71a8ca47507677d22e844eeb782ab3f` passed the complete reliability workflow in [run 52338461919](https://github.com/simysola22/kri8-mobile/actions/runs/52338461919). This does not prove the scheduled job is configured or that Expo receipt processing has been exercised against real push traffic; those remain staging/device verification gates.

## Additional production hardening (2026-12-28)

- User and idea search reject malformed user-search query shapes and escape SQL LIKE metacharacters so percent signs, underscores and backslashes are treated literally.
- Unblocking takes the same per-user-pair advisory transaction lock as block and friend-request creation, preventing stale unblock requests from racing a new block.
- The message SSE endpoint caps active streams at five per account; disconnect cleanup releases capacity. The test opens the cap, verifies a sixth request is rejected with 429, disconnects the streams and confirms a new stream can open.
- Push-token registration is capped at 10 tokens per account and serialized with an advisory transaction lock to prevent concurrent registration from bypassing the cap.
- Friend relationship pagination filters rejected rows in SQL before applying the cursor, preventing rejected history from consuming visible friend pages.
- Added `idx_messages_conversation_id` on `(sender_id, receiver_id, id)` for bounded message-history ID cursors. The staging migration postflight now verifies both expressions in the canonical unordered friendship unique index.
- PostgreSQL pool connection acquisition now times out after five seconds; API startup attaches an idle-client pool error handler. SIGTERM/SIGINT gracefully drain HTTP requests, close remaining connections after 15 seconds and close the PostgreSQL pool.
- The Clerk frontend API proxy now runs after CORS and through the shared global rate limiter while remaining ahead of JSON body parsing.

Exact branch head `3c02dbe97a19cbdbadfa9eaf6d9975bd8617877b` passed [reliability workflow run 52342523409](https://github.com/simysola22/kri8-mobile/actions/runs/52342523409). This remains branch-level verification only: the Neon staging migration has not been executed, the scheduled receipt job is not configured, and production/device/load/recovery checks remain open.

## Migration data-preservation and load-test preparation (2026-12-28)

The disposable PostgreSQL baseline fixture now includes only synthetic records: two users, three ideas (including a parent/child branch), one accepted friendship and one message. The rehearsal verifies those records survive the additive migration and that the new profile visibility column defaults to false. Negative preflight coverage now independently tests case-insensitive duplicate usernames, self-friendships, unsupported friendship statuses and duplicate unordered friendship pairs; every rejected migration must roll back without leaving the new table or column.

Added a read-only k6 core API load profile and `docs/LOAD-TEST-RUNBOOK.md`. The script requires a unique synthetic Clerk session token per VU, an explicit staging confirmation and an HTTPS API origin; it shares token data between VUs and starts with a conservative staged ramp. CI syntax-checks the harness. It has not been executed because staging test accounts/tokens and an approved load window are not yet available.

Exact branch head `4e2e732ec88244f2d6c52f412be57924a22f2fd3` passed [workflow run 52343947793](https://github.com/simysola22/kri8-mobile/actions/runs/52343947793), including positive data preservation, four negative migration/rollback cases, the k6 syntax check, all API regression tests and all production exports. The real Neon migration remains unapplied.

## Final load-harness CI verification (2026-12-28)

The k6 harness now rejects repeated session token values across VUs, preventing accidental reuse of one account from distorting per-account rate-limit measurements. CI syntax-checks the script; the full reliability workflow passed on exact branch head `7e147e34ff747551a5e00ce8a0199f938cbb7726` in [run 52344698745](https://github.com/simysola22/kri8-mobile/actions/runs/52344698745). The k6 load test itself has not been run because synthetic staging accounts/tokens and an approved load window are not yet available.