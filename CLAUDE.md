# Chesque Premium Cleaning

Website and admin app of a residential cleaning company (package `chesque-cleaning`). Public site with an AI chat that answers visitors and books or captures leads; a private admin (`/admin`) for schedule, clients, leads, contracts, finance, team, tracking and chat logs.

## Stack

- Next.js 15 (App Router) with React 18, strict TypeScript, Tailwind CSS 4, shadcn/ui (Radix).
- Supabase: Postgres, Auth, RLS. Migrations in `supabase/migrations/`.
- OpenRouter for the LLM (`lib/ai/openrouter.ts`, `lib/ai/llm.ts`).
- Twilio for SMS (`lib/twilio.ts`). Evolution API for WhatsApp alerts to the owners (`lib/services/evolutionService.ts`).
- n8n webhooks, signed with `N8N_WEBHOOK_SECRET` (checked in `app/api/webhook/n8n/route.ts`).
- One Docker container (`Dockerfile`, Next.js standalone output) deployed on Easypanel (`easypanel.yml`).

## Commands

- `npm run dev` - dev server.
- `npm test` - Jest (node env, files in `**/__tests__/**/*.test.ts`). Add `--testPathIgnorePatterns=node_modules --testPathIgnorePatterns=.worktrees` if a worktree is present.
- `npm run type-check` - `tsc --noEmit`.
- `npm run build` - production build. `npm run lint` - ESLint (errors fail the build).
- `npm run db:generate` - regenerate `types/supabase.ts` (needs the Supabase CLI).

## Chat mode

`CHAT_MODE` (`lead` | `full`, default `full`) is read at request time in `app/(public)/layout.tsx` (legacy fallback `NEXT_PUBLIC_CHAT_MODE`). Changing it needs a restart, not a rebuild.
- `lead`: short lead-capture chat. `/api/lead-chat`, `lib/ai/lead-chat-agent.ts`.
- `full`: Carol, the full assistant with booking. `/api/chat`, `/api/carol/*`, `lib/ai/carol-agent.ts` and `lib/ai/state-machine/`.

## Layout

- `app/(public)` site and chat; `app/(auth)` login; `app/(admin)/admin` admin; `app/api` route handlers.
- `components/` UI by area; `hooks/`; `types/`.
- `lib/` helpers: `ai/`, `services/`, `supabase/`, `tracking/`, `security/`, `auth/`, `actions/` (server actions), `config/`.
- `middleware.ts` handles auth and rate limiting (`lib/rate-limit.ts`; `TRUST_PROXY=1` behind Easypanel).
- `docs/` project docs, indexed in `docs/README.md`. `scripts/` holds one-off tsx/shell tools, not part of the app or the Docker image.

## Environment

Variables are set in the host, never committed. Names the code reads: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OPENROUTER_API_KEY`, `CAROL_DEFAULT_MODEL`, `CHAT_MODE`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE_NAME`, `EVOLUTION_ADMIN_PHONE`, `OWNER_PHONE_NUMBER`, `N8N_WEBHOOK_SECRET`, `NEXT_PUBLIC_N8N_WEBHOOK_URL`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GA_ID`, `SENTRY_DSN`, `TRUST_PROXY`, `TRUST_CLOUDFLARE`. Never print, log or commit values; do not open `.env*` files.

## Conventions

- Code, identifiers and exports in English; domain words in Portuguese (`agendamentos`, `clientes`, `financeiro`).
- Text shown to customers is English. The admin follows `lib/admin-i18n`.
- Migrations: `supabase/migrations/NN_name.sql`, next free number, inside `BEGIN ... COMMIT`, ending with a `DO $$ ... ASSERT ... $$` block. Write them; applying to production is done by the owner.
- Tests mock Supabase, Twilio, OpenRouter, Evolution and n8n. Never call them for real from tests or scripts you run.
- No new dependency for a few lines. Smallest change that does the job; reuse existing helpers.
- Commits follow Conventional Commits (`feat:`, `fix:`, `chore:`).
