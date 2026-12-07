# Plano 02 — Chat de leads e fluxo de leads

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Todo visitante que informa nome, telefone, ZIP e endereço vira um lead correto no banco, uma única vez, com aviso aos admins — e o admin consegue trabalhar esse lead sem erro silencioso.

**Architecture:** O estado da conversa continua no navegador e viaja a cada mensagem; o servidor passa a aceitar o contexto inteiro e a não confiar nele (revalida ZIP e telefone ao salvar). A extração de nome/telefone/ZIP é feita por código, conservadora; o modelo complementa pela ferramenta `save_lead`. Telefone tem um formato só no banco.

**Tech Stack:** Next.js 15, zod 4, OpenRouter (SDK `openai`), Supabase, Jest.

**Spec:** [2026-12-07-00-roteiro-correcoes.md](2026-12-07-00-roteiro-correcoes.md) — achados L1–L15, S13, X6.

## Global Constraints

- Valem as "Regras que valem para todos os planos" do roteiro. Branch `fix/02-leads`. Depende do plano 01, tarefas 1 e 2.
- Telefone no banco: exatamente 10 dígitos, sem máscara (`7045551234`). Entrada com 11 dígitos começando em `1` perde o `1`. Qualquer outra coisa é inválida.
- Textos que o visitante lê: inglês. As frases existentes do chat não mudam, salvo onde a tarefa diz.
- Logs nunca levam nome, telefone, endereço, e-mail nem trecho de mensagem do visitante.
- Migrações deste plano: `37` e `38`. Nenhuma é aplicada em produção sem o OK do Driano na hora.

## Review Focus

1. Navegador manda contexto forjado (`zipConfirmed: true` com ZIP fora da área, `leadSaved: true`) → o servidor revalida cobertura ao salvar (teste na tarefa 5).
2. Telefone no meio de uma frase, com `+1`, ou com 11 dígitos ("call me at +1 (704) 555-1234 after 5") → vira `7045551234` (testes nas tarefas 1 e 3).
3. Nomes reais continuam aceitos: uma palavra ("Maria"), acento ("José Álvarez"), hífen e apóstrofo ("Mary-Ann O'Neil") (teste na tarefa 3).
4. Dois clientes já existentes com o mesmo telefone depois de normalizar → a migração não funde nem apaga; lista os pares e para (tarefa 1).
5. Conversa longa: mais de 40 mensagens estoura o limite do servidor e o chat morre com erro 400 → o navegador envia só as últimas 40 (tarefa 9).

---

### Task 1: Telefone num formato só (L1, X6)

**Files:**
- Modify: `lib/formatters.ts` (recebe `normalizePhone`)
- Modify: `lib/ai/state-machine/validators.ts:29-49` (apaga as cópias, reexporta)
- Modify: `components/clientes/client-modal.tsx:277`, `components/clientes/edit-client-modal.tsx:267`, `components/clientes/clients-table.tsx:139-150`
- Create: `supabase/migrations/37_normalize_phones.sql`
- Test: `lib/__tests__/formatters.test.ts`

**Interfaces:**
- Produces: `normalizePhone(input: string): string | null` em `lib/formatters.ts` (10 dígitos ou `null`). `validators.ts` passa a ter `export { normalizePhone, formatPhoneUS as formatPhone } from '@/lib/formatters'`, de modo que os handlers da Carol não mudam de import.

- [ ] **Step 1: Teste que falha:**

```ts
expect(normalizePhone('(704) 555-1234')).toBe('7045551234')
expect(normalizePhone('+1 704.555.1234')).toBe('7045551234')
expect(normalizePhone('17045551234')).toBe('7045551234')
expect(normalizePhone('704555123')).toBeNull()      // 9 dígitos
expect(normalizePhone('27045551234')).toBeNull()    // 11 sem começar em 1
expect(normalizePhone('')).toBeNull()
expect(formatPhoneUS('7045551234')).toBe('(704) 555-1234')
```
- [ ] **Step 2:** `npm test -- lib/__tests__/formatters` → FAIL.
- [ ] **Step 3:** Mover `normalizePhone` para `lib/formatters.ts`; em `validators.ts` apagar `normalizePhone` e `formatPhone` e reexportar como acima. Nos dois modais de cliente, gravar `telefone: normalizePhone(formData.telefone)` e bloquear o envio com a mensagem de validação já existente do campo quando vier `null`. Em `clients-table.tsx`, os links de SMS/WhatsApp usam `+1${telefone}`.
- [ ] **Step 4:** Telas que mostram `telefone` cru passam por `formatPhoneUS`: `grep -rnE "\.telefone\b" app components --include=*.tsx | grep -v formatPhoneUS` e envolver cada ponto de exibição (não os de gravação).
- [ ] **Step 5: Migração 37.** Primeiro bloco: se existir par de `clientes` ativos (`deleted_at IS NULL`) com o mesmo telefone normalizado, `RAISE EXCEPTION` listando os `id`s — o Driano decide qual fica, a migração não funde. Segundo bloco:

```sql
UPDATE public.clientes
   SET telefone = right(regexp_replace(telefone, '\D', '', 'g'), 10)
 WHERE telefone IS NOT NULL
   AND length(regexp_replace(telefone, '\D', '', 'g')) IN (10, 11)
   AND telefone !~ '^\d{10}$';
UPDATE public.contact_leads SET telefone = right(regexp_replace(telefone, '\D', '', 'g'), 10)
 WHERE length(regexp_replace(telefone, '\D', '', 'g')) IN (10, 11) AND telefone !~ '^\d{10}$';
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.clientes
   WHERE telefone IS NOT NULL AND telefone <> '' AND telefone !~ '^\d{10}$';
  RAISE NOTICE 'clientes com telefone fora do padrao (revisar a mao): %', n;
END $$;
```
- [ ] **Step 6:** `npm test -- lib/__tests__/formatters lib/ai/state-machine/__tests__/validators` → PASS; aplicar a migração com OK; `npm run type-check`.
- [ ] **Step 7:** Commit `fix: store phones as 10 digits everywhere`.

### Task 2: O contexto inteiro atravessa o servidor (L2)

**Files:**
- Modify: `lib/validation/schemas.ts`, `app/api/lead-chat/route.ts:26-34`
- Test: `lib/validation/__tests__/schemas.test.ts`

**Interfaces:**
- Consumes: `LeadContext`, `defaultLeadContext()` de `types/lead-chat.ts`.
- Produces: `LeadContextSchema` em `lib/validation/schemas.ts`, anotado `satisfies z.ZodType<Partial<LeadContext>>` para o compilador acusar campo novo esquecido. Campos: `name`, `phone`, `zip`, `address`, `leadId` (string ≤ 200, nullable, optional); `zipConfirmed`, `leadSaved`, `askedClosingQuestion`, `shouldCloseChat` (boolean optional); `zipRejectedCount`, `offTopicCount`, `postSaveInteractionCount` (inteiro 0–100 optional); `attempts` (`{ name, phone, zip, address }`, inteiros 0–100, optional).

- [ ] **Step 1: Teste que falha:**

```ts
const full: LeadContext = { ...defaultLeadContext(), name: 'Ana', zip: '29708', zipConfirmed: true,
  address: '1 Main St', attempts: { name: 1, phone: 2, zip: 0, address: 0 }, zipRejectedCount: 1,
  offTopicCount: 2, askedClosingQuestion: true, postSaveInteractionCount: 3 }
expect(LeadContextSchema.parse(full)).toEqual(full)                      // nada é descartado
expect(LeadContextSchema.safeParse({ attempts: { name: 999 } }).success).toBe(false)
```
- [ ] **Step 2:** `npm test -- lib/validation` → FAIL.
- [ ] **Step 3:** Criar o schema e usá-lo em `LeadChatRequestSchema.context`.
- [ ] **Step 4:** `npm test -- lib/validation` → PASS. Commit `fix(lead-chat): server keeps the whole conversation context`.

### Task 3: Extração por código, correta (L3, L4, L5)

**Files:**
- Modify: `lib/ai/lead-chat-agent.ts:227-299` (`extractPartialContext`), `:383-415` (`reconcileToolArgs`)
- Test: `lib/ai/__tests__/lead-chat-extraction.test.ts` (reescrever os casos desatualizados)

**Interfaces:**
- Consumes: `normalizePhone` (tarefa 1), `extractPhoneFromText` de `validators.ts`, `nextFieldKey(ctx)`.
- Produces: mesma assinatura `extractPartialContext(history, currentMessage, existing): Promise<{ updates: Partial<LeadContext>; zipRejected: boolean }>`, com estas regras:
  - **Telefone:** `normalizePhone(extractPhoneFromText(texto) ?? texto)`, mensagens da mais nova para a mais antiga. Se a mensagem **atual** traz um telefone válido diferente de `existing.phone` e o lead ainda não foi salvo, substitui (correção).
  - **ZIP:** só a mensagem mais recente que seja 5 dígitos isolados é avaliada; coberta → `zip` + `zipConfirmed`; não coberta → `zipRejected`. Mensagens mais antigas não são reavaliadas depois dela.
  - **Nome:** (a) padrão explícito em qualquer mensagem: `my name is X`, `i'm X`, `i am X`, `this is X`, `it's X` → `X` (até 4 palavras). (b) frase solta de 1 a 3 palavras só é nome quando é a mensagem **atual**, `nextFieldKey(existing) === 'name'`, não termina em `?` e nenhuma palavra está na lista de não-nomes: `need, want, do, does, can, could, how, what, when, where, why, is, are, you, your, clean, cleaning, deep, house, home, price, cost, much, quote, good, morning, afternoon, evening, areas, serve, service, windows, help, book, schedule, please, thanks, thank, yes, no, ok, okay, hi, hello, hey, sure, yep, nope, bye`.
  - `reconcileToolArgs`: telefone do contexto só prevalece sobre o do modelo se for válido; senão vale `normalizePhone(args.phone)`.

- [ ] **Step 1: Testes que falham** (mock de `isZipCovered` pela dependência de banco já mockada no arquivo):

```ts
// ZIP corrigido
const r1 = await extract([{ role: 'user', content: '10001' }], '29708', base)     // 10001 fora, 29708 dentro
expect(r1.updates).toMatchObject({ zip: '29708', zipConfirmed: true }); expect(r1.zipRejected).toBe(false)
// frases não são nome
for (const s of ['Need a deep cleaning', 'Do you clean windows', 'How much does it cost', 'Good morning', 'What areas do you serve'])
  expect((await extract([], s, base)).updates.name).toBeUndefined()
// nomes reais
expect((await extract([], 'Maria', base)).updates.name).toBe('Maria')
expect((await extract([], 'José Álvarez', base)).updates.name).toBe('José Álvarez')
expect((await extract([], "Mary-Ann O'Neil", base)).updates.name).toBe("Mary-Ann O'Neil")
expect((await extract([], 'my name is John Smith', base)).updates.name).toBe('John Smith')
// frase solta só vale quando o nome é o campo pedido
expect((await extract([], 'Charlotte', { ...base, name: 'Ana' })).updates.name).toBeUndefined()
// telefone
expect((await extract([], 'call me at +1 (704) 555-1234 after 5', named)).updates.phone).toBe('7045551234')
expect((await extract([], '704555123', named)).updates.phone).toBeUndefined()            // 9 dígitos
expect((await extract([], 'sorry, it is 704-555-9999', { ...named, phone: '7045551234' })).updates.phone).toBe('7045559999')
```
- [ ] **Step 2:** `npm test -- lib/ai/__tests__/lead-chat-extraction` → FAIL.
- [ ] **Step 3:** Implementar as regras acima.
- [ ] **Step 4:** `npm test -- lib/ai/__tests__/lead-chat-extraction` → PASS.
- [ ] **Step 5:** Commit `fix(lead-chat): accept corrected ZIP and phone, stop taking phrases as names`.

### Task 4: Depois de salvo — encerrar só quando o visitante encerra (L6)

**Files:**
- Modify: `lib/ai/lead-chat-agent.ts:677-745`
- Test: `lib/ai/__tests__/lead-chat-counters.test.ts`

**Interfaces:**
- Produces: `isClosingSignal(text: string): boolean` (exportada como `isClosingSignalForTest`, no padrão do arquivo). Regra: verdadeiro se a mensagem, sem pontuação final e em minúsculas, **é igual** a um sinal, **começa** com sinal seguido de espaço/vírgula/ponto, ou contém `bye`/`goodbye` como palavra inteira. Nada de `endsWith`.

- [ ] **Step 1: Teste que falha:**

```ts
for (const s of ['no', 'No.', 'nope', 'no, thanks', "that's all", 'all set', 'ok bye', 'Goodbye!']) expect(isClosingSignal(s)).toBe(true)
for (const s of ['Reno', 'I live in Reno', 'Do you clean casinos', 'I have a piano', 'nothing like a clean home, right?', 'Is Monday done by noon'])
  expect(isClosingSignal(s)).toBe(false)
```
  E três casos de fluxo, com o contexto devolvido reenviado a cada turno (é o que a tarefa 2 passou a permitir): 1ª mensagem pós-salvo que não encerra → resposta é a pergunta de fechamento e `askedClosingQuestion: true`; 2ª → resposta vem do modelo (mock) e **não** repete a pergunta; `'no'` → `shouldCloseChat: true`.
- [ ] **Step 2:** `npm test -- lib/ai/__tests__/lead-chat-counters` → FAIL. Os casos antigos do arquivo que esperam `'You bet, John! 😊'` descrevem um fluxo que não existe mais: reescrevê-los para as frases atuais do código (`Perfect, {name}! One more thing — …`).
- [ ] **Step 3:** Implementar `isClosingSignal` e usá-la.
- [ ] **Step 4:** `npm test -- lib/ai/__tests__/lead-chat-counters` → PASS. Commit `fix(lead-chat): close only on a real closing signal`.

### Task 5: Salvar o lead sem confiar no navegador (L7, L8)

**Files:**
- Modify: `lib/ai/lead-chat-agent.ts:467-650` (`saveLead`, `saveIncompleteLead`)
- Create (se a auditoria do plano 01 mostrar valor recusado): `supabase/migrations/38_lead_status_values.sql`
- Test: `lib/ai/__tests__/lead-chat-save.test.ts`

**Interfaces:**
- Consumes: `normalizePhone`; `isZipCovered(zip)`; `notifyAdmins`; linha "CHECKs" de `supabase/audit/2026-12-07.md`.
- Produces: `saveLeadForTest`, `saveIncompleteLeadForTest`. `saveLead` devolve `null` (não grava) quando o telefone não normaliza ou o ZIP não é coberto, mesmo com `zipConfirmed: true`.

- [ ] **Step 1: Testes que falham** (mock de `createAdminClient`, `notifyAdmins`, `isZipCovered` via RPC mockada):

```ts
it('refuses a forged zipConfirmed when the ZIP is not covered', …)         // insert não chamado, retorno null
it('stores the phone as 10 digits', …)                                      // insert com telefone '7045551234' para '+1 (704) 555-1234'
it('notifies admins when an existing lead comes back', …)                   // notifyAdmins('newLead', objectContaining({ source: 'Chat (returning lead)' })), isNew === false
it('does not notify again for an existing active client', …)                // status 'ativo' → sem notifyAdmins, isNew === false
it('saves an incomplete lead after 5 failed attempts on one field', …)     // attempts.phone = 5 → insert status 'lead_incomplete'
```
- [ ] **Step 2:** `npm test -- lib/ai/__tests__/lead-chat-save` → FAIL.
- [ ] **Step 3:** Implementar: `normalizePhone` no lugar do `replace(/\D/g,'')` + checagem de tamanho (nos dois salvamentos e nas buscas `.eq('telefone', …)`); `await isZipCovered(context.zip)` antes de gravar; ramo "já existe" avisa os admins quando o status é `lead`, `contatado`, `retorno_futuro` ou `descartado`.
- [ ] **Step 4: Migração 38**, só se a auditoria listar valor recusado. O CHECK novo de `clientes.status` é a união dos valores atuais do banco com `lead`, `lead_incomplete`, `contatado`, `retorno_futuro`, `descartado`, `ativo`, `pausado`, `cancelado`, `inativo`; o de `clientes.origem` ganha `lead_chat`. Fechar com `ASSERT` de que nenhuma linha existente viola o CHECK novo.
- [ ] **Step 5:** `npm test -- lib/ai/__tests__/lead-chat-save` → PASS. Commit `fix(lead-chat): revalidate on save, notify on returning leads`.

### Task 6: Hub de leads no admin (L9, L10)

**Files:**
- Modify: `components/leads/lead-detail-modal.tsx:88-150`
- Modify: `components/leads/convert-to-client-modal.tsx:80-130`
- Modify: `components/dashboard/recent-leads-widget.tsx:22-40` e `app/(admin)/admin/leads/page.tsx`
- Modify: `components/leads/index.ts`

**Interfaces:**
- Produces: `fetchLeads(supabase, opts?: { limit?: number; onlyNew?: boolean })` em `components/leads/index.ts` — a consulta e o mapeamento que hoje estão dentro da página de leads (formulário + chat, sem `deleted_at`), usados pela página e pelo widget.

- [ ] **Step 1:** `lead-detail-modal.tsx`: toda chamada `update` lê `{ error }`; com erro, `toast.error` e o modal não fecha. O toast de sucesso deixa de usar a chave de "converter".
- [ ] **Step 2:** `convert-to-client-modal.tsx`: para lead do formulário, antes do `insert` em `clientes`, buscar por `telefone = normalizePhone(...)` com `deleted_at IS NULL`; se existir, atualizar essa linha para `ativo` em vez de inserir. Ler todos os `error`.
- [ ] **Step 3:** Extrair `fetchLeads` da página de leads e usá-la no widget com `{ limit: 5, onlyNew: true }`.
- [ ] **Step 4:** `npm run type-check`. No navegador: mudar um lead de chat para "contatado" (persiste após recarregar); converter um lead de formulário cujo telefone já é cliente (não duplica); o widget do painel mostra um lead vindo do chat.
- [ ] **Step 5:** Commit `fix(leads): status changes persist, conversion does not duplicate clients`.

### Task 7: Logs sem dados pessoais (S13)

**Files:**
- Modify: `lib/logger.ts`
- Modify: `lib/ai/lead-chat-agent.ts` (linhas `239-246`, `255`, `703-706` e demais `logger.*` com texto do visitante)
- Modify: `hooks/use-lead-chat.ts:93-107` e os demais `console.log` em `hooks/` e `components/chat/`
- Test: `lib/__tests__/logger.test.ts`

**Interfaces:**
- Produces: o `Logger` passa o `context` por `redact()` antes de imprimir: valores de chaves que casam `/phone|telefone|email|address|endereco|nome|^name$|message|content/i` viram `'[redacted]'`, em qualquer nível de aninhamento.

- [ ] **Step 1: Teste que falha:** com `console.log` espionado, `logger.info('x', { phone: '7045551234', nested: { nome: 'Ana' }, leadId: 'abc', zip: '29708' })` imprime `[redacted]` para `phone` e `nome`, e mantém `leadId` e `zip`.
- [ ] **Step 2:** `npm test -- lib/__tests__/logger` → FAIL.
- [ ] **Step 3:** Implementar `redact`. Remover dos logs do agente os trechos de mensagem (`source: text.substring(…)`, `currentMessage`, `signal`). Apagar todos os `console.log` de `hooks/use-lead-chat.ts`, `hooks/use-carol-chat.ts` e `components/chat/*`.
- [ ] **Step 4:** `npm test -- lib/__tests__/logger` → PASS; `grep -rn "console.log" hooks components/chat` → vazio. Commit `fix(privacy): redact personal data from logs`.

### Task 8: Formulário de contato (L11, L12)

**Files:**
- Modify: `lib/validation/schemas.ts:17-25` (`ContactRequestSchema`)
- Modify: `components/landing/contact-form.tsx`
- Test: `lib/validation/__tests__/schemas.test.ts`

**Interfaces:**
- Consumes: resposta `{ success, id, conversion }` de `POST /api/contact` (plano 01, tarefa 7); `trackEvent(name, data, { eventId })` do provider de tracking.
- Produces: `ContactRequestSchema.telefone` transforma para 10 dígitos com `normalizePhone` e falha com `'Please enter a valid 10-digit phone number'`.

- [ ] **Step 1: Teste que falha:** `parse({ nome: 'Ana', telefone: '(803) 792-1351' }).telefone === '8037921351'`; `'(803) 792-13'` → erro com a mensagem acima.
- [ ] **Step 2:** `npm test -- lib/validation` → FAIL.
- [ ] **Step 3:** Ajustar o schema. No formulário: validar com `isValidPhoneUS` antes de enviar (mensagem no campo), mostrar o `error` devolvido pelo servidor, e no sucesso chamar `trackEvent('Lead', { content_name: 'Contact Form' }, { eventId: data.conversion.eventId })` para o pixel e o servidor contarem um evento só.
- [ ] **Step 4:** `npm test -- lib/validation` → PASS. No navegador: enviar com 8 dígitos (erro em inglês no campo), enviar válido (agradecimento; uma linha em `contact_leads`; um evento `Lead` em `tracking_events`). Commit `fix(contact): validate phone, dedupe Lead event with the pixel`.

### Task 9: Widget do chat (L13, L14)

**Files:**
- Modify: `components/chat/chat-window.tsx:21-27`, `components/chat/chat-input.tsx:39-43`, `components/chat/chat-widget.tsx:24-40`
- Modify: `hooks/use-lead-chat.ts:30-57,85-90,165-185`, `hooks/use-carol-chat.ts:30-50`

**Interfaces:**
- Produces: chave `sessionStorage` `chat_session_<mode>` com o `sessionId`; ao montar, o hook lê o id e, no modo lead, reidrata mensagens e contexto das chaves `LEAD_HISTORY_KEY(id)` / `LEAD_CONTEXT_KEY(id)` que já são gravadas hoje.

- [ ] **Step 1:** `chat-window.tsx` mostra `chat.error` numa linha `role="alert"` acima do campo, com o texto em inglês que o hook já define.
- [ ] **Step 2:** `chat-input.tsx`: o `textarea` não fica `disabled` durante o envio (o botão e o handler continuam bloqueando envio duplo); `text-sm` → `text-base`.
- [ ] **Step 3:** Hooks: persistir e reler o `sessionId`; reidratar; enviar `history.slice(-40)`; o temporizador de 3 s que fecha o chat começa **depois** de a despedida aparecer.
- [ ] **Step 4:** `chat-widget.tsx`: o hook do modo inativo não é montado — dois componentes internos (`LeadChat`, `CarolChat`), cada um chamando o seu hook, e o widget renderiza um deles conforme `mode`.
- [ ] **Step 5:** No navegador (`npm run dev`, largura 375): conversar três mensagens, recarregar (a conversa continua, sem nova saudação); derrubar a rede e enviar (aparece o erro); completar um lead e dizer "no" (a despedida fica visível 3 s). `npm run type-check`.
- [ ] **Step 6:** Commit `fix(chat): show errors, keep the session across reloads, mobile input`.

### Task 10: Conversa completa de ponta a ponta

**Files:**
- Modify: `lib/ai/__tests__/lead-chat-flow.smoke.test.ts`

- [ ] **Step 1:** Reescrever o smoke como uma conversa só, com o modelo mockado e o contexto devolvido reenviado a cada turno: `"Hi"` → `"Need a deep cleaning"` (nome continua vazio) → `"Maria Silva"` → `"704555123"` (recusado) → `"(704) 555-1234"` → `"10001"` (recusado) → `"29708"` → `"12 Oak St, Fort Mill"`. Asserções: um único `insert` em `clientes` com `{ nome: 'Maria Silva', telefone: '7045551234', status: 'lead', origem: 'lead_chat' }`; `notifyAdmins` chamado uma vez; contexto final `leadSaved: true`.
- [ ] **Step 2:** `npm test -- lib/ai/__tests__` → PASS nas quatro suítes de lead.
- [ ] **Step 3:** Commit `test(lead-chat): end-to-end conversation`.

---

## Fecho do plano

- [ ] `npm test -- lib/ai/__tests__ lib/validation lib/__tests__` verde; `npm run type-check`; `npm run build`.
- [ ] Em produção, depois do deploy, com `CHAT_MODE=lead`: uma conversa real de teste cria um lead e chega o aviso no WhatsApp dos admins.
