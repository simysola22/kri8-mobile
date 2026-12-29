# Kri8 staging schema drift assessment — 2026-12-28

## Scope and evidence

Read-only inventory captured by GitHub Actions workflow run 388 from the Neon staging connection. Artifact: `kri8-staging-schema-inventory`. Inventory timestamp: `2026-12-28T08:15:17.262Z`.

The inventory contains four application tables: `users`, `ideas`, `friendships`, and `messages`. It records their columns, indexes, constraints, and sequences. It contains schema metadata only; no application rows were queried or exported.

The current Drizzle schema entry point exports eight modules: users, ideas, friendships, messages, push tokens, push receipts, blocks, and idempotency keys.

The Neon staging target is a dedicated child branch of production. It was initially created as a schema-only branch, then a separate data-backed child branch was created for controlled staging verification. The active `STAGING_DATABASE_URL` was updated to the data-backed child, and its application rows were anonymized in place under explicit owner approval. The latest read-only preflight confirms 10 users, 4 ideas, 0 friendships and 0 messages, with all nine migration/data-integrity guards clear. This is a sanitized staging snapshot, not live production data. The latest schema inventory was captured by [reliability run 52365062244](https://github.com/simysola22/kri8-mobile/actions/runs/52365062244); the expanded read-only data preflight passed in [run 52365062232](https://github.com/simysola22/kri8-mobile/actions/runs/52365062232).

## Confirmed drift against current Drizzle declarations

### Missing tables and column

- Missing table: `push_tokens`
- Missing table: `push_receipts`
- Missing table: `user_blocks`
- Missing table: `idempotency_keys`
- Missing column: `ideas.is_profile_visible boolean NOT NULL DEFAULT false`

### Missing indexes

Users:
- `users_username_lower_unique` on `lower(username)`
- Existing `users_username_unique` is case-sensitive and does not replace lower(username) uniqueness.

Ideas:
- `idx_ideas_user_id`
- `idx_ideas_profile_id`
- `idx_ideas_profile_gallery`
- `idx_ideas_user_parent_id`
- `idx_ideas_user_created_date_id`
- `idx_ideas_user_used_date_id`
- `idx_ideas_user_custom_date_id`

Existing idea indexes include `idx_ideas_user_created`, `idx_ideas_user_used`, `idx_ideas_parent`, `idx_ideas_custom_date`, `idx_ideas_used_date`, and `idx_ideas_automark`. Some overlap in leading columns but do not all provide the new cursor/order keys. Do not delete existing indexes until query plans and workload are reviewed.

Friendships:
- `friendships_pair_unique` on LEAST/GREATEST requester/addressee IDs
- `idx_friendships_requester_id`
- `idx_friendships_addressee_id`

Existing `unique_friendship` enforces directional uniqueness only and does not prevent a reverse-direction duplicate.

Messages:
- `idx_messages_conversation_latest`
- `idx_messages_unread_conversation`

The four missing tables and their declared indexes are included in the migration draft.

### Missing integrity constraints

- `friendships_no_self`
- `friendships_valid_status`

The inventory shows primary keys and foreign keys on existing tables. It also represents NOT NULL attributes as generated check constraints in its constraint listing; those are not application-level CHECK constraints.

## Draft migration

A draft SQL reconciliation has been committed at:

`kri8-main/lib/db/migrations/0001_reconcile_current_schema_staging.sql`

It is transactional, uses `IF NOT EXISTS` for additive objects, checks for duplicate normalized usernames and invalid/duplicate friendship pairs before adding unique/check constraints, and validates the new friendship checks. It does not drop or rewrite existing tables or indexes.

**This SQL is a draft, not authorization to execute.** It has not been applied to staging or production. Before execution, confirm the target database, verify current index definitions by catalog (not names alone), and run data prechecks against the actual target. Because staging was created schema-only, its empty-data checks cannot prove production data satisfies the new unique constraints.

## Safety decisions and next gates

1. Do not run `drizzle-kit push` or `push-force` against staging or production as a substitute for a reviewed migration.
2. Confirm staging remains the intended production child and has not diverged since inventory capture.
3. Run the draft migration against staging only after explicit owner approval.
4. Re-capture and compare schema metadata after staging rehearsal; test API regression flows against staging.
5. Before production, run duplicate/data-integrity prechecks against production itself, take and verify a recoverable backup, assess lock duration and index build strategy, and prepare a maintenance/rollback plan.
6. Keep production migration as a separate explicitly approved operation.

## Current conclusion

Staging schema is behind the current Drizzle declarations in material areas. The draft reconciliation is prepared but unapplied. Production remains untouched. Staging rehearsal and production data prechecks remain release gates.


## Automated rehearsal evidence (2026-12-28)

The read-only Neon staging connectivity and schema-inventory job passed in [workflow run 52260421226](https://github.com/simysola22/kri8-mobile/actions/runs/52260421226). The disposable PostgreSQL 16 rehearsal also passed:

- The baseline fixture loaded and the reconciliation migration completed, including postflight checks for required columns, indexes and integrity constraints.
- A negative test inserted two usernames that differ only by case. The migration correctly failed during preflight, and the test verified transaction rollback left neither the new `push_tokens` table nor `ideas.is_profile_visible` column behind.
- The full workflow also passed workspace/API/mobile typechecks, API regression tests, API/web production builds, Android/iOS/mobile-web exports, secret scanning and dependency audit.

Exact tested branch head: `48d7f7c6e76e80c217601f871356c4d6b77d7bef`.

**Scope limitation:** this is a disposable PostgreSQL rehearsal against a schema fixture, not an execution against Neon. The Neon job reads schema metadata, and the separate read-only preflight checks anonymized staging data without exporting row values. No DDL has been applied to the Neon staging branch or production. Production data prechecks are still required before any production migration. The migration's transactional index creation can take locks; assess index build strategy and lock budget against real staging/production workload before rollout.


## Synthetic migration fixture and integrity rejection coverage (2026-12-28)

The disposable PostgreSQL fixture now seeds synthetic records only (two users, three ideas including one parent/child pair, one accepted friendship and one message). After applying the migration, CI verifies row counts, ownership/parent relationship, friendship/message contents and the safe false default for `ideas.is_profile_visible`.

The same workflow then rebuilds the baseline for four independent negative preflight scenarios: duplicate usernames ignoring case, self-friendship rows, unsupported friendship statuses and duplicate unordered friendship pairs. Each case must raise the expected preflight error and leave neither `push_tokens` nor `ideas.is_profile_visible` behind after rollback.

This remains a disposable PostgreSQL rehearsal. The Neon branch is still schema-only, and no Neon or production DDL has been executed. Exact branch head `4e2e732ec88244f2d6c52f412be57924a22f2fd3` passed [workflow run 52343947793](https://github.com/simysola22/kri8-mobile/actions/runs/52343947793).
