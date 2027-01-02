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

- [ ] **Database migration has not been applied or proven on Neon staging.**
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
  - Completed in this pass: friend/block/conversation/idea pagination parameters reject invalid, oversized and array-shaped inputs; calendar month parsing rejects array-shaped, zero-year and invalid-month values; push-token removal validates its optional token payload; user search rejects object/repeated query values; user and idea search treat SQL LIKE metacharacters literally. Existing strict Zod body validation, ownership checks and social authorization remain covered by regression tests.
  - Remaining: complete the route-by-route test matrix for malformed and unexpected path/query/body inputs, including branch operations, trend provider edge cases and internal maintenance.
- [ ] **Production configuration is not yet verified against the actual hosting environment.**
  - Required: validate exact `ALLOWED_ORIGIN`, Clerk keys, database URL, trend/AI provider keys, push receipt secret, proxy configuration, health checks and startup behavior in staging. Never put secrets in client bundles or repository files.
- [ ] **Push receipt scheduler is not configured/verified.**
  - Required: configure a private scheduled POST to `/api/internal/push-receipts/process` every 15–30 minutes with `PUSH_RECEIPT_SECRET`; verify success, unauthorized rejection, Expo temporary failures, invalid-token cleanup and expiry behavior. Receipt and idempotency expiry cleanup now delete at most 1,000 oldest rows per invocation; pending receipt polling is limited to the 30-day retention window and 1,000 rows. Invalid Expo tokens are removed in one owner-scoped SQL statement rather than one query per token. New token registrations are capped at 10 per account and serialized with a per-account advisory lock. Scheduler backlog, repeated invocations and real Expo responses still need staging verification.
- [ ] **Pagination and bounded data access need review across all list endpoints.**
  - Completed in this pass: conversation-list retrieval starts from accepted friendships and uses a lateral latest-message lookup per friend rather than ranking the user's full message history. The endpoint now returns at most 100 conversations per page using a validated timestamp-and-message-ID cursor; `X-Next-Cursor` exposes continuation. Unread counts are scoped to the current recipient.
  - Completed in this pass: friend relationship and blocked-user endpoints enforce a 50-row default and 100-row maximum with stable row-ID cursors. The friends query filters to accepted/pending rows before pagination so rejected records do not consume pages. The friends response includes `nextCursor`; the blocks response preserves its array body and returns `X-Next-Cursor`.
  - Completed in this pass: idea-list endpoint fetches one-row lookahead and exposes `X-Next-Cursor` while preserving its array response. Public profile lists and message history already use cursor pagination; recent ideas and user search are capped.
  - Client status: web Community and mobile Community now expose friend/request continuation. Mobile Community also paginates blocked accounts and conversation lists. Web Messages now paginates conversation lists and older message history; mobile message threads already support loading older messages. Cursor pages are merged by stable IDs, and refreshed conversation summaries take precedence over cached older-page copies.
  - Branch-tree response: resolved in this pass. Idea detail reads no longer recursively fetch the entire subtree. `GET /ideas/:id/branches` now returns only owner-scoped direct children with a 50-row default, 100-row maximum and stable ID cursor. Web and mobile detail screens load additional direct children on demand; opening a branch loads its own children. This keeps nested branch depth unlimited while bounding each request.
  - Calendar response: now bounded to 200 ideas by default and 500 maximum, with stable ID cursors and an exposed `X-Next-Cursor` header. The web calendar loads additional pages on demand and labels summary values as loaded/represented counts so partial data is not presented as a total. The mobile app currently has no standalone calendar screen; its shared calendar hook still needs conversion if a mobile calendar view is introduced.
  - Remaining: verify branch and calendar query plans and index use with staging `EXPLAIN (ANALYZE, BUFFERS)` evidence; confirm the date-range OR predicates remain efficient on representative high-volume accounts.
- [ ] **Database query indexes require staging migration and query-plan verification.**
  - Added Drizzle schema indexes for idea ID pagination, direct-child branch pagination (`user_id,parent_idea_id,id`), calendar date/ID pagination, public profile galleries, friend/block cursor lists, latest-message lookups, message-history ID cursors (`sender_id,receiver_id,id`) and per-conversation unread counts.
  - These are schema definitions only. They are not live until a reviewed staging migration is generated/applied and verified. Do not treat schema declarations as evidence that production has the indexes.

### P1 — Real device and workflow verification

- [ ] **Physical Android and iOS testing has not been completed.**
  - Required: fresh install, sign-in/out, account switching, app cold launch, create/edit/delete ideas, branch operations, calendar, profile privacy, friend requests, block/unblock, messaging, push notifications and background/foreground transitions.
- [ ] **Offline sync has not been proven under real network failure.**
  - Required: queue writes offline; switch Wi-Fi/mobile data; kill/relaunch app mid-sync; expire auth; replay after reconnect; verify no duplicate writes, no cross-account queue leakage and visible recovery for permanent failures.
- [ ] **Push notifications have not been verified end-to-end on real devices.**
  - Required: register tokens, send a message, receive notification, open correct conversation, unregister token on sign-out/uninstall handling and reconcile Expo receipts.
- [ ] **Public profile privacy requires end-to-end verification.**
  - Required: default-private ideas remain private; only explicitly shared ideas/branches appear; private account fields never appear; test anonymous and signed-in views.
- [ ] **Staging load test has not been executed.**
  - Prepared: read-only k6 core API profile at `artifacts/api-server/load-tests/core-api.js` and `docs/LOAD-TEST-RUNBOOK.md`. The harness requires distinct synthetic Clerk test accounts, one token per VU, and an explicit staging confirmation. CI syntax-checks the script.
  - Required: execute progressively at 100, 250, 500 and 1,000 VUs while recording API and database resource metrics. Do not equate 25,000 registered test accounts with 25,000 concurrent VUs; any 25,000-concurrent test requires a separately approved cost/capacity plan.

### P2 — CI, maintenance and polish

- [ ] **Protect the main branch.**
  - GitHub branch metadata currently reports `main` as `protected: false`; the connected GitHub integration cannot write repository protection settings. Owner action: require passing reliability CI, block force pushes/deletion, and require PR review appropriate to the repository's collaboration model. Verify any organization rulesets in repository settings.
- [ ] **Dependency advisory remains.**
  - Current recorded audit: one low-severity development-only esbuild advisory remains. Reassess when upstream Vite/Drizzle dependency ranges support the patched version; do not force an incompatible override.
- [x] **CI notification and branch coverage reviewed; latest candidate fully green.**
  - Reliability workflow now checks out the triggering commit, runs on pushes to this working branch and pull requests to main, and exports Android, iOS and mobile web. The latest candidate `69fce66876272b41e9c6560b23527d346ce45108` passed all workspace/API/mobile typechecks, API regression tests, API/web production builds, Android/iOS/mobile-web exports, secret scanning and dependency audit in [workflow run 52249236595](https://github.com/simysola22/kri8-mobile/actions/runs/52249236595).
- [ ] **Operational observability needs a production pass.**
  - Code safeguards added: PostgreSQL connection acquisition now times out after 5 seconds; idle-client pool errors are explicitly logged; SIGTERM/SIGINT perform graceful HTTP draining and close the DB pool, with a 15-second forced connection-close deadline. The Clerk proxy now receives CORS headers and the shared global rate limit before proxying.
  - Required: confirm structured logs do not include tokens or sensitive query strings; define alerting for API errors, DB failures, rate limits, push failures and uptime; document incident triage and backup monitoring.

## Working sequence

1. [x] Complete the actual-commit CI correction and establish a green run on this branch (exact head `016e2d3ec29e27055f85cb2015d32f44ef19cd91`; [reliability run 52365062244](https://github.com/simysola22/kri8-mobile/actions/runs/52365062244)).
2. Finish the route-by-route API audit and close high-risk validation/authorization gaps with tests.
3. Verify branch/calendar query plans and indexes on staging using representative high-volume data.
4. Establish a baseline-aware, reviewed staging migration and recovery plan.
5. Verify runtime constraints and production configuration, including the push scheduler.
6. Execute device, offline, messaging, privacy and push acceptance tests.
7. Protect main, review the final diff, and prepare a controlled release plan.

## Definition of production-ready

Kri8 is not release-ready until all P0 items and P1 items have evidence recorded here, the full CI workflow passes on the exact candidate commit, staging migration and recovery are demonstrated, and the core creator workflows pass on supported physical devices. A passing build alone is not sufficient.

## Change log

- 2026-12-29: Exact branch head `016e2d3ec29e27055f85cb2015d32f44ef19cd91` passed the complete reliability workflow [run 52365062244](https://github.com/simysola22/kri8-mobile/actions/runs/52365062244): workspace/API/mobile typechecks, API regression tests, API/web production builds, Android/iOS/mobile-web exports, secret scanning, dependency audit, disposable PostgreSQL migration rehearsal, and Neon staging schema inventory. The separate expanded read-only staging preflight [run 52365062232](https://github.com/simysola22/kri8-mobile/actions/runs/52365062232) also passed against the anonymized data-backed staging branch: 10 users, 4 ideas, 0 friendships, 0 messages; all nine migration/data-integrity checks returned zero, including orphan/cross-owner/cycle checks. The DB session was forced read-only and no application row values were exported. This completes the branch CI/preflight gates only. No Neon DDL has been applied; snapshot/restore-point verification, explicit staging-migration approval, staging migration execution, post-migration inventory and app smoke tests remain outstanding.


- 2026-12-28: Extended the staging read-only preflight to cover the additional runbook data-integrity gates: orphaned idea-parent references, cross-owner parent references and parent cycles. These are separate from the migration's SQL guards and must also be clear before staging DDL. Re-running the expanded preflight against the anonymized staging branch.

- 2026-12-28: Added a read-only staging migration preflight job to the existing reliability workflow (the standalone workflow file is retained for use after it is available from the default branch). It verifies the expected anonymized snapshot counts, checks the exact data conditions guarded by migration 0001 (case-insensitive duplicate usernames, self-friendships, unsupported friendship statuses and duplicate unordered friendship pairs), and confirms the anonymized user/idea fields without exporting row contents. The workflow forces PostgreSQL read-only mode and is separately gated by the exact commit message `ci: run read-only staging migration preflight [staging-preflight]`. Migration remains unapplied pending preflight evidence and explicit staging-migration approval.

- 2026-12-28: Bounded internal maintenance work. Expired push receipts and idempotency keys are deleted in deterministic batches of at most 1,000; receipt polling is restricted to the 30-day retention window; invalid Expo tokens are removed with one batched delete scoped to the original user/token pairs. Added SQL regression tests for bounded cleanup and batched owner-scoped token deletion. Fixed the cleanup handler to count Drizzle `execute()` result rows via `.rows.length`. Exact branch head `de88c972a71a8ca47507677d22e844eeb782ab3f` passed all four reliability jobs in [workflow run 52338461919](https://github.com/simysola22/kri8-mobile/actions/runs/52338461919), including all typechecks, API regression tests, API/web builds, Android/iOS/mobile-web exports, secret scanning, dependency audit, disposable PostgreSQL migration rehearsal and read-only Neon staging inventory. This verifies code/CI and schema connectivity only; it does not execute a Neon migration or configure the scheduler.

- 2026-12-28: Created tracker from the current reliability audit. Corrected the reliability workflow so it tests the triggering branch/commit rather than hard-coding the prior repair branch. Added push/PR triggers and Android/iOS/mobile-web export checks. Added explicit code comments for the single-instance rate-limit and process-local SSE constraints. Added a cycle guard to recursive idea deletion and a regression test for legacy/corrupt branch cycles. The initial CI run was cancelled by subsequent pushes, so no new green result is claimed.
- 2026-12-28: API audit pass found and fixed two additional issues: invalid `GET /ideas` pagination previously scheduled an automatic `UPDATE` before rejecting the request; the write now occurs only after query validation, with a regression test. Clerk request identity now uses the package's ESM `getAuth` import rather than a dynamic CommonJS `require` hidden behind a catch-all; an unauthenticated-route regression test was added. These tests and fixes are committed but are **not yet verified by a successful run on the current branch head**.
- 2026-12-28: Push-ticket cleanup audit found a cross-account race: a stale Expo `DeviceNotRegistered` response could delete a token that had since been reassigned to another user. Cleanup now requires both the original recipient ID and token; a SQL-condition regression test asserts both predicates. Still awaiting CI on the latest branch head.
- 2026-12-28: The scheduled-idea auto-mark cooldown is now recorded only after the database update succeeds; transient DB errors no longer suppress retries for 60 seconds. Added a regression test that simulates a failed first attempt followed by a successful retry.
- 2026-12-28: Public-profile privacy audit found a narrow read race: profile visibility was checked before the ideas query, so a concurrent switch to private could occur between the two reads. The ideas query now joins the owner row and requires `is_public = true` in the same SQL statement; a SQL-predicate regression test covers the owner and visibility predicates.
- 2026-12-28: Idea date fields now use strict calendar-date validation, not regex shape alone. Impossible dates such as `2026-02-31` are rejected before create/update/mark-used writes; a regression test covers create rejection without a database insert. This also protects calendar filters from malformed persisted dates.
- 2026-12-28: User-search block filtering no longer loads every block into Node.js and constructs an unbounded `NOT IN` list. It now uses a correlated SQL `NOT EXISTS` predicate in the search query, reducing round trips/memory and evaluating block state with the user search; a SQL-predicate regression test was added.
- Verification note: local build/test execution is unavailable in this runtime because GitHub cannot be cloned from the container. Previous green CI exists for an older head only; the current API-audit candidate must pass the complete workflow before review. A Vercel check previously failed with a build-rate-limit target, which is not evidence of an application build failure.

- 2026-12-28: Conversation-list performance audit found an unbounded `DISTINCT ON` query that ranked the current user's entire message history before retaining one row per partner. Replaced it with accepted-friend-driven lateral lookups that fetch one latest message per partner and count only unread messages addressed to the current user. Added SQL regression coverage; current-head CI is pending.

- 2026-12-28: Friend and block list endpoints were unbounded. Both now enforce validated cursor pagination with a 50-row default and 100-row maximum, using descending stable row IDs and one-row lookahead. Existing blocks response shape is preserved with an `X-Next-Cursor` header; friends adds `nextCursor` to its response. OpenAPI and invalid/oversized pagination regression tests were updated. The existing Community page still needs cursor continuation wiring, so end-user pagination is not yet complete. Current-head CI is pending.

- 2026-12-28: Added endpoint-level cursor tests for both friends and blocks: verifies only the requested page is returned, continuation cursors are stable row IDs, and cursor predicates are included in SQL. The Community page now loads subsequent friend/request pages on demand without changing existing mutation flows. Current-head CI must still pass before this audit work is verified.

- 2026-12-28: Extended the API audit and pagination hardening. Conversation and idea list endpoints now expose validated cursors; friend/block endpoints are bounded and cursor-based. Conversation pagination uses a timestamp-and-message-ID keyset. Added SQL indexes to Drizzle schemas for idea pagination, public profile galleries, friend/block lists and message lookups. Cursor response headers are exposed through CORS for cross-origin clients. Calendar month parsing now rejects array-shaped/zero-year values and computes month boundaries without JavaScript's 0–99 year remapping. Push-token deletion validates optional token payloads. Regression tests cover cursor SQL, page boundaries, malformed cursors, calendar inputs and push-token removal. The web Community page supports loading additional friend/request pages. Mobile continuation controls and large branch-tree/calendar response limits remain open. Indexes still require staging migration and query-plan verification. Current-head CI is pending.


- 2026-12-28: Extended cursor pagination through both clients. Mobile Community now loads friend/request, blocked-account and conversation pages; web Messages now loads additional conversation pages and older message history. Added identity/request-generation guards so a stale web history request cannot populate a different selected conversation, and refreshed conversation summaries override stale cached pages. Full CI passed on candidate `69fce66876272b41e9c6560b23527d346ce45108` (workflow run 52249236595).

- 2026-12-28: Removed the unbounded recursive subtree fetch from idea detail. Branch listing now returns only direct children, owner-scoped and cursor-paginated (50 default / 100 max); nested branches load from their own detail routes. Added web and mobile load-more controls, mobile nested-branch navigation, OpenAPI pagination documentation and regression coverage for owner scope, page boundaries, cursors and malformed query arrays. Calendar month reads were subsequently bounded and are documented in the next entry. The latest full CI run passed.

- 2026-12-28: Calendar reads are now cursor-paginated (200 default / 500 max) with stable ID ordering and a continuation header. The web calendar exposes a load-more action and clearly labels partial summary counts; regression coverage verifies owner scope, cursor SQL, page boundaries and malformed repeated limits. Query-plan evidence is still required in staging.

- 2026-12-28: Final code candidate `69fce66876272b41e9c6560b23527d346ce45108` passed the complete reliability workflow (run 52249236595): workspace/API/mobile typechecks, all API regression tests, API and web builds, Android/iOS/mobile-web exports, repository-history secret scanning and dependency audit. Web pagination requests now use the configured `VITE_API_BASE_URL`; Messages SSE and pagination share that API origin. Local continuation-page state and message query caches are account-scoped, with stale-request guards across account, partner, idea and month changes. Composite branch/calendar indexes are declared in Drizzle schema but remain unapplied pending a baseline-aware staging migration and query-plan verification.


- 2026-12-28: Staging baseline and migration rehearsal gates advanced. The Neon staging connection was verified read-only and a fresh schema-only inventory artifact was captured; no application rows were queried. The disposable PostgreSQL 16 migration rehearsal passed both the additive migration/postflight checks and a negative duplicate-case-insensitive-username test that confirmed the transaction rolls back without leaving the new table/column behind. Full CI passed on exact branch head `48d7f7c6e76e80c217601f871356c4d6b77d7bef` in [workflow run 52260421226](https://github.com/simysola22/kri8-mobile/actions/runs/52260421226): staging connectivity/inventory, disposable migration rehearsal, secret scan/dependency audit, workspace/API/mobile typechecks, API regression tests, API/web production builds, and Android/iOS/mobile-web exports. **Important boundary:** the draft migration has still not been applied to Neon staging or production; the schema-only branch does not validate production data. Staging migration and recovery rehearsal remain explicit gates.

- 2026-12-28: Added `docs/STAGING-MIGRATION-RUNBOOK.md` with explicit owner approval gates, target-identity confirmation, Neon restore-point requirements, read-only preflight SQL, single-transaction execution rules, postflight schema/query-plan/app smoke checks, and restore-based recovery. This is documentation only; no staging or production DDL was run. The next meaningful execution gate is owner approval for a controlled staging window after reviewing the exact migration and runbook.

- 2026-12-28: Additional production hardening passed on exact branch head `3c02dbe97a19cbdbadfa9eaf6d9975bd8617877b` in [workflow run 52342523409](https://github.com/simysola22/kri8-mobile/actions/runs/52342523409). Added a 10-device push-token cap per account with transaction-level serialization; capped active SSE streams at five per account and tested slot release on disconnect; serialized unblock with block/friend-request changes; escaped LIKE wildcards and rejected malformed user-search values; filtered rejected friendships before pagination; added a message-history cursor index; bounded PostgreSQL connection waits and logged idle-client errors; added graceful shutdown; applied CORS and global rate limiting to the Clerk proxy; and strengthened the friendship pair-index postflight check to verify both LEAST and GREATEST expressions. All four reliability jobs passed: typechecks, API regression tests, API/web/mobile builds, secret/dependency scans, read-only Neon inventory and disposable PostgreSQL migration rehearsal. No Neon or production DDL was executed.

- 2026-12-28: Migration rehearsal now uses synthetic baseline rows (two users, three ideas including a parent/child branch, one accepted friendship and one message). The workflow verifies those rows and the new profile-visibility default survive migration, then separately verifies rollback for four unsafe data cases: case-insensitive duplicate usernames, self-friendships, unsupported statuses and duplicate unordered friendship pairs. The k6 read-only staging load harness and runbook were added; CI syntax-checks the script but no load test has been run. Exact branch head `4e2e732ec88244f2d6c52f412be57924a22f2fd3` passed all four reliability jobs in [run 52343947793](https://github.com/simysola22/kri8-mobile/actions/runs/52343947793). No Neon or production DDL was executed.

- 2026-12-28: Final load-harness verification: the k6 script now rejects repeated session tokens across VUs so per-account rate limiting is not accidentally mistaken for multi-user capacity. CI syntax check passed, and the complete reliability workflow passed on exact branch head `7e147e34ff747551a5e00ce8a0199f938cbb7726` in [run 52344698745](https://github.com/simysola22/kri8-mobile/actions/runs/52344698745). The load test itself remains unexecuted pending synthetic staging accounts and an approved staging load window.

## Verification update — 2026-12-29

- [x] Strict frozen-lockfile CI passed on commit `40c8b6f25a4da8526d216f20ad9bf1ec4080e5ec` (workflow run [52502950121](https://github.com/simysola22/kri8-mobile/actions/runs/52502950121)).
- [x] Disposable PostgreSQL migration rehearsal passed, including synthetic preservation and negative rollback cases.
- [x] Read-only Neon staging connectivity and baseline schema verification passed. This job did not apply DDL or mutate application rows.
- [x] Workspace, API and mobile typechecks; API regression tests; API and web production builds; Android, iOS and mobile-web exports passed.
- [x] Secret scanning and both high-severity dependency audit gates passed with frozen dependency installation. The audit reports lower-severity advisories separately; review them before release rather than treating the high-severity gate as a complete absence of advisories.
- [ ] Neon restore point, staging migration, post-migration schema/data verification, and staging application smoke tests remain outstanding. No Neon DDL was run by this workflow.
- [ ] Physical-device tests, load tests, production environment verification, backup restore rehearsal, branch protection and single-instance/shared-state deployment constraints remain open.

The successful CI run is evidence for the exact working-branch commit above only. It does not authorize a production merge, deployment, or database migration.

## Confirmed bug fixes (2027-01-02)

Fixed on the working branch with regression tests. Device behaviour still needs the manual QA checklist.

- [x] Mobile AI suggestions run only when tapped; YouTube keyword searches and the trend dashboard are cached on the API.
- [x] Notification taps open the right screen, including from a closed or locked app; "Mark Read" and foreground display work.
- [x] Development and preview builds refuse the production API (`src/config/api.ts`).
- [x] Web dashboard and exports cover every idea and nested branch; "Load more connections" uses the API origin and token.
- [x] Offline edits to one idea apply in order; writes made without a session token are queued.
- [x] Blank user emails are filled in when the session provides one; API errors are always JSON.

Still required from the owner:

- [ ] Provide a staging API and set `EXPO_PUBLIC_API_BASE_URL` in the EAS `development` and `preview` environments. Those builds show a setup screen until then.
- [ ] Add `email` and `name` to the Clerk session token claims. Without them the API never learns a user's email.
