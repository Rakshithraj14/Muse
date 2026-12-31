# LeadLens

LeadLens turns business cards and event badges into leads.

- **Free tier:** no account and no API key. Leads stay in the browser, with CSV export.
- **Paid tier (planned):** accounts, cloud sync, AI card review, follow-up mail and team workspaces.

## Status

Early development. The web app sorts pasted card text into contact fields, saves
leads on the device and exports them as CSV. Camera capture and on-device OCR are
not built yet. The API answers `GET /health`; its `/auth` and `/leads` routes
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
