# Kri8 real-device test plan

- **Branch:** `codex/kri8-production-finalization`
- **Commit:** `6d396f8`
- **Written:** 2027-01-02
- **Status:** not yet executed. Expected results come from reading the code at this commit, not from a device.

If you test a later commit, write that commit on the run sheet and recheck the "Known gaps" section.

## 1. Safety rules

- Never test against production. Do not install or test the EAS `production` profile with this plan.
- Use only made-up test accounts and content.
- Never put passwords, tokens, keys, database addresses or private messages in screenshots, recordings or bug reports. Check server logs before sharing them: the web live-message address contains a sign-in token.
- This plan does not authorize a database migration. Follow `STAGING-MIGRATION-RUNBOOK.md` and get owner approval first.
- **Stop all testing** if ENV-03, ENV-04 or ENV-06 fails, or if any test data appears in production.

## 2. What must exist first

Each test names what it needs using these labels.

| Label | What it means | Status at this commit |
|---|---|---|
| **Build** | An installed development or preview build with a Clerk **test** key (`pk_test_…`). iPhone builds also need an Apple Developer account. | Owner must create |
| **Backend** | A non-production API, connected to a database that already has migration 0001, using the same Clerk test instance as the app. Its address is set as `EXPO_PUBLIC_API_BASE_URL` in the matching EAS environment. | **Missing** |
| **Web** | The web app running against the same test API and Clerk instance, with its origin in the API's `ALLOWED_ORIGIN`. | **Missing** |
| **Push** | Working Expo push credentials: Firebase for Android, Apple push key for iPhone. | **Not verified**; no Firebase config file is in the repository |
| **AI** | `OPENAI_API_KEY`, `YOUTUBE_API_KEY` and the trend provider set on the test API, with a spending limit. | **Not verified** |
| **Server access** | Someone who can read the test API's logs, and for some tests stop its database or change its settings. | Owner must arrange |

### Tests blocked until each item exists

| Missing item | Tests that cannot run |
|---|---|
| Staging or local test API | Everything except ENV-01, ENV-02, ENV-03, ENV-05 and PERM-05 |
| Database with migration 0001 | The same list. The idea, block, push-token and duplicate-protection features use columns or tables that it adds. |
| Test web app | Every test labelled **Web** |
| Push credentials | Every test labelled **Push** (all of sections 9 and 10, except PUSH-07) |
| AI and YouTube keys | Every test labelled **AI** |
| `PUSH_RECEIPT_SECRET` and a schedule | PUSH-09 |
| Link association files on `kri8.space` | LINK-02 |
| A control that makes a profile public | The public half of SHARE-02 (see Known gaps) |

A local API on your computer can replace staging for **development** builds only. The phone and computer must share a Wi-Fi network, and the address must be the computer's network address, not `localhost`. Preview builds require `https`.

## 3. Test setup

**Devices (minimum)**

| Name | Device |
|---|---|
| Android 1 | Android 13 or later, mid-range, fingerprint set up |
| Android 2 | An older or low-memory Android phone |
| iPhone 1 | Face ID iPhone on a current iOS version |
| iPhone 2 | Older or Touch ID iPhone, if available |

**Accounts:** A and B are friends. C is not connected to either. Use a username for each.

**Test data for A:** at least 120 ideas (more than one page), one idea with three levels of branches, and one parent with more than one page of branches. Create data slowly or have the owner load it: each account can make only 60 changes per 15 minutes.

**Standard start:** unless a test says otherwise, the app is a fresh install of the named build, signed in as A, online, with app lock off and no pending changes.

**Useful commands (Android, phone connected by USB)**

```powershell
adb logcat -c
```

```powershell
adb logcat -d -t 2000
```

```powershell
adb shell dumpsys meminfo space.kri8.mobile
```

```powershell
adb shell dumpsys batterystats space.kri8.mobile
```

On iPhone, crash reports are under **Settings > Privacy & Security > Analytics & Improvements > Analytics Data**. This project has no crash-reporting service, so collect crashes by hand.

**Record for every test:** test ID, commit, build profile, device and OS version, account (A, B or C), time with time zone, and Pass, Fail or Blocked. "Record" below lists the extra evidence for that test.

## 4. Known gaps: read before testing

These come from the code. Do not log them again as new bugs. Do report any behavior that differs from what is described.

| # | Gap | Effect on testing |
|---|---|---|
| G1 | The phone app has no screen to edit an idea's title, insight or notes, or to create a branch. | Do these in the web app. On the phone, "editing" means the **Public profile** switch and **Mark used**. |
| G2 | The phone app has no calendar, share or export screen. | Calendar and exports are tested in the web app. |
| G3 | Neither app has a control to make a whole profile public, or to schedule an idea for a date. | Public profiles and scheduled calendar dates need data set by the owner. |
| G4 | Web **Mark as Used** sent a date the API rejects at `6d396f8`. Fixed in the commits after `2ace5fc`. | IDEA-07 should pass on newer builds. |
| G5 | Retrying an older paused change could overwrite a newer one from the same phone up to `91e1908`. Fixed in the next commits. Newer changes from another device are still covered by G6. | CON-05 should pass on newer builds. |
| G6 | There is no conflict warning. If two devices change the same field, the last change received wins. | CON-01 to CON-03 check that this happens predictably. |
| G7 | Only new messages send push notifications. Friend requests, trends and reminders do not. | There is no test for those notification types. |
| G8 | Notification **Reply** opens the conversation. It does not let you type inside the notification. | TAP-05 tests this behavior. |
| G9 | The phone app checks for messages every 15 seconds in an open chat and every 30 seconds in Community. It has no instant connection. | Do not expect instant delivery on the phone. The web app does update live. |
| G10 | Camera and Voice are placeholders that say "coming in Phase 3". Their permissions were removed after `30b6376`. | See PERM-02 and PERM-05. |
| G11 | An idea created offline does not appear in Ideas until it syncs, so it cannot be changed before then. | See OFF-02. |
| G12 | The idea list is kept in memory only. | After a restart without internet, earlier ideas are not available. |
| G13 | CSV export is marked "Soon". Account deletion was added after `e09ad6a`. | CSV is not testable. See AUTH-12 and AUTH-13. |
| G14 | Web edits have no offline queue. | Web edits made offline are not saved for later. |

**Suspected, not confirmed:** AUTH-09 (Face ID may ask repeatedly), TAP-07 (Mark Read when the app is closed), and LINK-01 (idea links may show "Screen not found").

## 5. Recommended order

1. ENV, to prove the builds are safe.
2. AUTH and PERM.
3. IDEA, then OFF and CON.
4. SOC, then PUSH and TAP.
5. CAL, SEARCH, SHARE, EXPORT, LINK and AI.
6. PERF, on the final candidate build.

---

## 6. API environment (ENV)

Run ENV-01 to ENV-03 on separate builds. Their wrong settings are deliberate, so do not reuse those builds.

- [ ] **ENV-01 · No API address** (Android and iPhone · needs Build)
  - **Before:** A development build and a preview build, each made without `EXPO_PUBLIC_API_BASE_URL`. The Clerk test key is set.
  - **Do:** Install and open each build.
  - **Expect:** The "Finish connecting your workspace" screen names `EXPO_PUBLIC_API_BASE_URL` and says it is not set. There is no sign-in button.
  - **Fail if:** Sign-in or any app screen opens, or the app crashes.
  - **Record:** Screenshot of each build and its EAS build link.

- [ ] **ENV-02 · Insecure address in preview** (either platform · needs Build)
  - **Before:** A preview build whose address starts with `http://`.
  - **Do:** Open the app.
  - **Expect:** The setup screen says the address must use https.
  - **Fail if:** The app continues to sign-in.
  - **Record:** Screenshot.

- [ ] **ENV-03 · Production address is refused** (Android and iPhone · needs Build)
  - **Before:** A development build and a preview build, each deliberately given the production API address. Someone can watch the production request log, read-only.
  - **Do:** Open each build, wait two minutes, then close and reopen it.
  - **Expect:** The setup screen says the build points at the production API. Production receives no request from the phone.
  - **Fail if:** Sign-in opens, or production receives any request. **Stop all testing.**
  - **Record:** Screenshot, plus the test's start and end times checked against the production log.

- [ ] **ENV-04 · Normal use reaches only the test API** (Android and iPhone · needs Backend, Server access)
  - **Before:** A correctly configured build.
  - **Do:** Sign in, create an idea titled `ENV04` plus the time, open Community and open AI.
  - **Expect:** The requests and the new idea appear on the test API. Nothing appears in production.
  - **Fail if:** The idea is missing from the test API or present in production. **Stop all testing.**
  - **Record:** Idea title, matching test API log times, and confirmation that the production log was checked.
  - **Note:** Searching the app file for the production address proves nothing. Every build contains it as part of the block list.

- [ ] **ENV-05 · EAS settings review** (no phone needed)
  - **Before:** Access to the EAS project's environment variables.
  - **Do:** Check `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_APP_ENV` and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` for `development` and `preview`.
  - **Expect:** The API address is the test API, the label matches the profile, and the Clerk key starts with `pk_test_`.
  - **Fail if:** Any value is production, or the key starts with `pk_live_`. The app does not block a live Clerk key by itself.
  - **Record:** Variable names and a pass or fail for each. Do not record secret values.

- [ ] **ENV-06 · Sign-in uses the Clerk test instance** (Android and iPhone · needs Backend)
  - **Before:** Signed out. Access to the Clerk test dashboard.
  - **Do:** Create a new test account from the phone.
  - **Expect:** The account appears in the Clerk **test** instance only.
  - **Fail if:** It appears in the live instance. **Stop all testing.**
  - **Record:** Time and the instance name. Hide the email address.

- [ ] **ENV-07 · Test web app uses the test API** (desktop browser · needs Web)
  - **Before:** Test web app open with the browser's Network tab recording.
  - **Do:** Sign in, then open Ideas, Messages and Exports.
  - **Expect:** Every `/api/` request goes to the test API. The web app has no built-in production block, so check this by hand.
  - **Fail if:** Any request goes to the production API.
  - **Record:** Screenshot of the request host column, without tokens.

- [ ] **ENV-08 · Switching builds does not carry data over** (Android and iPhone · needs Backend)
  - **Before:** All build profiles share one app ID, so one replaces another. A preview build is installed with one offline change waiting.
  - **Do:** Uninstall the app, install a different non-production build, sign in and check the sync status.
  - **Expect:** No pending changes and no data from the earlier build.
  - **Fail if:** Old queued changes appear or are sent.
  - **Record:** Sync status before and after. Always uninstall before switching builds.

---

## 7. Authentication and sessions (AUTH)

- [ ] **AUTH-01 · Create an account** (Android and iPhone · needs Backend)
  - **Before:** Signed out, with an unused test email.
  - **Do:** Open account creation, finish the secure Clerk page and return to Kri8. If the app shows only **Sign In**, use the sign-up option on the Clerk page and note it.
  - **Expect:** The browser closes and Home opens with no ideas.
  - **Fail if:** You get stuck in the browser, see a blank screen, or must sign in again immediately.
  - **Record:** Screen recording, hiding the email and code.

- [ ] **AUTH-02 · Sign in and cancel** (Android and iPhone · needs Backend)
  - **Before:** Signed out, with an existing account.
  - **Do:** Tap **Sign In** and close the browser page. Tap **Sign In** again and complete it.
  - **Expect:** Cancelling returns to a usable sign-in screen. The second attempt opens Home.
  - **Fail if:** The button stays busy, the app freezes or the second attempt fails.
  - **Record:** Screen recording.

- [ ] **AUTH-03 · Stay signed in** (Android and iPhone · needs Backend)
  - **Before:** Signed in, online.
  - **Do:** Close the app from recent apps and reopen it. Restart the phone and open it again.
  - **Expect:** Home opens both times without signing in.
  - **Fail if:** You are signed out or the loading screen lasts more than 30 seconds.
  - **Record:** Time from tap to Home for each launch.

- [ ] **AUTH-04 · Return after a long break** (Android and iPhone · needs Backend)
  - **Before:** Signed in.
  - **Do:** Leave the app in the background overnight, for at least 8 hours. Reopen it, refresh Ideas and create an idea.
  - **Expect:** Both actions work without a repeated error.
  - **Fail if:** Requests keep failing, or the idea is lost.
  - **Record:** Background start and end times, and the idea title.

- [ ] **AUTH-05 · Sign out** (Android and iPhone · needs Backend)
  - **Before:** Signed in as A.
  - **Do:** Open **Profile > Sign Out** and confirm. Press Back (Android) or swipe back (iPhone), then reopen the app.
  - **Expect:** The sign-in screen stays in place and A's content cannot be seen.
  - **Fail if:** Any private screen appears after sign-out.
  - **Record:** Screen recording.

- [ ] **AUTH-06 · Switch accounts** (Android and iPhone · needs Backend)
  - **Before:** A has ideas, friends, recent searches, an unsaved Capture draft and one change queued offline.
  - **Do:** Sign out and sign in as B. Check Home, Ideas, Capture, Community, Search and sync status. Then switch back to A.
  - **Expect:** B sees none of A's ideas, messages, draft or queued changes. A's queued change syncs only after A returns.
  - **Fail if:** Any of A's content appears for B, even briefly, or A's change is saved to B's account. Report this as critical.
  - **Record:** Continuous recording of both switches.

- [ ] **AUTH-07 · Sign out without internet** (Android and iPhone · needs Backend)
  - **Before:** Signed in, then airplane mode on with Wi-Fi off.
  - **Do:** Sign out, wait 30 seconds, reconnect and reopen the app.
  - **Expect:** The app responds clearly and never shows private content once signed out.
  - **Fail if:** It freezes, crashes, or claims sign-out while still showing private content.
  - **Record:** Recording, and whether sign-out finished offline or after reconnecting.

- [ ] **AUTH-08 · Android app lock** (Android · needs Backend)
  - **Before:** A fingerprint is set up. Turn on **Profile > Security > Biometric unlock**.
  - **Do:** Send the app to the background and return. Unlock by fingerprint. Repeat using the device PIN, then repeat and cancel.
  - **Expect:** Content is hidden until unlock succeeds. Cancelling shows "Kri8 is locked" with **Try again**.
  - **Fail if:** Content shows before unlocking, or the lock repeats after success.
  - **Record:** A video filmed with another device, since the lock prompt may not appear in recordings.

- [ ] **AUTH-09 · iPhone app lock** (iPhone · needs Backend)
  - **Before:** Face ID or Touch ID is set up. Turn on **Biometric unlock**.
  - **Do:** Background and return, then unlock. Repeat five times. Also open and close Control Center, and repeat once using the passcode.
  - **Expect:** One successful check opens the app and it stays open. Opening Control Center may lock it again.
  - **Fail if:** Face ID asks again right after a success, or the app loops between locked and open. This is a suspected problem.
  - **Record:** Filmed video, and the number of prompts for each unlock.

- [ ] **AUTH-10 · App lock after a full close** (Android and iPhone · needs Backend)
  - **Before:** App lock on.
  - **Do:** Close the app fully and reopen it. Cancel the prompt, tap **Use account sign-in instead** and confirm.
  - **Expect:** No content shows first. You are signed out to the sign-in screen.
  - **Fail if:** Ideas flash on screen or you are trapped on the lock screen.
  - **Record:** Filmed video.

- [ ] **AUTH-11 · Change username** (Android and iPhone · needs Backend)
  - **Before:** Signed in as A. B's username is known.
  - **Do:** In Profile, tap **Edit username**. Try B's username, then a free one, and save.
  - **Expect:** The taken name is refused with a reason. The free one saves and appears in Profile.
  - **Fail if:** A duplicate saves, or the old name remains after refreshing.
  - **Record:** Screenshots of both results.

- [ ] **AUTH-12 · Delete an account** (Android and iPhone · needs Backend)
  - **Before:** Use a throwaway account C with an idea, an unfinished draft, a friend (A) and messages with A. Sign C in on a second device or the web as well.
  - **Do:** Open Profile, tap **Delete Account**, try to delete without typing DELETE, then type it and confirm. Use the second device. Sign up again with C's email.
  - **Expect:** Delete stays disabled until DELETE is typed. C is signed out on both devices. A no longer sees C or their messages. The new account is empty, with no old draft or recent searches.
  - **Fail if:** C can still sign in, any old content returns, or the app stays on a private screen.
  - **Record:** Filmed video, and a screenshot of A's friends and messages.

- [ ] **AUTH-13 · Deletion without internet** (Android and iPhone · needs Backend)
  - **Before:** Signed in as a throwaway account. Turn on airplane mode.
  - **Do:** Try to delete the account. Reconnect, wait two minutes, and reopen the app.
  - **Expect:** A connection message appears. The account still exists and is not deleted later by itself.
  - **Fail if:** The app says the account was deleted, or deletes it after reconnecting.
  - **Record:** Screenshot of the message and of the account after reconnecting.

---

## 8. Ideas, offline use and conflicts

### Ideas and branches (IDEA)

- [ ] **IDEA-01 · Create an idea** (Android and iPhone · needs Backend)
  - **Before:** Standard start.
  - **Do:** In **Capture > Text**, fill in Title, Insight and Notes. Tap **Save Idea** once.
  - **Expect:** Ideas opens with one matching idea, and its details match.
  - **Fail if:** It is missing, duplicated or changed.
  - **Record:** Title and screenshots of the list and details.

- [ ] **IDEA-02 · Special and long text** (Android and iPhone · needs Backend)
  - **Before:** Capture is open.
  - **Do:** Save an idea with emoji, accents, an Arabic or Hebrew line, and several paragraphs. Then try a title longer than 500 characters.
  - **Expect:** The first idea is preserved exactly. The second shows "Could not save idea" and keeps the typed text.
  - **Fail if:** Text is damaged, silently cut or lost.
  - **Record:** Screenshots before and after saving.

- [ ] **IDEA-03 · Recover a draft** (Android and iPhone · needs Backend)
  - **Before:** Capture is empty.
  - **Do:** Type a title and notes, wait two seconds and close the app fully. Reopen Capture, tap **Restore** and save.
  - **Expect:** "Recovered draft" appears and all text returns. The draft is gone after saving.
  - **Fail if:** Text is lost, or the draft returns after the save.
  - **Record:** Screen recording.

- [ ] **IDEA-04 · Edit on the web, view on the phone** (Android and iPhone · needs Backend, Web)
  - **Before:** The same idea is open on the web as A.
  - **Do:** Change its title on the web and click outside the field. On the phone, pull down to refresh Ideas, then open the idea.
  - **Expect:** The new title shows in the list and in the idea's details.
  - **Fail if:** The phone still shows old text after a refresh. Note separately whether only the details are old, since they can be cached for five minutes.
  - **Record:** Old and new title, and the time each screen updated.

- [ ] **IDEA-05 · Create nested branches** (Android and iPhone · needs Backend, Web)
  - **Before:** An idea exists.
  - **Do:** On the web, click **Branch** and add one. Open it and add another, to three levels. On the phone, refresh and open each level.
  - **Expect:** Each screen shows only its direct branches, and the count matches.
  - **Fail if:** A branch is missing, duplicated or under the wrong parent.
  - **Record:** Screenshot of each level on the phone.

- [ ] **IDEA-06 · Long lists and filters** (Android and iPhone · needs Backend)
  - **Before:** More than 120 numbered ideas, some used. One parent has more than one page of branches.
  - **Do:** Scroll to the end of Ideas. Try **All**, **Unused** and **Used**. In the large parent, tap **Load more branches**.
  - **Expect:** Every item appears once and filters are correct.
  - **Fail if:** Numbers are missing or repeated, or loading stops early.
  - **Record:** Expected and actual totals, and any missing numbers.

- [ ] **IDEA-07 · Mark as used** (Android and iPhone · needs Backend, Web)
  - **Before:** Two unused ideas.
  - **Do:** On the phone, tap **Mark used** on the first. On the web, click **Mark as Used** on the second, then reload the page.
  - **Expect:** Both show as used and stay used.
  - **Fail if:** Either returns to unused. The web half fails only on builds without the G4 fix.
  - **Record:** Phone screenshot and the web request status code.

- [ ] **IDEA-08 · Delete an idea and its branches** (Android and iPhone · needs Backend)
  - **Before:** A parent with nested branches, plus one unrelated idea.
  - **Do:** Tap **Delete Idea**, then **Cancel**. Tap it again and confirm. Refresh and search for each title.
  - **Expect:** Cancelling changes nothing. Confirming removes the parent and all its branches. The unrelated idea stays.
  - **Fail if:** Anything else is deleted or a branch remains.
  - **Record:** Titles before and after.

- [ ] **IDEA-09 · Other accounts cannot open an idea** (either platform · needs Backend, Web)
  - **Before:** You know the number in the web address of one of A's private ideas.
  - **Do:** Sign in to the web as B and open that address.
  - **Expect:** "Not found", with no content.
  - **Fail if:** B sees or can change any part of it. Report this as critical.
  - **Record:** Screenshot and idea number.

### Offline use (OFF)

Use airplane mode with Wi-Fi also turned off. Check that the phone really has no internet.

- [ ] **OFF-01 · Create an idea offline** (Android and iPhone · needs Backend)
  - **Before:** Signed in and online, with Capture open. Then go offline.
  - **Do:** Save an idea called `OFF01` plus the time.
  - **Expect:** "Saved locally" appears, and the app shows it is offline.
  - **Fail if:** The text disappears without this message, or the app crashes.
  - **Record:** Screenshot and time.

- [ ] **OFF-02 · Reconnect and sync** (Android and iPhone · needs Backend, Web)
  - **Before:** Continue from OFF-01. The idea is not in the Ideas list yet (G11).
  - **Do:** Reconnect with the app open and wait up to two minutes. Refresh Ideas and check the web.
  - **Expect:** Exactly one idea appears with the correct text, and no changes are pending.
  - **Fail if:** It is missing, duplicated or still pending after two minutes.
  - **Record:** Reconnect time, time synced, and a web screenshot.

- [ ] **OFF-03 · Close the app before reconnecting** (Android and iPhone · needs Backend)
  - **Before:** Offline, with one saved idea waiting.
  - **Do:** Close the app fully and restart the phone. Reconnect, open the app and wait two minutes.
  - **Expect:** The idea syncs once. Syncing is not expected while the app is closed.
  - **Fail if:** The idea is lost or duplicated.
  - **Record:** Title, and sync status after opening.

- [ ] **OFF-04 · Open the app with no internet** (Android and iPhone · needs Backend)
  - **Before:** Signed in earlier, app fully closed, phone offline.
  - **Do:** Open the app and wait 30 seconds. If possible, save an idea. Then reconnect.
  - **Expect:** The app reaches a usable or clearly explained screen. Earlier ideas may be missing (G12). Anything saved syncs later.
  - **Fail if:** It stays on the loading logo, crashes, signs you out or loses the idea.
  - **Record:** Recording from launch, and time to first usable screen.

- [ ] **OFF-05 · Change an idea offline** (Android and iPhone · needs Backend, Web)
  - **Before:** Open an idea online, then go offline.
  - **Do:** Turn **Public profile** on, and tap **Mark used**. Reconnect and wait two minutes. Reload the idea on the web.
  - **Expect:** The phone shows both changes at once. Both are saved after reconnecting.
  - **Fail if:** Either change reverts or is lost.
  - **Record:** Phone screenshots offline and after syncing. Confirm the visibility setting after restarting the phone app.

- [ ] **OFF-06 · Delete offline** (Android and iPhone · needs Backend)
  - **Before:** Open an idea online, then go offline.
  - **Do:** Delete it, reconnect, wait two minutes and refresh.
  - **Expect:** "Deletion queued" appears. The idea leaves the list and stays deleted.
  - **Fail if:** It returns after syncing.
  - **Record:** Screen recording.

- [ ] **OFF-07 · Connection lost during a save** (Android and iPhone · needs Backend, Web)
  - **Before:** Online on a slow mobile connection.
  - **Do:** Tap **Save Idea** and turn on airplane mode immediately. Reconnect after 30 seconds and wait two minutes. Do this 10 times with numbered titles.
  - **Expect:** Each title exists exactly once.
  - **Fail if:** Any idea is missing or duplicated.
  - **Record:** The 10 titles with a count for each.

- [ ] **OFF-08 · Wi-Fi with no internet** (Android and iPhone · needs Backend)
  - **Before:** Connected to a router whose internet cable is unplugged.
  - **Do:** Save an idea, wait up to 60 seconds, then restore the internet.
  - **Expect:** The idea is queued and syncs later. The save button does not stay busy.
  - **Fail if:** It hangs for more than 60 seconds or loses the text.
  - **Record:** Time until "Saved locally" and time until synced.

- [ ] **OFF-09 · Many offline changes** (either platform · needs Backend)
  - **Before:** Offline, with no other recent changes on the account.
  - **Do:** Save 20 numbered ideas. Reconnect and wait five minutes.
  - **Expect:** All 20 appear once.
  - **Fail if:** Any number is missing, repeated or needs attention.
  - **Record:** Number synced each minute.

### Conflicts and retries (CON)

- [ ] **CON-01 · Different fields on two devices** (Android and iPhone · needs Backend, Web)
  - **Before:** The same idea is open on the phone and web. The phone is offline.
  - **Do:** Turn **Public profile** on from the phone. Change the title on the web. Reconnect the phone and wait two minutes.
  - **Expect:** Both changes remain.
  - **Fail if:** Either change is lost.
  - **Record:** Final state on both devices.

- [ ] **CON-02 · Same field on two phones** (one Android and one iPhone · needs Backend)
  - **Before:** Both phones are signed in as A with the same idea open, and **Public profile** is off. Put phone 1 offline.
  - **Do:** On phone 1, turn it on. On phone 2 (online), turn it on, then off. Reconnect phone 1 and wait two minutes. Restart both apps.
  - **Expect:** Both phones show **ON**, because phone 1's change arrived last (G6).
  - **Fail if:** The phones disagree after restarting, or the change is lost.
  - **Record:** Order and time of each tap, and both final states.

- [ ] **CON-03 · Newest change wins on one phone** (Android and iPhone · needs Backend)
  - **Before:** An idea is open and the phone is offline.
  - **Do:** Turn **Public profile** on, reconnect, and immediately turn it off. Wait two minutes and restart the app. Repeat 10 times.
  - **Expect:** It is **OFF** every time.
  - **Fail if:** It ends **ON** even once.
  - **Record:** Result of each of the 10 attempts.

- [ ] **CON-04 · Change an idea deleted elsewhere** (Android and iPhone · needs Backend, Web)
  - **Before:** The idea is open on the phone, which is offline.
  - **Do:** Turn **Public profile** on from the phone. Delete the idea on the web. Reconnect and open "need attention" on Home. Tap **Retry this change**, then **Discard saved retry…** and confirm.
  - **Expect:** Sync recovery lists the change with "HTTP 404". Retrying fails again without losing it. Discarding removes it.
  - **Fail if:** The change vanishes without notice, retries forever, or recreates the idea.
  - **Record:** Screenshot of Sync recovery at each step.

- [ ] **CON-05 · Retry an old change after a newer one** (either platform · needs Backend, Server access)
  - **Before:** An idea with **Public profile** off. The owner stops the **test** database while leaving the API running.
  - **Do:** Turn it on and wait for "need attention". Start the database again. Turn it off and check that this saves. Then retry the old change, if it is still listed.
  - **Expect:** It stays **OFF**.
  - **Fail if:** It returns to **ON**. This fails only on builds without the G5 fix. The old change may already be gone from Sync recovery, which is correct.
  - **Record:** Recording, attempt count and final state after a restart.

- [ ] **CON-06 · Server problem, then recovery** (Android and iPhone · needs Backend, Server access)
  - **Before:** The test database is stopped and the API is running.
  - **Do:** Save one idea. Start the database again after 30 seconds. Wait two minutes, and use **Retry all paused changes** if it is offered.
  - **Expect:** The idea is kept during the outage and ends up saved once.
  - **Fail if:** It is lost or duplicated.
  - **Record:** Outage times, status shown and final count.

- [ ] **CON-07 · Change limit reached** (either platform · needs Backend)
  - **Before:** A test account with no changes in the last 15 minutes. The phone is offline.
  - **Do:** Queue 65 changes and reconnect. After 20 minutes, use **Retry all paused changes** if any need attention.
  - **Expect:** The limit of 60 per 15 minutes delays some changes, but all 65 are kept and eventually saved once.
  - **Fail if:** Any are lost or duplicated, or the app becomes unusable.
  - **Record:** Saved, pending and paused counts every five minutes.

- [ ] **CON-08 · Session ends with changes waiting** (Android and iPhone · needs Backend, Server access)
  - **Before:** One change is queued offline. The owner ends A's session in the Clerk test dashboard.
  - **Do:** Reconnect, sign in again as A if asked, and wait two minutes.
  - **Expect:** The change is kept and syncs after sign-in.
  - **Fail if:** It is discarded or sent for another account.
  - **Record:** Time the session ended, and the final state.

---

## 9. Push notifications (PUSH)

Use a real phone, not a simulator. B sends messages from another device. Android's **Force stop** in Settings blocks notifications by design; to close the app, swipe it away instead.

- [ ] **PUSH-01 · App open** (Android and iPhone · needs Backend, Push)
  - **Before:** Notifications allowed. A is on Home.
  - **Do:** B sends `PUSH01` plus the time.
  - **Expect:** One banner with sound shows B's name and the message. The app stays on Home.
  - **Fail if:** There is no banner, a duplicate, or the screen changes by itself.
  - **Record:** Sent and received times, and a screenshot.

- [ ] **PUSH-02 · App in the background** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 was open, then sent to the background.
  - **Do:** B sends five numbered messages, 10 seconds apart.
  - **Expect:** Each arrives once, normally within a minute.
  - **Fail if:** Any is missing or duplicated.
  - **Record:** Sent and received time for each.

- [ ] **PUSH-03 · App closed** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 is swiped away from recent apps.
  - **Do:** B sends one message.
  - **Expect:** One notification arrives.
  - **Fail if:** None arrives within five minutes on a good connection.
  - **Record:** Times, phone brand and battery-saving mode.

- [ ] **PUSH-04 · Phone locked** (Android and iPhone · needs Backend, Push)
  - **Before:** Screen locked for five minutes.
  - **Do:** B sends one message. Check the lock screen, then repeat with lock-screen previews hidden in phone settings.
  - **Expect:** The notification arrives and respects the preview setting.
  - **Fail if:** It arrives only after unlocking, or shows hidden text.
  - **Record:** Filmed video of the lock screen.

- [ ] **PUSH-05 · Android battery saving** (Android · needs Backend, Push)
  - **Before:** App closed, phone unplugged and battery saver on.
  - **Do:** Leave the phone still for one hour. B then sends three messages.
  - **Expect:** All arrive. Record any delay.
  - **Fail if:** Messages arrive only after opening Kri8.
  - **Record:** Delay for each, and the phone's battery settings for Kri8.

- [ ] **PUSH-06 · iPhone Focus** (iPhone · needs Backend, Push)
  - **Before:** A Focus mode that silences Kri8 is on.
  - **Do:** B sends a message. Turn Focus off.
  - **Expect:** No sound or banner during Focus. The notification is in Notification Center.
  - **Fail if:** The notification is lost.
  - **Record:** Screenshots during and after Focus.

- [ ] **PUSH-07 · Permission refused, then allowed** (Android and iPhone · needs Backend; the delivery check also needs Push)
  - **Before:** Fresh install.
  - **Do:** Sign in and refuse notifications. Use Ideas and Community. Allow notifications in phone settings, close and reopen Kri8, then have B send a message.
  - **Expect:** The app works normally without permission. After allowing it, the message arrives.
  - **Fail if:** The app is blocked, asks repeatedly, or never receives notifications after they are allowed.
  - **Record:** Permission prompt, settings screen and notification.

- [ ] **PUSH-08 · Notifications follow the account** (Android and iPhone · needs Backend, Push)
  - **Before:** A is signed in with notifications working.
  - **Do:** Sign A out online. B messages A. Then sign in as C on the same phone, and have B message A again.
  - **Expect:** Neither message appears on this phone.
  - **Fail if:** C's phone shows a message meant for A. Report this as critical.
  - **Record:** Sign-out, sign-in and message times.

- [ ] **PUSH-09 · Delivery receipts** (either platform · needs Backend, Push, Server access)
  - **Before:** `PUSH_RECEIPT_SECRET` is set on the test API and a scheduled job calls the receipt endpoint every 15 to 30 minutes.
  - **Do:** Send a message. Wait for the next job that runs at least 15 minutes later. Then uninstall Kri8, send another message and wait for two more jobs.
  - **Expect:** Jobs finish without errors. The uninstalled phone's registration is removed once Expo reports it as gone, which can take longer.
  - **Fail if:** Jobs fail, or receipts never leave the waiting list.
  - **Record:** Job times and the counts returned. Do not record the secret or phone tokens.

---

## 10. Notification taps, Reply and Mark Read (TAP)

- [ ] **TAP-01 · Tap with the app open** (Android and iPhone · needs Backend, Push)
  - **Before:** A is on the Ideas tab.
  - **Do:** B sends a message. Tap the banner.
  - **Expect:** B's conversation opens once and shows the message.
  - **Fail if:** The wrong screen opens, nothing happens, or it opens twice.
  - **Record:** Screen recording.

- [ ] **TAP-02 · Tap from the background** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 is in the background on any screen.
  - **Do:** B sends a message. Tap it, then go back once.
  - **Expect:** B's conversation opens, and Back returns to a Kri8 screen.
  - **Fail if:** The same conversation is stacked twice or the app opens elsewhere.
  - **Record:** Screen recording.

- [ ] **TAP-03 · Tap when the app is closed** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 is swiped away.
  - **Do:** Tap B's notification. Afterwards, close Kri8 and open it from its icon.
  - **Expect:** The first launch opens B's conversation. The second opens Home.
  - **Fail if:** The tap is lost, or the old notification opens again.
  - **Record:** Recording of both launches.

- [ ] **TAP-04 · Tap with app lock on** (Android and iPhone · needs Backend, Push)
  - **Before:** App lock on, Kri8 closed and the phone locked.
  - **Do:** Tap the notification and unlock the phone. Cancel Kri8's prompt, then tap **Try again** and unlock.
  - **Expect:** No message shows while Kri8 is locked. B's conversation opens after unlocking.
  - **Fail if:** Content shows early, or the destination is lost.
  - **Record:** Filmed video.

- [ ] **TAP-05 · Reply button** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 is in the background. Expand the notification if needed.
  - **Do:** Tap **Reply**, type a message and send it. Repeat with the app closed.
  - **Expect:** B's conversation opens and the reply reaches B once. Typing happens in Kri8 (G8).
  - **Fail if:** The button is missing, the wrong chat opens or the reply goes to someone else.
  - **Record:** Recording of each state.

- [ ] **TAP-06 · Mark Read in the background** (Android and iPhone · needs Backend, Push)
  - **Before:** Kri8 is in the background with B's conversation unread.
  - **Do:** Tap **Mark Read**. Wait 10 seconds and open Community.
  - **Expect:** The app does not open when the button is tapped. The conversation is then read.
  - **Fail if:** It stays unread, or the app opens by itself.
  - **Record:** Unread state before and after.

- [ ] **TAP-07 · Mark Read when closed** (Android and iPhone, recorded separately · needs Backend, Push)
  - **Before:** Kri8 is swiped away. Test once with the phone unlocked and once from the lock screen.
  - **Do:** Tap **Mark Read**, wait 30 seconds and check the unread state from A's web account or the phone.
  - **Expect:** The conversation is read.
  - **Fail if:** It remains unread. This is a suspected limitation, because the system may not start the app for this button.
  - **Record:** Result for all four combinations of platform and lock state. On the web, check the conversation list without opening the chat, as opening it marks it read.

- [ ] **TAP-08 · Mark Read without internet** (Android and iPhone · needs Backend, Push)
  - **Before:** A notification has arrived. Go offline.
  - **Do:** Tap **Mark Read**, reconnect and open Community.
  - **Expect:** The conversation is still unread and can be opened normally. This action is not queued.
  - **Fail if:** The app crashes or shows it as read when the server does not.
  - **Record:** Unread state after reconnecting.

- [ ] **TAP-09 · Notification for a signed-out account** (Android and iPhone · needs Backend, Push)
  - **Before:** An unopened notification for A is on the phone.
  - **Do:** Sign out of A without opening it. Tap it, then sign in as C.
  - **Expect:** Sign-in appears, and A's message text is never shown to C.
  - **Fail if:** C sees A's conversation content. Report this as critical. If a chat with B opens for C but is empty or unavailable, record it as a normal bug.
  - **Record:** Recording.

---

## 11. Friends, messages and live updates (SOC)

- [ ] **SOC-01 · Send and accept a request** (Android and iPhone · needs Backend)
  - **Before:** A and C are not connected, and C is on another device.
  - **Do:** A finds C in **Community > Discover people** and taps **Add**. C pulls down to refresh and taps **Accept**. A refreshes.
  - **Expect:** A sees Pending first, then both see each other under Friends.
  - **Fail if:** The request is duplicated or appears for someone else.
  - **Record:** Screenshots of both accounts.

- [ ] **SOC-02 · Decline and remove** (either platform · needs Backend)
  - **Before:** C has a pending request from A.
  - **Do:** C declines. A sends another if allowed and C accepts. A then taps **Remove** and confirms.
  - **Expect:** Each change shows on both accounts after refreshing. They cannot message after removal.
  - **Fail if:** They stay friends or can still message.
  - **Record:** State on both accounts after each step.

- [ ] **SOC-03 · Block and unblock** (Android and iPhone · needs Backend)
  - **Before:** A and C are friends with a conversation open on C's device.
  - **Do:** A blocks C. C tries to send a message. A then unblocks C.
  - **Expect:** C's message is refused. Unblocking does not restore the friendship.
  - **Fail if:** The message arrives or they become friends again automatically.
  - **Record:** Error on C's device and both friend lists.

- [ ] **SOC-04 · Send a message** (Android and iPhone · needs Backend)
  - **Before:** A and B are friends.
  - **Do:** A sends a normal message, one with emoji and a long one.
  - **Expect:** Each arrives once, in order, with correct text.
  - **Fail if:** Any is lost, duplicated, changed or out of order.
  - **Record:** Both conversations.

- [ ] **SOC-05 · Phone updates** (Android and iPhone · needs Backend)
  - **Before:** A has B's chat open on the phone, and then the Community list.
  - **Do:** B sends one message while the chat is open, and another while the list is open. A does not touch the screen.
  - **Expect:** The chat updates within about 20 seconds and the list within about 35.
  - **Fail if:** Either needs a manual refresh.
  - **Record:** Sent and displayed times for five messages on each screen.

- [ ] **SOC-06 · Web live updates** (desktop browser · needs Backend, Web)
  - **Before:** A has B's chat open on the web.
  - **Do:** B sends five messages from a phone. Disconnect A's computer for two minutes while B sends two more, then reconnect.
  - **Expect:** The first five appear within about two seconds. The missed messages appear after reconnecting.
  - **Fail if:** Messages are missing until the page is reloaded.
  - **Record:** Times, and whether a reload was needed.

- [ ] **SOC-07 · Web live updates over time** (desktop browser · needs Backend, Web)
  - **Before:** A has B's chat open on the web.
  - **Do:** Leave it open for 30 minutes. Briefly disconnect the network, reconnect, then have B send a message.
  - **Expect:** The message appears without reloading.
  - **Fail if:** Live updates stop. The sign-in token used for the connection may have expired.
  - **Record:** Times and any 401 responses, with the web address hidden.

- [ ] **SOC-08 · Send a message offline** (Android and iPhone · needs Backend)
  - **Before:** A chat is open and the phone is offline.
  - **Do:** Try to send a message. Reconnect and send it again.
  - **Expect:** "Message not sent" appears and the text returns to the box. Messages are not queued. The second attempt sends once.
  - **Fail if:** The text is lost or shown as sent.
  - **Record:** Screen recording.

- [ ] **SOC-09 · Older messages** (Android and iPhone · needs Backend)
  - **Before:** A conversation with several pages of numbered messages.
  - **Do:** Tap **Load older messages** until it disappears.
  - **Expect:** All messages appear in order, and the view does not jump to the bottom.
  - **Fail if:** Numbers are missing or repeated, or your place is lost.
  - **Record:** First and last numbers, and any gaps.

---

## 12. Calendar, search, sharing, exports and links

### Calendar

- [ ] **CAL-01 · Calendar dates** (desktop and a phone browser · needs Backend, Web)
  - **Before:** Create an idea today and mark another as used from the phone. If possible, the owner sets a scheduled date on a third (G3).
  - **Do:** Open **Calendar** on the web, select today, then open an idea from the list.
  - **Expect:** Created and used ideas show on the right day. The scheduled one shows on its date.
  - **Fail if:** An idea is missing or on the wrong day. If it is one day off, record your time zone: dates are set by the server in UTC.
  - **Record:** Screenshot, device time zone and expected dates.

- [ ] **CAL-02 · Busy month** (desktop browser · needs Backend, Web)
  - **Before:** A month with more than one page of ideas.
  - **Do:** Change months back and forth, then click **Load more calendar ideas** until it disappears.
  - **Expect:** All ideas load once. "Ideas loaded" rises to the full count.
  - **Fail if:** Ideas are missing, repeated or from another month.
  - **Record:** Expected and final counts.

### Search

- [ ] **SEARCH-01 · Find ideas and people** (Android and iPhone · needs Backend; trend results also need AI)
  - **Before:** A known idea and B's username.
  - **Do:** Tap the search icon on Home. Search for each and open the results.
  - **Expect:** Results are grouped, and each opens the right idea or profile. If B's profile is private, "This profile is private" is correct.
  - **Fail if:** A known match is missing or the wrong item opens.
  - **Record:** Search words and screenshots.

- [ ] **SEARCH-02 · Fast typing and odd characters** (either platform · needs Backend)
  - **Before:** Two ideas with similar names.
  - **Do:** Type one name quickly, then replace it with the other. Also search for `%`, `_` and an emoji.
  - **Expect:** Final results match the final text. Symbols are treated as ordinary characters.
  - **Fail if:** Old results replace new ones, `%` returns everything, or the app crashes.
  - **Record:** Screen recording.

- [ ] **SEARCH-03 · Recent searches and offline search** (Android and iPhone · needs Backend)
  - **Before:** At least one search result was opened.
  - **Do:** Tap a recent search, then **Clear**. Go offline and search again.
  - **Expect:** The recent search runs and Clear empties the list. Offline search shows an error, not a false "no results".
  - **Fail if:** Cleared items return, or a connection problem looks like an empty result.
  - **Record:** Screenshots.

### Sharing

- [ ] **SHARE-01 · Private by default** (Android and iPhone · needs Backend, Web)
  - **Before:** A's profile is private, and one idea has **Public profile** on.
  - **Do:** Open A's profile link in a signed-out browser, and from B's phone using Search.
  - **Expect:** No ideas or private details are shown.
  - **Fail if:** Any idea is visible. Report this as critical.
  - **Record:** Screenshots from both.

- [ ] **SHARE-02 · Share only chosen ideas** (Android and iPhone · needs Backend, Web, Server access)
  - **Before:** The owner makes A's **test** profile public (G3). A has one visible idea and one private idea.
  - **Do:** View the profile signed out. Turn the visible idea off on the phone and reload.
  - **Expect:** Only the chosen idea appears, then disappears.
  - **Fail if:** The private idea ever appears, or the other remains.
  - **Record:** Screenshots before and after.

### Exports

- [ ] **EXPORT-01 · PowerPoint includes everything** (desktop browser · needs Backend, Web)
  - **Before:** More than 100 ideas, including three levels of branches.
  - **Do:** Open **Exports** and export PowerPoint. Open the file in PowerPoint or Google Slides.
  - **Expect:** "Export complete" appears. Every idea and branch is in the file with readable text.
  - **Fail if:** The export stops at 100, leaves out branches or cannot be opened.
  - **Record:** Count from the message, count in the file, and two slide screenshots.

- [ ] **EXPORT-02 · Download on a phone** (Android Chrome and iPhone Safari · needs Backend, Web)
  - **Before:** Signed in to the test web app in the phone's browser.
  - **Do:** Export PowerPoint, find the download and open it. Then repeat with the connection lost halfway.
  - **Expect:** The first file opens. The interrupted export shows "Export failed" and can be retried.
  - **Fail if:** No file is saved, or an incomplete file is reported as complete.
  - **Record:** File name, size and screenshots.

### Links

- [ ] **LINK-01 · App links** (Android and iPhone · needs Backend)
  - **Before:** Put these links in a notes app: `kri8://capture`, `kri8://community`, `kri8://ideas/ID` and `kri8://idea/ID`, using a real idea number.
  - **Do:** Open each one with the app closed, and again with it in the background.
  - **Expect:** Each opens the matching screen.
  - **Fail if:** Any shows "Screen not found". This is suspected for `kri8://idea/ID`.
  - **Record:** Result for each link and state.

- [ ] **LINK-02 · Website links** (Android and iPhone · blocked until association files are live on `kri8.space`)
  - **Before:** The owner confirms that the files are published and match the test build's signing.
  - **Do:** Open a signed-in idea link and a profile link from a notes app.
  - **Expect:** Each opens in Kri8 on the matching screen.
  - **Fail if:** A supported link opens the wrong screen or an error.
  - **Record:** Whether the app or browser opened. Do not continue into the production website.

---

## 13. AI suggestions (AI)

AI calls cost money. Set a provider spending limit first. Suggestions, Inspire Me, Analyze and trend details share a limit of five requests per minute and 30 every 24 hours for each account. The owner can change the daily number with `AI_DAILY_LIMIT`.

- [ ] **AI-01 · Typing never calls AI** (Android and iPhone · needs Backend, Server access)
  - **Before:** Someone is watching the test API log for `/api/trends/inspire`.
  - **Do:** In Capture, type and edit a full idea for two minutes. Switch tabs and return. Do not tap the AI button.
  - **Expect:** No requests.
  - **Fail if:** Even one request is logged.
  - **Record:** Start and end times and the request count.

- [ ] **AI-02 · Ask for suggestions** (Android and iPhone · needs Backend, AI, Server access)
  - **Before:** Capture is empty.
  - **Do:** Check the button with a 2-letter title. Enter a full title, tap **Get AI suggestions** three times quickly, and keep typing in Notes.
  - **Expect:** The button is off for the short title. Exactly one request is made, and typed text is not disturbed.
  - **Fail if:** More than one request is made, or your text changes by itself.
  - **Record:** Request count and recording.

- [ ] **AI-03 · Use a suggestion** (Android and iPhone · needs Backend, AI)
  - **Before:** Suggestions are showing.
  - **Do:** Apply the title and the hook, then save.
  - **Expect:** The title goes to Title and the hook to Insight. The saved idea matches.
  - **Fail if:** The wrong field changes or Notes are lost.
  - **Record:** Screenshots before and after.

- [ ] **AI-04 · Same text does not pay twice** (Android and iPhone · needs Backend, AI, Server access)
  - **Before:** Suggestions have loaded for an idea, and its text is unchanged.
  - **Do:** Tap **Dismiss**, then **Get AI suggestions**. Change one word and tap again.
  - **Expect:** The first tap shows the same answer with no new request. The second makes one request.
  - **Fail if:** Unchanged text makes another request.
  - **Record:** Request count after each tap.

- [ ] **AI-05 · Shared search cache** (either platform · needs Backend, AI, Server access)
  - **Before:** The test API has not restarted. Use a title nobody has used.
  - **Do:** In **AI > Analyze an Idea**, analyze it as A. Within one hour, analyze the same title as B.
  - **Expect:** Both work. YouTube search is used only for the first, while OpenAI is used for both. The cache is lost if the API restarts.
  - **Fail if:** YouTube search usage rises by the same amount again.
  - **Record:** YouTube quota before, between and after. Allow time for the dashboard to update.

- [ ] **AI-06 · Inspire, Analyze and trend details** (Android and iPhone · needs Backend, AI)
  - **Before:** Open the AI tab.
  - **Do:** Run **Inspire Me** and Analyze once each. Open a trend, close it and open it again.
  - **Expect:** Each shows readable results. Reopening the same trend within 30 minutes reuses the answer.
  - **Fail if:** Results are blank or cut off, or reopening makes another request.
  - **Record:** Screenshots and the request count.

- [ ] **AI-07 · Provider not available** (Android and iPhone · needs Backend, Server access)
  - **Before:** The OpenAI key is removed from the **test** API only.
  - **Do:** Ask for suggestions in Capture, then save the idea. Run Inspire Me.
  - **Expect:** Capture says "Suggestions are unavailable right now. Your draft is safe." The idea still saves. The AI tab shows an error and a retry option.
  - **Fail if:** Text is lost, saving is blocked, a secret is shown or the app retries by itself.
  - **Record:** Screenshots and the request count. Restore the key afterwards.

- [ ] **AI-08 · AI without internet** (Android and iPhone · needs Backend)
  - **Before:** A full idea is typed and the phone is offline.
  - **Do:** Tap **Get AI suggestions**, then reconnect and wait one minute.
  - **Expect:** An error appears within about 30 seconds and the text stays. Nothing is requested after reconnecting until you tap again.
  - **Fail if:** It loads forever or calls AI by itself.
  - **Record:** Recording and request count.

- [ ] **AI-09 · AI limit** (either platform · needs Backend, AI)
  - **Before:** No AI use in the last minute.
  - **Do:** Make six different requests in one minute using Inspire Me. Wait one minute and try again.
  - **Expect:** The sixth shows a limit message. Later requests work.
  - **Fail if:** More than five reach the provider, or the limit never clears.
  - **Record:** Time and result of each request.

---

## 14. Permissions (PERM)

- [ ] **PERM-01 · Notification prompt** (Android 13+ and iPhone · needs Backend)
  - **Before:** Fresh install.
  - **Do:** Open the app, sign in and allow notifications. Close and reopen it.
  - **Expect:** One prompt appears after sign-in and is not repeated.
  - **Fail if:** It appears before sign-in, repeats or crashes. On Android 12 and earlier, having no prompt is normal.
  - **Record:** Screenshot and when it appeared.

- [ ] **PERM-02 · Camera and microphone are not requested** (Android and iPhone · needs Backend)
  - **Before:** Fresh install.
  - **Do:** Open **Capture > Camera**, then **Voice**.
  - **Expect:** Each shows its "coming in Phase 3" message. No permission prompt appears (G10).
  - **Fail if:** Kri8 asks for access, turns on the camera or microphone indicator, or crashes.
  - **Record:** Screenshot of both screens.

- [ ] **PERM-03 · Biometric setup** (Android and iPhone · needs Backend)
  - **Before:** App lock is off.
  - **Do:** Turn on **Biometric unlock** and refuse or cancel. Try again and allow it. On iPhone, also turn Face ID off for Kri8 in Settings and reopen the app.
  - **Expect:** Cancelling leaves app lock off with an explanation. Allowing it turns it on. Removing permission does not trap the user.
  - **Fail if:** It turns on without a successful check, or the user cannot get back in.
  - **Record:** Screenshots, and the result of the Settings change.

- [ ] **PERM-04 · No biometrics on the phone** (Android and iPhone · needs Backend)
  - **Before:** Fingerprints or face removed from a **test** phone.
  - **Do:** Open **Profile > Security**. Add a fingerprint or face, return and tap **Check again**.
  - **Expect:** It first says unavailable, then becomes available.
  - **Fail if:** It can be turned on with nothing set up, or never becomes available.
  - **Record:** Screenshots before and after.

- [ ] **PERM-05 · Declared permissions** (Android and iPhone · needs Build)
  - **Before:** The app is installed.
  - **Do:** List Kri8's permissions in phone settings. On Android, also check the permission list shown in the EAS build or Play Console.
  - **Expect:** Camera, microphone, photos and storage are not listed.
  - **Fail if:** Any of them appears, or another permission appears without a known library reason.
  - **Record:** Screenshot and the full Android permission list.

---

## 15. Performance, crashes, battery and network (PERF)

The limits below are suggested starting targets, not agreed requirements. The owner should confirm them. Use a **preview** build for measurements because development builds are slower.

- [ ] **PERF-01 · Launch time** (all devices · needs Backend)
  - **Before:** Signed in, app lock off, good Wi-Fi, test API already awake.
  - **Do:** Close the app fully and launch it 10 times. Time from tap to Home content.
  - **Expect:** Middle result under 4 seconds on the main phones and under 7 on the older Android.
  - **Fail if:** It exceeds the target, or any launch hangs or crashes.
  - **Record:** All 10 times, device and network.

- [ ] **PERF-02 · Scrolling** (Android 2 and iPhone 1 · needs Backend)
  - **Before:** At least 500 ideas on a test account.
  - **Do:** Scroll quickly to the end and back, open 10 ideas and return each time.
  - **Expect:** Scrolling stays smooth and taps respond within about a second.
  - **Fail if:** It freezes for over a second, shows blank rows that do not fill, or crashes.
  - **Record:** Screen recording and memory use on Android.

- [ ] **PERF-03 · 30-minute session** (Android and iPhone · needs Backend)
  - **Before:** Note memory use at the start.
  - **Do:** For 30 minutes, cycle through every tab, create 10 ideas, search, open chats and send the app to the background every five minutes.
  - **Expect:** No crash, and memory levels off.
  - **Fail if:** The app crashes or restarts, or memory rises steadily without falling.
  - **Record:** Memory every five minutes on Android. Crash files on either platform.

- [ ] **PERF-04 · Slow network** (Android and iPhone · needs Backend)
  - **Before:** Use a 3G-only setting or the iPhone's Network Link Conditioner.
  - **Do:** Open Home, Ideas and a chat. Save an idea and send a message.
  - **Expect:** Loading is visible, and each action finishes or gives a clear result within about 30 seconds.
  - **Fail if:** Loading never ends, or an action is silently lost or duplicated.
  - **Record:** Network setting and time for each action.

- [ ] **PERF-05 · Background battery use** (Android and iPhone · needs Backend)
  - **Before:** Fully charged, notifications allowed. Reset Android battery statistics with `adb shell dumpsys batterystats --reset`.
  - **Do:** Use Kri8 for five minutes, send it to the background and leave the phone unplugged overnight.
  - **Expect:** Kri8 uses no more than about 2% overnight.
  - **Fail if:** It uses more, or shows constant background activity.
  - **Record:** Battery screen, start and end levels, and Android statistics.

- [ ] **PERF-06 · Network use in an open chat** (Android and iPhone · needs Backend, Server access)
  - **Before:** Someone is watching the test API log.
  - **Do:** Leave a chat open for 10 minutes. Send Kri8 to the background for 10 minutes.
  - **Expect:** About four message checks a minute while open. None while in the background, apart from one in progress.
  - **Fail if:** Checks are much more frequent or continue in the background.
  - **Record:** Request counts for each period, and data use from phone settings.

- [ ] **PERF-07 · Interruptions** (Android and iPhone · needs Backend)
  - **Before:** A half-written idea in Capture.
  - **Do:** Receive a phone call, switch to other apps for five minutes, lock and unlock the phone, then return.
  - **Expect:** The text is still there or offered as a recovered draft.
  - **Fail if:** Text is lost or the screen stops responding.
  - **Record:** Recording after returning.

- [ ] **PERF-08 · Android behavior** (Android · needs Backend)
  - **Before:** Test both gesture and three-button navigation.
  - **Do:** Use Back from an idea, chat, search and Home. Set the font size to its largest and check every tab. In Developer options, turn on **Don't keep activities** and repeat IDEA-03, then turn it off.
  - **Expect:** Back goes to the previous screen, and text and buttons remain usable.
  - **Fail if:** Back exits unexpectedly, controls are hidden by the keyboard or navigation bar, or drafts are lost.
  - **Record:** Screenshots of any problem.

- [ ] **PERF-09 · iPhone behavior** (iPhone · needs Backend)
  - **Before:** Test on a phone with a notch or Dynamic Island.
  - **Do:** Swipe back from an idea and a chat. Type in Capture and chat with the keyboard open. Set text to a large size and check every tab. Turn on Low Power Mode and repeat.
  - **Expect:** Nothing is hidden behind the notch, home bar or keyboard. Navigation works.
  - **Fail if:** Controls are covered, text is unreadable or the swipe shows the wrong screen.
  - **Record:** Screenshots of any problem.

- [ ] **PERF-10 · Screen readers** (Android TalkBack and iPhone VoiceOver · needs Backend)
  - **Before:** Turn on the screen reader.
  - **Do:** Create an idea, open it, change **Public profile**, and send a message.
  - **Expect:** Each control has a clear name and can be used.
  - **Fail if:** A control is silent, unclear or unreachable.
  - **Record:** Screen and control name for each problem.

---

## 16. Run sheet

Copy one row for each test and device. Record a retest as a new row.

| Test ID | Commit | Build profile | Device and OS | Account | Time and zone | Result | Evidence | Bug link | Tester |
|---|---|---|---|---|---|---|---|---|---|
| | | | | | | Pass / Fail / Blocked | | | |

**Bug report format:** test ID, severity, device and OS, exact steps, expected result, actual result, how often it happens (for example 3 of 10), evidence, and time.

| Severity | Use it for |
|---|---|
| Critical | Production contact, private data shown to another person, or widespread data loss |
| High | A crash, lost or duplicated content, or a main feature that cannot be used |
| Medium | A feature that works only with a workaround |
| Low | Wording or appearance |

## 17. Ready to release?

Real-device testing is complete only when:

- every test has a result on each platform it names;
- there are no open Critical or High bugs;
- ENV, AUTH-06, PUSH-08, IDEA-09 and SHARE-01 all pass on both platforms where applicable;
- the G4 fix is confirmed by IDEA-07 and the G5 fix by CON-05;
- every Blocked test has an owner and a reason.

Passing this plan does not replace the migration rehearsal, load test, backup restore or production configuration review.
