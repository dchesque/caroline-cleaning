# Plano 01 — Segurança e banco

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fechar todo caminho pelo qual alguém sem ser admin lê, altera ou apaga dados, e fazer o SQL do repositório voltar a descrever o banco real.

**Architecture:** O banco decide o acesso (RLS com `public.is_admin()`); o servidor usa a chave de serviço só em rotas que já autenticaram quem chama (segredo ou admin). Um único helper `requireAdmin()` substitui as dez cópias da checagem de papel. Migrações novas se auto-verificam com `ASSERT`.

**Tech Stack:** Next.js 15 (App Router), Supabase (Postgres + RLS + Storage), zod 4, Jest (ts-jest, node).

**Spec:** [2026-12-07-00-roteiro-correcoes.md](2026-12-07-00-roteiro-correcoes.md) — achados S1–S12.

## Global Constraints

- Valem as "Regras que valem para todos os planos" do roteiro.
- Branch: `fix/01-seguranca`, a partir do `master`.
- Papel de admin: `user_profiles.role = 'admin'`. Usuário novo nasce `'staff'`. Promoção só por SQL/chave de serviço.
- `createAdminClient()` (chave de serviço) só depois de a rota ter validado segredo (`CRON_SECRET`, `N8N_WEBHOOK_SECRET`) ou `requireAdmin()`; a exceção é a gravação de lead público, que valida a entrada com zod e passa pelo limite de requisições.
- Migrações deste plano: `34` a `36`. Nenhuma é aplicada em produção sem o OK do Driano na hora.
- Nunca imprimir os valores das credenciais encontradas no repositório.

## Review Focus

1. Admin legítimo perde o acesso depois da migração 34 (perfil com `role` diferente de `'admin'`) → a tarefa 3 lista os papéis antes e depois e o `ASSERT` exige ao menos um admin.
2. Salvar "Minha conta" deixa de funcionar depois do `REVOKE UPDATE` → `ASSERT` de privilégio por coluna para todo campo que `/api/profile` grava (tarefa 3).
3. A landing anônima para de carregar configurações, áreas, preços ou antes/depois depois de fechar policies → lista de leituras anônimas conferida uma a uma na tarefa 4.
4. Lead do formulário se perde quando WhatsApp (Evolution) ou Meta estão fora do ar → teste da tarefa 7: o lead é salvo e a resposta é 200 mesmo com os dois falhando.
5. Dois visitantes atrás do mesmo proxy dividem o limite, ou um visitante forja `x-forwarded-for` para escapar → testes da tarefa 9.

---

### Task 1: Comando de teste e credenciais fora do repositório (S2)

**Files:**
- Modify: `package.json` (scripts), `jest.config.ts`
- Delete: `_smoke_admin.js`, `_smoke_crud.js`
- Modify: `scripts/run-chat-tests.mjs:8`

**Interfaces:**
- Produces: `npm test -- <caminho>` e `npm run type-check`, usados por todos os planos.

- [ ] **Step 1:** Em `jest.config.ts` acrescentar `testPathIgnorePatterns: ['/node_modules/', '/\\.worktrees/']`. Em `package.json` acrescentar `"test": "jest"` e `"type-check": "tsc --noEmit"`.
- [ ] **Step 2:** Rodar `npm test`. Esperado: 8 suítes (não 16); 4 falham com 20 testes vermelhos — é o estado de partida, corrigido nos planos 02 e 03. Anotar a contagem no commit.
- [ ] **Step 3:** Apagar `_smoke_admin.js` e `_smoke_crud.js`. Em `scripts/run-chat-tests.mjs` trocar a chave literal da linha 8 por `process.env.SUPABASE_SERVICE_ROLE_KEY` e encerrar com mensagem clara se estiver vazia.
- [ ] **Step 4:** Verificar que não sobrou segredo:

```bash
git -c safe.directory=D:/Workspace/caroline-cleaning grep -nE "eyJhbGciOi[A-Za-z0-9_-]{20,}" -- . ":!package-lock.json"
```
Esperado: nenhuma linha.
- [ ] **Step 5 (Driano):** apagar no painel do Supabase o usuário de Auth usado nos smoke tests. Conferir que a chave de serviço antiga foi revogada: uma chamada REST a `/rest/v1/clientes?select=id&limit=1` com ela deve responder `401`. Se responder `200`, girar o JWT secret do projeto antes de qualquer outra tarefa.
- [ ] **Step 6:** Commit `chore: add test script, remove committed credentials`.

### Task 2: Fotografia do banco real (S3, L8)

**Files:**
- Overwrite: `supabase/schema.sql` (dump do banco real)
- Move: `supabase/migrations/00_…` a `33_…` → `supabase/migrations/applied/`
- Create: `supabase/audit/2026-12-07.md`

**Interfaces:**
- Produces: `supabase/schema.sql` fiel ao banco; `supabase/audit/2026-12-07.md` com as quatro listas abaixo, que as tarefas 3–5 e os planos 02–04 consultam.

- [ ] **Step 1:** `supabase db dump --schema public -f supabase/schema.sql` (precisa do pré-requisito 1 do roteiro).
- [ ] **Step 2:** Rodar e colar o resultado em `supabase/audit/2026-12-07.md`, uma seção por consulta:

```sql
-- 1. policies
select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','storage') order by 1,2,3;
-- 2. tabelas sem RLS
select tablename from pg_tables where schemaname='public' and not rowsecurity;
-- 3. views e opções
select relname, reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and c.relkind='v';
-- 4. CHECKs que o código depende
select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint
where contype='c' and conrelid::regclass::text in
('clientes','agendamentos','recorrencias','financeiro','contratos','user_profiles','configuracoes');
```
- [ ] **Step 3:** Na mesma nota, registrar quem é admin hoje (só e-mail mascarado e papel): `select left(u.email,3)||'***' as email, p.role from public.user_profiles p join auth.users u using (id);`
- [ ] **Step 4:** Conferir os CHECKs contra o que o código grava e listar na nota cada valor recusado: `clientes.status` (`lead_incomplete`, `contatado`, `descartado`, `retorno_futuro`), `clientes.origem` (`lead_chat`), `agendamentos.tipo` (`deslocamento`, `post_construction`), `financeiro.forma_pagamento` (`''`). Essas linhas são entrada dos planos 02 (T5, T6), 03 (T5) e 04 (T8).
- [ ] **Step 5:** Mover as migrações `00`–`33` para `supabase/migrations/applied/` (o `schema.sql` novo já as contém) e ajustar a menção no `README.md`.
- [ ] **Step 6:** Commit `chore(db): replace schema.sql with live dump, archive applied migrations`.

### Task 3: Papel de admin travado (S1)

**Files:**
- Create: `supabase/migrations/34_lock_user_roles.sql`
- Modify: `app/(admin)/layout.tsx:12-18`

**Interfaces:**
- Consumes: corpo atual de `public.handle_new_user()` em `supabase/schema.sql` (tarefa 2).
- Produces: garantia de que `is_admin()` só é verdadeiro para quem um admin promoveu.

- [ ] **Step 1: Escrever a migração.** `handle_new_user` é recriada com o corpo atual, trocando apenas a expressão do papel por `'staff'` literal. O restante:

```sql
ALTER TABLE public.user_profiles ALTER COLUMN role SET DEFAULT 'staff';
REVOKE UPDATE ON public.user_profiles FROM anon, authenticated;
GRANT UPDATE (full_name, phone, avatar_url, language, theme, email_notifications,
              push_notifications, sms_notifications, notification_types, last_login_at)
  ON public.user_profiles TO authenticated;

DO $$ BEGIN
  ASSERT NOT has_column_privilege('authenticated','public.user_profiles','role','UPDATE'),
         'authenticated ainda altera role';
  ASSERT has_column_privilege('authenticated','public.user_profiles','full_name','UPDATE'),
         'perfil deixou de ser editavel';
  ASSERT (SELECT count(*) FROM public.user_profiles WHERE role = 'admin') >= 1,
         'nenhum admin restou';
  ASSERT pg_get_functiondef('public.handle_new_user()'::regprocedure) !~ 'raw_user_meta_data->>''role''',
         'gatilho ainda le role do cadastro';
END $$;
```
A lista do `GRANT` tem de cobrir todos os itens de `allowedFields` em `app/api/profile/route.ts:62-66`; se houver campo a mais lá, acrescente-o ao `GRANT`.
- [ ] **Step 2:** Mostrar ao Driano a lista de papéis da tarefa 2 (step 3). Contas `admin` que ele não reconhecer são rebaixadas com `UPDATE … SET role='staff'` dentro da mesma migração, antes do `DO`.
- [ ] **Step 3:** Com o OK dele, aplicar a migração. Esperado: `COMMIT` sem erro.
- [ ] **Step 4:** Em `app/(admin)/layout.tsx`, logo após carregar `profile`: `if (profile?.role !== 'admin') redirect('/')`. (`/` e não `/login`: o middleware devolve usuário logado de `/login` para `/admin`, o que daria laço.)
- [ ] **Step 5 (Driano):** no painel do Supabase → Authentication → Sign In / Providers, desligar "Allow new users to sign up". O app já usa `shouldCreateUser: false` (`lib/auth/actions.ts:58`); isto fecha o cadastro direto pela API.
- [ ] **Step 6:** `npm run type-check`; abrir `/admin` com a conta admin (entra) e commit `fix(security): lock admin role, enforce it in admin layout`.

### Task 4: Views e policies (S4)

**Files:**
- Create: `supabase/migrations/35_views_invoker_and_policy_sweep.sql`

**Interfaces:**
- Consumes: seções 1–3 de `supabase/audit/2026-12-07.md`.

- [ ] **Step 1:** Levantar o que a landing lê sem login: `grep -rn "\.from('" app/\(public\) components/landing components/tracking lib/business-config.ts lib/ai/coverage.ts app/api/pricing app/api/tracking/config`. Essa é a lista branca de `SELECT` anônimo (esperado: `configuracoes` — só pelas chaves públicas da policy existente —, `areas_atendidas`, `before_after`, e as tabelas de preço/serviço que `/api/pricing` lê).
- [ ] **Step 2: Escrever a migração** com três blocos:
  1. `ALTER VIEW public.<v> SET (security_invoker = true);` para toda view da seção 3 sem essa opção (no repositório: `v_agenda_hoje`, `v_clientes_inativos`, `v_resumo_mensal`, `v_dashboard_stats`, `v_proximos_agendamentos`, `v_conversas_recentes`, `v_configuracoes_por_grupo`).
  2. `ALTER TABLE … ENABLE ROW LEVEL SECURITY` para cada tabela da seção 2.
  3. Para cada policy da seção 1 em `public` cujo `qual`/`with_check` não chama `is_admin()`: `DROP POLICY` e recriar como `USING (public.is_admin()) WITH CHECK (public.is_admin())`. Exceções: a linha própria em `user_profiles` (`auth.uid() = id`) e os `SELECT` da lista branca do step 1. Nenhuma policy de `INSERT`/`UPDATE`/`DELETE` para `anon` sobrevive (o servidor grava com a chave de serviço — tarefa 7).
- [ ] **Step 3:** Fechar com:

```sql
DO $$ BEGIN
  ASSERT NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND NOT rowsecurity),
         'tabela sem RLS';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                     WHERE n.nspname='public' AND c.relkind='v'
                       AND NOT coalesce(c.reloptions::text,'') ~ 'security_invoker=true'),
         'view sem security_invoker';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                       AND cmd <> 'SELECT' AND 'anon' = ANY(roles)),
         'anon ainda escreve';
END $$;
```
- [ ] **Step 4:** Aplicar com o OK do Driano. Em seguida, com `npm run dev`, abrir numa janela anônima `/`, `/privacy`, `/terms` e conferir que hero, preços, áreas, FAQ e antes/depois carregam; logado como admin, abrir Agenda, Clientes, Financeiro e Analytics (as views agora obedecem à RLS de quem consulta).
- [ ] **Step 5:** Commit `fix(security): security_invoker on views, admin-only policy sweep`.

### Task 5: Storage só para admin (S5)

**Files:**
- Create: `supabase/migrations/36_storage_admin_only.sql`

- [ ] **Step 1:** Para os buckets `company-assets` e `before-after`: `DROP` das policies de `INSERT`, `UPDATE` e `DELETE` em `storage.objects` (nomes na seção 1 da auditoria) e recriação com `bucket_id = '<bucket>' AND public.is_admin()`. A leitura pública permanece.
- [ ] **Step 2:** `ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND cmd <> 'SELECT' AND coalesce(qual,'')||coalesce(with_check,'') !~ 'is_admin')`.
- [ ] **Step 3:** Aplicar com OK; como admin, trocar o logo em Configurações → Empresa (funciona). Commit `fix(security): storage writes require admin`.

### Task 6: `requireAdmin()` único (S6)

**Files:**
- Modify: `lib/supabase/server.ts`
- Modify: `app/api/notify/route.ts`, `app/api/tracking/cache-invalidate/route.ts`
- Modify (troca mecânica da cópia pelo helper): `app/api/admin/chat-logs/route.ts`, `app/api/admin/chat-logs/[sessionId]/route.ts`, `app/api/admin/chat-logs/[sessionId]/export/route.ts`, `app/api/admin/chat-logs/delete-all/route.ts`, `app/api/admin/tracking-events/route.ts`, `app/api/financeiro/categorias/route.ts`, `app/api/financeiro/categorias/[id]/route.ts`, `app/api/notifications/send/route.ts`
- Test: `lib/supabase/__tests__/require-admin.test.ts`

**Interfaces:**
- Produces: `requireAdmin(): Promise<{ user: User; supabase: SupabaseClient } | null>` em `lib/supabase/server.ts` — `null` quando não há sessão ou o papel não é `'admin'`. Quem chama responde `401` em `null`.

- [ ] **Step 1: Teste que falha** (mock de `createClient` via `jest.mock('@supabase/ssr')` ou do próprio módulo):

```ts
it('returns null without a session', async () => { /* getUser → { user: null } */ expect(await requireAdmin()).toBeNull() })
it('returns null for role staff', async () => { /* role: 'staff' */ expect(await requireAdmin()).toBeNull() })
it('returns user and client for role admin', async () => { /* role: 'admin' */ expect((await requireAdmin())?.user.id).toBe('u1') })
```
- [ ] **Step 2:** `npm test -- lib/supabase` → FAIL (`requireAdmin` não existe).
- [ ] **Step 3:** Implementar `requireAdmin` e trocar as dez cópias de `profile.role !== 'admin'` pela chamada. Em `/api/notify` e `/api/tracking/cache-invalidate`, que hoje aceitam qualquer logado, passar a exigir `requireAdmin()`.
- [ ] **Step 4:** `npm test -- lib/supabase` → PASS; `npm run type-check`.
- [ ] **Step 5:** Commit `refactor(security): single requireAdmin helper, close notify and cache-invalidate`.

### Task 7: Rotas de servidor com o cliente certo (S7, S8)

**Files:**
- Modify: `app/api/contact/route.ts`
- Modify: `app/api/webhook/n8n/route.ts:29-65,185-186,223-224`
- Modify: `app/api/notifications/send/route.ts`
- Test: `app/api/contact/__tests__/route.test.ts`, `app/api/webhook/n8n/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `createAdminClient()`; `fireServerConversion(input: ServerConversionInput)` de `lib/tracking/server.ts`; `notifyAdmins('newLead', { name, phone, source })` de `lib/services/evolutionService.ts`; `getClientIp(request)`.
- Produces: `POST /api/contact` responde `{ success: true, id, conversion }` onde `conversion` é o `ServerConversionResult` (o plano 02, tarefa 8, usa `conversion.eventId` no pixel).

- [ ] **Step 1: Testes que falham — contato** (mocks de `@/lib/supabase/server`, `@/lib/tracking/server`, `@/lib/services/evolutionService`):

```ts
it('saves with the service-role client and returns 200', …)            // createAdminClient().from('contact_leads').insert chamado; createClient não chamado
it('notifies admins with newLead and source contact_form', …)         // notifyAdmins('newLead', expect.objectContaining({ source: 'contact_form' }))
it('still returns 200 when notifyAdmins and fireServerConversion throw', …)
it('returns English error text on database failure', …)               // status 500, body.error === 'Could not send your message. Please try again.'
```
- [ ] **Step 2: Testes que falham — n8n:**

```ts
it('rejects a request without x-webhook-timestamp', …)                 // 401
it('rejects a timestamp older than 5 minutes', …)                      // 401
it('returns 404 when the update matches no row', …)                    // update().eq().select() → []
```
- [ ] **Step 3:** `npm test -- app/api/contact app/api/webhook` → FAIL.
- [ ] **Step 4: Implementar.**
  - Contato: `createAdminClient()` no lugar de `createClient()`; trocar o `fetch` para `/api/tracking/event` por `fireServerConversion({ eventName: 'Lead', userData: { phone, first_name, city }, customData: { content_name: 'Contact Form', content_category: 'Lead' }, eventSourceUrl: referer, browserContext: { clientIp, userAgent, fbp, fbc } })` com `fbp`/`fbc` lidos dos cookies `_fbp`/`_fbc` da requisição; `void notifyAdmins(...)`; os dois dentro de `try/catch` que só registra. Mensagens em inglês.
  - n8n: `createAdminClient()`; `x-webhook-timestamp` obrigatório, janela de 5 minutos; cada `update` termina com `.select('id')` e devolve `404` se vier vazio.
  - notifications/send: depois de autenticar (bearer ou `requireAdmin()`), toda leitura/escrita usa `createAdminClient()`.
- [ ] **Step 5:** `npm test -- app/api` → PASS; `npm run type-check`.
- [ ] **Step 6 (Driano):** acrescentar o cabeçalho `x-webhook-timestamp` (`{{$now.toISO()}}`) nos nós HTTP do n8n que chamam `/api/webhook/n8n`, antes do deploy.
- [ ] **Step 7:** Commit `fix: server routes use service role after auth, contact form notifies admins`.

### Task 8: XSS e exportações (S9)

**Files:**
- Modify: `lib/export-utils.ts:21-23,146-175`
- Modify: `components/clientes/clients-table.tsx:351`
- Modify: `lib/services/chat-logger.ts:108` (passa a importar `escapeCSV`)
- Test: `lib/__tests__/export-utils.test.ts`

**Interfaces:**
- Produces: `escapeHtml(value: unknown): string` e `escapeCSV(value: unknown): string` exportados de `lib/export-utils.ts`.

- [ ] **Step 1: Teste que falha:**

```ts
expect(escapeHtml('<img src=x onerror=alert(1)>')).toBe('&lt;img src=x onerror=alert(1)&gt;')
expect(escapeHtml(`"a" & 'b'`)).toBe('&quot;a&quot; &amp; &#39;b&#39;')
expect(escapeHtml(null)).toBe('')
expect(escapeCSV('say "hi", ok')).toBe('"say ""hi"", ok"')
expect(escapeCSV('=SUM(A1)')).toBe(`"'=SUM(A1)"`)   // fórmula neutralizada
expect(escapeCSV('plain')).toBe('plain')
```
- [ ] **Step 2:** `npm test -- lib/__tests__/export-utils` → FAIL.
- [ ] **Step 3:** Implementar as duas funções; `exportToPDF` passa todo valor e cabeçalho por `escapeHtml`; `exportToCSV` usa `escapeCSV`; `chat-logger.ts` apaga a sua cópia e importa a de `export-utils`. Em `clients-table.tsx`, remover `dangerouslySetInnerHTML`: o texto traduzido é renderizado como texto e o nome entra como `<strong>{deletingClient?.nome}</strong>`.
- [ ] **Step 4:** `npm test -- lib/__tests__/export-utils` → PASS; `grep -rn dangerouslySetInnerHTML app components` só mostra os scripts de tracking (intencionais, gravados por admin).
- [ ] **Step 5:** Commit `fix(security): escape client data in delete dialog, PDF and CSV exports`.

### Task 9: IP real no limite de requisições (S10)

**Files:**
- Modify: `lib/rate-limit.ts:82-98`
- Modify: `lib/tracking/meta-capi.ts` (envio de `client_ip_address`)
- Modify: `env.production.example`, `.env.example`
- Test: `lib/__tests__/rate-limit.test.ts`

**Interfaces:**
- Produces: `getClientIp(request: Request): string` — ordem: `cf-connecting-ip`; se `TRUST_PROXY === '1'` ou `VERCEL === '1'`: `x-real-ip`, depois o **último** item de `x-forwarded-for` (o que o proxy acrescentou; os anteriores são do cliente); senão `'unknown'`.

- [ ] **Step 1: Teste que falha:**

```ts
// TRUST_PROXY=1
expect(getClientIp(req({ 'x-real-ip': '203.0.113.7' }))).toBe('203.0.113.7')
expect(getClientIp(req({ 'x-forwarded-for': '1.1.1.1, 203.0.113.7' }))).toBe('203.0.113.7') // 1.1.1.1 é forjado
expect(getClientIp(req({ 'cf-connecting-ip': '198.51.100.2', 'x-real-ip': '10.0.0.1' }))).toBe('198.51.100.2')
// sem TRUST_PROXY
expect(getClientIp(req({ 'x-real-ip': '203.0.113.7' }))).toBe('unknown')
// dois IPs não dividem o balde
checkRateLimit('a', { limit: 1, windowMs: 1000 }); expect(checkRateLimit('b', { limit: 1, windowMs: 1000 })).toBe(true)
```
(ajustar o formato do `config` ao que `RATE_LIMITS` já usa.)
- [ ] **Step 2:** `npm test -- lib/__tests__/rate-limit` → FAIL.
- [ ] **Step 3:** Implementar; acrescentar `TRUST_PROXY=1` aos dois arquivos de exemplo com uma linha explicando ("ligue só quando o app está atrás do proxy do Easypanel"). Em `meta-capi.ts`, não enviar `client_ip_address` quando o valor for `'unknown'` ou vazio.
- [ ] **Step 4:** `npm test -- lib/__tests__/rate-limit` → PASS.
- [ ] **Step 5 (Driano):** definir `TRUST_PROXY=1` no Easypanel.
- [ ] **Step 6:** Commit `fix: per-visitor rate limiting behind the Easypanel proxy`.

### Task 10: `/api/tracking/event` com lista de eventos e limite de corpo (S11)

**Files:**
- Modify: `lib/validation/schemas.ts`, `app/api/tracking/event/route.ts`
- Test: `lib/validation/__tests__/schemas.test.ts`

**Interfaces:**
- Produces: `TrackingEventSchema` em `lib/validation/schemas.ts`: `event_name` ∈ os dez valores de `TrackingEventName` (`lib/tracking/types.ts:73-83`), `event_id` string 1–100, `event_source_url` string ≤ 2000 opcional, `user_data`/`custom_data` objetos opcionais.

- [ ] **Step 1: Teste que falha:** `TrackingEventSchema.safeParse({ event_name: 'Purchase', event_id: 'x' }).success === false`; `{ event_name: 'Lead', event_id: 'x' }` → `true`; `event_id` com 101 caracteres → `false`.
- [ ] **Step 2:** `npm test -- lib/validation` → FAIL.
- [ ] **Step 3:** Criar o schema; a rota troca o `request.json()` por `parseJson(request, TrackingEventSchema, 10_000)` e devolve o `status`/`error` dele.
- [ ] **Step 4:** `npm test -- lib/validation` → PASS. Commit `fix: validate tracking events against an allowlist`.

### Task 11: Link de recuperação de senha (S12)

**Files:**
- Modify: `app/auth/callback/route.ts:19-36`
- Test: `app/auth/callback/__tests__/route.test.ts`

- [ ] **Step 1: Teste que falha:** com `NEXT_PUBLIC_APP_URL='https://example.test'` e a requisição em `http://0.0.0.0:3000/auth/callback` (sem `code`), `response.headers.get('location')` é `https://example.test/login?error=recovery_expired`. Com `next=https://evil.test/x` e troca de código bem-sucedida (mock), o destino continua em `https://example.test`.
- [ ] **Step 2:** `npm test -- app/auth` → FAIL.
- [ ] **Step 3:** `origin` passa a ser `process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin`; `next` só é aceito se começar com `/` e não com `//`, senão `/admin`.
- [ ] **Step 4:** `npm test -- app/auth` → PASS. Commit `fix(auth): recovery callback redirects to the public origin`.

---

## Fecho do plano

- [ ] `npm test` — as suítes novas deste plano passam (as 4 antigas seguem vermelhas até os planos 02/03).
- [ ] `npm run type-check` e `npm run build` passam.
- [ ] Rodar de novo as consultas 1–3 da tarefa 2 e anexar ao fim de `supabase/audit/2026-12-07.md` como "depois".
