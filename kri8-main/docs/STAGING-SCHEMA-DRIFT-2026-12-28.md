# Kri8 staging schema drift assessment — 2026-12-28

## Scope and evidence

Read-only inventory captured by GitHub Actions workflow run 388 from the Neon staging connection. Artifact: `kri8-staging-schema-inventory`. Inventory timestamp: `2026-12-28T08:15:17.262Z`.

The inventory contains four application tables: `users`, `ideas`, `friendships`, and `messages`. It records their columns, indexes, constraints, and sequences. It contains schema metadata only; no application rows were queried or exported.

The current Drizzle schema entry point exports eight modules: users, ideas, friendships, messages, push tokens, push receipts, blocks, and idempotency keys.

The owner confirmed the Neon staging branch was created as a child of the production branch using the schema-only option. It is intended to represent the production schema at branch creation time without copying production records. Treat it as a structural baseline, not a production-data rehearsal.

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
