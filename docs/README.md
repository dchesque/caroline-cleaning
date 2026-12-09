# Documentation index

Project rules for coding agents are in [`../CLAUDE.md`](../CLAUDE.md). The root [`../README.md`](../README.md) has the commands. Each file below is listed once. Where a doc and the code differ, the code is right: fix the doc.

## Start

- [GETTING_STARTED.md](GETTING_STARTED.md): install, environment variables, first run.
- [DEVELOPMENT.md](DEVELOPMENT.md): workflow, tests, commits.
- [ARCHITECTURE.md](ARCHITECTURE.md): stack and folder layout.

## Reference

- [API.md](API.md): every route under `app/api`, auth, bodies, cron schedules. The only list of API routes.
- [ROUTES_SCREENS.md](ROUTES_SCREENS.md): public pages and admin screens, sidebar.
- [DATABASE.md](DATABASE.md): tables, functions, RLS (December 2024 design snapshot; the live shape is `supabase/schema.sql` and `supabase/migrations/`).
- [features/CAROL_AI.md](features/CAROL_AI.md): how Carol (the full chat) works.
- [SECURITY.md](SECURITY.md): authentication, authorization, secrets, hardening.
- [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md): colors, type, components.
- [email-templates-en.html](email-templates-en.html) and [email-templates.html](email-templates.html): Supabase Auth email templates (English, Portuguese). Paste them in the Supabase dashboard.

## Operate

- [DEPLOYMENT.md](DEPLOYMENT.md): deploy runbook. Build args, GitHub and Easypanel settings, migration order, health checks, rollback.
- [changelog.md](changelog.md): what changed in each version.

## Product

- [PRD.md](PRD.md): product requirements (vision and scope; the code is the truth on details).
- [roadmap.md](roadmap.md): planned admin features.
- [superpowers/2026-12-08-lista-do-dono-e-decisoes.md](superpowers/2026-12-08-lista-do-dono-e-decisoes.md): what only the owner can do, and the decisions taken for the owner, after the December 2026 fixes (Portuguese).

## History

Kept for the record. They describe work that is done or code that has changed. Do not follow them as instructions.

- [SECURITY_AUDIT_REPORT.md](SECURITY_AUDIT_REPORT.md): security audit of April 2026 (fixed since).
- [lead-chat-bugs-analysis.md](lead-chat-bugs-analysis.md), [lead-chat-fixes-proposal.md](lead-chat-fixes-proposal.md), [lead-chat-code-review.md](lead-chat-code-review.md), [lead-chat-corrections-summary.md](lead-chat-corrections-summary.md): lead chat bug round of April 2026.
- [lead-chat-flow.png](lead-chat-flow.png), [lead-chat-flow-philosophy.md](lead-chat-flow-philosophy.md), [generate_flow.py](generate_flow.py): the lead chat flow chart of April 2026 and the script that drew it (the flow has changed since).
- `superpowers/plans/` and `superpowers/specs/`: plans and designs of the work done in April and December 2026. Newest first by file name; none is open.
