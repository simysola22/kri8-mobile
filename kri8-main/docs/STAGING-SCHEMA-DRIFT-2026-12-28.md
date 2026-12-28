# Staging schema drift assessment — 2026-12-28

## Scope and evidence

Read-only inventory captured by GitHub Actions workflow run 388 from the Neon staging connection. Artifact: `kri8-staging-schema-inventory`. Inventory timestamp: 2026-12-28T08:15:17Z.

The inventory contains 4 application tables, 37 columns, 19 indexes, 37 reported constraints, and 4 sequences. It contains schema metadata only; no application rows were queried or exported.

The current Drizzle schema entry point exports eight modules: users, ideas, friendships, messages, push tokens, push receipts, blocks, and idempotency keys.

**Important:** this is staging-only evidence. It does not establish that production has identical schema drift. No migration SQL has been generated or applied.

## Confirmed table/column drift

Present in current Drizzle schema but absent from the staging inventory:
- `push_tokens`
- `push_receipts`
- `user_blocks`
- `idempotency_keys`
- `ideas.is_profile_visible`

The staging inventory has only `users`, `ideas`, `friendships`, and `messages`.

## Index drift against current Drizzle declarations

### users
Missing:
- `users_username_lower_unique` on `lower(username)`

Existing:
- primary key
- unique `clerk_user_id`
- unique `username`

The existing case-sensitive username unique index is not a substitute for the case-insensitive lower(username) index.

### ideas
Missing current declarations:
- `idx_ideas_user_id`
- `idx_ideas_profile_id`
- `idx_ideas_profile_gallery`
- `idx_ideas_user_parent_id`
- `idx_ideas_user_created_date_id`
- `idx_ideas_user_used_date_id`
- `idx_ideas_user_custom_date_id`

Existing staging indexes include older date indexes named `idx_ideas_custom_date` and `idx_ideas_used_date`, as well as `idx_ideas_user_created`, `idx_ideas_user_used`, `idx_ideas_parent`, and `idx_ideas_automark`. Do not create replacements until their definitions and query coverage have been reviewed; similarly named or overlapping indexes are not automatically equivalent.

### friendships
Missing current declarations:
- `friendships_pair_unique` using LEAST/GREATEST requester/addressee IDs
- `idx_friendships_requester_id`
- `idx_friendships_addressee_id`

Existing `unique_friendship` is directional and does not replace the pair-order-independent uniqueness rule.

### messages
Missing current declarations:
- `idx_messages_conversation_latest`
- `idx_messages_unread_conversation`

### push_tokens, push_receipts, user_blocks, idempotency_keys
Their tables and all associated indexes are absent from the inventory.

## Constraint drift

Staging has foreign keys and primary keys for the four existing tables. It does not show the current Drizzle checks:
- `friendships_no_self`
- `friendships_valid_status`

It also does not show the current case-insensitive username uniqueness rule. New tables' foreign keys and uniqueness constraints cannot exist while those tables are absent.

## Migration safety decisions

1. Do not run `drizzle-kit push` or `push-force` against staging or production as a substitute for a reviewed migration.
2. Do not apply any DDL until the intended target baseline is confirmed and data-impact prechecks are written.
3. Review unique-index preconditions (duplicate normalized usernames; duplicate unordered friendship pairs) before adding constraints.
4. Review existing index overlap and actual query plans before adding indexes.
5. Add missing tables/columns/constraints/indexes through explicit, ordered, staging-only SQL after review.
6. Verify constraints, indexes, sequences, and application regression tests after staging rehearsal.
7. Production migration remains a separate, explicitly approved operation with backup and rollback/recovery plan.

## Current conclusion

The staging schema is behind the current Drizzle declarations in several material areas. This is a genuine release blocker for a safe migration rehearsal, but not yet a reason to modify any database. First establish whether the staging branch was created from the intended production baseline and confirm its schema-only clone semantics; then build and review a staged migration plan.
