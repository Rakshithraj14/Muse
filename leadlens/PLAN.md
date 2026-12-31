# LeadLens — product plan

Rebuild of LeadLens (base: Rakshithraj14/LeadLens `dev`) as a hosted product.
The old version asked users to set up Google OAuth / Apps Script themselves;
this version removes that. Two user types: free and paid.

## Tiers

### Free
- Scan card/badge with the camera; on-device OCR (Tesseract) reads the text,
  local heuristics parse name / phone / email / company. No API key, no account.
- Leads saved on the device only (browser storage), CSV export.
- Known OCR limits: Latin script only, weaker on stylised/blurred cards,
  raw fields only — no scoring, no pitch, no reasoning.

### Paid (Pro / Team — pricing decided later)
Everything in free, plus the backend service:
- Account + cloud data storage (leads sync across devices)
- AI review: vision model reads the card, scoring against company profile
  (Hot/Warm/Cold, why, pitch). AI cost included in subscription, scan cap per plan.
- Photo storage (card images in object storage)
- Mail service: follow-ups sent from the backend
- WhatsApp service (later phase: WhatsApp Business API, per-message cost)
- E-visiting card: public profile page + QR + vCard download;
  a visit to your card becomes a lead for you
- Team workspace: shared lead pool, scanned-by attribution, manager view
- Event mode: group scans by event, per-event stats and export
- Lead enrichment: company lookup fills gaps the card doesn't show
- Follow-up sequences: day 0 / 3 / 7, auto-stop on reply
- CRM push: HubSpot / Zoho / Sheets export
- Duplicate detection + merge across the team
- Analytics: scans/day, hot-lead ratio, follow-up response rate

## Decisions (2026-12-31, by asura)
- Payments: Razorpay (UPI, cards, subscriptions)
- AI: included in subscription with a scan cap (not bring-your-own-key)
- Stack: TypeScript end to end, hosted on Cloudflare
  (Pages for the PWA, Workers for API, D1/Postgres + R2 for photos)
- Free tier needs no API key: camera + on-device OCR only
- Login must cover sending mail (see below)
- Pricing: decided later
- Domain: buy after beta testing; Cloudflare subdomain until then
- Git: init on `main`, work on `dev`, merge to `main` after testing
- Build sessions use spare Claude Pro tokens; schedule decided by asura

## Login + mail
Requirement: login should cover access to send mail.
- Google sign-in with the `gmail.send` scope sends from the user's own Gmail,
  but it is a restricted scope: public apps need Google verification and a
  security assessment. Heavy for beta.
- Recommended: Google sign-in (basic profile only) + backend mail service
  (own sending domain, Reply-To set to the user). No restricted scope,
  works for non-Gmail users too, enables sequences + open tracking.
- Optional later: "connect Gmail" upgrade for users who want mail from
  their own address, once verification is worth it.

## Phases
1. Foundation: repo layout, Cloudflare setup, auth, DB schema, lead sync API
2. Paid core: AI scan pipeline server-side, photo storage, quota + Razorpay
3. E-visiting card + QR, mail service + follow-up sequences
4. Team workspace, event mode, dedupe/merge, analytics
5. Enrichment, CRM push, WhatsApp service
6. Beta, then domain purchase and launch prep
