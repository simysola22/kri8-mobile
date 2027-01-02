# Kri8 manual QA checklist

Working branch: `codex/kri8-production-finalization`
CI-verified commit: `40c8b6f25a4da8526d216f20ad9bf1ec4080e5ec`
Purpose: structured owner-led functional testing before any staging migration or production rollout.

## Safety boundary

- Test only against a disposable/local environment or the dedicated anonymized Neon staging branch.
- Do not point a test build at production.
- Do not paste Clerk, database, Expo, or provider secrets into issue reports or chat.
- Do not run database migrations from the app or use `push-force`.
- Use test accounts and synthetic content only.

## Authentication and account isolation

- [ ] Fresh sign-in and sign-out.
- [ ] Cold launch while signed in; verify session restoration.
- [ ] Switch between two test accounts on the same device/browser.
- [ ] Confirm ideas, messages, friends, blocks, profile settings and cached state do not cross accounts.
- [ ] Attempt an unauthenticated API request; expect HTTP 401.

## Ideas and nested branches

- [ ] Create, edit and delete an idea.
- [ ] Create a branch, then a nested branch several levels deep.
- [ ] Open a parent and verify only its direct children are initially loaded.
- [ ] Load another page of children and open a child branch.
- [ ] Search, filter used/unused, and paginate ideas without duplicates or gaps.
- [ ] Assign a valid custom date; reject impossible dates such as February 31.
- [ ] Mark an idea used and verify the calendar/list state.
- [ ] Delete a branch root and verify its descendants disappear while unrelated ideas remain.
- [ ] Verify a different account cannot read, edit, delete, or branch another user's idea.

## Calendar and public profile

- [ ] Open different months and paginate a month containing more than one page of ideas.
- [ ] Confirm loaded/represented counts are not mistaken for global totals.
- [ ] Keep profile private and verify public profile requests return no private data.
- [ ] Make profile public but leave ideas hidden; verify no ideas appear.
- [ ] Opt one idea into profile visibility; verify only that idea appears publicly.
- [ ] Turn profile private again and verify public idea requests stop returning content.

## Community, blocking and messaging

- [ ] Send, accept and reject friend requests using two test accounts.
- [ ] Confirm only the addressed recipient can respond to a pending request.
- [ ] Remove an accepted friend and verify messaging is no longer available.
- [ ] Block a user; verify existing friendship is removed and both directions of messaging are denied.
- [ ] Unblock and verify no friendship is silently recreated.
- [ ] Send and receive messages; verify read state and conversation ordering.
- [ ] Load older messages and additional conversation pages.
- [ ] Open an SSE stream, send a message from the other account, then disconnect/reconnect.
- [ ] Verify blocking or unfriending terminates the active pair stream.

## Push and offline behaviour

- [ ] Register a test device token; reject malformed token payloads.
- [ ] Verify duplicate registration does not create duplicate device rows.
- [ ] Test sign-out/account switching and ensure one account's token/state is not reused for another.
- [ ] Exercise offline mutation retry and verify an idempotent retry does not duplicate an idea or branch.
- [ ] Verify push delivery and receipt reconciliation only after the staging scheduler and Expo credentials are configured.
- [ ] Tap a message notification with the app open, in the background, fully closed, and locked by biometrics: each opens that conversation once, and a locked app asks to unlock first.
- [ ] Use "Mark Read" on a message notification and confirm the unread count clears without opening the app.
- [ ] Edit an idea offline, reconnect, and immediately edit it again: the second edit must be the one that remains.
- [ ] Build the development and preview profiles without `EXPO_PUBLIC_API_BASE_URL`, then with the production URL: both must show the setup screen and contact no server.
- [ ] Type a full idea on the capture screen: no AI request is sent until "Get AI suggestions" is tapped.

## Record defects

For each defect capture: route/screen, test account role (A or B), exact steps, expected result, actual result, timestamp and sanitized logs. Never include tokens, passwords, personal data, or full database connection strings.

## Not covered by this manual checklist

This checklist does not replace the pending Neon restore-point and migration rehearsal, query-plan review, physical-device testing, load test, backup-restore rehearsal, monitoring setup, or production configuration review.
