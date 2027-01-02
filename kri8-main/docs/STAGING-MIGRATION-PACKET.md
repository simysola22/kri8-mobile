# Staging migration 0001: review packet

**Status: prepared for review. NOT approved. NOT executed.** Nothing in this packet runs the migration. Approval needs the owner's explicit written statement (see the approval request, `STAGING-MIGRATION-APPROVAL-REQUEST.md`).

## 1. Target

| Item | Value | Confirmed? |
| --- | --- | --- |
| Hosting | Neon (PostgreSQL) | Yes (CI uses `STAGING_DATABASE_URL`) |
| Database name | `neondb` | Yes (from the read-only preflight, 2026-12-28) |
| Schema | `public` | Yes |
| Staging branch type | Data-backed child branch of production, with sanitised data | Yes (`STAGING-SCHEMA-DRIFT-2026-12-28.md`) |
| **Exact Neon branch name** | **Not recorded in the repository** | **No. The owner must supply it from the Neon dashboard.** |
| Neon project ID | Not recorded | Owner to supply |

The repository records the database name only. It does not record the Neon branch name, and this review could not confirm it. Applying the migration to the wrong branch is the main risk, so the name must be confirmed by the owner from the dashboard before any run.

## 2. Current schema (staging, last inventory 2026-12-28)

Four application tables exist: `users`, `ideas`, `friendships`, `messages`. The current code also needs these, which are missing on staging:

- Tables: `push_tokens`, `push_receipts`, `user_blocks`, `idempotency_keys`
- Column: `ideas.is_profile_visible boolean NOT NULL DEFAULT false`
- Indexes: 7 on `ideas`, 3 on `friendships` (including the unique pair index), 3 on `messages`, and `users_username_lower_unique`
- Constraints: `friendships_no_self`, `friendships_valid_status`

The drift assessment lists the full set, and the schema inventory has been replaced by a fingerprint in CI (D-008). To check drift again, re-run the read-only inventory against the branch before approval.

## 3. Proposed changes (`lib/db/migrations/0001_reconcile_current_schema_staging.sql`, 381 lines)

| Step | Change | Locks | Reversible? |
| --- | --- | --- | --- |
| Preflight | Stops the transaction if usernames collide ignoring case, if self-friendships or duplicate friendship pairs exist, or if an unknown status exists | Reads only | Nothing to reverse |
| 1 | `ideas` gains `is_profile_visible` with default `false` | Brief `ACCESS EXCLUSIVE` on `ideas` (metadata-only change on PostgreSQL 11 and later) | Yes, by dropping the column, if no data depends on it |
| 2 | Creates four tables, each with a primary key and foreign keys to `users` with `ON DELETE CASCADE` | Creates only | Yes, by dropping them, if the new code has not written to them |
| 3 | Creates 23 new indexes: 7 on `ideas`, 3 on `friendships`, 3 on `messages`, 1 on `users`, and 9 on the four new tables | **Not `CONCURRENTLY`**. Each index build blocks writes to its table while it runs. | Yes, by dropping the index |
| 4 | Adds `friendships_no_self` and `friendships_valid_status` as `NOT VALID`, then validates them | Validation scans `friendships` and holds a lighter lock | Yes, by dropping the constraint |
| Postflight | Checks every column type, nullability, default, primary key, cascade foreign key, index definition and constraint. Fails and rolls back on any mismatch. | Reads only | n/a |
| Commit | `COMMIT` only if all of the above pass | n/a | n/a |

The whole migration runs in one transaction. If any step fails, PostgreSQL rolls the entire change back, and nothing is left half-applied.

**What the migration does not do:** it does not delete, rename or change any existing row, column or index. It does not remove the old `users_username_unique` index (case-sensitive), which is left in place deliberately.

## 4. Execution plan (after approval only)

1. **Confirm the target in the same session.** Run `SELECT current_database(), current_schema();` and check the result against the approved branch name. Stop if it does not match.
2. **Confirm the restore point** exists and is restorable (section 5). Record its ID and time in the private operations log.
3. **Pause writes.** Stop any staging worker or scheduled job that writes to the database.
4. **Re-run the read-only preflight queries** from `STAGING-MIGRATION-RUNBOOK.md` section 2. All must return zero rows. Any result stops the run.
5. **Run the migration** with `psql -v ON_ERROR_STOP=1 -f lib/db/migrations/0001_reconcile_current_schema_staging.sql`, using a staging connection string held in a secret store, never pasted in chat.
6. **Check the output.** The last line must be `COMMIT`, and there must be no `ERROR` or `Postflight failed` message.
7. **Verify**: re-run the schema inventory and compare with section 2. Run the API smoke tests against staging: sign in, create an idea, send a message, open a stream with a ticket, register a push token, delete a throwaway account.
8. **Resume writes** and record the result: start and end times, the commit SHA, and the outcome.

**Expected duration:** short for the metadata changes, and dependent on table size for the index builds. The staging tables are small (10 users and 4 ideas at the last check), so the run should take seconds. Production would need a separate measurement, which the runbook requires.

## 5. Restore point

- **Status: not confirmed.** This review could not see the Neon account, so it cannot say whether a restore point exists.
- **Required before the run:** a Neon branch or restore point created immediately before the migration, with its identifier and timestamp recorded privately.
- **Owner to confirm:** that the restore point is visible in the Neon dashboard and that the owner or an operator can restore from it.

## 6. Rollback and recovery

**Normal failure (inside the transaction):** PostgreSQL rolls back automatically. Confirm the schema is unchanged by re-running the inventory. Do not retry until the cause is understood.

**Failure after commit, or bad data found later:**
1. Pause writes to staging.
2. Keep the failed branch intact. Do not overwrite the only evidence.
3. Restore from the pre-migration restore point using Neon's recovery workflow, into a new branch if possible.
4. Point staging at the restored branch and confirm the database identity.
5. Re-run the inventory and the smoke tests.
6. Record the incident.

**Dropping the new objects by hand** is possible, but it is not the recommended route. Once the new API writes to the new tables, dropping them would destroy those writes.

## 7. Downtime and data-loss risks

| Risk | Likelihood on staging | Likelihood on production | Mitigation |
| --- | --- | --- | --- |
| Index builds block writes on `ideas`, `friendships`, `messages` | Low (small tables) | **Medium to high** (size unknown) | Measure on production size first, or use `CREATE INDEX CONCURRENTLY` in a separate, reviewed migration |
| Preflight finds duplicate usernames or friendship pairs, and the migration stops | Low (preflight was clean) | Unknown | Run preflight first. A stop is safe: nothing changes. |
| Wrong branch targeted | Low with the check in step 1 | Catastrophic if production | Branch name check and `current_database()` check before the run |
| Restore discards later writes | Applies only if restore is needed | Applies only if restore is needed | Owner to accept the loss before any restore |
| Code mismatch: the API expects the new tables and runs before the migration | Not applicable | **High if the order is wrong** | Migration first, then API (see `DEPLOYMENT-CHECKLIST.md`) |
| Expected downtime | None expected on staging | Not measured. Expect brief write pauses during index builds. | Owner to set a maintenance window |

**Data-loss risk:** the migration itself deletes no data. The only data-loss path is restoring a restore point, which loses writes made after it.

## 8. What I still need from you before I can recommend approval

1. The exact Neon branch name, and the Neon project name.
2. Confirmation that a restore point exists (its ID and time), or that you will create one just before the run.
3. A maintenance window for the staging run, and a window for production later.
4. Whether staging writes can be paused, and who will pause them.
5. Written approval in the words of the approval request.

Production remains a separate decision. This packet covers staging only.
