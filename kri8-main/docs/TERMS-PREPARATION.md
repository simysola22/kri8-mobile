# Terms of Service: preparation

**Status: structure prepared. Not reviewed by counsel. Not approved for publication.**

This document does not contain legal text. It lists the structure a Terms page needs and the information that only the owner can supply. Do not publish a Terms page until the owner has supplied the details and qualified counsel has reviewed them.

## Important: a placeholder Terms page is already live

The current `/terms` page (`artifacts/kri8/src/pages/terms.tsx`) is routed in `App.tsx` and linked from the site footer. Its own banner says the details are placeholders and need counsel review. It carries the date "Last updated: September 2, 2026", which predates this work and should be treated as not reviewed.

**Decision needed from the owner:** keep the placeholder page visible while the real terms are prepared, or hide the footer link and the route until they are ready. This change has not been made. Hiding the page is a public-facing change and needs your approval.

## Structure of the page (16 sections, already drafted in the current page)

1. About these Terms
2. Eligibility and your account
3. The Kri8 Services and AI features
4. Ideas, submissions, and confidentiality
5. Permission to operate Kri8
6. Your responsibilities for User Content
7. Acceptable use
8. Community content and moderation
9. Kri8 intellectual property
10. Availability, changes, and experimental features
11. Paid features, subscriptions, and refunds
12. Suspension and termination
13. Third-party services and links
14. Disclaimers and limits on liability
15. Indemnity
16. Governing law and contact

The section headings fit the product. The text under several of them needs owner decisions, listed below.

## Information required from the owner

| # | Item | Why it is needed | Used in section |
| --- | --- | --- | --- |
| 1 | Legal business or operating entity name | Identifies who the contract is with | 1, 16 |
| 2 | Business registration details, if applicable (number, country, registered address) | Required in some jurisdictions | 16 |
| 3 | Business contact email and postal address | Users and regulators need to reach you | 16 |
| 4 | Governing law and jurisdiction (country, state, courts) | Needed for any dispute clause | 16 |
| 5 | Minimum age, and whether under-18 users are allowed | Affects eligibility and consent | 2 |
| 6 | Whether paid plans will exist, and at what prices | Section 11 depends on it. No payment is built in the code yet. | 11 |
| 7 | Subscription terms: billing period, renewal, trial length, who takes payment (App Store, Google Play, or a web provider) | App stores have their own rules for this | 11 |
| 8 | Cancellation and refund policy, including the app-store refund route | Consumer law in many regions requires clear terms | 11 |
| 9 | Ownership of user content: whether users keep ownership | Core promise to users | 4, 6, 9 |
| 10 | Licence the user grants Kri8 to host, display and share content, including on public profiles and to friends | Needed for profiles and messages to work legally | 5, 6 |
| 11 | Whether content is used to train or improve AI models, and how that is disclosed | Must match what the product does | 3, 4 |
| 12 | How AI inputs and outputs are handled, and whether a third-party AI provider sees them (OpenAI) | Disclosure and data-processing obligations | 3 |
| 13 | Moderation commitments: what is removed, how reports are handled, response times | Required by app store review for social features | 8 |
| 14 | Account termination: what triggers it, notice period | Needed for section 12 | 12 |
| 15 | Data deletion promise and timescale (the app deletes immediately; confirm the backup retention period) | Must match the deletion feature and backups | 12 |
| 16 | Third-party services list: Clerk (sign-in), Neon (database), Render (API), Vercel (web), OpenAI, YouTube API, Expo (push notifications) | Required disclosure. Confirm the list is complete. | 13 |
| 17 | Liability cap and disclaimers the owner is prepared to accept | Enforceability varies by jurisdiction | 14, 15 |
| 18 | Whether the Terms will be presented at sign-up with acceptance, and the version number to record | Needed for the consent record | 1 |
| 19 | Privacy policy location and its status | Terms and privacy policy should agree; the privacy policy is a separate document | 1, 16 |
| 20 | Whether experimental features are labelled in the app (the terms mention them) | Section 10 | 10 |

## Also needed before launch, outside the Terms page

- A privacy policy, covering the same third parties and the data listed in item 16.
- An app-store data safety declaration (Google) and privacy nutrition label (Apple), matching both documents.
- A support email and support URL in the app configuration (`EXPO_PUBLIC_SUPPORT_EMAIL`, `EXPO_PUBLIC_SUPPORT_URL`).

## Process for publishing

1. The owner supplies items 1 to 20.
2. Counsel reviews the draft, with the private operations log recording the review date and reviewer.
3. The page is updated with the approved wording, a new "Last updated" date, and a version number.
4. The placeholder banner is removed only after step 3.
5. The in-app acceptance step, if item 18 requires one, is built and tested on a real device.
