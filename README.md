# Chesque Premium Cleaning

Website and admin app of a residential cleaning company. The public site has an AI chat that answers visitors and books visits or captures leads. The private admin (`/admin`) covers schedule, clients, leads, contracts, finance, team, tracking and chat logs.

## Stack

Next.js 15 (App Router), React 18, strict TypeScript, Tailwind CSS 4, shadcn/ui. Supabase (Postgres, Auth, RLS). OpenRouter for the model. Twilio (SMS to customers), Evolution API (WhatsApp alerts to the owners), n8n webhooks. One Docker container on Easypanel.

## Commands

```bash
npm install
npm run dev          # dev server on http://localhost:3000
npm test             # Jest
npm run type-check   # tsc --noEmit
npm run lint         # ESLint (errors fail the build)
npm run build        # production build
npm start            # run the production build
npm run db:generate  # regenerate types/supabase.ts (needs the Supabase CLI)
```

Node 20. Create `.env.local` with the variables you need; `env.production.example` lists every name with a comment.

## Chat mode

`CHAT_MODE=full` (default) runs Carol, the full assistant that books visits. `CHAT_MODE=lead` runs a short lead-capture chat. Read at request time: change it and restart, no rebuild.

## Docker

`NEXT_PUBLIC_*` values are baked into the bundle at build time. The build stops without the first two build args:

```bash
docker build -t chesque-cleaning \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=<project url> \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
  --build-arg NEXT_PUBLIC_APP_URL=<site url> .
docker run -p 3000:3000 --env-file <server variables> chesque-cleaning
```

Deploy steps, migration order and rollback: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Folders

- `app/(public)` site and chat, `app/(auth)` login, `app/(admin)/admin` admin, `app/api` route handlers.
- `components/`, `hooks/`, `types/`, `lib/` (`ai/`, `services/`, `supabase/`, `tracking/`, `security/`, `actions/`).
- `supabase/migrations/` SQL migrations, `supabase/schema.sql` schema snapshot.
- `docs/` documentation, indexed in [docs/README.md](docs/README.md). `scripts/` one-off tools, not part of the app.

Rules for coding agents and contributors: [CLAUDE.md](CLAUDE.md). Commits follow [Conventional Commits](https://www.conventionalcommits.org/).
