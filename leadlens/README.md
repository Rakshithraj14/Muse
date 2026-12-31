# LeadLens

LeadLens turns business cards and event badges into leads.

- **Free tier:** no account and no API key. Leads stay in the browser, with CSV export.
- **Paid tier (planned):** accounts, cloud sync, AI card review, follow-up mail and team workspaces.

## Status

Early development. The web app photographs a card (or opens an image file), reads
its text on the device and fills in the contact fields for you to check. Leads are
saved on the device, can be edited, and export as CSV. The API answers `GET /health`; its `/auth` and `/leads` routes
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

Before reading, the photo is cropped to a card-shaped frame: the on-screen guide in the
camera, or a frame you place yourself for a chosen photo. The crop is then turned into
high-contrast grayscale, and enlarged if it is small. Badge mode uses an upright frame.
"Use whole photo" skips the crop.

To see what is read from a photo without opening the app, give the path and, if
needed, the card's region in pixels (`x y width height`):

```sh
npm run ocr-check -w web -- path/to/photo.jpg 0 300 1200 750
```

Only English text is recognised. Blurred, tilted or heavily styled cards read poorly.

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
