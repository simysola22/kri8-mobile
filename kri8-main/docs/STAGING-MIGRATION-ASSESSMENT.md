# Staging migration assessment: migration 0001

**Status: assessment only. Nothing has been executed. The staging and production databases have not been touched.** Execution needs the owner's written approval, after review of this assessment.

## Approval target (exact)

| Item | Value |
| --- | --- |
| Migration file | `lib/db/migrations/0001_reconcile_current_schema_staging.sql` |
| Lines | 381 |
| SHA-256 | `53f86b5bb9a69ace1720e8d7d88b6116d52a1964296468fe089c484fd59929de` |
| Last commit touching the file | `b54425c` (2026-12-29, "fix: verify migration column and foreign-key contracts") |
| Approved copy | The file at the approved commit, verified against the SHA-256 above before the run |

Only this one file is to be run. It is the only migration in `lib/db/migrations/`.

---

## 1. Database identification

| Question | Answer | Evidence |
| --- | --- | --- |
| What does the application connect to? | A PostgreSQL database named by the `DATABASE_URL` environment variable. There is no default, and the app refuses to start without it. | `lib/db/src/index.ts` (lines 7-14) |
| Exact Neon project name | **Not known from the repository. Owner to supply from the Neon dashboard.** | Not recorded anywhere in the repo |
| Exact staging branch name | **Not known from the repository. Owner to supply.** The repo records only the database name `neondb`, the schema `public`, and that staging is a data-backed child branch of production. | `docs/STAGING-SCHEMA-DRIFT-2026-12-28.md` |
| How is staging told apart from production? | Only by the value of the connection string in each environment. The repo has no marker. Staging is read from the GitHub Actions secret `STAGING_DATABASE_URL`. The API reads `DATABASE_URL`, which is set per host (Render) and has no staging flag. | `.github/workflows/reliability.yml` (line 186); `lib/db/src/index.ts` |
| Can the migration be tested without touching production? | **Yes, in two ways.** (a) The CI `migration-rehearsal` job applies the file to a disposable PostgreSQL, with a staging baseline fixture, and runs the cascade check. (b) The same can be done offline in the local scratch copy, with no network access. Neither touches any Neon branch. | `reliability.yml` (line 336 onward); `docs/STAGING-MIGRATION-RUNBOOK.md` |

**Risk in the identification itself:** the only thing that separates staging from production is a secret value. A mis-copied `STAGING_DATABASE_URL` could point at production. The execution plan therefore checks the real database identity inside the session, before any DDL (section 5, step 2).

---

## 2. Migration details

### Why it is needed

The current code (`ffbd962` and later) reads and writes four tables and one column that production and staging may not have yet. Without them, the API fails:

- Every idea query selects `ideas.is_profile_visible` (`artifacts/api-server/src/routes/ideas.ts`, the select calls). A missing column fails **all idea reads**.
- Push token, block, stream receipt and idempotency routes write to the four new tables.

### The four new tables

| Table | Purpose | Columns | Foreign keys | Constraints and indexes |
| --- | --- | --- | --- | --- |
| `push_tokens` | Maps each user's phone to its Expo push token, so notifications can be sent. | `id` serial PK; `user_id` int NOT NULL; `token` text NOT NULL; `platform` text NOT NULL; `created_at`, `updated_at` timestamp NOT NULL default now() | `user_id` → `users(id)` ON DELETE CASCADE | Unique index on `token`; index on `user_id` |
| `push_receipts` | Records tickets returned by the push service, so a later job can check delivery and remove dead tokens. | `id`; `user_id`; `receipt_id` text NOT NULL; `token` text NOT NULL; `created_at` default now() | `user_id` → `users(id)` ON DELETE CASCADE | Unique index on `receipt_id`; index on `created_at` |
| `user_blocks` | Records one user blocking another. | `id`; `blocker_id`; `blocked_id`; `created_at` default now() | Both → `users(id)` ON DELETE CASCADE | `CHECK (blocker_id <> blocked_id)`; unique `(blocker_id, blocked_id)`; indexes on `blocked_id` and `(blocker_id, id)` |
| `idempotency_keys` | Stores the result of a write keyed by a client-sent key, so a retried offline write is not applied twice. | `id`; `user_id`; `scope` text; `key` text; `request_hash` text; `status_code` int; `response` jsonb; `created_at` default now() | `user_id` → `users(id)` ON DELETE CASCADE | Unique `(user_id, scope, key)`; index on `created_at` |

All four tables are new, so the migration creates them empty. It also adds their `id` sequences.

### The one new column

`ideas.is_profile_visible boolean NOT NULL DEFAULT false`

It decides whether an idea appears on the owner's public profile. Privacy default: **private**. Every existing idea gets `false` when the column is added, which is the safe default.

### Additional indexes and constraints

- **23 indexes** in total: 7 on `ideas`, 3 on `friendships`, 3 on `messages`, 1 on `users` (`users_username_lower_unique` on `lower(username)`), and 9 on the four new tables.
- **`friendships_pair_unique`**: a unique index on the unordered pair `(LEAST(requester_id, addressee_id), GREATEST(...))`. It stops the same two people from holding two friendship rows in opposite directions.
- **`friendships_no_self`**: `CHECK (requester_id <> addressee_id)`, added `NOT VALID` and then validated.
- **`friendships_valid_status`**: `CHECK (status IN ('pending','accepted','rejected'))`, added `NOT VALID` and then validated.
- **`user_blocks_no_self`**: `CHECK (blocker_id <> blocked_id)`, defined in the table.

### Existing records

| Action | Affected? | Detail |
| --- | --- | --- |
| **Modified** | Yes, but only by default value | Every existing row in `ideas` gets `is_profile_visible = false`. This is the column default applied to existing rows, not a data change made by the migration. |
| **Deleted** | No | The migration contains no `DELETE`, `TRUNCATE` or `DROP`. |
| **Backfilled** | No | No data is copied or computed into new columns or tables. |
| **Renamed or altered** | No | Existing columns, tables and indexes are not changed. The old case-sensitive `users_username_unique` is kept. |

### Preflight guards

Before any change, the file checks for data that would break the new constraints, and stops with an error if it finds any:

1. Duplicate usernames ignoring case.
2. Self-friendships (`requester_id = addressee_id`).
3. Friendship statuses outside the three allowed values.
4. Duplicate unordered friendship pairs.

A stop is safe: the transaction rolls back and nothing changes.

### Proposed SQL

The complete SQL is the file `lib/db/migrations/0001_reconcile_current_schema_staging.sql` at the approved commit, with the checksum above. It is not repeated here, to keep one copy that can be verified. Its structure:

```
BEGIN;
  DO $$ preflight guards $$;                       -- stops on bad data
  ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS is_profile_visible ...;
  CREATE TABLE IF NOT EXISTS ... (4 tables);       -- with FKs and CHECKs
  CREATE [UNIQUE] INDEX IF NOT EXISTS ... (23);    -- not CONCURRENTLY
  DO $$ add friendships constraints NOT VALID $$;
  ALTER TABLE ... VALIDATE CONSTRAINT ... (2);
  DO $$ postflight checks $$;                      -- verifies columns, types,
                                                   -- defaults, keys, FKs, indexes
COMMIT;
```

Every `IF NOT EXISTS` is checked by the postflight block. If an object already exists with a different definition, the transaction fails instead of silently accepting it.

---

## 3. Compatibility

### Is the migration backward-compatible with the deployed API?

**Mostly yes, with one caveat about what "deployed" means.**

The repository's `main` branch (`30bb76d`) is an ancestor of the development branch. Its schema has `users`, `ideas`, `friendships` and `messages` only, and it has the pair-unique friendship index under the older name `unique_friendship`. The migration is additive for an older API:

| Old-code behaviour | Effect of migration | Result |
| --- | --- | --- |
| Inserts into `ideas` without the new column | Column defaults to `false` | Works |
| Friendship request in either direction | Old code checks both directions before inserting (`social.ts`, around line 119) | Works. The new unique index only catches a race, which would now fail with a constraint error rather than create a duplicate. |
| Username changes | Old code lowercases usernames (`users.ts`, the schema), so `lower(username)` is unique in practice | Works. A clash would now be rejected by the database. |
| Existing `unique_friendship` index | Kept | Works |

**Caveat:** if the production API runs code from an older commit than `main`, it needs its own review. That commit is not known from the repository. **Owner to confirm which commit production runs.**

### Must the API be deployed immediately after migration?

**Yes, in this order:** migration, then the current API, then the web app. Reason:

- The current API reads `is_profile_visible` on every idea query. If the API is deployed **before** the migration, all idea reads fail until the migration runs.
- The current API writes to the four new tables. Those routes fail until the migration runs.
- If the migration runs first, the old API keeps working (table above). So the migration can run safely at any time before the API deploy. It should not be left idle for long, because the new API is what users need.

### What could break?

| Area | Risk | Notes |
| --- | --- | --- |
| Ideas list, detail, calendar, stats | Fails if the API is deployed first | Fixed by the order above |
| Push notifications | Fail until migration | New feature |
| Blocking, stream tickets | Fail until migration | New feature |
| Offline retry (idempotency) | Fails until migration | New feature |
| Writes to `friendships` | Could fail in a rare race | Acceptable; the new index is the intended guard |
| Index builds | Brief write pauses on `ideas`, `friendships`, `messages` | See section 6 |

---

## 4. Backup and recovery

### Creating a restorable restore point (Neon)

Neon keeps history for each branch, so a branch can be restored or copied from a past point in time. **The exact retention depends on the Neon plan and must be checked in the dashboard.** Steps:

1. In the Neon console, open the project and select the staging branch.
2. Check the **history retention** setting and note how far back it allows a restore.
3. **Create a child branch from the staging branch, at the current time, immediately before the run.** Name it with the date and `pre-migration-0001`. This child is the restore point: it is an independent copy.
4. Record in the private operations log: the project name, the staging branch name, the new child branch name, its ID, and the timestamp.

### Verifying it is recoverable

A restore point is only useful if it can be opened. Verification, done before the run:

1. Connect to the new child branch with a read-only role.
2. Confirm `SELECT current_database(), current_schema();` returns the expected values.
3. Run the row counts from the last inventory (users, ideas, friendships, messages) and compare. Counts should match the staging values at the time of branching.
4. Confirm the new branch does **not** yet have the four new tables. This shows it is the true pre-migration state.
5. Delete the verification branch only after the migration is complete and verified, and only with approval.

### Rollback if the migration fails

| Case | Action | Data impact |
| --- | --- | --- |
| Preflight or a statement errors inside the transaction | PostgreSQL rolls back. Confirm the schema is unchanged by re-running the inventory. | None |
| Migration commits, but the smoke tests fail | Stop writes. Keep the migrated branch for diagnosis. Point staging at the restore-point child branch, and re-run smoke tests. | Writes made after the restore point are lost |
| Migration commits, and bad data is found later | Same as above | Same |
| Owner wants the old state back, with no loss of later writes | Not possible with this restore point alone. Later writes would have to be exported and re-applied by hand. | Owner must accept that this is manual work |

### Limitations of rolling back this migration

- **Dropping the new objects by hand is not a clean rollback.** Once the new API writes data into them, dropping them deletes that data. Restoring the branch is the supported route.
- **A restore discards writes** made after the restore point, including any staging test data. On staging that is acceptable with approval. On production it is not acceptable without a separate plan.
- **The restore point must be taken inside the maintenance window**, immediately before the run, so little data is lost.

---

## 5. Execution plan (not run)

These commands are the plan only. They are listed so the owner can review them. Connection strings come from the secret store and are never printed or pasted.

```bash
# Step 0: stop. Owner approval recorded in writing, with the branch name below.

# Step 1: verify the file matches the approved checksum
sha256sum lib/db/migrations/0001_reconcile_current_schema_staging.sql
# expected: 53f86b5bb9a69ace1720e8d7d88b6116d52a1964296468fe089c484fd59929de

# Step 2: confirm the target identity, in the same session, before any DDL
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -c "SELECT current_database(), current_schema(), current_user, version();"
# must show the approved database and schema 'public'; abort otherwise

# Step 3: confirm the restore point exists (created in section 4)
#  - check in the Neon console; record its ID and time

# Step 4: pause staging writes and scheduled jobs (owner or operator)

# Step 5: re-run the read-only preflight queries from STAGING-MIGRATION-RUNBOOK.md, section 2
#  all must return zero rows; abort if any do

# Step 6: apply the migration (the file contains its own BEGIN and COMMIT)
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f lib/db/migrations/0001_reconcile_current_schema_staging.sql
# the last line of output must be COMMIT; any ERROR means the run rolled back

# Step 7: verify the new objects exist
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_name IN
    ('push_tokens','push_receipts','user_blocks','idempotency_keys')
  ORDER BY 1;"
# must list 4 rows

# Step 8: re-run the schema inventory and compare with the baseline;
#         run the API smoke tests against staging (see the runbook, section 4)

# Step 9: resume writes; record start and end times, the commit, and the outcome
```

Do not use `-1` with this file, because it already contains `BEGIN` and `COMMIT`.

---

## 6. Risk assessment

**Overall: LOW risk for staging. MEDIUM-TO-HIGH risk for production, which is not covered by this assessment.**

| Risk | Rating | Why | Mitigation |
| --- | --- | --- | --- |
| Wrong database targeted | Medium (on the process, not the SQL) | Staging and production are told apart only by a secret value | Step 2 identity check; the branch name recorded in the approval |
| Schema drift since 2026-12-28 | Medium | The last inventory is a week old or more, and a fingerprint is now published instead of the structure | Re-run the inventory before the run; abort on unexpected differences |
| Preflight finds bad data | Low | Last check was clean, but data may have changed | Preflight stops safely, with no change |
| Index builds block writes | Low on staging (small tables); **High on production** | Indexes are not built `CONCURRENTLY`, so each build blocks writes to its table | Measure on production-sized data first. For production, use a separately reviewed `CONCURRENTLY` version. |
| Deploy order wrong | High if it happens | The new API fails on idea reads until the migration runs | Checklist order; migration first |
| Restore needed | Low | The migration is additive and transactional | Restore point in section 4; owner accepts any loss |
| Data loss from the migration itself | Very low | The file deletes and rewrites no data | n/a |

**Classification: LOW for staging**, because the change is additive, transactional, guarded by preflight and postflight checks, and rehearsed in CI on a disposable database.

---

## 7. Summary for the owner

| Item | Value |
| --- | --- |
| Exact Neon staging branch name | **To be supplied by owner** |
| Exact Neon project name | **To be supplied by owner** |
| Migration file | `lib/db/migrations/0001_reconcile_current_schema_staging.sql` |
| SHA-256 | `53f86b5bb9a69ace1720e8d7d88b6116d52a1964296468fe089c484fd59929de` |
| Complete SQL | In that file, at the approved commit (section 2 explains its structure) |
| Backup and restore | Section 4 |
| Rollback procedure | Section 4 (restore point, not hand-written reverse SQL) |
| Estimated maintenance window | Staging: under 5 minutes, including the index builds on small tables (estimate; not measured). Production: **not estimated**. It depends on production table sizes, which must be measured. |
| Final recommendation | **Not yet safe to run.** The staging branch name, the project name, the restore point, and a fresh inventory are all still missing. Once those are provided and checked, a staging run is low risk. Production is a separate decision and needs its own assessment. |

**Owner decisions needed before approval:**
1. Exact Neon project and staging branch names.
2. Confirmation that a restore point exists or will be created immediately before the run, and the maintenance window.
3. Which commit the production API runs today.
4. Written approval, in the words of the approval request, once 1 to 3 are provided.

---

## Addendum: Neon branch inspection (owner-reported, 2027-01-02)

The owner inspected the Neon project `KRI8`. It has three branches:

| Branch (as reported) | Owner's description | What the repository says about it |
| --- | --- | --- |
| `production` | Default production branch | Production. Not a target of any step in this assessment. |
| `kri8-production-dat…` (name truncated) | Child of `production`, active compute | Matches the data-backed child branch that the drift assessment says was created for staging verification. Its name contains "production", which is easy to confuse with production. |
| `stagi…` (name truncated) | Schema-only, idle compute | Matches the original schema-only staging branch. The drift assessment says it was superseded by the data-backed child. |

### What the repository records

1. The staging branch was first created as **schema-only**.
2. A **data-backed child** was then created for controlled staging verification.
3. The `STAGING_DATABASE_URL` secret was moved to the data-backed child.
4. Its rows were anonymised in place under written approval (GitHub run `52363132597`: 10 users and 4 ideas updated, 0 messages).

This means the data-backed child is the documented staging target. The schema-only branch is a superseded copy. The owner's note that it must not be assumed to hold production data is correct: it was never copied from live data.

### Suitability

| Question | Data-backed child (`kri8-production-dat…`) | Schema-only (`stagi…`) |
| --- | --- | --- |
| Is it the documented staging target? | Yes | No, superseded |
| Has the required schema? | Last checked 2026-12-28: missing the four tables, the column and the indexes, as the migration expects | Expected to match the same baseline, but **not checked** |
| Has data to test against? | Yes: 10 users, 4 ideas, 0 friendships, 0 messages (last checked 2026-12-28) | No rows, so the data preflight passes trivially and proves nothing |
| Is the data anonymised? | Yes, as of 2026-12-28 | Not applicable |
| Suitable for the migration rehearsal? | Yes | Useful only for a schema-only dry run |

### Still unverified

- The full names and IDs of the two staging branches. The names above are truncated.
- Which branch `STAGING_DATABASE_URL` points to today. Only the owner can read the secret's endpoint host.
- The current schema of the data-backed child, since 2026-12-28.
- Whether the data-backed child is still anonymised.
- Whether production's endpoint host is different from the staging child's endpoint host.

### Recommendation

1. Treat the **data-backed child** as the single staging target. Confirm its full name and endpoint ID, and confirm that `STAGING_DATABASE_URL` points to that endpoint and to no other.
2. Before any run, compare the endpoint host of `STAGING_DATABASE_URL` with the host of `production`. They must differ.
3. Consider renaming the data-backed child to something that says "staging", such as `staging-data`, so nobody confuses it with production. This is a Neon dashboard change, so the owner makes it.
4. The schema-only branch can be kept as an optional dry run of the DDL, with no data. It is not the approval target.
5. Run the read-only inventory on the data-backed child before approval, because the last one is from 2026-12-28.

No migration or database change has been made. This addendum is documentation only.
