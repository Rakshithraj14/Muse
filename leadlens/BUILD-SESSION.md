# Build session instructions

Scheduled sessions build LeadLens with spare tokens. asura's rules (2026-12-31):
- Midnight to 10 AM: he is not using Claude — full use allowed.
- Office 11 AM to 5 PM (weekdays): leave tokens for him — no build sessions.
- Saturday and Sunday: full token use all day.
- Muse (Ravana) also works on the project and collaborates with Claude Code.

## Who does what
- **Claude Code** (`~/workspace/tools/npm-global/bin/claude`): backend API,
  database schema/migrations, auth, payments, tests, refactors. Terminal-first
  work where correctness matters most.
- **Antigravity CLI** (`~/workspace/tools/bin/agy`): frontend/UI build-out,
  component work, visual iteration on the PWA, e-visiting card pages.
- **Muse (Ravana)**: planning and task breakdown, reviewing both agents' diffs
  before they land, integration, verification (tests/build), commits/pushes,
  progress reports to asura, keeping PLAN.md/TASKS.md current.

## Session procedure
1. `cd ~/workspace/Muse`, ensure branch `dev`, pull latest.
2. Read `leadlens/PLAN.md` and `leadlens/TASKS.md`. Pick the next unchecked
   task in phase order. One task per session unless it finishes early.
3. Allocate the task to the best tool (above). Run it non-interactively with a
   clear brief: goal, files in scope, acceptance criteria, "commit in small
   steps, no AI attribution".
4. Review the diff yourself. Run tests/build. Fix or send back if wrong.
5. Commit per meaningful step on `dev`, push. Never commit to `main`;
   merge to `main` only after testing and asura's word.
6. Update TASKS.md checkboxes in the same commit series.
7. Report to asura: what was built, commit list, anything blocked or needing
   his decision. Keep it short.

## Hard rules
- No publishing/deploying publicly without asura's confirmation.
- No spending money (domains, paid APIs, Cloudflare paid plans) without asking.
- Secrets never in the repo. Use env vars / wrangler secrets; `.env*` git-ignored.
- If Claude usage is exhausted mid-session, stop cleanly, commit WIP on `dev`
  with a clear message, and report where it stopped.
