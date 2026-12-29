# Kri8 staging schema reconciliation runbook

Status: **prepared, not authorized or executed**  
Migration: `lib/db/migrations/0001_reconcile_current_schema_staging.sql`  
Target: the dedicated Neon **staging child branch only**  
Evidence baseline: `docs/STAGING-SCHEMA-DRIFT-2026-12-28.md`; latest read-only evidence: [preflight run 52365062232](https://github.com/simysola22/kri8-mobile/actions/runs/52365062232) and [reliability/inventory run 52365062244](https://github.com/simysola22/kri8-mobile/actions/runs/52365062244)

This runbook is an execution checklist, not permission to run the migration. Do not run it against production. Do not paste database URLs, credentials, query results containing personal data, or secret values into GitHub issues, logs, or chat.

## 1. Preconditions and operator approval

Before execution, the owner/operator must explicitly approve a staging migration window and identify the exact Neon project and child branch by dashboard name/ID. Confirm the target is the staging child of production, not production itself, and confirm its schema has not been independently changed since the inventory captured on 2026-12-28.

- [ ] Confirm current branch head and review the migration file at that exact commit.
- [ ] Confirm the application is pointed at staging for the test window; production clients must not be redirected.
- [ ] Pause staging writes and scheduled jobs that mutate the staging database.
- [ ] Create a Neon restore point/snapshot or branch copy immediately before migration. Record the provider-generated identifier and timestamp in the private operations log.
- [ ] Confirm the restore point is visible and the operator with access can restore it.
- [ ] Confirm no other migration or schema change is running.
- [ ] Confirm the staging connection is scoped to the intended database/schema and has the required DDL privileges.
- [ ] Obtain explicit owner approval before executing any DDL.

The CI workflow's `STAGING_DATABASE_URL` check is read-only. It does not apply this migration.

## 2. Read-only preflight against the live staging branch

Latest automated result (2026-12-28 UTC): PASS. The staging target was `neondb.public`, with PostgreSQL read-only mode confirmed. Counts were users=10, ideas=4, friendships=0, messages=0. All nine checks returned zero: case-insensitive username duplicates, self-friendships, unsupported friendship statuses, duplicate unordered friendship pairs, unsanitized users, unsanitized ideas, orphan parent references, cross-owner parent references and idea-parent cycles. The job did not select or export application row values. See [run 52365062232](https://github.com/simysola22/kri8-mobile/actions/runs/52365062232). This is read-only preflight evidence only, not migration execution or backup verification.


Use a trusted operator workstation or protected CI environment. Load the connection string from a secret manager/environment variable; never echo it. Run the following checks before applying DDL:

```sql
SELECT current_database(), current_schema(), current_user, version();

SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
ORDER BY table_name;

-- Duplicate usernames under the case-insensitive unique rule.
SELECT lower(username) AS normalized_username, count(*)
FROM public.users
WHERE username IS NOT NULL
GROUP BY lower(username)
HAVING count(*) > 1;

-- Rows that violate new friendship integrity rules.
SELECT id, requester_id, addressee_id, status
FROM public.friendships
WHERE requester_id = addressee_id
   OR status NOT IN ('pending', 'accepted', 'rejected');

SELECT LEAST(requester_id, addressee_id) AS user_a,
       GREATEST(requester_id, addressee_id) AS user_b,
       count(*)
FROM public.friendships
GROUP BY 1, 2
HAVING count(*) > 1;
```

All three data-integrity queries must return zero rows. If any return rows, stop. Do not automatically delete, merge, or rename user records or friendship rows. Investigate and agree a data repair separately.

Capture the complete schema inventory (tables, columns, defaults, constraints, indexes, sequences) and compare it with the baseline in the drift assessment. Check for same-named indexes/tables/constraints with definitions that differ from the migration's expectations. Stop on unexpected drift; do not rely on object names alone.

## 3. Migration execution

Only after the preconditions and data checks pass and explicit approval is recorded:

1. Confirm the exact target database identity again in the same session that will execute the migration.
2. Execute the reviewed SQL file as a single transaction using a PostgreSQL client that stops on the first error (for example, `psql -v ON_ERROR_STOP=1`).
3. Do not run `drizzle-kit push`, `push-force`, or a hand-edited partial subset as a substitute.
4. If any statement fails, let the transaction roll back. Do not manually continue from the middle.
5. Record the commit SHA, migration checksum, start/end timestamps, operator, target branch identifier, and outcome in the private operations log. Do not record the connection string.

The migration currently creates indexes transactionally and not concurrently. That is acceptable for the disposable fixture rehearsal, but real staging lock duration must be observed. If locks or runtime exceed the agreed maintenance window, cancel before starting or stop according to the operator's database procedure; do not improvise partial changes.

## 4. Post-migration verification

Re-run the schema inventory and compare with the expected schema. Verify:

- [ ] Four additional tables exist: `push_tokens`, `push_receipts`, `user_blocks`, `idempotency_keys`.
- [ ] `ideas.is_profile_visible` exists, is boolean, NOT NULL, and defaults to false.
- [ ] All expected new indexes exist with correct definitions; unique indexes are valid.
- [ ] `friendships_no_self` and `friendships_valid_status` exist and are validated.
- [ ] Existing tables, columns, indexes, sequences and constraints have not unexpectedly disappeared or changed.
- [ ] Re-run the three data-integrity preflight queries; they still return zero rows.
- [ ] Run representative `EXPLAIN (ANALYZE, BUFFERS)` plans for idea cursor lists, branch children, calendar date cursors, profile galleries, friend/block lists and latest-message/unread queries using synthetic or approved test accounts. Avoid exporting real user data.
- [ ] Run API smoke tests against staging: authentication, idea CRUD, nested branches, calendar, profile privacy, friend requests, block/unblock, messaging, push token registration/removal and idempotent offline retry.
- [ ] Verify application logs contain no credentials or sensitive request data.

Do not infer production query-plan performance from the schema-only staging branch if it has no representative row volume. Use a separate synthetic load dataset or a production-like sanitized environment.

## 5. Recovery and rollback

This migration is additive and transactional, but the operational recovery plan is a **restore of the pre-migration Neon snapshot/branch**, not a hand-written reverse SQL script. New tables/columns may already have been used by an application build after rollout; dropping them later could destroy writes.

If migration fails, PostgreSQL should roll back the transaction. Verify the schema is unchanged and retain logs for diagnosis. Do not retry until the cause is understood.

If post-migration smoke tests fail or data integrity is in doubt:

1. Disable staging writes and scheduled workers.
2. Keep the failed branch intact for diagnosis; do not overwrite the only evidence.
3. Restore or recreate staging from the recorded pre-migration restore point using Neon’s supported recovery workflow.
4. Repoint staging-only configuration to the restored branch and verify database identity.
5. Re-run read-only inventory and core smoke tests.
6. Record the incident and corrective change before another attempt.

A restore operation can discard writes made after the restore point. Confirm this impact with the owner/operator before restoring.

## 6. Production is a separate release gate

Successful staging execution does not authorize production migration. Before production, separately:

- inspect the actual production schema and migration history;
- run all preflight queries against production data;
- resolve collisions with an approved data-repair plan;
- take and verify a recoverable production backup/restore point;
- assess lock duration, index build strategy and maintenance window against real production volume;
- confirm backward compatibility with the currently deployed API;
- obtain explicit production-migration approval;
- execute and verify under a named operator and rollback owner.

No production DDL, deployment, or data mutation is part of this runbook.
