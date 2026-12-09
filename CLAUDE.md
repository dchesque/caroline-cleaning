# Chesque Premium Cleaning

Website and admin app of a residential cleaning company (package `chesque-cleaning`). Public site with an AI chat that answers visitors and books or captures leads; a private admin (`/admin`) for schedule, clients, leads, contracts, finance, team, tracking and chat logs.

## Stack

- Next.js 15 (App Router) with React 18, strict TypeScript, Tailwind CSS 4, shadcn/ui (Radix).
- Supabase: Postgres, Auth, RLS. Migrations in `supabase/migrations/`.
- OpenRouter for the LLM (`lib/ai/openrouter.ts`, `lib/ai/llm.ts`).
- Twilio for SMS to customers (`lib/twilio.ts`: visit reminders, contract link). Every alert to the owners, the 1-hour visit reminder included, goes by WhatsApp through Evolution `notifyAdmins` (`lib/services/evolutionService.ts`); without `EVOLUTION_*` it does nothing, silently.
- n8n webhooks, signed with `N8N_WEBHOOK_SECRET` (checked in `app/api/webhook/n8n/route.ts`).
- One Docker container (`Dockerfile`, Next.js standalone output) deployed on Easypanel. `easypanel.yml` is a template of the settings, not the live config. `NEXT_PUBLIC_*` values are baked in at build, so `docker build` needs `--build-arg` for the Supabase URL and anon key (the Dockerfile stops without them).

## Commands

- `npm run dev` - dev server.
- `npm test` - Jest (node env, files in `**/__tests__/**/*.test.ts`). The config ignores `.worktrees`, so from inside a worktree add `--testPathIgnorePatterns=node_modules`.
- `npm run type-check` - `tsc --noEmit`.
- `npm run build` - production build. `npm run lint` - ESLint (errors fail the build).
- `npm run db:generate` - regenerate `types/supabase.ts` (needs the Supabase CLI).

## Chat mode

`CHAT_MODE` (`lead` | `full`, default `full`) is read at request time by `resolveChatMode` in `lib/env.ts`, called from `app/(public)/layout.tsx` (legacy fallback `NEXT_PUBLIC_CHAT_MODE`); the public layout is `force-dynamic` for that reason. Case and spaces are ignored; any other value logs a warning and means `full`. Changing it needs a restart, not a rebuild.
- `lead`: short lead-capture chat. `/api/lead-chat`, `lib/ai/lead-chat-agent.ts`.
- `full`: Carol, the full assistant with booking. `/api/chat`, `/api/carol/*`, `lib/ai/carol-agent.ts` and `lib/ai/state-machine/`.

## Layout

- `app/(public)` site and chat; `app/(auth)` login; `app/(admin)/admin` admin; `app/api` route handlers.
- `components/` UI by area; `hooks/`; `types/`.
- `lib/` helpers: `ai/`, `services/`, `supabase/`, `tracking/`, `security/`, `auth/`, `actions/` (server actions).
- `middleware.ts` handles auth and rate limiting (`lib/rate-limit.ts`; `TRUST_PROXY=1` behind Easypanel).
- `docs/` project docs, indexed in `docs/README.md`. `scripts/` holds one-off tsx/shell tools, not part of the app or the Docker image.

## Environment

Variables are set in the host, never committed. Names the code reads: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` (legacy fallbacks `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, read in `lib/supabase/keys.ts`), `OPENROUTER_API_KEY`, `CAROL_DEFAULT_MODEL`, `CHAT_MODE` (legacy fallback `NEXT_PUBLIC_CHAT_MODE`), `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE_NAME`, `EVOLUTION_ADMIN_PHONE`, `N8N_WEBHOOK_SECRET`, `CRON_SECRET`, `NEXT_PUBLIC_APP_URL`, `TRUST_PROXY` (1 behind Easypanel; unset, every visitor shares one rate-limit counter), `TRUST_CLOUDFLARE` (1 only with Cloudflare in front: trusts `cf-connecting-ip`). Never print, log or commit values; do not open `.env*` files.

## Conventions

- Code, identifiers and exports in English; domain words in Portuguese (`agendamentos`, `clientes`, `financeiro`).
- Text shown to customers is English.
- Migrations: `supabase/migrations/NN_name.sql`, next free number, inside `BEGIN ... COMMIT`, ending with a `DO $$ ... ASSERT ... $$` block. Write them; applying to production is done by the owner.
- Tests mock Supabase, Twilio, OpenRouter, Evolution and n8n. Never call them for real from tests or scripts you run.
- No new dependency for a few lines. Smallest change that does the job; reuse existing helpers.
- "Today" and "now" are New York time: `todayNY()` in `lib/utils.ts`, `minutesNowNY()` in `components/agenda/now-ny.ts`. Never the browser or UTC clock.
- Money totals on every finance screen come from `components/financeiro/totals.ts` (cents; revenue = paid + pending, expenses = paid). Do not sum in a component.
- Admin texts live in `lib/admin-i18n/translations.ts`, both `pt-BR` and `en-US`; no inline `locale === ...` strings.
- Commits follow Conventional Commits (`feat:`, `fix:`, `chore:`).
