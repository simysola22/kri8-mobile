# Kri8 production-readiness tracker

Last reviewed: 2026-12-28
Working branch: `codex/kri8-production-finalization`
Baseline: `codex/reliability-repairs`

This document is the source of truth for the remaining production-readiness work. Update the status and evidence whenever an item changes. Do not mark an item complete because code compiles: completion requires the stated verification evidence.

## Operating rule

Prioritize data safety, authentication, core creator workflows, and recoverability before cosmetic cleanup or new features. Keep the video editor and expanded AI workspace out of this release scope. Changes must remain on the working branch until reviewed; do not deploy or run production migrations as part of branch-only work.

## Verified completed work inherited from the reliability-repairs branch

- [x] API production startup fails closed when Clerk keys are missing outside explicit development mode.
- [x] Production CORS uses exact configured origins; development localhost allowance is explicit.
- [x] API security response headers are set.
- [x] Idea ownership checks and recursive branch ownership filtering are covered by regression tests.
- [x] Public profile idea visibility is opt-in at the idea level.
- [x] Friendship, blocking, and message authorization safeguards are implemented.
- [x] Offline mutation retry/idempotency and account-scoped local state protections are implemented.
- [x] Push token registration and Expo receipt reconciliation endpoint are implemented.
- [x] Database schema changes are represented in Drizzle schema.
- [x] Dependency compatibility repairs and secret scanning are included.
- [x] The baseline repair branch passed the recorded CI run on 2026-12-28.

## Open issues, ordered by release risk

### P0 — Data integrity and safe rollout

- [ ] **Database migration has not been applied or proven on staging.**
  - Required: provision/identify staging DB; take a restorable backup/snapshot; run the documented duplicate, invalid friendship, username collision, orphan branch, cross-owner parent and cycle checks; resolve findings without silently deleting or renaming user data; apply normal Drizzle migration; run migration verification and app smoke tests.
  - Do not use `push-force`. Do not run this against production without explicit approval and a verified backup/rollback plan.
- [x] **Recursive idea deletion now has a cycle guard.** The delete CTE tracks visited IDs so a corrupted legacy parent cycle cannot recurse indefinitely. Regression coverage added; the pre-migration cycle audit remains required.
- [ ] **Migration rollback/recovery procedure is not yet demonstrated.**
  - Required: document the exact migration artifact, backup identifier, restore procedure, compatibility window and recovery owner; rehearse restore in staging.

### P1 — Core API and runtime reliability

- [ ] **Rate limiting is process-local.**
  - Current behavior: express-rate-limit uses its default in-memory store. It resets on restart and does not coordinate across instances.
  - Required: keep API at one instance for the first release, or add and test a shared Redis-compatible store before scaling horizontally. Confirm hosting proxy/IP behavior and rate-limit headers.
- [ ] **SSE message fan-out and stream registry are process-local.**
  - Required: keep API single-instance until shared pub/sub or another cross-instance fan-out mechanism is implemented and tested. Test reconnects, disconnect cleanup, blocking and unfriending.
- [ ] **Request validation coverage needs a complete endpoint-by-endpoint audit.**
  - Current verified state: Zod validation is used for selected write bodies; some routes validate manually; not every query/path/body has a shared schema.
  - Required: inventory every route and document authentication, authorization, path/query/body validation, rate limiting, ownership scope, pagination and error behavior. Add regression tests for missing/invalid/oversized/array-shaped parameters and unexpected body fields where relevant.
- [ ] **Production configuration is not yet verified against the actual hosting environment.**
  - Required: validate exact `ALLOWED_ORIGIN`, Clerk keys, database URL, trend/AI provider keys, push receipt secret, proxy configuration, health checks and startup behavior in staging. Never put secrets in client bundles or repository files.
- [ ] **Push receipt scheduler is not configured/verified.**
  - Required: configure a private scheduled POST to `/api/internal/push-receipts/process` every 15–30 minutes with `PUSH_RECEIPT_SECRET`; verify success, unauthorized rejection, Expo temporary failures, invalid-token cleanup and expiry behavior.
- [ ] **Pagination and bounded data access need review across all list endpoints.**
  - Completed in this pass: conversation-list retrieval now starts from accepted friendships and uses a lateral, indexed latest-message lookup per friend instead of ranking the user's entire message history. Unread counts are scoped to messages addressed to the current user. A SQL-shape regression test protects this query plan.
  - Completed in this pass: friend relationship and blocked-user endpoints now validate `limit` (default 50, maximum 100) and positive-ID cursors, fetch at most one extra row to detect another page, and order by stable relationship/block primary keys. The friends response includes `nextCursor`; the blocks response preserves its existing array body and exposes `X-Next-Cursor` as a response header. OpenAPI documents both query contracts. Regression coverage rejects oversized and array-shaped pagination values.
  - Completed in this pass: the Community page now offers “Load more connections” and merges subsequent accepted-friend/request pages into the existing React Query cache. The response contract and generated client type include `nextCursor`. Block-list pagination is exposed for API consumers through `X-Next-Cursor`; there is no block-list UI in the current Community page.
  - Still required: audit other growing collections and verify query plans/index use with staging `EXPLAIN (ANALYZE, BUFFERS)` evidence.

### P1 — Real device and workflow verification

- [ ] **Physical Android and iOS testing has not been completed.**
  - Required: fresh install, sign-in/out, account switching, app cold launch, create/edit/delete ideas, branch operations, calendar, profile privacy, friend requests, block/unblock, messaging, push notifications and background/foreground transitions.
- [ ] **Offline sync has not been proven under real network failure.**
  - Required: queue writes offline; switch Wi-Fi/mobile data; kill/relaunch app mid-sync; expire auth; replay after reconnect; verify no duplicate writes, no cross-account queue leakage and visible recovery for permanent failures.
- [ ] **Push notifications have not been verified end-to-end on real devices.**
  - Required: register tokens, send a message, receive notification, open correct conversation, unregister token on sign-out/uninstall handling and reconcile Expo receipts.
- [ ] **Public profile privacy requires end-to-end verification.**
  - Required: default-private ideas remain private; only explicitly shared ideas/branches appear; private account fields never appear; test anonymous and signed-in views.

### P2 — CI, maintenance and polish

- [ ] **Protect the main branch.**
  - Required: require passing CI checks, block force pushes/deletion, require PR review appropriate to the repository's collaboration model.
- [ ] **Dependency advisory remains.**
  - Current recorded audit: one low-severity development-only esbuild advisory remains. Reassess when upstream Vite/Drizzle dependency ranges support the patched version; do not force an incompatible override.
- [ ] **CI notification and branch coverage should be reviewed.**
  - Reliability workflow now checks out the triggering commit, runs on pushes to this working branch and pull requests to main, and exports Android, iOS and mobile web. Verify the new run passes on this branch.
- [ ] **Operational observability needs a production pass.**
  - Required: confirm structured logs do not include tokens or sensitive query strings; define alerting for API errors, DB failures, rate limits, push failures and uptime; document incident triage and backup monitoring.

## Working sequence

1. Complete the actual-commit CI correction and establish a green run on this branch.
2. Finish the route-by-route API audit and close high-risk validation/authorization gaps with tests.
3. Prepare and validate the staging migration and recovery plan.
4. Verify runtime constraints and production configuration, including the push scheduler.
5. Execute device, offline, messaging, privacy and push acceptance tests.
6. Protect main, review the final diff, and prepare a controlled release plan.

## Definition of production-ready

Kri8 is not release-ready until all P0 items and P1 items have evidence recorded here, the full CI workflow passes on the exact candidate commit, staging migration and recovery are demonstrated, and the core creator workflows pass on supported physical devices. A passing build alone is not sufficient.

## Change log

- 2026-12-28: Created tracker from the current reliability audit. Corrected the reliability workflow so it tests the triggering branch/commit rather than hard-coding the prior repair branch. Added push/PR triggers and Android/iOS/mobile-web export checks. Added explicit code comments for the single-instance rate-limit and process-local SSE constraints. Added a cycle guard to recursive idea deletion and a regression test for legacy/corrupt branch cycles. The initial CI run was cancelled by subsequent pushes, so no new green result is claimed.
- 2026-12-28: API audit pass found and fixed two additional issues: invalid `GET /ideas` pagination previously scheduled an automatic `UPDATE` before rejecting the request; the write now occurs only after query validation, with a regression test. Clerk request identity now uses the package's ESM `getAuth` import rather than a dynamic CommonJS `require` hidden behind a catch-all; an unauthenticated-route regression test was added. These tests and fixes are committed but are **not yet verified by a successful run on the current branch head**.
- 2026-12-28: Push-ticket cleanup audit found a cross-account race: a stale Expo `DeviceNotRegistered` response could delete a token that had since been reassigned to another user. Cleanup now requires both the original recipient ID and token; a SQL-condition regression test asserts both predicates. Still awaiting CI on the latest branch head.
- 2026-12-28: The scheduled-idea auto-mark cooldown is now recorded only after the database update succeeds; transient DB errors no longer suppress retries for 60 seconds. Added a regression test that simulates a failed first attempt followed by a successful retry.
- 2026-12-28: Public-profile privacy audit found a narrow read race: profile visibility was checked before the ideas query, so a concurrent switch to private could occur between the two reads. The ideas query now joins the owner row and requires `is_public = true` in the same SQL statement; a SQL-predicate regression test covers the owner and visibility predicates.
- 2026-12-28: Idea date fields now use strict calendar-date validation, not regex shape alone. Impossible dates such as `2026-02-31` are rejected before create/update/mark-used writes; a regression test covers create rejection without a database insert. This also protects calendar filters from malformed persisted dates.
- 2026-12-28: User-search block filtering no longer loads every block into Node.js and constructs an unbounded `NOT IN` list. It now uses a correlated SQL `NOT EXISTS` predicate in the search query, reducing round trips/memory and evaluating block state with the user search; a SQL-predicate regression test was added.
- Verification note: latest inspected commit `2f9daef3d686781105a02d55c5bf9f4401865585` has a Vercel status check marked failed with the target message `upgradeToPro=build-rate-limit`. This indicates the Vercel build quota/rate limit, not a confirmed application build failure. GitHub Actions reliability workflow has no run recorded for the latest head at the time of this check; local build/test execution is unavailable in this environment because GitHub cannot be cloned from the runtime.

- 2026-12-28: Conversation-list performance audit found an unbounded `DISTINCT ON` query that ranked the current user's entire message history before retaining one row per partner. Replaced it with accepted-friend-driven lateral lookups that fetch one latest message per partner and count only unread messages addressed to the current user. Added SQL regression coverage; current-head CI is pending.

- 2026-12-28: Friend and block list endpoints were unbounded. Both now enforce validated cursor pagination with a 50-row default and 100-row maximum, using descending stable row IDs and one-row lookahead. Existing blocks response shape is preserved with an `X-Next-Cursor` header; friends adds `nextCursor` to its response. OpenAPI and invalid/oversized pagination regression tests were updated. The existing Community page still needs cursor continuation wiring, so end-user pagination is not yet complete. Current-head CI is pending.

- 2026-12-28: Added endpoint-level cursor tests for both friends and blocks: verifies only the requested page is returned, continuation cursors are stable row IDs, and cursor predicates are included in SQL. The Community page now loads subsequent friend/request pages on demand without changing existing mutation flows. Current-head CI must still pass before this audit work is verified.
