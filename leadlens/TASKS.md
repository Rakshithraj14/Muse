# LeadLens tasks

Phase order from PLAN.md. Check off as sessions complete them.

## Phase 1 — Foundation
- [ ] Repo layout: `leadlens/web` (PWA) + `leadlens/api` (Cloudflare Worker), shared types
- [ ] Port free-tier app from LeadLens base: scan, OCR, local storage, CSV export
- [ ] OCR field parser (name/phone/email/company heuristics) + tests
- [ ] Cloudflare setup: Pages + Workers + D1 + R2 (wrangler config, local dev)
- [ ] DB schema: users, workspaces, leads, photos, events, subscriptions
- [ ] Google sign-in (basic profile) + session handling
- [ ] Lead sync API (CRUD, offline queue reconciliation)

## Phase 2 — Paid core
- [ ] Server-side AI scan pipeline (vision extraction + scoring), quota per plan
- [ ] Photo upload/storage (R2) linked to leads
- [ ] Razorpay subscriptions + webhook, plan gating in API and UI
- [ ] Pricing page + upgrade flow (amounts TBD by asura)

## Phase 3 — E-card + mail
- [ ] E-visiting card public page + QR + vCard; visit becomes a lead
- [ ] Mail service: sending domain, templates, follow-up drafts sent from backend
- [ ] Follow-up sequences (day 0/3/7, stop on reply), open tracking

## Phase 4 — Team + events
- [ ] Team workspace: invites, shared pool, scanned-by, manager view
- [ ] Event mode: group scans, per-event stats/export
- [ ] Duplicate detection + merge across team
- [ ] Analytics dashboard

## Phase 5 — Integrations
- [ ] Lead enrichment (company lookup)
- [ ] CRM push (HubSpot / Zoho / Sheets)
- [ ] WhatsApp service (Business API)

## Phase 6 — Launch
- [ ] Beta testing, fixes
- [ ] Domain purchase + production deploy (asura's confirmation first)
