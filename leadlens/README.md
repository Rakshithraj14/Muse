# LeadLens

LeadLens turns business cards and event badges into leads.

- **Free tier:** no account and no API key. Leads stay in the browser, with CSV export.
- **Paid tier (planned):** accounts, cloud sync, AI card review, follow-up mail and team workspaces.

## Status

Early development. The web app photographs a card (or opens an image file), reads
its text on the device and fills in the contact fields for you to check. Leads are
saved on the device, can be edited, and export as CSV from Settings. The API has Google
sign-in and syncs leads and events. The web app can use both, but this is switched off by
default and the API is not deployed yet.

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

Requests and answers are JSON. All routes except `/health` and `/auth/google` need
`Authorization: Bearer <token>`. Errors look like `{ "error": { "code", "message" } }`.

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
`GOOGLE_CLIENT_ID` or `SESSION_SECRET` is missing.
