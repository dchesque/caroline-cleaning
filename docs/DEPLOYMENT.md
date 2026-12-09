# Deploy runbook

One Docker container (Next.js standalone) on Easypanel. Database on Supabase. Migrations are applied by the owner, by hand, with `psql`.

`easypanel.yml` is a template of the settings, not the live config. The live values are in Easypanel and GitHub.

## 1. Before you start

1. `npm run lint`, `npm run type-check`, `npm test`, `npm run build` pass (CI runs the same four).
2. Take a Supabase backup (Dashboard > Database > Backups). It is the only way back for the migrations.
3. Have `psql` ready for the database. Apply every migration with `psql -v ON_ERROR_STOP=1 -f <file>`, never with the dashboard SQL editor: the editor shows no NOTICE, and the NOTICEs carry the dry-run output.
4. Dry-run each file first: replace the last `COMMIT;` with `ROLLBACK;`, run it, read the NOTICEs, put `COMMIT;` back. Do not wrap a file in an outer `BEGIN ... ROLLBACK`: the file's own `COMMIT` would apply it.

## 2. Build arguments

`NEXT_PUBLIC_*` values are copied into the bundle at build time. `docker run -e` cannot fix them later.

| Build arg | Required |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes, the build stops without it |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (legacy: `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | yes, the build stops without one of them |
| `NEXT_PUBLIC_APP_URL` | yes in practice (site URL; the build does not check it) |

```bash
docker build -t chesque-cleaning \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=<project url> \
  --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key> \
  --build-arg NEXT_PUBLIC_APP_URL=<site url> .
```

If Easypanel builds from the repo, set the same three as build args in the service's build settings. If you rotate the Supabase anon key, rebuild.

## 3. GitHub (`.github/workflows/deploy.yml`)

- Push to `master`: runs lint, type check, tests and build only. Nothing is deployed.
- Image build and deploy run only from **Actions > Deploy to Production > Run workflow** (`workflow_dispatch`).

| Where | Name | Used for |
|---|---|---|
| Secret | `NEXT_PUBLIC_SUPABASE_URL` | build arg |
| Secret | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | build arg (the legacy `NEXT_PUBLIC_SUPABASE_ANON_KEY` is still passed and used when the new one is empty) |
| Variable | `NEXT_PUBLIC_APP_URL` | build arg |
| Secret | `EASYPANEL_WEBHOOK_URL` | deploy call (the job fails on a 4xx/5xx) |
| Secret | `EASYPANEL_API_KEY` | deploy call |
| automatic | `GITHUB_TOKEN` | push to `ghcr.io/<owner>/<repo>`, tags `<sha>` and `latest` |

The same two Supabase secrets are used by the `preview.yml` build on pull requests. After the deploy call the job waits 30 s, then polls `https://chesquecleaning.com/api/ready` up to 10 times, 10 s apart. It fails if the answer is not 200.

## 4. Easypanel variables (runtime)

Set in the service's Environment tab. A change needs a restart, not a rebuild (except `NEXT_PUBLIC_*`, see section 2).

| Variable | Needed | Note |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | the app refuses to start without them |
| `OPENROUTER_API_KEY` | yes | the app refuses to start without it |
| `SUPABASE_SECRET_KEY` (legacy: `SUPABASE_SERVICE_ROLE_KEY`) | yes | server only; admin client, tracking, cron |
| `NEXT_PUBLIC_APP_URL` | yes | site URL |
| `CRON_SECRET` | yes | bearer for `/api/cron/*` and the internal tracking call. The `pg_cron` jobs (migrations 06 and 16 hold the URL and the secret) must send the same value |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | yes | SMS to customers (visit reminder, contract link) |
| `EVOLUTION_API_URL`, `EVOLUTION_API_KEY`, `EVOLUTION_INSTANCE_NAME` | yes for owner alerts | without them every owner alert is skipped, silently (no new-lead, booking or reminder WhatsApp) |
| `EVOLUTION_ADMIN_PHONE` | recommended | main number, always gets the alerts; digits only |
| `N8N_WEBHOOK_SECRET` | if n8n calls the app | signature check of `/api/webhook/n8n` |
| `CHAT_MODE` | no | `full` (default) or `lead`; read per request |
| `CAROL_DEFAULT_MODEL` | no | default `anthropic/claude-3.5-sonnet` |
| `TRUST_PROXY` | yes | `1` behind Easypanel. Unset, all visitors share one rate-limit counter |
| `TRUST_CLOUDFLARE` | no | `1` only if Cloudflare is in front |
| `NODE_ENV` | image sets `production` | |

`PORT` (3000) and `HOSTNAME` (0.0.0.0) are set in the Dockerfile. `easypanel.yml` does not list `EVOLUTION_*` or `CAROL_DEFAULT_MODEL`: add them by hand.

`lib/env.ts` throws at start when a "yes, refuses to start" row is missing, and logs `CRITICAL` for missing service role, Twilio, `CRON_SECRET` or app URL.

## 5. Migrations: order

Files are in `supabase/migrations/`. Numbers 33 to 46 are written, not applied (there is no 45). Each header says what it does and how to dry-run it.

**A. Before the deploy** (safe with the old code)

1. `34_lock_user_roles.sql`. First turn new signups off in the Supabase Authentication settings. Compare `handle_new_user` with the live body, as the header says.
2. `33_leads_hub_columns.sql` (re-runnable; the new code reads these columns).
3. `38_lead_status_values.sql` (widens the CHECKs so the new status values are accepted).
4. `39_slots_single_function.sql` (one slots function; old and new code both work with it).
5. `41_contract_number.sql` (contract numbers after the first of a year used to collide).

**B. Deploy** (section 3), then wait for `/api/ready` to answer 200.

**C. Right after the deploy, in one sitting, in this order**

1. `37_normalize_phones.sql` **first**. Until it runs, Carol does not recognise clients stored with a masked phone and creates duplicates, and those duplicates later make 37 abort ("telefone duplicado": it lists the client ids; decide by hand which row stays, dry-run again). Do the dry run before the deploy if you can.
2. `35_views_invoker_and_policy_sweep.sql` (needs the new code live: do not apply before the deploy).
3. `36_storage_admin_only.sql`.
4. `40_recurrence_unique.sql` (stops and lists visits if a recurrence has two active visits at the same day and time; clean them, run again).
5. `46_notificacoes_reminder_unique.sql`. It stops before changing anything only if the reminder route already wrote two rows for the same visit and start time; the error lists them. The header has a read-only `SELECT` to see them and a `DELETE` that keeps the oldest of each group: run it, then run the file again. Old rows from before the deploy are not in the index and do not stop it. The file also works before the deploy; it is last here only to keep the order simple.
6. `42_sql_functions.sql`. Save the NOTICE output ("LIVE DEFINITION BEFORE 42") and compare it with `supabase/schema.sql`. After it, a lead who books through Carol stays `lead` until converted by hand.
7. `43_drop_orphan_buffer_key.sql`. Look at both values first, as the header says: it deletes one.
8. `44_clientes_inativos_skip_archived.sql`.

Cost of this order: between B and C2 the old open anonymous policy on Supabase is still there. Do B and C in one sitting, off hours.

## 6. Health checks

| Check | Meaning |
|---|---|
| `GET /api/health` | 200 `healthy`: process is up and the build has the two Supabase values. 503 `unhealthy`: image built without them, rebuild. No database call. Used by the Docker `HEALTHCHECK` and the Easypanel health check. |
| `GET /api/ready` | 200 `ready`: database answers. 503: database or service not ready. Used by the deploy job. |

After the deploy, by hand:

1. `/` loads, the chat button opens, one message gets an answer.
2. `/login` loads; `/admin` without a session goes to `/login`.
3. Log in; Dashboard, Agenda and Clients load.
4. In `notificacoes`, no new row with status `error` after the next reminder run (every 15 minutes).

## 7. Roll back

App:

1. Easypanel > service > Deployments: redeploy the previous one. Or deploy an older image: `ghcr.io/<owner>/<repo>:<sha>` (the `<sha>` of the last good run).
2. Check `/api/ready` again.

Database (migrations do not undo themselves):

1. 35 and 36 saved every policy they changed: `select * from public.policy_backup where migration = '35' order by taken_at, tablename, policyname;` (same for `'36'`). Recreate from it.
2. 40 and 46 only add an index: `drop index` by the name in the file.
3. 33, 38, 39, 41, 42, 43, 44 and 37 change data or definitions: restore from the backup of section 1, or put back the function and view definitions printed in the NOTICEs.
4. Roll the app back first, then decide about the database.

## 8. Logs

Easypanel > service > Logs, or `docker logs -f <container>`. The chat conversations are in `/admin/chat-logs`. Failed alerts are rows in `notificacoes` with status `error`.
