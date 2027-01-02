# Changelog

Dates are in UTC. Commit hashes refer to `codex/kri8-production-finalization`. All entries below are on the branch and pushed together.

## 2027-01-02 (Terms draft)

### Legal
- `/terms` now holds a full draft of 19 sections in place of the earlier outline. It covers eligibility, the AI features, content ownership and licence, acceptable use, reporting and appeals (DSA-style), blocking, subscriptions and refunds, in-app and web account deletion, third parties, termination, disclaimers, liability, governing law and contact. Every business fact is a highlighted `[PLACEHOLDER]`. The banner says the draft is not approved. Effective date is `[DATE OF APPROVAL]`. Research basis: Apple guideline 5.1.1(v), Google Play's account deletion policy, DSA hosting obligations, Apple auto-renewable subscription rules.
- Not published. The page goes live only with the next web deploy, which still needs approval.
- The footer "Terms of Use" link on the landing page is hidden, as the owner approved. The `/terms` route stays, so the page can be restored by adding the link back. The unused `Link` import was removed.

## 2027-01-02 (review packs)

### Documentation
- Added `docs/DEPLOYMENT-CHECKLIST.md`: release scope, order (migration, API, web), environment variables to verify, pre-deploy checks, health checks, rollback and risks. Nothing deployed.
- Added `docs/STAGING-MIGRATION-PACKET.md`: target, current schema, the 381-line migration (23 indexes, 4 tables, 2 constraints), execution and rollback plans, downtime and data-loss risks. Not approved, not run. Exact Neon branch name and restore point are still unconfirmed.
- Added `docs/MOCKUP-SANDBOX-REVIEW.md`: contents, dependencies, CI impact and options. The folder is unchanged.
- Added `docs/TERMS-PREPARATION.md`: section structure, 20 items the owner must supply, and a note that a placeholder Terms page is already live at `/terms`. Nothing published.
- Added D-016 to `DECISIONS.md`.

## 2027-01-02

### Security
- **Message stream tickets** (API + web). Login tokens are no longer sent in stream URLs. `POST /api/social/messages/:userId/stream-ticket` issues a 30-second, single-use ticket that is bound to one conversation. The stream route accepts `?ticket=`. The `?token=` promotion was removed from `app.ts`. Tests: `tests/streamTickets.test.ts` (6) and four route tests in `tests/security.test.ts`. See D-012.

### Cleanup
- Removed `artifacts/api-server/src/routes/test.ts`, an unused debug helper that printed all idea rows (D-011).

### Deployment and CI
- Vercel builds with pinned pnpm 10.34.11 and `--frozen-lockfile`. Regression test `artifacts/kri8/tests/deployConfig.test.ts` (D-009). Pushed as `26ac2ae`.
- The staging job in `.github/workflows/reliability.yml` shows a schema fingerprint, not its structure. The JSON artifact upload was removed (D-008). Pushed as `0c21019`.

### Documentation
- Added `docs/STAGING-MIGRATION-APPROVAL-REQUEST.md` (not approved, not run) (D-007). Pushed as `95be79f`.
- Added `docs/DECISIONS.md` and `docs/CHANGELOG.md`.
- Added `README.md` at the repository root.

### Earlier today (already pushed)
- Account deletion: API `807c3b8`, web `88a895d`, phone `cec922e` (D-004).
- AI daily cap `30b6376` (D-003); unused phone permissions removed `e09ad6a` (D-002).
