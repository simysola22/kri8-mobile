# Kri8

Kri8 is a place to capture ideas, develop them into branches, plan them on a calendar, and share the ones you choose with friends and with the public. It is one product with three front ends:

- **Phone app** (iOS and Android) built with Expo and React Native, in `kri8-main/artifacts/kri8-mobile`.
- **Website** built with React and Vite, in `kri8-main/artifacts/kri8`, hosted on Vercel.
- **API** built with Express 5 and PostgreSQL, in `kri8-main/artifacts/api-server`, hosted on Render.

This file is the starting point for anyone new to the project. It explains what the product does, how the pieces fit together, how to run and test them, how they are deployed, and where the decisions are recorded.

| Document | What it covers |
| --- | --- |
| This README | Overview, architecture, setup, testing, deployment, conventions |
| [`kri8-main/docs/DECISIONS.md`](kri8-main/docs/DECISIONS.md) | Why things are the way they are, and which choices are still open |
| [`kri8-main/docs/CHANGELOG.md`](kri8-main/docs/CHANGELOG.md) | What changed, and when |
| [`kri8-main/docs/PRODUCTION-READINESS-TRACKER.md`](kri8-main/docs/PRODUCTION-READINESS-TRACKER.md) | Launch checklist and its status |
| [`kri8-main/docs/REAL-DEVICE-TEST-PLAN.md`](kri8-main/docs/REAL-DEVICE-TEST-PLAN.md) | Test plan for physical phones |
| [`kri8-main/docs/MANUAL-QA-CHECKLIST.md`](kri8-main/docs/MANUAL-QA-CHECKLIST.md) | Manual checks for the web app |
| [`kri8-main/docs/STAGING-MIGRATION-RUNBOOK.md`](kri8-main/docs/STAGING-MIGRATION-RUNBOOK.md) | How a staging migration is run, and what to check |
| [`kri8-main/docs/STAGING-MIGRATION-APPROVAL-REQUEST.md`](kri8-main/docs/STAGING-MIGRATION-APPROVAL-REQUEST.md) | The approval request for the pending staging migration |
| [`kri8-main/docs/LOAD-TEST-RUNBOOK.md`](kri8-main/docs/LOAD-TEST-RUNBOOK.md) | Load testing of the API |
| [`kri8-main/docs/RELIABILITY-REPAIRS.md`](kri8-main/docs/RELIABILITY-REPAIRS.md) | Earlier reliability fixes and their rationale |
| [`MOBILE_ARCHITECTURE.md`](MOBILE_ARCHITECTURE.md) | Phone app structure in more depth |

---

## 1. What the product does

### Ideas
An **idea** is the basic record. Each has a title, and optionally an insight, an origin, notes and video-editing notes. It has a date, which defaults to the day it was created and can be set by hand. It can be marked as used, with a used date.

- **Branches.** An idea can have child ideas. A branch is itself an idea with a parent, so trees of ideas are possible. Each idea shows how many branches it has.
- **Calendar.** Ideas are shown by date, so a user can see what they captured or planned on a given day.
- **Dashboard and stats.** Counts of ideas, how many are used, and recent activity.
- **Search and filters.** Search by text, and filter by used or unused, or by parent. Results are paged with a cursor.
- **Profile visibility.** Each idea can be shown on the owner's public profile (`is_profile_visible`). It is private by default.

### Trends and AI assistance
- **Trends dashboard.** Shows trending topics and hashtags. The data comes from a provider chosen by `TREND_PROVIDER`: `mock` (fixture data for development and tests) or `youtube` (YouTube Data API v3, which needs `YOUTUBE_API_KEY`). Without a configured provider the endpoint returns `503 TREND_PROVIDER_NOT_CONFIGURED`.
- **Analyze, inspire and detail.** AI helpers that read an idea and suggest angles, or expand on a topic. They call OpenAI, which needs `OPENAI_API_KEY`. Each account has a per-minute limit and a daily cap of `AI_DAILY_LIMIT` requests (default 30).

### Social
- **Friends.** Send, accept, reject and remove friend requests. A request is `pending`, then `accepted` or `rejected`. Blocking a user removes any friendship between you.
- **Blocks.** A user can block another. Blocking removes the friendship, and stops messages and live streams in both directions.
- **Messages.** One-to-one conversations between friends. Messages are sent with a POST and delivered live over a server-sent event stream. There is a conversation list with unread counts.
- **Profiles.** Public profiles by username. They show only the owner's ideas that are marked visible on the profile (`is_profile_visible`).

### Account and privacy
- **Sign-in** is handled by Clerk (email and password, or the providers configured in Clerk).
- **Username** must be unique, and availability can be checked while typing.
- **Account deletion.** A user can permanently delete their account from the web settings, the public page `/delete-account`, or the phone Profile screen. Deletion removes all of the user's content, then their Clerk identity. The account is refused for an hour afterwards.
- **Theme preference** is saved per account.

### Phone app extras
- **Offline capture.** Ideas can be written without a connection. Writes go into a queue and are sent when the phone is back online. Each write carries an idempotency key, so a retry never creates a duplicate.
- **Drafts.** Unfinished ideas are kept on the device.
- **Sync status and recovery.** A screen shows what is waiting to sync and lets the user retry or discard a failed change.
- **Push notifications.** Device tokens are registered with the API, and delivery receipts are checked by a scheduled job.
- **Eight colour themes.** Aurora, Cyber, Crimson, Midnight, Monochrome, Nature, Ocean Deep and Sky.
- **Universal search** across ideas and people.

### Website extras
- **Exports.** Export ideas to PowerPoint (`.pptx`) in the browser.
- **Live messages** using the ticket flow described in D-012.

### Not built yet (placeholders)
These files exist as architecture only. They are not wired into the product, and the app does not depend on them:
- `SubscriptionService`, `FeatureFlagService` and `EntitlementService`: monetization is not built. No plans are sold.
- `CreatorScoreService`: creator reputation is not shown to anyone.
- `CaptureDetectionService`: the capture workflow does not yet detect content types.
- `NotificationService`: interactive notifications are not built. Basic push registration is (see above).
- `AnalyticsService`: it only logs to the console. No analytics provider is connected.
- `BiometricService` and `useBiometric`: present in the code. Confirm they work on a real device before relying on them (see the real-device test plan).

---

## 2. Architecture

```
 Phone app (Expo)  ──┐                       ┌──────────────┐
                     ├── HTTPS + Clerk ──►  │  API         │ ── PostgreSQL (Neon)
 Website (Vite)    ──┘   token              │  (Express 5) │
                                            └──────┬───────┘
 Clerk (identity) ◄───── user and token checks ────┤
 OpenAI / YouTube ◄───── AI and trend lookups ─────┤
 Expo push service ◄──── notifications ────────────┘
```

### Repository layout
The git repository root is `kri8-mobile/`. The monorepo is in `kri8-main/`, which is a pnpm workspace.

```
kri8-mobile/                      git repository root
├── README.md                     this file
├── .github/workflows/            CI: reliability, staging preflight, staging anonymization
└── kri8-main/                    pnpm monorepo
    ├── artifacts/
    │   ├── api-server/           Express API (+ tests, load tests)
    │   ├── kri8/                 web app (Vite + React), deployed to Vercel
    │   ├── kri8-mobile/          phone app (Expo), deployed via EAS
    │   └── mockup-sandbox/       separate design sandbox (see D-010)
    ├── lib/
    │   ├── db/                   Drizzle schema, migrations, database pool
    │   ├── api-spec/             OpenAPI definition (openapi.yaml) and Orval config
    │   ├── api-zod/              generated Zod schemas and types for the API
    │   ├── api-client-react/     generated React Query client for the web app
    │   └── trend-engine/         trend providers (mock and YouTube)
    ├── docs/                     runbooks, decisions, changelog, test plans
    ├── scripts/                  workspace scripts
    ├── package.json              root scripts
    └── pnpm-workspace.yaml       workspace packages and dependency overrides
```

### API (`artifacts/api-server`)
- **Entry point.** `src/index.ts` reads `PORT`, starts the HTTP server, and closes cleanly on `SIGTERM`. `src/app.ts` sets up middleware.
- **Middleware, in order:** security headers, request logging, CORS (exact origins from `ALLOWED_ORIGIN`, and localhost only in development), the Clerk proxy, JSON body parsing with a size limit, Clerk authentication, rate limits, routes, and finally the error handler.
- **Authentication.** Every user route uses `requireAuth`. It checks the Clerk session and refuses accounts that are being deleted or already deleted.
- **Rate limits.** Per account, falling back to IP. A global limit of 1,200 requests per 15 minutes, a write limit of 60 per 15 minutes, a stream-connection limit, and an AI limit. All of these are in memory (see D-001).
- **Errors.** Client errors keep a clear message. Server errors return a generic message and are logged with detail.
- **Validation.** Request bodies are checked with Zod schemas (`validateBody`). Most request bodies also reject unknown fields.

**Endpoints** (all under `/api`)

| Area | Method and path | Purpose |
| --- | --- | --- |
| Health | `GET /healthz` | Reports the database latency and pool state |
| Users | `GET /users/me`, `PATCH /users/me` | Read and update the signed-in user |
| | `GET /users/username-availability` | Check a username |
| | `GET /users/search` | Find people |
| | `POST /users/me/push-token`, `DELETE /users/me/push-token` | Register or remove a device token |
| Account | `DELETE /users/me` | Permanently delete the account (body `{"confirmation":"DELETE"}`) |
| Ideas | `GET /ideas`, `POST /ideas` | List with search and paging; create |
| | `GET /ideas/:id`, `PATCH /ideas/:id`, `DELETE /ideas/:id` | Read, update, delete one idea |
| | `GET /ideas/:id/branches`, `POST /ideas/:id/branches` | List or add branches |
| | `POST /ideas/:id/mark-used` | Mark an idea as used |
| | `GET /ideas/stats`, `GET /ideas/recent`, `GET /ideas/calendar` | Dashboard figures, recent ideas, calendar view |
| Profiles | `GET /profile/:username`, `GET /profile/:username/ideas` | Public profile and its public ideas |
| Social | `GET /social/friends`, `POST /social/friends/:userId`, `DELETE /social/friends/:userId` | Friends |
| | `PATCH /social/friends/:requestId/respond` | Accept or reject a request |
| | `GET /social/blocks`, `POST /social/blocks/:userId`, `DELETE /social/blocks/:userId` | Blocks |
| | `GET /social/conversations` | Conversation list |
| | `GET /social/messages/:userId`, `POST /social/messages/:userId` | Read and send messages |
| | `POST /social/messages/:userId/stream-ticket` | Get a 30-second stream ticket (D-012) |
| | `GET /social/messages/:userId/stream` | Live messages (SSE), with `?ticket=` or a bearer header |
| Trends | `GET /trends/dashboard`, `POST /trends/analyze`, `POST /trends/inspire`, `POST /trends/detail` | Trends and AI helpers |
| Internal | `POST /internal/push-receipts/process` | Scheduled job: check push receipts and remove dead tokens. Requires `PUSH_RECEIPT_SECRET` as a bearer token. |

Any other `/api` path returns `404 {"error":"API route not found"}`. Anything else is served as the web app.

### Database (`lib/db`)
PostgreSQL on Neon, accessed through Drizzle ORM. The schema is in `lib/db/src/schema/`.

| Table | Key columns | Notes |
| --- | --- | --- |
| `users` | `clerk_user_id`, `email`, `name`, `username`, `bio`, `avatar_url`, `is_public`, `theme_preference` | One row per signed-in person. `username` is unique, ignoring case. |
| `ideas` | `user_id`, `title`, `insight`, `origin`, `notes`, `video_editing_notes`, `created_date`, `used_date`, `custom_date`, `is_used`, `parent_idea_id`, `branch_count`, `is_profile_visible` | `parent_idea_id` makes branches. Deleting a user deletes their ideas. |
| `friendships` | `requester_id`, `addressee_id`, `status` | `status` is `pending`, `accepted` or `rejected`. Self-friendship is rejected. Each pair is stored once. |
| `user_blocks` | `blocker_id`, `blocked_id` | One row per block. |
| `messages` | `sender_id`, `receiver_id`, `content`, `is_read` | `content` is 1 to 2,000 characters. |
| `push_tokens` | `user_id`, `token`, `platform` | One row per device. |
| `push_receipts` | `user_id`, `receipt_id`, `token` | Short-lived receipts, cleaned up by the scheduled job. |
| `idempotency_keys` | `user_id`, `scope`, `key`, `request_hash`, `status_code`, `response` | Makes offline retries safe. Old keys are cleaned up. |

Every user-owned table references `users` with `ON DELETE CASCADE`, so deleting a user removes their data. A migration check of this runs in CI.

### Web app (`artifacts/kri8`)
- **Stack.** React 19, Vite, `wouter` for routing, TanStack React Query (through `api-client-react`), Clerk (`@clerk/react`) for sign-in, Tailwind CSS, and shadcn/ui components in `src/components/ui`.
- **Pages.** `auth`, `dashboard`, `idea-detail`, `calendar`, `trends`, `social`, `messages`, `public-profile`, `settings`, `exports`, `delete-account`, `terms`, `not-found`.
- **Hosting.** Vercel, at `www.kri8.space` (the bare domain redirects there). `vercel.json` pins the install and build commands and sends every route to `index.html`.
- **Configuration.** `VITE_API_BASE_URL` (the API address), `VITE_CLERK_PUBLISHABLE_KEY`, and optionally `VITE_CLERK_PROXY_URL`.

### Phone app (`artifacts/kri8-mobile`)
- **Stack.** Expo SDK 54, React Native 0.81, Expo Router, Clerk for Expo, React Query, and local storage for drafts and the offline queue.
- **Screens.** Sign in and sign up; tabs for Home, Capture, Ideas (list and detail), AI, Community (friends and messages), Search, Profile (and public profiles by username), and Sync recovery.
- **Offline.** `src/stores/offlineQueue.ts` holds writes while offline. `src/services/syncEngine.ts` sends them when the network returns, following the rules in `offlineMutationPolicy.ts`.
- **Configuration.** `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_APP_ENV`, `EXPO_PUBLIC_SUPPORT_EMAIL` and `EXPO_PUBLIC_SUPPORT_URL`. Development and preview builds refuse the production API address.
- **Permissions.** Notifications, and biometric unlock (Face ID, fingerprint). Camera, microphone and storage are blocked (D-002).

### Shared libraries (`lib/`)
- `api-spec/openapi.yaml` is the source of truth for the API. Orval generates `api-zod` and `api-client-react` from it. The generated files in this repository were hand-edited to match the existing style. Regenerate them with care (see "Working on the code").
- `db` exports the Drizzle schema, the database pool and the migrations.
- `trend-engine` holds the trend providers.

---

## 3. Running it locally

### Prerequisites
- Node.js 22 or later.
- pnpm **10.34.11**. pnpm 9 cannot read the lockfile, so do not use it. Run `corepack enable` and then `corepack prepare pnpm@10.34.11 --activate`.
- A PostgreSQL database. For development, use a local instance or a Neon development branch. Never use production.
- For the phone app: Expo Go or a development build, and an Android or iOS simulator.

### Install
```powershell
cd kri8-mobile\kri8-main
pnpm install --frozen-lockfile
```

### Run the API
```powershell
$env:DATABASE_URL = "postgres://..."          # development database only
$env:CLERK_SECRET_KEY = "sk_test_..."          # test key
$env:CLERK_PUBLISHABLE_KEY = "pk_test_..."     # test key
$env:PORT = "8080"
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run start
```
Without Clerk keys, the API runs in development mode with a fixed dev user. It refuses to start without keys in any other environment.

### Run the website
```powershell
$env:VITE_API_BASE_URL = "http://localhost:8080"
$env:VITE_CLERK_PUBLISHABLE_KEY = "pk_test_..."
pnpm --filter @workspace/kri8 run dev
```

### Run the phone app
```powershell
cd kri8-main\artifacts\kri8-mobile
copy .env.example .env      # then set the values; use your computer's LAN address, not localhost, on a phone
pnpm run start
```

---

## 4. Testing

| Check | Command | What it covers |
| --- | --- | --- |
| API tests | `pnpm test:api` | Routes, security, account deletion, stream tickets, rate limits, cleanup queries, trends |
| Web and phone tests | `pnpm test:clients` | Web: account deletion, API access, idea pages and usage rules, deploy configuration. Phone: account deletion, permissions, offline sync, notification routing, suggestion logic, API configuration |
| Typecheck | `pnpm typecheck` | Shared libraries, the API, the web app, the phone app |
| Web build | `pnpm --filter @workspace/kri8 run build` | Production bundle |
| Migration rehearsal | CI job `migration-rehearsal` | Applies the migrations to an in-memory PostgreSQL and runs the cascade check |

Tests are written with Node's built-in test runner. API tests run with `tsx --test`. Real phones and real Clerk sign-in are not covered by automated tests. Use `docs/REAL-DEVICE-TEST-PLAN.md` for those.

---

## 5. Deployment and operations

| Part | Host | Deploys from | Notes |
| --- | --- | --- | --- |
| API | Render | `codex/kri8-production-finalization` | One instance only (see D-001). Set the environment variables in the Render dashboard. |
| Website | Vercel | the branch, with previews | Production domain `www.kri8.space`. Set `VITE_*` values per environment. |
| Phone app | Expo / EAS | manual builds | Store submission needs Apple and Google accounts. |
| Database | Neon | n/a | Staging is a child branch of production. Production changes need separate approval. |

### Environment variables (API)

| Name | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `PORT` | Yes | Port to listen on |
| `NODE_ENV` | Yes | `production` in deployed environments |
| `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY` | Yes outside development | Clerk instance; must match the front ends |
| `ALLOWED_ORIGIN` | Yes for the website | Comma-separated exact origins, such as `https://www.kri8.space` |
| `AI_DAILY_LIMIT` | No (30) | Daily AI requests per account |
| `OPENAI_API_KEY` | For AI features | OpenAI access |
| `TREND_PROVIDER`, `YOUTUBE_API_KEY` | For trends | `mock` or `youtube` |
| `PUSH_RECEIPT_SECRET` | For the scheduled job | Bearer secret for `/internal/push-receipts/process` |
| `LOG_LEVEL` | No (info) | Logging level |

Keep every secret in the hosting dashboard. Never put one in the repository, a URL, or a chat message.

### Health
`GET /api/healthz` returns `200` with the database latency when the database is reachable, and `503` when it is not.

---

## 6. Continuous integration

Workflows are in `.github/workflows/`.

- **reliability.yml** runs on every push to `codex/kri8-production-finalization` and on pull requests to `main`. Its jobs are `quality` (typecheck, tests and builds), `security` (secret scan and dependency audit), `staging-database` (checks the staging connection and required tables, without printing their structure), and `migration-rehearsal` (applies the migrations to an in-memory PostgreSQL and checks the cascades).
- **staging-preflight.yml** runs read-only checks against staging only when the commit message carries the marker `[staging-preflight]`.
- **staging-anonymization.yml** runs only on an approved commit marker. It replaces personal data on the staging branch and never touches production.

A commit message containing a marker starts a staging job, so avoid writing those markers by accident.

---

## 7. Security

- Sign-in and identity come from Clerk. The API verifies every user request.
- Login tokens are never placed in URLs. Message streams use short-lived, single-use tickets (D-012).
- Secrets are stored only in hosting dashboards and GitHub secrets.
- Responses carry `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, and `Strict-Transport-Security` in production.
- The dev login bypass can only be turned on in local development without Clerk keys.
- Rate limits protect sign-in, writes, streams and paid AI calls.
- Account deletion removes all personal data, and its cascades are tested.

Known gaps to address before scale: rate limits and streams are in memory (D-001, D-015); recent phone searches are stored per device, not per account.

---

## 8. Working on the code

- **Branches.** Work on `codex/kri8-production-finalization`. Do not change `main` without an explicit review.
- **Commits.** Small commits with a clear message. Label new code with a short comment tag when it is a security or cleanup change, as the stream-ticket code does (`[STREAM-AUTH]`), so the change is easy to find later.
- **Decisions.** Record any decision that affects the architecture, security or data in `docs/DECISIONS.md`, and any change in `docs/CHANGELOG.md`.
- **API contract.** Change `lib/api-spec/openapi.yaml` first, then regenerate the clients. If the generator cannot run on your machine, make the same change in the generated files, and check them with the typecheck.
- **Database.** Add a migration in `lib/db/migrations` and test it with the rehearsal before it goes near staging.
- **Tests.** Every fix gets a regression test.
- **Style.** The files use CRLF line endings on Windows. Keep them consistent within a file.

---

## 9. Glossary

- **Idea**: a captured thought, which can have branches.
- **Branch**: a child idea under another idea.
- **Stream ticket**: a 30-second, single-use value that opens one message stream.
- **Idempotency key**: an identifier sent with a write so that a retry is not applied twice.
- **SSE**: server-sent events, the one-way live connection used for messages.
- **Staging**: the Neon child branch used for testing the database. It is a copy of the production schema, and it is not production.

---

## 10. Open questions for the owner

1. Keep or delete `artifacts/mockup-sandbox` (D-010).
2. When to move rate limits and streams to shared storage so the API can scale out (D-015).
3. Approval for the staging migration (D-007).
4. Legal details in the Terms page: company name, support email and privacy policy.
5. Hosting confirmation for production: whether the live API deploys automatically from the branch.
