# Staging migration 0001 — approval request

**Status: prepared, not approved, not executed.** Nothing in this document authorizes running the migration. Approval must be a separate, explicit statement from the owner, recorded below before any step runs.

## What would run

- Migration file: `lib/db/migrations/0001_reconcile_current_schema_staging.sql`, run as one transaction.
- Target: the **staging** Neon child branch only. Not production.
- Effect: adds `push_tokens`, `push_receipts`, `user_blocks`, `idempotency_keys`, `ideas.is_profile_visible`, and friendship integrity rules. The migration is additive.
- Rehearsed: on a disposable PostgreSQL copy with synthetic data, including four rejected-input cases that roll back cleanly (CI run 53282135947 passed).

## Why it is needed

The test API and the account deletion feature both depend on these tables and columns. The test API cannot run correctly against staging until this is applied.

## Evidence still to refresh

The latest read-only evidence is from 28 December 2026. Before any approval, repeat these read-only checks on the current staging branch:

1. Schema inventory matches the baseline in `docs/STAGING-SCHEMA-DRIFT-2026-12-28.md`.
2. Row counts and the data-integrity preflight return zero violations (the read-only preflight job: a commit with the marker `ci: run read-only staging migration preflight [staging-preflight]`).

Do not run a new migration on the strength of the December results alone.

## Preconditions

- [ ] Exact Neon project and child-branch name, confirmed in the dashboard: ______________________
- [ ] Neon restore point created immediately before the migration; identifier and timestamp recorded privately: ______________________
- [ ] Restore point confirmed visible and restorable by the operator.
- [ ] Staging writes and scheduled jobs paused for the window.
- [ ] No other schema change running.
- [ ] Maintenance window agreed: ______________________

## Steps (after approval)

1. Re-confirm the database identity in the same session.
2. Run the migration with `psql -v ON_ERROR_STOP=1` in a single transaction. Do not use `drizzle-kit push`.
3. On error, the transaction rolls back. Stop; do not continue partway.
4. Verify the four new tables, the new column, and the friendship constraints exist; re-run the integrity queries; run API smoke tests against staging.

## Rollback

Restore the pre-migration restore point. Restoring discards any writes made after that point, so confirm with the owner first.

## Owner approval

Record the approval exactly as given, with the date and time:

> I approve running migration 0001 on the staging child branch named above, within the window above, after the preconditions are met.

Approved by: ______________________   Date/time: ______________________

This is not a production approval. Production needs its own review, backup, and approval.
