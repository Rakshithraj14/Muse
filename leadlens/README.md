# LeadLens

LeadLens turns business cards and event badges into leads.

- **Free tier:** no account and no API key. Leads stay in the browser, with CSV export.
- **Paid tier (planned):** accounts, cloud sync, AI card review, follow-up mail and team workspaces.

## Status

Early development. The web app photographs a card (or opens an image file), reads
its text on the device and fills in the contact fields for you to check. Leads are
saved on the device, can be edited, and export as CSV from Settings. The API answers `GET /health`; its `/auth` and `/leads` routes
return `501 Not Implemented`.

## Layout

| Folder    | Contents                                                       |
| --------- | -------------------------------------------------------------- |
| `web/`    | PWA: React, TypeScript, Vite, Tailwind CSS v4                  |
| `api/`    | Cloudflare Worker, TypeScript                                  |
| `shared/` | TypeScript types used by both (`Lead`, `User`, `Workspace`)    |

The three folders are npm workspaces with one lockfile.

## Run locally

You need Node.js 22.19 or later. Run these commands from this folder (`leadlens/`):

```sh
npm install
npm run dev:web   # http://localhost:5173
npm run dev:api   # http://localhost:8787, in a second terminal
```

Check the API:

```sh
curl http://localhost:8787/health
```

The web app does not call the API yet, so each runs on its own. Local development
needs no Cloudflare account.

The camera needs `localhost` or HTTPS. On a phone over plain HTTP on the LAN,
use "Choose a photo" instead.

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
Satoshi) load from the Fontshare CDN and fall back to system fonts when offline.

## Photo storage

Each lead keeps a small JPEG of the card, at most 24,000 characters as a data URL.
Once stored leads reach about 2 million characters, new leads are saved without a
photo so contact details still fit in `localStorage`. The CSV export leaves photos out.

## Check your changes

```sh
npm test            # unit tests
npm run typecheck   # all three packages
npm run build       # production build in web/dist
```

The service worker only runs in production builds. To try offline use, build and
then run `npm run preview -w web`.

## Secrets

Never commit secrets. Put local API values in `api/.dev.vars`, which git ignores.
