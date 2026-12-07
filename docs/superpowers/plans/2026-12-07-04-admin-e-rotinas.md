# Plano 04 — Admin e rotinas automáticas

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O painel mostra datas, períodos e números verdadeiros; recorrências, lembretes e contratos fazem o que a tela promete; nenhuma gravação falha em silêncio.

**Architecture:** Regras de data, período, recorrência e lembrete saem das páginas e das rotas de cron para funções puras em `lib/`, testadas, e as telas passam a chamá-las. "Hoje" é sempre o dia em `America/New_York`, não o do servidor (UTC) nem o do navegador do admin. Toda chamada ao Supabase lê `error`.

**Tech Stack:** Next.js 15, date-fns 4, Supabase, Twilio, Jest.

**Spec:** [2026-12-07-00-roteiro-correcoes.md](2026-12-07-00-roteiro-correcoes.md) — achados W1–W7, A1–A17.

## Global Constraints

- Valem as "Regras que valem para todos os planos" do roteiro. Branch `fix/04-admin`. Depende do plano 01 e do plano 02, tarefa 1.
- Fuso da empresa: `America/New_York`. Coluna `DATE` (`data`, `data_inicio`, `data_fim`, `data_pagamento`, `data_vencimento`) nunca passa por `new Date(str)`; usa `parseISO`.
- Texto que o **cliente** recebe (SMS, página de assinatura): inglês. Aviso aos **admins**: português, como está.
- Toda gravação lê `{ error }`; com erro, a tela mostra `toast.error` e não fecha nem diz "salvo".
- Sem biblioteca nova (nada de `date-fns-tz`: `Intl.DateTimeFormat` com `timeZone` basta).
- Migrações deste plano: `40` a `43`. Nenhuma é aplicada em produção sem o OK do Driano na hora.

## Review Focus

1. Admin com o computador em outro fuso (Brasil) às 23h → "hoje", "este mês" e o lançamento financeiro caem no dia da empresa (testes nas tarefas 1 e 2).
2. Recorrência antiga, só com `dia_preferido` e sem `dias_semana`, ou com `data_fim` já vencida → continua gerando / para de gerar (teste na tarefa 4).
3. Cron de lembrete rodando a cada 15 minutos sobre a mesma visita → um SMS só; visita cancelada ou de outro dia → nenhum (teste na tarefa 5).
4. Cliente abre o link do contrato já assinado, ou envia a assinatura duas vezes → vê "already signed"; a primeira assinatura não é sobrescrita (teste na tarefa 6).
5. Falha de rede ao abrir Configurações e o admin clica em Salvar → nada é regravado com valores de fábrica (teste na tarefa 14).

---

### Task 1: Datas sem um dia a menos (A1)

**Files:**
- Modify: `lib/utils.ts:17-19`
- Modify: `components/financeiro/transaction-form.tsx:51,78` e demais pontos achados pelo grep do step 4
- Test: `lib/__tests__/utils.test.ts`

**Interfaces:**
- Produces em `lib/utils.ts`:
  - `todayNY(now: Date = new Date()): string` → `YYYY-MM-DD` em `America/New_York`.
  - `formatDate(date: string | Date, formatStr = 'dd/MM/yyyy'): string` — string só-data é lida com `parseISO` (meia-noite local); aceita os apelidos `'short'` → `'MMM d'` e `'long'` → `'MMMM d, yyyy'`; valor vazio/inválido devolve `''` em vez de lançar.

- [ ] **Step 1: Teste que falha** (rodar com `TZ=America/New_York` e de novo com `TZ=UTC`; ambos passam):

```ts
expect(formatDate('2026-12-07')).toBe('07/12/2026')
expect(formatDate('2026-12-07', 'short')).toMatch(/7/)          // não lança
expect(formatDate('')).toBe(''); expect(formatDate('not-a-date')).toBe('')
expect(todayNY(new Date('2026-12-08T03:30:00Z'))).toBe('2026-12-07')   // 22:30 em NY do dia 7
expect(todayNY(new Date('2026-12-08T05:30:00Z'))).toBe('2026-12-08')
```
- [ ] **Step 2:** `npm test -- lib/__tests__/utils` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Trocar leituras erradas de data: `grep -rnE "new Date\(\s*[\w.?]*\.(data|data_inicio|data_fim|data_pagamento|data_vencimento)\s*\)" app components hooks lib` → `parseISO(...)`. Trocar "hoje" calculado com `toISOString().split('T')[0]` em `app/(admin)`, `components/` e `hooks/` por `todayNY()`.
- [ ] **Step 5:** `npm test -- lib/__tests__/utils` → PASS; abrir `/admin/analytics/receita` com transações (a página abre). Commit `fix: date-only values no longer shift a day, revenue page no longer crashes`.

### Task 2: Um cálculo de período só (A2)

**Files:**
- Create: `lib/date-range.ts`
- Modify: `app/(admin)/admin/financeiro/page.tsx:8-27`, `financeiro/despesas/page.tsx:52-75`, `financeiro/receitas/page.tsx:47-70`, `financeiro/relatorios/page.tsx:73-110`, `analytics/page.tsx:50-57,83-94`, `analytics/conversao/page.tsx:52-60`, `analytics/satisfacao/page.tsx:47-55`, `analytics/tendencias/page.tsx:50-54`, `analytics/receita/page.tsx:66-84`, `analytics/carol/page.tsx:63-64`
- Test: `lib/__tests__/date-range.test.ts`

**Interfaces:**
- Produces: `type Period = 'today' | 'week' | 'month' | 'last_month' | 'quarter' | 'year' | 'last_30' | 'last_90'` e `getDateRange(period: Period, today: string = todayNY()): { start: string; end: string }` — as duas pontas inclusivas, `YYYY-MM-DD`. Semana começa no domingo.

- [ ] **Step 1: Teste que falha:**

```ts
expect(getDateRange('month', '2026-11-15')).toEqual({ start: '2026-11-01', end: '2026-11-30' })   // não 31
expect(getDateRange('month', '2028-02-10')).toEqual({ start: '2028-02-01', end: '2028-02-29' })
expect(getDateRange('last_month', '2026-01-10')).toEqual({ start: '2025-12-01', end: '2025-12-31' })
expect(getDateRange('last_30', '2026-12-07')).toEqual({ start: '2026-11-08', end: '2026-12-07' })
expect(getDateRange('today', '2026-12-07')).toEqual({ start: '2026-12-07', end: '2026-12-07' })
expect(getDateRange('quarter', '2026-12-07')).toEqual({ start: '2026-10-01', end: '2026-12-31' })
```
- [ ] **Step 2:** `npm test -- lib/__tests__/date-range` → FAIL.
- [ ] **Step 3:** Implementar; apagar as nove cópias e usar `getDateRange`; toda consulta por período passa a ter `.gte(col, start).lte(col, end)` (as duas pontas).
- [ ] **Step 4:** Teste → PASS; `npm run type-check`. Commit `refactor: single date-range helper, fix open-ended and 31-day ranges`.

### Task 3: Recorrência gravada certa pelas telas (W1)

**Files:**
- Modify: `components/clientes/client-modal.tsx:305-329`, `components/clientes/edit-client-modal.tsx:294-332`
- Modify: `app/(admin)/admin/contratos/novo/page.tsx:198-224`
- Create: `lib/actions/recurrences.ts`

**Interfaces:**
- Consumes: `generateRecurringAppointments` (tarefa 4), `requireAdmin` (plano 01).
- Produces: `runRecurrencesNow(): Promise<{ created: number } | { error: string }>` (`'use server'`, exige `requireAdmin()`).

- [ ] **Step 1:** Nos dois modais: a seção de recorrência ganha os campos **Horário** e **Valor** (obrigatórios quando a recorrência está ligada), usando os componentes de hora e moeda já usados no formulário de agendamento. Criar grava os valores do formulário; **editar não envia `horario` nem `valor` se o usuário não os alterou** (carrega os atuais no formulário).
- [ ] **Step 2:** `contratos/novo`: a coluna é `valor`, não `valor_acordado`; ler o `error` do insert da recorrência e do update do cliente.
- [ ] **Step 3:** Trocar os `fetch('/api/cron/recurrences')` do navegador (sempre 401) por `await runRecurrencesNow()`.
- [ ] **Step 4:** `npm run type-check`. No navegador: editar só o nome de um cliente com recorrência de US$ 150 às 13:00 e conferir em `recorrencias` que valor e horário não mudaram. Commit `fix(recurrences): forms stop overwriting time and price`.

### Task 4: Gerador de recorrências (W2)

**Files:**
- Create: `lib/services/recurrences.ts`
- Modify: `app/api/cron/recurrences/route.ts`
- Create: `supabase/migrations/40_recurrence_unique.sql`
- Test: `lib/services/__tests__/recurrences.test.ts`

**Interfaces:**
- Produces:
  - `occurrences(rec: Recorrencia, from: string, to: string): { date: string; service: string }[]` — pura. Dias: `rec.dias_semana` quando preenchido, senão `[rec.dia_preferido]`. Serviço do dia: `rec.servicos_por_dia?.[dia] ?? rec.tipo_servico`. Frequência: `weekly` toda semana; `biweekly` semanas alternadas contadas a partir de `data_inicio`; `monthly` a mesma posição no mês da `data_inicio` (ex.: 2ª terça). Nunca antes de `data_inicio`, nunca depois de `data_fim`.
  - `generateRecurringAppointments(supabase: SupabaseClient, today: string = todayNY()): Promise<{ created: number }>` — horizonte de 60 dias; **uma** consulta traz as visitas futuras com `recorrencia_id`; insere só as que faltam, numa única chamada `insert([...])`.
  - Migração 40: índice único parcial em `agendamentos (recorrencia_id, data, horario_inicio)` onde `recorrencia_id IS NOT NULL AND status <> 'cancelado'` (antes, `RAISE EXCEPTION` listando duplicatas existentes, se houver).

- [ ] **Step 1: Teste que falha:**

```ts
const base = { frequencia: 'weekly', dia_preferido: 'monday', dias_semana: null, servicos_por_dia: null, tipo_servico: 'regular', data_inicio: '2026-12-01', data_fim: null }
expect(occurrences(base, '2026-12-07', '2026-12-21').map(o => o.date)).toEqual(['2026-12-07', '2026-12-14', '2026-12-21'])
expect(occurrences({ ...base, dias_semana: ['monday', 'thursday'], servicos_por_dia: { thursday: 'deep' } }, '2026-12-07', '2026-12-13'))
  .toEqual([{ date: '2026-12-07', service: 'regular' }, { date: '2026-12-10', service: 'deep' }])
expect(occurrences({ ...base, frequencia: 'biweekly', data_inicio: '2026-12-07' }, '2026-12-07', '2027-01-04').map(o => o.date)).toEqual(['2026-12-07', '2026-12-21', '2027-01-04'])
expect(occurrences({ ...base, frequencia: 'monthly', data_inicio: '2026-12-08' }, '2026-12-08', '2027-02-28').map(o => o.date)).toEqual(['2026-12-08', '2027-01-12', '2027-02-09'])  // 2ª terça
expect(occurrences({ ...base, data_fim: '2026-12-10' }, '2026-12-07', '2026-12-21').map(o => o.date)).toEqual(['2026-12-07'])
expect(occurrences({ ...base, data_fim: '2026-11-30' }, '2026-12-07', '2026-12-21')).toEqual([])
it('creates nothing on a second run', …)   // generate duas vezes com o mesmo banco mockado → segunda devolve { created: 0 }
```
  (O formato dos dias em `dias_semana`/`dia_preferido` — nomes em inglês, português ou números — é o que já está gravado no banco; ajustar os literais do teste ao formato real visto em `supabase/schema.sql` e nos modais.)
- [ ] **Step 2:** `npm test -- lib/services/__tests__/recurrences` → FAIL.
- [ ] **Step 3:** Implementar; a rota de cron vira autenticação + `generateRecurringAppointments(createAdminClient())`.
- [ ] **Step 4 (decisão do Driano):** "mensal" ficou como **mesma posição no mês** (2ª terça). Se a empresa trabalha com "a cada 4 semanas", troca-se uma linha e o caso de teste `monthly`.
- [ ] **Step 5:** Teste → PASS; aplicar a migração com OK. Commit `fix(recurrences): honor weekdays, per-day service and end date; idempotent generation`.

### Task 5: Lembretes na hora certa, em inglês (W3, W4)

**Files:**
- Modify: `app/api/cron/reminders/route.ts:33-130`
- Modify: `lib/notifications.ts:26-55`
- Test: `lib/__tests__/reminders.test.ts`

**Interfaces:**
- Produces:
  - `reminderWindow(now: Date): { date: string; from: string; to: string }` exportada de `lib/notifications.ts` — data e horas em `America/New_York`; janela de `now + 50 min` a `now + 75 min`; `to` nunca passa de `23:59:59`.
  - Textos ao cliente (primeiro nome, hora em `2:00 PM`):
    - `appointment_created`: `Hi {first}, your cleaning with Chesque Premium Cleaning is booked for {date} at {time}.`
    - `appointment_confirmed`: `Hi {first}, your cleaning on {date} at {time} is confirmed. See you then!`
    - `appointment_cancelled`: `Hi {first}, your cleaning on {date} at {time} has been cancelled. Reply to this message if you'd like to rebook.`
    - `appointment_rescheduled`: `Hi {first}, your cleaning has been moved to {date} at {time}.`
    - `visit_reminder`: `Hi {first}, a reminder from Chesque Premium Cleaning: your cleaning is today at {time}. See you soon!`

- [ ] **Step 1: Teste que falha:**

```ts
expect(reminderWindow(new Date('2026-12-07T18:30:00Z'))).toEqual({ date: '2026-12-07', from: '14:20:00', to: '14:45:00' })   // 13:30 em NY
expect(reminderWindow(new Date('2026-12-08T04:00:00Z'))).toEqual({ date: '2026-12-07', from: '23:50:00', to: '23:59:59' })   // 23:00 em NY do dia 7
expect(TEMPLATES.visit_reminder({ name: 'John Smith', time: '14:00' })).toBe('Hi John, a reminder from Chesque Premium Cleaning: your cleaning is today at 2:00 PM. See you soon!')
```
  E três casos da rota com o Supabase mockado: visita `cancelado` não recebe; visita `tipo = 'deslocamento'` não recebe; segunda execução sobre a mesma visita não envia de novo **nem ao dono nem ao cliente**.
- [ ] **Step 2:** `npm test -- lib/__tests__/reminders` → FAIL.
- [ ] **Step 3:** Implementar: a rota usa `reminderWindow(new Date())`; filtra `status in ('agendado','confirmado')` e `tipo <> 'deslocamento'`; a checagem de duplicidade usa, para cada destinatário, o mesmo nome de template que é gravado em `notificacoes` (`owner_reminder` e `visit_reminder`).
- [ ] **Step 4:** Teste → PASS. Commit `fix(reminders): business time zone, no duplicates, English customer texts`.

### Task 6: Contratos (W5, W6)

**Files:**
- Modify: `app/(public)/contrato/[id]/assinar/page.tsx` (vira componente de servidor + filho cliente com o quadro de assinatura)
- Create: `app/(public)/contrato/[id]/assinar/actions.ts`
- Modify: `app/(admin)/admin/contratos/[id]/actions.ts`, `app/(admin)/admin/contratos/[id]/page.tsx:51-56`
- Create: `supabase/migrations/41_contract_number.sql`
- Test: `app/(public)/contrato/[id]/assinar/__tests__/actions.test.ts`

**Interfaces:**
- Produces:
  - `signContract(id: string, signature: string): Promise<{ ok: true } | { ok: false; error: 'invalid' | 'unavailable' | 'already_signed' }>` (`'use server'`, `createAdminClient()`): `id` tem de ser UUID; `signature` começa com `data:image/png;base64,` e tem até 300.000 caracteres; grava com `.eq('id', id).neq('status', 'assinado').select('id')`; zero linhas → consulta o status para distinguir `already_signed` de `unavailable`.
  - A página lê, no servidor, só as colunas que mostra. Textos em inglês (`Draw your signature above and tap "Confirm signature".`).
  - `requestContractSignature(contractId)`: exige `requireAdmin()`; devolve `{ success: false, error }` quando o Twilio não está configurado ou `sendSMS` falha; lê o `error` do update; SMS: `Hi {first}, your Chesque Premium Cleaning service agreement is ready to sign: {url}`.

- [ ] **Step 1: Teste que falha:**

```ts
expect(await signContract('not-a-uuid', PNG)).toEqual({ ok: false, error: 'invalid' })
expect(await signContract(ID, 'data:text/html;base64,AAAA')).toEqual({ ok: false, error: 'invalid' })
expect(await signContract(ID, PNG)).toEqual({ ok: true })                       // update devolve 1 linha
expect(await signContract(ID, PNG)).toEqual({ ok: false, error: 'already_signed' })  // update devolve 0 linhas; status atual 'assinado'
```
- [ ] **Step 2:** `npm test -- "app/(public)/contrato"` → FAIL.
- [ ] **Step 3:** Implementar. Comentário no topo da ação: `// shortcut: the contract UUID is the signing capability; add an expiring token if links start being forwarded`.
- [ ] **Step 4:** Página do contrato no admin: trocar o embed `recorrencias (*)` (sem FK → 404) por uma segunda consulta `recorrencias` por `cliente_id`.
- [ ] **Step 5: Migração 41:** corrigir `generate_contract_number` (o número sequencial é a **terceira** parte de `numero`, não a segunda). Verificação num bloco que se desfaz: chamar a função, inserir, repetir três vezes e exigir três números distintos e crescentes. Se `contratos.enviado_em` não existir no `schema.sql` real, criar a coluna aqui.
- [ ] **Step 6:** Testes → PASS; aplicar com OK; numa janela anônima abrir o link de um contrato de teste, assinar, reabrir (mostra "already signed"). Commit `fix(contracts): signing works for customers, honest send result, contract numbering`.

### Task 7: Funções SQL (W7)

**Files:**
- Create: `supabase/migrations/42_sql_functions.sql`

- [ ] **Step 1:** Recriar, a partir das definições do `schema.sql` real:
  - `update_cliente_status`: não altera cliente cujo status atual é `cancelado`, `lead`, `lead_incomplete`, `contatado`, `retorno_futuro` ou `descartado`.
  - `get_client_stats`: o total gasto soma só lançamentos de receita.
  - Toda função ou view com `CURRENT_DATE` (ex.: `v_agenda_hoje`, `v_proximos_agendamentos`, `v_clientes_inativos`) passa a usar `(now() AT TIME ZONE 'America/New_York')::date`.
- [ ] **Step 2:** Fechar com bloco `DO` que se desfaz (mesma técnica da migração 39): cria cliente `cancelado` + visita concluída → status continua `cancelado`; cria receita 100 e despesa 40 para um cliente → `get_client_stats` devolve 100.
- [ ] **Step 3:** Aplicar com OK. Commit `fix(db): status trigger, client stats and business-day dates`.

### Task 8: Financeiro (A3)

**Files:**
- Modify: `components/financeiro/transaction-form.tsx:51,78,136-142`
- Modify: `app/(admin)/admin/financeiro/despesas/page.tsx:208-210`
- Modify: `components/dashboard/stats-cards.tsx:68-69`

- [ ] **Step 1:** Formulário: `forma_pagamento` vazia grava `null`; limpar o cliente grava `cliente_id: null`; data inicial `todayNY()`.
- [ ] **Step 2:** Despesas: as opções do filtro de categoria vêm da lista completa de categorias, não das linhas já filtradas.
- [ ] **Step 3:** Painel e página Financeiro usam o mesmo critério de receita do mês: `tipo = 'receita'`, `status = 'pago'`, coluna `data` dentro de `getDateRange('month')`.
- [ ] **Step 4:** `npm run type-check`; no navegador, lançar receita sem forma de pagamento (salva) e conferir que o total do painel bate com o da página Financeiro. Commit `fix(finance): nullable payment method, consistent month revenue`.

### Task 9: Analytics só com número verdadeiro (A4, A5)

**Files:**
- Create: `lib/analytics.ts`
- Modify: `app/(admin)/admin/analytics/page.tsx:155,194,455-478`, `analytics/tendencias/page.tsx:67-131,292`, `analytics/carol/page.tsx:91,149-176,429`, `analytics/conversao/page.tsx:142-143`, `analytics/satisfacao/page.tsx:102,252`, `components/analytics/top-metrics.tsx:75-92`
- Test: `lib/__tests__/analytics.test.ts`

**Interfaces:**
- Produces: `conversionRate(leads: number, converted: number): number` (percentual com uma casa; `0` quando `leads === 0`) e `countLeadsAndConversions(supabase, range): Promise<{ leads: number; converted: number }>` — lead = `clientes` criados no período com `origem in ('lead_chat','chat_carol','website')` mais `contact_leads` do período; convertido = desses, quem tem ao menos uma visita não cancelada ou `contact_leads.status = 'convertido'`.

- [ ] **Step 1: Teste que falha:** `conversionRate(0, 0) === 0`; `conversionRate(8, 2) === 25`; `conversionRate(3, 1) === 33.3`.
- [ ] **Step 2:** `npm test -- lib/__tests__/analytics` → FAIL → implementar → PASS.
- [ ] **Step 3:** As três páginas usam `countLeadsAndConversions` + `conversionRate`.
- [ ] **Step 4:** Remover cada cartão, série ou percentual cujo valor é literal no código (linhas listadas em Files): `trendData`, `growth: 12.5`, `atRisk: 8`, origem de leads `45/30/15/10`, e os equivalentes em `carol`, `conversao`, `satisfacao`, `top-metrics`. Sem dado real, o cartão sai. Remover também os botões sem ação (`analytics/page.tsx:194`).
- [ ] **Step 5:** Colunas: `tendencias:92` `tipo_limpeza` → `tipo`; `:292` `data_ultimo_servico` → `ultimo_servico`; `:70-73` `valor` → `valor_final`; `satisfacao:252` usar a coluna que existe em `feedback` (conferir no `schema.sql`); `carol:91` `origem in ('chat_carol','lead_chat')`.
- [ ] **Step 6:** `npm run type-check`; abrir as seis páginas de Analytics sem erro no console. Commit `fix(analytics): remove invented numbers, one conversion definition, correct columns`.

### Task 10: Listas completas e menos consultas (A6)

**Files:**
- Create: `lib/supabase/fetch-all.ts`
- Modify: `components/analytics/overview-chart.tsx:35-59`, `components/analytics/top-metrics.tsx:32-58`, `app/(admin)/admin/analytics/carol/page.tsx:80-142`, `components/financeiro/revenue-chart.tsx:25-50`, `analytics/tendencias/page.tsx:59-64`, `analytics/receita/page.tsx:90-101`, `lib/services/chat-logger.ts:190-192`, `app/api/admin/tracking-events/route.ts:70-73`
- Test: `lib/__tests__/analytics.test.ts`

**Interfaces:**
- Produces:
  - `fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]>` — pagina de 1.000 em 1.000 até vir página incompleta; lança no primeiro `error`.
  - `sumByDay(rows: { date: string; value: number }[], range: { start: string; end: string }): { date: string; total: number }[]` em `lib/analytics.ts` — um item por dia do período, inclusive os zerados.

- [ ] **Step 1: Teste que falha:** `sumByDay([{date:'2026-12-01',value:10},{date:'2026-12-01',value:5},{date:'2026-12-03',value:1}], {start:'2026-12-01',end:'2026-12-03'})` → `[{date:'2026-12-01',total:15},{date:'2026-12-02',total:0},{date:'2026-12-03',total:1}]`; `fetchAll` com páginas de 1000, 1000 e 200 → 2.200 itens e 3 chamadas.
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Cada gráfico troca o laço "uma consulta por dia" por **uma** consulta do período + `sumByDay`. Contagens usam `select('id', { count: 'exact', head: true })`. Somas e exportações usam `fetchAll`.
- [ ] **Step 4:** No navegador, aba Rede: o painel de Analytics faz menos de 15 requisições ao Supabase (antes: 60–180). Commit `perf(admin): one query per chart, no 1000-row truncation`.

### Task 11: Um visualizador de conversas (A7, A8, D11)

**Files:**
- Modify: `app/api/admin/chat-logs/delete-all/route.ts`, `app/(admin)/admin/chat-logs/page.tsx:223`, `app/(admin)/admin/chat-logs/components/SessionDetail.tsx`
- Modify: `app/api/cron/cleanup-logs/route.ts` (30 → 90 dias)
- Delete: `app/(admin)/admin/mensagens/` (lista e `[sessionId]`)
- Modify: `components/admin/sidebar.tsx` (remove o item Mensagens)
- Test: `app/api/admin/chat-logs/delete-all/__tests__/route.test.ts`

**Interfaces:**
- Produces: `DELETE /api/admin/chat-logs/delete-all?from=YYYY-MM-DD&to=YYYY-MM-DD` — as duas datas obrigatórias; apaga só `created_at` dentro do intervalo; responde `{ deleted: number }`.

- [ ] **Step 1: Teste que falha:** sem `from`/`to` → `400` e nenhum `delete`; com as datas → `delete` chamado com `.gte('created_at', from)` e `.lte('created_at', to + 'T23:59:59.999Z')`; papel `staff` → `401`.
- [ ] **Step 2:** FAIL → implementar → PASS. A página envia o intervalo do filtro atual e o texto de confirmação mostra a contagem desse mesmo intervalo.
- [ ] **Step 3:** `SessionDetail.tsx` mostra `tool_calls` (nome e argumentos) junto das chamadas ao modelo.
- [ ] **Step 4:** Apagar as páginas de Mensagens e o item do menu; `grep -rn "admin/mensagens" app components lib` → vazio. Retenção dos logs: 90 dias.
- [ ] **Step 5:** `npm run type-check`; `npm run build`. Commit `fix(chat-logs): scoped delete, tool calls visible; remove duplicate Mensagens viewer`.

### Task 12: Clientes — arquivar em vez de apagar (A9, D7)

**Files:**
- Modify: `components/clientes/clients-table.tsx:122`, `components/cliente-ficha/client-header.tsx:117-132`
- Modify: consultas de `clientes` em listas e seletores (grep do step 2), `lib/services/carol-services.ts:285-310` (`findCustomerByPhone`), `lib/ai/lead-chat-agent.ts` (buscas por telefone)

- [ ] **Step 1:** Excluir vira `update({ deleted_at: new Date().toISOString() })`; o diálogo diz "arquivar" nos dois idiomas.
- [ ] **Step 2:** `grep -rn "from('clientes')" app components hooks lib` — toda leitura de lista, seletor ou busca por telefone ganha `.is('deleted_at', null)`. Leituras por `id` (histórico de uma visita antiga) ficam como estão.
- [ ] **Step 3:** `client-header.tsx`: links `tel:`/`sms:`/WhatsApp usam `+1${normalizePhone(telefone)}`.
- [ ] **Step 4:** No navegador: arquivar um cliente com visitas; ele some da lista, e as visitas e lançamentos dele continuam na Agenda e no Financeiro. Commit `fix(clients): archive instead of cascade delete`.

### Task 13: Agenda (A10)

**Files:**
- Modify: `components/agenda/appointment-form/use-appointment-form.ts:90,201-208,283,302-341`
- Modify: `components/cliente-ficha/tab-agendamentos.tsx:218`
- Test: `components/agenda/appointment-form/__tests__/duration.test.ts`

**Interfaces:**
- Produces: `totalDuration(baseMinutes: number, addons: { minutos_adicionais?: number | null; quantidade?: number }[]): number` exportada de um arquivo `.ts` ao lado do hook (para o Jest alcançar).

- [ ] **Step 1: Teste que falha:** `totalDuration(120, [])` → 120; `totalDuration(120, [{ minutos_adicionais: 30, quantidade: 2 }])` → 180; aplicar duas vezes sobre a mesma base continua 180 (a base nunca é o total salvo).
- [ ] **Step 2:** FAIL → implementar → PASS. No hook: ao abrir uma visita existente, a base vem do tipo de serviço (ou de `duracao_minutos` menos os adicionais salvos), e o total é sempre `totalDuration(base, addons)`.
- [ ] **Step 3:** Série recorrente: todas as visitas vão num único `insert([...])` (tudo ou nada), lendo `error`.
- [ ] **Step 4:** Fatura usa `valor_final` (com adicionais e desconto), não `valor`.
- [ ] **Step 5:** No navegador: abrir e salvar a mesma visita três vezes — a duração não muda. Commit `fix(agenda): stable duration, atomic recurring save, invoice uses final value`.

### Task 14: Configurações — ler e gravar sem estragar (A11, A12)

**Files:**
- Modify: `lib/business-config.ts:561-626`
- Modify: `app/(admin)/admin/configuracoes/empresa/page.tsx`, `trackeamento/page.tsx`, `sistema/page.tsx`, `pagina-inicial/page.tsx`
- Test: `lib/__tests__/business-config.test.ts`

**Interfaces:**
- Produces:
  - `parseValue(value: unknown, defaultValue: unknown): unknown` — converte para número só se o padrão é número; para booleano só se o padrão é booleano; tira aspas externas só de string; o resto volta como veio.
  - `getBusinessSettingsByGrupo(grupo)` **lança** quando o Supabase devolve `error`.

- [ ] **Step 1: Teste que falha:**

```ts
expect(parseValue('+18037921351', '')).toBe('+18037921351')
expect(parseValue('5.0', '4.9')).toBe('5.0')
expect(parseValue('30', 15)).toBe(30); expect(parseValue('true', false)).toBe(true)
expect(parseValue('"quoted"', '')).toBe('quoted')
expect(mapDbToSettings([{ chave: 'empresa_telefone', valor: '8037921351' }]).business_phone).toBe('8037921351')
await expect(getBusinessSettingsByGrupo('empresa')).rejects.toBeDefined()   // Supabase mockado com error
```
- [ ] **Step 2:** FAIL → implementar → PASS.
- [ ] **Step 3:** Nas quatro páginas: falha na leitura → `toast.error`, o formulário não é preenchido com valores de fábrica e o botão Salvar fica desabilitado até uma leitura dar certo.
- [ ] **Step 4:** Commit `fix(settings): failed load can no longer overwrite settings, values keep their type`.

### Task 15: Configurações — telas (A13, A14, A15)

**Files:**
- Modify: `lib/admin-i18n/translations.ts:1649,2275-2318`
- Modify: `app/(admin)/admin/configuracoes/sistema/page.tsx`, `pagina-inicial/page.tsx`, `areas/page.tsx:138-139`, `trackeamento/page.tsx:156-170`, e `app/(admin)/admin/conta/page.tsx`
- Create: `supabase/migrations/43_drop_orphan_buffer_key.sql`

- [ ] **Step 1:** `translations.ts`: copiar o bloco `services.modals.pricing` para `en-US` (traduzido) e declarar `'en-US'` com o tipo de `'pt-BR'` (`satisfies` do tipo derivado), para chave faltante virar erro de compilação. `npm run type-check` lista o que mais falta; completar.
- [ ] **Step 2:** Remover da tela os campos que nada lê: Sistema — `booking_min_notice_hours`, `booking_max_advance_days`, `booking_default_duration`, `operating_days`, os seis `notification_*`; Página inicial — `ai_avatar`, `chat_position`, `hero_image`, `testimonials_subtitle`, `services_cta_text`; Conta — `theme`, notificações por e-mail e push. **Ficam** `chat_enabled`, `seo_*` e `ai_greeting`, que o plano 05 (tarefas 4 e 6) liga. `hero_cta_secondary`: se a landing renderiza o segundo botão, acrescentar a chave a `DEFAULT_SETTINGS`/`KEY_MAP`/`CONFIG_METADATA`; se não, remover o campo.
- [ ] **Step 3:** Áreas: nova área nasce com cidade vazia e estado `NC`.
- [ ] **Step 4:** Trackeamento: depois de salvar, `await revalidateLandingPage()` (como a página Empresa já faz).
- [ ] **Step 5: Migração 43:** `DELETE FROM public.configuracoes WHERE chave = 'booking_buffer_minutes';` com `ASSERT` de que `buffer_deslocamento` existe.
- [ ] **Step 6:** No navegador, com o idioma em inglês, abrir Pricing (não quebra). Commit `fix(settings): complete English strings, remove inert fields, sane defaults`.

### Task 16: Equipe e Antes/Depois (A16, A17)

**Files:**
- Modify: `app/(admin)/admin/equipe/page.tsx:190-196,388-406`
- Modify: `components/before-after/before-after-modal.tsx:99-107`
- Modify: `app/(admin)/admin/configuracoes/empresa/page.tsx:70-98`, `pagina-inicial/page.tsx:92-120`

- [ ] **Step 1:** Equipe: ao salvar, comparar membros antigos e novos — `delete` só dos removidos, `insert` só dos adicionados, lendo os dois `error`; `fetchEquipesData` mostra `toast.error` em falha.
- [ ] **Step 2:** Antes/Depois: o arquivo sobe com nome único (`${id}/${campo}-${Date.now()}.${ext}`); a URL nova só é gravada no Salvar; depois de salvar, o arquivo antigo é removido do bucket; cancelar remove o que foi enviado nesta edição.
- [ ] **Step 3:** Logo e imagens de Empresa/Página inicial: mesma regra — nome único, apagar o anterior depois de salvar.
- [ ] **Step 4:** No navegador: editar um antes/depois, escolher outra foto e cancelar — o site continua com a foto antiga. Commit `fix(admin): safe team member save, uploads no longer overwrite live images`.

---

## Fecho do plano

- [ ] `npm test`, `npm run type-check`, `npm run build` passam.
- [ ] Passeio manual pelo admin, nos dois idiomas: Painel, Agenda (criar, editar, série), Clientes (criar, editar, arquivar), Leads, Contratos (criar, enviar, assinar), Financeiro (receita, despesa, relatórios), Analytics (seis páginas), Chat Logs, Configurações (todas as abas), Equipe, Antes/Depois — sem erro no console.
- [ ] Depois do deploy: conferir no dia seguinte que o lembrete chegou cerca de 1 hora antes de uma visita de teste, em inglês, uma vez só.
