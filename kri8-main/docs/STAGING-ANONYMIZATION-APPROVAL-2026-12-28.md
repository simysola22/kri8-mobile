# Approved staging anonymization — 2026-12-28

This records the owner's explicit approval in the conversation to anonymize the separate Neon data-backed staging branch. It does not authorize any production database mutation.

The guarded GitHub Actions operation requires all of the following:
- Push to `codex/kri8-production-finalization`.
- Push actor `simysola22`.
- Exact commit message marker: `ops: anonymize approved staging snapshot [approved-staging-anonymization]`.
- `STAGING_DATABASE_URL` is configured in GitHub Actions.
- Database identity is `neondb`, schema `public`.
- Exact read-only snapshot row counts match the verified staging snapshot: 10 users, 4 ideas, 0 friendships, 0 messages.

The operation runs in one transaction with bounded lock and statement timeouts. It replaces user names, usernames, emails and Clerk IDs with deterministic synthetic staging values; clears bios and avatar URLs; makes profiles private; replaces idea titles and clears idea insight/origin/notes/video-editing notes; and replaces message content if any messages exist. It preserves row counts, primary keys, foreign-key relationships, friendship rows, timestamps, and idea parent relationships. Any failed precondition or verification rolls back the transaction.

The workflow does not export row contents. It reports only affected-row totals and aggregate row counts. Production is not targeted or authorized.
