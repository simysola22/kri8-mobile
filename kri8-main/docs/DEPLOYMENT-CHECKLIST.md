# Production deployment checklist

**Status: prepared, not approved.** Nothing in this checklist has been deployed. Production deployment needs the owner's explicit written approval after this checklist is reviewed.

## Release scope (commit range to review)

Changes since the last production release that touch the API, the web app or the database:

| Commit | Change | Touches |
| --- | --- | --- |
| `30b6376` | AI daily cap (30 per account per 24 h) | API |
| `e09ad6a` | Removed unused phone permissions | Phone only |
| `807c3b8` | Account deletion endpoint, `DELETE /api/users/me` | API, DB reads |
| `88a895d` | Account deletion in web settings and public `/delete-account` page | Web |
| `cec922e` | Account deletion in phone Profile | Phone only |
| `26ac2ae` | Pinned pnpm 10, frozen lockfile for the web build | Web build |
| `0c21019` | Staging CI shows a fingerprint, not the schema | CI only |
| `95be79f` | Staging migration approval request | Docs only |
| `aa41167` | Stream tickets replace login tokens in stream URLs | API and web |
| `2b4c5b6` | Removed unused debug route | API |
| `ffbd962` | README, decision log, changelog | Docs only |

**Database changes** are not part of this release until the migration is approved (see `STAGING-MIGRATION-PACKET.md`). The current API code needs the migration's tables (`push_tokens`, `push_receipts`, `user_blocks`, `idempotency_keys`) and the `ideas.is_profile_visible` column. Production therefore cannot run this API code until the migration has been applied there.

## Order of operations

The order is fixed. Each step must pass before the next one starts.

1. **Database migration** (only after separate production approval). Apply `0001_reconcile_current_schema_staging.sql` to production after its own preflight, backup and review. The API code below depends on it.
2. **API** (Render). Deploy and pass the health checks below.
3. **Web app** (Vercel). Deploy only after the API is live and healthy.
4. **Phone app.** Not deployed by this change. It has no server-side dependency on the stream tickets. Phone builds go through EAS and store review, and are separate.

Why the API comes before the web app: the new web app calls `POST /api/social/messages/:userId/stream-ticket`, which the old API does not have. If the web app ships first, live messages retry every three seconds until the API catches up. If an old web app runs against the new API, its `?token=` stream requests are refused, so live messages stop until the user reloads.

## Environment variables to verify before the API deploy

Check each value in the Render dashboard. Do not paste any value into chat or a repository file.

| Variable | Must be | Check |
| --- | --- | --- |
| `NODE_ENV` | `production` | |
| `PORT` | set | Render provides it |
| `DATABASE_URL` | production Neon connection | Points at the production branch, not staging |
| `CLERK_SECRET_KEY` | **live** `sk_live_...` | Same Clerk instance as the live front ends |
| `CLERK_PUBLISHABLE_KEY` | **live** `pk_live_...` | Same instance as `VITE_CLERK_PUBLISHABLE_KEY` |
| `ALLOWED_ORIGIN` | includes `https://www.kri8.space` | Exact origin, no trailing slash. Add the bare domain only if it serves the app. |
| `AI_DAILY_LIMIT` | `30` or the agreed value | Optional |
| `OPENAI_API_KEY` | live key with a spending limit | Needed for AI features |
| `TREND_PROVIDER` | `youtube` for production | `mock` returns fixture data and must not reach users |
| `YOUTUBE_API_KEY` | live key | Needed when `TREND_PROVIDER=youtube` |
| `PUSH_RECEIPT_SECRET` | random, at least 32 characters | The scheduled receipt job sends it as a bearer token |
| `LOG_LEVEL` | `info` | |

Front ends (Vercel, production scope):

| Variable | Must be |
| --- | --- |
| `VITE_API_BASE_URL` | the production Render API address |
| `VITE_CLERK_PUBLISHABLE_KEY` | the **live** `pk_live_...` key |
| `VITE_CLERK_PROXY_URL` | only if the API Clerk proxy is used |

Preview scope in Vercel must keep test keys and point at the test API, so that previews never use live data.

## Pre-deploy checks (all must pass on the exact commit)

- [ ] `reliability.yml` passes on the release commit (quality, security, rehearsal, staging connectivity).
- [ ] `pnpm run test:api` and `pnpm run test:clients` pass locally or in CI.
- [ ] The Vercel preview for the release commit builds.
- [ ] The Render build for the release commit succeeds in a staging or test service first.
- [ ] Migration status confirmed: the production database has the objects listed above (or the migration has been approved and applied in a separate step).
- [ ] A restore point exists for production before the migration, and its identifier is recorded in the private operations log.
- [ ] The Clerk live instance's session token includes the `email` and `name` claims the API reads.

## Health checks

| When | Check | Expected |
| --- | --- | --- |
| After the API deploy | `GET https://<api>/api/healthz` | `200`, `status: "ok"`, `dbLatencyMs` under 200 |
| After the API deploy | `GET https://<api>/api/ideas` with no token | `401` |
| After the API deploy | `POST https://<api>/api/social/messages/1/stream-ticket` with no token | `401` |
| After the API deploy | `GET https://<api>/api/social/messages/1/stream?token=anything` | `401` (URL tokens are refused) |
| After the API deploy | Unknown route `GET https://<api>/api/nope` | `404` JSON |
| After the web deploy | `https://www.kri8.space/` | Loads and signs in with the live Clerk instance |
| After the web deploy | `https://www.kri8.space/terms` | Loads (see the Terms note below) |
| After the web deploy | Open a conversation with a friend | Messages appear live; a new message arrives without a reload |
| After the web deploy | Account deletion, using a throwaway account | Completes and signs out (only with your approval) |

Check the logs for the first 30 minutes after each deploy. Look for `Unhandled request error`, `Failed to issue stream ticket` and `CORS: rejected origin`. A burst of CORS rejections means `ALLOWED_ORIGIN` is wrong.

## Rollback procedure

| Part | How to roll back | Data impact |
| --- | --- | --- |
| API (Render) | Redeploy the previous successful deploy from the Render dashboard | None. The change is code only. The database is not changed. |
| Web (Vercel) | Promote the previous production deployment in the Vercel dashboard | None |
| Database | Do **not** drop tables or columns. Restore the pre-migration restore point only with owner approval (see `STAGING-MIGRATION-PACKET.md`) | Restoring discards writes made after the restore point |

Roll back the API first if it is unhealthy. If the web app is the only problem, roll back the web app alone. Stream tickets are in memory, so restarting the API drops open streams, and the web app reconnects on its own.

## Known risks for this release

- **Single API instance.** Rate limits, stream tickets and the stream registry are in memory (D-001). A restart resets them. Keep one instance.
- **Stream tickets** are also in memory. A ticket issued just before a restart fails, and the client requests a new one.
- **Terms page.** The live `/terms` page contains placeholder text, and it says so on the page. See `TERMS-PREPARATION.md`.
- **Public CI logs and old artifacts** still show staging structure until they expire (see D-008).

## Sign-off

| Role | Name | Approval (written) | Date |
| --- | --- | --- | --- |
| Owner | | | |
