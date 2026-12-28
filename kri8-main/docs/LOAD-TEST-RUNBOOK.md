# Kri8 staging load-test runbook

This harness measures authenticated, read-only core API traffic. It does not create ideas, send messages, invoke paid AI providers, or exercise Expo push delivery.

## Safety requirements

- Run only against an isolated Neon staging database and staging API deployment.
- Use synthetic test accounts and synthetic content. Never use production Clerk tokens or real user records.
- Keep the token JSON file outside the repository and do not upload it to GitHub.
- Keep the API at one instance during this first test: rate limiting and SSE fan-out are still process-local.
- Do not jump directly to 25,000 concurrent VUs. A 25,000-user account population is not the same as 25,000 simultaneous active requests.

## Prepare test accounts

Create at least as many dedicated staging Clerk test accounts as the intended peak VU count. Generate a valid session token for each account and save them in a local JSON array, for example:

```json
[
  "CLERK_SESSION_TOKEN_FOR_TEST_USER_001",
  "CLERK_SESSION_TOKEN_FOR_TEST_USER_002"
]
```

The first `K6_VUS` tokens must belong to distinct test accounts. The first `/api/users/me` request creates the corresponding Kri8 user row if it does not exist.

## Run

Install k6 on the load-generator machine, then run:

```bash
KRI8_API_BASE_URL="https://YOUR-STAGING-API-ORIGIN" \
KRI8_TEST_TOKENS_FILE="/secure/local/path/kri8-test-tokens.json" \
KRI8_LOAD_TEST_CONFIRM_STAGING="YES" \
K6_VUS=100 \
k6 run kri8-main/artifacts/api-server/load-tests/core-api.js
```

Start at 100 VUs. After reviewing the first run and staging resource graphs, repeat at 250, 500 and 1,000 VUs as capacity allows. Only attempt 25,000 concurrent VUs after the owner approves the cost and the staging environment has sufficient isolated database and API capacity.

## Workload and initial thresholds

Each VU rotates through:

- `GET /api/users/me`
- `GET /api/ideas?limit=50`
- `GET /api/social/conversations?limit=50`

The script ramps up, holds peak load, then ramps down over 15 minutes. Initial acceptance thresholds are:

- HTTP failure rate below 1%.
- p95 request duration below 800 ms.
- p99 request duration below 2,000 ms.
- At least 99% of checks pass.

These are initial engineering targets, not proof of 25,000-user capacity. Record API CPU/memory, database CPU/connections, pool waiters, query latency, 429/5xx rates and error logs alongside each run. Stop immediately if the staging database approaches connection exhaustion or the API returns sustained 5xx responses.

This is a read-only smoke/load profile. It does not replace offline-sync, concurrent-write, messaging/SSE, push, migration-recovery, or physical-device acceptance tests.
