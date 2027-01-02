# LeadLens

LeadLens turns business cards and event badges into leads.

- **Free tier:** no account and no API key. 10 card scans a month; QR codes, pasted text and typing have no limit.
  Leads stay in the browser, with CSV export. No AI, no ratings, and no WhatsApp or mail to leads.
- **Paid tier (in progress):** accounts, cloud sync, AI card review and an e-visiting card. Follow-up mail
  is planned. Team workspaces are built but switched off.

## Status

Early development. The web app photographs a card (or opens an image file), reads
its text on the device and fills in the contact fields for you to check. Leads are
saved on the device, can be edited, and export as CSV from Settings. The API has Google
sign-in and syncs leads and events. The web app can use both, but this is switched off by
default and the API is not deployed yet. AI scans and payments exist in the API only: the app
has no screens for them yet, and neither has been tried against the real Gemini or Razorpay.

## Layout

| Folder    | Contents                                                       |
| --------- | -------------------------------------------------------------- |
| `web/`    | PWA: React, TypeScript, Vite, Tailwind CSS v4                  |
| `api/`    | Cloudflare Worker, TypeScript                                  |
| `shared/` | Types used by both, and the Zod schemas of API requests         |

The three folders are npm workspaces with one lockfile.

## Run locally

You need Node.js 22.19 or later. Run these commands from this folder (`leadlens/`):

```sh
npm install
npm run dev:web   # http://localhost:5173

# In a second terminal. Fill in api/.dev.vars before starting.
cp api/.dev.vars.example api/.dev.vars
npm run migrate:local -w api
npm run dev:api   # http://localhost:8787
```

Check the API:

```sh
curl http://localhost:8787/health
```

The web app only calls the API when accounts are switched on; see [Accounts and sync](#accounts-and-sync).
Local development needs no Cloudflare account.

The camera needs `localhost` or HTTPS. On a phone over plain HTTP on the LAN,
use "Choose a photo" instead.

## API

Requests and answers are JSON. All routes except `/health`, `/auth/google`, `/plans`, `/public/...` and
`/webhooks/...` need `Authorization: Bearer <token>`. Errors look like `{ "error": { "code", "message" } }`.

| Route                                 | What it does                                          |
| ------------------------------------- | ----------------------------------------------------- |
| `POST /auth/google`                   | `{ credential }` (Google ID token) to a 7-day session |
| `GET /auth/me`                        | The signed-in user                                    |
| `GET /leads?after=&limit=`            | Changes since a cursor, deleted leads included        |
| `POST /leads`                         | Saves a lead under the id made on the device          |
| `GET /leads/:id`                      | One lead                                              |
| `PATCH /leads/:id`                    | Changes some fields; needs `version` and `updatedAt`  |
| `DELETE /leads/:id?version=`          | Marks the lead as deleted                             |

`/events` has the same five routes. Request bodies are defined in `shared/src/schemas.ts`.

How syncing behaves:

- **Every write can be repeated.** A lost response is no problem; send the request again.
- **`version`** changes on every write. Send back the last one you saw. An edit of an older
  copy goes through only if its `updatedAt` is later than the saved one; otherwise the answer
  is `409` with the saved copy in `current`. So is an edit of an older copy whose
  `updatedAt` is in the future, and any deletion of an older copy.
- **`410`** means the record was deleted, and `current` holds it.
- **Send events before their leads.** A lead in an unknown or deleted event gets `422`.
- Deleting an event keeps its leads and takes them out of the event.
- Images are not accepted. `photoKey` and `posterKey` stay null until photo upload exists.

### Plans and payments

| Route                          | What it does                                                    |
| ------------------------------ | --------------------------------------------------------------- |
| `GET /plans`                   | Plans with scan limits and prices                               |
| `GET /entitlements`            | What the user may do now: plan, team, card scans used and left  |
| `POST /ocr-scans`              | `{ id }`: counts a photo that was read on the device            |
| `GET /subscription`            | Current plan, status and what follows it                        |
| `POST /subscription/checkout`  | `{ plan }` to a Razorpay order for one month                    |
| `POST /subscription/downgrade` | `{ plan }`; the lower plan starts when the period ends          |
| `POST /subscription/cancel`    | Ends with the paid period                                       |
| `POST /subscription/resume`    | Takes back a cancellation or an unpaid downgrade                |
| `POST /webhooks/razorpay`      | `order.paid`, `payment.captured` and `refund.processed`, checked by their signature |

- **Nothing renews by itself.** Each order buys one month. A renewal can be paid in the last 7 days.
- Only the webhook starts a plan. Each order counts once, however often it is reported.
- An upgrade starts at once; the days left on the lower plan follow after it.
- Prices are empty and the scan limits are placeholders (`0002_plans.sql`). A plan without a price
  cannot be bought. For testers, set `users.plan` by hand.
- **Free plan:** 10 card scans per monthly cycle anchored to `users.created_at` (UTC, same date each month, clamped at month end for Jan 31 / Feb / leap days), set by `plans.ocr_scans_per_month` (`0011_plan_limits.sql`);
  the one after that is `402 ocr_limit_reached`. A photo counts once it gave contact details, and only once per `id`.
  Follow-up mail is `402 plan_required`, and AI has a limit of 0. A member of a team that runs has neither the scan
  limit nor the mail limit, but AI goes by their own plan.
- Photos are read on the device, so the app itself stops at the limit. It counts offline too and reports later
  (`web/src/core/plan-store.ts`). Without an account the count is only on the device, so clearing the site data
  starts it again. WhatsApp, mail links and ratings are also held back by the app alone.
- Once the processed refunds of an order reach its full amount, its month is taken back from its own
  plan. If that plan has later paid months, they move up and its last one goes; otherwise the plan ends
  now, or its waiting days go. A month that is already over takes nothing.
  Partial refunds are saved and logged for review, and change nothing.

### AI scans

`POST /ai/scan` takes `{ id, image: { mimeType, data } }` (base64, about 4 MB) and returns the contact,
a score against `/company-profile` (`GET`, `PUT`) and the quota. Without a profile there is no score.

`POST /ai/score-lead` scores a saved lead. The leads page calls it by itself for every lead without a
score, once: the request `id` is the lead's id, so other tabs and devices get the same result. It uses
the same quota. A score is never renewed, also not when the company profile changes.

- **Limit:** per calendar month (UTC) and plan, `402` when used up. A scan counts once the AI
  answered, also if it refused or its answer was unusable. An AI that is down, slow or throttled does not count.
- **Repeats:** use a new `id` per photo. The same one returns the same result, or the same counted
  failure, and counts once. Use a new `id` to try again after a counted failure. `/ai/score-lead` also tries
  again, and counts again, once the lead, the company profile or the criteria changed.
- **Score only:** a card that was read but not scored is returned with `score: null`.
- **AI down or slow** is `503`, a refused photo `422`, an unusable answer `502`. Each comes with a
  message that says whether it counted, and the `quota` if it did.
- The provider is chosen in `api/src/ai/provider.ts`. Gemini is the only one so far.

### Visiting card

`GET`, `PUT` and `DELETE /card` manage the user's own card; `PUT` needs a paid plan. Visitors use
`GET /public/cards/:slug` and `POST /public/cards/:slug/leads`, which adds a lead to the owner's account.

- `visibility` is `public`, `unlisted` (asks search engines to stay away) or `private` (looks missing).
  `hiddenFields` never leave the API.
- The page is `/c/<slug>` in the web app and only needs `VITE_API_URL`. The host has to serve
  `index.html` for that address, as Cloudflare Pages does by default.
- A card can take 500 leads a day, and 60 an hour from one network.
- There is no editor in the app yet.

### Teams

Off unless the API has `WORKSPACES_ENABLED=true` and the `0009`, `0011` and `0012` migrations. The web app
asks the API and shows the space menu only when teams are on. Only the Team plan can create one; joining is
free. There are two roles: whoever creates a team is its only owner, and everyone else is a member.

| Route                                               | Who                | What it does                                   |
| --------------------------------------------------- | ------------------ | ---------------------------------------------- |
| `GET`, `POST /workspaces`, `GET /workspaces/:id`    | members            | Lists, creates (`{ id, name }`), reads          |
| `GET`, `POST /workspaces/:id/invites`               | owner              | Open and ended invites, and a new one by email |
| `DELETE /workspaces/:id/invites/:inviteId`          | owner              | Withdraws an invite                            |
| `POST`, `DELETE /workspaces/:id/link`               | owner              | New open link (the last one stops), or none    |
| `GET /workspace-invitations`, `POST /workspaces/:id/join` | invited person | Their invites, and accepting one               |
| `GET /workspace-links/:code`, `POST .../join`       | anyone with it     | Shows and accepts the open link                |
| `POST /workspaces/:id/transfer`                     | owner              | `{ userId }`: offers the team to a member      |
| `POST /workspaces/:id/transfer/accept`              | that member        | Makes them the owner, and the owner a member   |
| `DELETE /workspaces/:id/transfer`                   | both               | Takes the offer back, or declines it           |
| `DELETE /workspaces/:id/members/:userId`            | owner, self        | Removes someone, or leaves                     |
| `GET /workspaces/:id/leads`                         | members            | The shared pool                                |
| `POST /workspaces/:id/leads/:leadId/share`          | members            | Shares an own lead                             |
| `DELETE /workspaces/:id/leads/:userId/:leadId`      | scanner, owner     | Takes a lead out of the pool                   |
| `POST /workspaces/:id/merge`                        | owner              | Merges duplicates                              |

- Invites and links end after 7 days. Ended invites free their seat. LeadLens sends no invite mail
  itself; the app offers a prepared mail and a link.
- **A team runs on the plan of its owner.** Once that is no longer Team, the team is read-only: members can see
  and export leads, take out their own and leave, and the owner can remove people, withdraw invites and hand the
  team over. Anything else is `402 team_plan_ended`. Nothing is deleted, there is no end date, and it all works
  again after a renewal. The app then keeps new scans in the personal space.
- **Handing over:** an offer ends after 7 days. Accepting it needs the new owner's own Team plan. Open invites and
  the link of the old owner end with it. The owner cannot leave without handing over.
- Removing someone turns the open link off. Leads they shared stay with the team.
- A lead belongs to one team at a time. Someone who has left cannot share it with another team.
- The kept lead of a merge must be a current member's, as it syncs to who scanned it. If that person
  withdraws or deletes it, the merged copies of other current members return to the pool. If the owner takes
  out the lead of somebody else, the contact is gone from the pool as a whole.
- A merge needs the current `version` of every lead, or answers `409`. Merged leads leave the pool but
  stay in the scanner's own list.
- Scans made while a team is selected are noted in `leadlens.team.v1` and shared after the next sync.
  Leads of teammates are never stored on the device, so they do not show after a restart without a connection.

## Accounts and sync

Off by default. The app then has no sign-in, sends nothing and stores nothing extra. To switch
it on, copy `web/.env.example` to `web/.env.local`, fill in all three values and restart. They
are built into the app, so a deployed site needs them at build time. The site's origin must
also be in the API's `ALLOWED_ORIGINS` and in the authorised origins of the Google client id.

The code is in `web/src/core/sync/`, wired up in `web/src/sync.ts`:

- **Nothing is queued as such.** What still has to be sent is the difference between the leads on
  the device and the copies the API last confirmed (`leadlens.sync.v1` in `localStorage`), so it
  survives being offline or closed at any moment. Deletions are noted separately: lost or damaged
  local data is restored from the account and never deletes anything there.
- **Conflicts:** on `409` or `410` the account's copy is used, and the app asks whether to apply
  the user's version again.
- **Retries** wait 5 seconds and up to 5 minutes, and start at once when the browser is back online.
- Photos and posters stay on the device. Signing out keeps all leads there.
- Leads of one account are only added to another after the user agrees.

`contract.test.ts` runs this against the real API code on an in-memory database.

## Security headers

The API sets its own in `api/src/cors.ts`. Those of the web app, with its Content-Security-Policy, are in
`web/public/_headers`, which Cloudflare reads from the deployed files. After an edit of the inline script in
`index.html` or an update of Tesseract.js, `security-headers.test.ts` shows what to change there.

## Text recognition

Cards are read in the browser with [Tesseract.js](https://github.com/naptha/tesseract.js);
photos are never uploaded. Its worker, engine and English data (about 4 MB) come
from the jsDelivr CDN the first time a card is read, so the first scan needs an
internet connection. The service worker does not cache these files, so later
offline scans are not guaranteed. Hosting them with the app is still to do.

The camera opens at its highest resolution. Where the browser has `ImageCapture` (Chrome on
Android), "Capture" takes a real, focused photo; elsewhere, such as Safari, it keeps the
sharpest of four video frames. The on-screen guide only helps with aiming. Captured and
chosen photos then go through the same steps, without a manual crop. "Adjust crop" is
offered only when no card was found. The steps are in `web/src/core/read-card.ts`:

1. A light card on a darker surface is cut out, so the table is not read as text. If none
   stands out, the whole photo is read.
2. Small copies are read upright, then turned 90, 270 and 180 degrees, until one is clear.
3. The best turn is read again at full size, and the two readings are compared.
4. An email, phone number or website that is still unsure is left empty, not guessed.

If no company is printed, it is taken from the email or website domain.

`ocr-check` runs the same steps in Node and prints each field with its confidence:

```sh
npm run ocr-check -w web                      # the cards in test-assets/ (local only)
npm run ocr-check -w web -- --turns           # and with each photo turned
npm run ocr-check -w web -- path/to/photo.jpg # any photo
```

Cards in `test-assets/` are checked against `test-assets/expected.json`, which holds the
right fields by file name. Set `OCR_DEBUG=1` to see every word that was read.

Only English text is recognised. Cards that are blurred, tilted by more than a few degrees
or heavily styled read poorly.

## Look and feel

Colours are defined once in `web/src/index.css`, with a light and a dark value each. Dark
is the default; Settings also offers light and "Match device". Fonts (Cabinet Grotesk and
Satoshi) are hosted with the app, in `web/src/assets/fonts`, and work offline. Their licence
allows self-hosting but not publishing the font files, for example in a public repository.

## Photo storage

Each lead keeps a small JPEG of the card, at most 24,000 characters as a data URL.
Once stored leads reach about 2 million characters, new leads are saved without a
photo so contact details still fit in `localStorage`. The CSV export leaves photos out.

## Check your changes

```sh
npm test            # unit tests
npm run typecheck   # all three packages
npm run build       # web app in web/dist, API bundle in api/dist (nothing is deployed)
```

The service worker only runs in production builds. To try offline use, build and
then run `npm run preview -w web`.

## Secrets

Never commit secrets. Put local API values in `api/.dev.vars`, which git ignores;
`api/.dev.vars.example` lists them. The API refuses to sign anyone in while
`GOOGLE_CLIENT_ID` or `SESSION_SECRET` is missing, and AI scans and payments stay off without their keys.
