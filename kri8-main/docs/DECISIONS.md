# Engineering decision log

Each entry records a decision, why it was made, and what it means for future work. Newest first. Decisions that change behaviour also appear in [CHANGELOG.md](CHANGELOG.md).

Status values: **Accepted** (in force), **Superseded** (replaced by a later entry), **Open** (needs an owner decision).


## D-016: Owner approval gates every production and staging action
**Date:** 2027-01-02 · **Status:** Accepted

The owner has set these gates: no production deployment, no production or staging migration, and no publication of legal text without explicit written approval. Review packs are prepared first, covering the deployment checklist (`DEPLOYMENT-CHECKLIST.md`), the migration packet (`STAGING-MIGRATION-PACKET.md`) and the Terms preparation (`TERMS-PREPARATION.md`). Each gate is recorded here until approval is given.

**Consequence.** The migration must run before the API deploy, and the API before the web app. The order is in the deployment checklist.

---

## D-015: Open, for the owner: shared state before scaling out
**Date:** 2027-01-02 · **Status:** Open

Before a second API instance is run, move rate limiting, stream tickets, deletion state and stream fan-out to a shared store (Redis or Postgres `LISTEN/NOTIFY`). Until then the API must stay at one instance. Owner decision: when to fund this work.

---

## D-012: Message streams authenticate with single-use tickets, not login tokens in URLs
**Date:** 2027-01-02 · **Status:** Accepted

**Context.** Server-sent events (`EventSource`) cannot send an `Authorization` header. The web app therefore put the full Clerk session token in `?token=`. URLs are written to proxy and CDN logs and browser history, so a token leaked this way stayed usable for its whole lifetime.

**Decision.** A client first calls `POST /api/social/messages/:userId/stream-ticket` with its normal `Authorization` header. The API returns a random, 32-byte ticket that lasts 30 seconds and works once. The stream is then opened with `?ticket=`. The ticket is bound to one conversation partner, and a ticket for another conversation is burned. The `?token=` promotion in `app.ts` is removed, so login tokens are no longer accepted in URLs.

**Consequences.**
- Tickets live in process memory, like the rate limiter and the stream registry. The API must keep running as one instance until a shared store such as Redis is added (see D-015).
- Clients reconnect by requesting a new ticket. They do not rely on `EventSource`'s built-in retry, which would reuse a dead ticket.
- Deleted or deleting accounts are refused at the stream step as well.
- The API and the web app should be deployed together. If the web app ships first, its ticket request fails and it retries every three seconds until the API catches up.

**Alternatives rejected.** Switching to WebSockets or polling was a larger change, with no gain on the current scale. Moving the token into a cookie was blocked because the web app and API are on different domains.

---

## D-011: Remove the unused debug route
**Date:** 2027-01-02 · **Status:** Accepted

`artifacts/api-server/src/routes/test.ts` exported a `testDb()` helper that printed every idea row. Nothing imported it, and it was not mounted in the router. It was removed so that no one later wires it up by accident and exposes user data.

---

## D-010: Keep the `mockup-sandbox` artifact until the owner decides
**Date:** 2027-01-02 · **Status:** Open (recommendation added 2027-01-02, see `MOCKUP-SANDBOX-REVIEW.md`)

`artifacts/mockup-sandbox` is a separate Vite app, left over from the Replit era, and it is not used by the API, the web app or the mobile app. It was not deleted, because it is not this work's code and it is not clear whether it holds design material. **Review:** `MOCKUP-SANDBOX-REVIEW.md` finds no importers and no production effect, but it is typechecked by CI and shares catalog versions with the web app. Recommended: move the five differing UI components into the web app after comparing them, then remove the sandbox in its own commit. **Owner decision needed.**

---

## D-009: Build and deploy the web app with pinned pnpm 10 and a frozen lockfile
**Date:** 2027-01-02 · **Status:** Accepted (commit `26ac2ae`)

Vercel used `pnpm install --no-frozen-lockfile`, so the installed versions could differ from the tested ones. pnpm 9 also ignores the security overrides in `pnpm-workspace.yaml` and cannot read the lockfile. The build now pins `pnpm@10.34.11` and installs with `--frozen-lockfile`. A regression test checks the settings. A Vercel preview built successfully on the pushed commit.

---

## D-008: Public CI logs show a fingerprint of the staging schema, not its structure
**Date:** 2027-01-02 · **Status:** Accepted (commit `0c21019`)

The repository is public, so its CI logs and artifacts are public too. The staging job printed table names, column names and row counts, and uploaded a JSON inventory. The job still checks the connection and the required tables, and it now prints a SHA-256 fingerprint of the schema. Drift is still detectable, and the structure is not exposed. Past artifacts are not removed automatically; they expire after seven days.

---

## D-007: Staging migration needs signed owner approval before it runs
**Date:** 2027-01-02 · **Status:** Accepted

The migration `0001_reconcile_current_schema_staging.sql` changes a shared database. Even with the project handed over to me, I do not run DDL on staging or production. A prepared approval request is in `docs/STAGING-MIGRATION-APPROVAL-REQUEST.md` (commit `95be79f`). Owner approval, a fresh read-only check, a named Neon branch and a restore point are all required first.

---

## D-006: Production rules that do not change
**Date:** 2027-01-02 · **Status:** Accepted

- Work lands only on `codex/kri8-production-finalization`. `main` is not modified.
- Nothing is deployed to production by hand. Render and Vercel deploy what is on the branch.
- Migrations and data changes on production are not run from this repository without a separate review.
- Secrets are entered only in the hosting dashboards, never in chat or in the repository.

---

## D-005: Test keys for testing, live keys for production
**Date:** 2027-01-02 · **Status:** Accepted

Clerk has separate test and live instances. The test API and the preview web app use test keys, and the production API and the live site keep live keys. A test key in production would stop real users from signing in.

---

## D-004: Account deletion is built on the API, with web and phone clients
**Date:** 2027-01-02 · **Status:** Accepted (commits `807c3b8`, `88a895d`, `cec922e`)

App stores require in-app account deletion. The API removes the user's content first, then the Clerk identity, then runs a final sweep. A 404 from Clerk counts as already deleted. Live message streams close, and the account is refused for one hour afterwards. Deletion is available in the web settings, at a public `/delete-account` page, and in the phone Profile screen.

---

## D-003: A daily cap on paid AI requests
**Date:** 2027-01-02 · **Status:** Accepted (commit `30b6376`)

Each account can make 30 AI requests per 24 hours (`AI_DAILY_LIMIT`). The per-minute AI limiter still applies. This guards against runaway OpenAI or YouTube costs from a single account.

---

## D-002: Remove unused phone permissions
**Date:** 2027-01-02 · **Status:** Accepted (commit `e09ad6a`)

The phone app asked for camera, microphone and storage permissions it did not use, and packages for them were still installed. Store reviewers reject apps that ask for unused permissions, and each one adds privacy exposure. The permissions, and the `expo-camera`, `expo-av` and `expo-image-picker` packages, were removed. A test checks the permission list.

---

## D-001: Keep the API as one instance for now
**Date:** 2027-01-02 · **Status:** Accepted

Rate limits, deletion state, stream registry and stream tickets are all in memory. With more than one instance, limits reset on each restart and streams cannot reach clients on other instances. Scaling out needs a shared store first. This is the largest scaling constraint in the system, and it is listed as D-015.
