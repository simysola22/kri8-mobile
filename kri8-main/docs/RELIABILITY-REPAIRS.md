# Reliability repair rollout

This branch contains source changes only. It does not deploy the API, alter the live database, or merge into `main`.

## Required database schema update

The API and mobile code now expect two schema additions:

- `ideas.is_profile_visible` (boolean, default false). Public profile galleries now include only ideas explicitly opted in by their owner.
- `push_tokens` table (user, Expo token, platform, timestamps).
- `user_blocks` table (blocker, blocked user, timestamp); blocking ends the friendship and prevents friend requests and messages. The authenticated `POST /api/users/me/push-token` endpoint stores device tokens; new messages trigger best-effort Expo push delivery.

Before deploying the API, review and apply the Drizzle schema changes from `kri8-main` using the repository's normal database-change procedure. The current DB package exposes:

```sh
pnpm --filter @workspace/db push
```

Run this against a staging database first. Confirm the generated changes, then apply to production during a controlled deploy. Do not use `push-force`.

## Deployment configuration

- Set `ALLOWED_ORIGIN` to a comma-separated list of exact production frontend origins, including scheme (for example `https://your-production-domain.example`). Wildcard Vercel/Replit origins are no longer accepted in production.
- Localhost remains allowed only when `NODE_ENV=development`.
- Push delivery uses Expo's public push service; no additional server secret is required for the current implementation.

## Data compatibility

- Existing ideas default to `is_profile_visible = false`. Owners must explicitly enable sharing per idea from the idea detail screen. A public account profile alone no longer publishes all ideas.
- Drafts and offline mutations are now stored in per-Clerk-user namespaces. The legacy unscoped queue/draft keys are intentionally not replayed or reassigned to an account because their owner cannot be proven. They remain in local storage for manual recovery if needed.
- Offline mutations survive sign-out in their original account namespace and are only drained when that account is active.

## Verification

GitHub Actions now runs workspace typechecking, mobile typechecking, and API tests for this branch. Physical-device checks are still required for offline queue switching, biometric cold launch, Expo push receipt, and public-profile privacy.
