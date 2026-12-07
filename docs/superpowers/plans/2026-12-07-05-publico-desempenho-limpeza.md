# Plano 05 — Site público, desempenho, limpeza e CI

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O site público carrega rápido, aparece certo no Google e não se contradiz; o repositório fica só com o que roda; o CI passa a rodar e a barrar erro.

**Architecture:** Páginas públicas voltam a sair com HTML completo do servidor (o `useSearchParams` sai da árvore inteira e vai para um filho pequeno). As leituras de configuração passam por um cache de servidor de 5 minutos, invalidado quando o admin salva. Depois disso, apaga-se o que ninguém importa — sempre com `grep` antes — e o CI é religado no branch certo.

**Tech Stack:** Next.js 15 (App Router, `output: standalone`, Docker/Easypanel), Tailwind 4, Supabase, GitHub Actions.

**Spec:** [2026-12-07-00-roteiro-correcoes.md](2026-12-07-00-roteiro-correcoes.md) — achados P1–P8, X1–X5, A14 (parte pública).

## Global Constraints

- Valem as "Regras que valem para todos os planos" do roteiro. Branch `fix/05-publico-limpeza`. **Rodar por último**: apaga código que os planos 02–04 deixaram de usar.
- Ordem interna obrigatória: tarefa 2 antes da 3 (inverter faz a home sair sem HTML).
- Antes de apagar qualquer arquivo: `grep -rn "<nome-sem-extensão>" app components hooks lib types supabase docs .github --include=*` tem de voltar vazio (fora o próprio arquivo). Rota de API só sai depois de conferir também o n8n e os crons do banco (`select jobname, command from cron.job`).
- Nenhum texto institucional novo é inventado: onde hoje há dado contraditório, o valor vem da configuração do admin ou é perguntado ao Driano.
- Depois de cada tarefa: `npm run type-check` e `npm run build` passam.

## Review Focus

1. Crawler ou visitante sem JavaScript em `/`, `/privacy`, `/terms` → recebe título certo, texto, FAQ e o pixel já no HTML (verificações com `curl` nas tarefas 2, 3 e 4).
2. Admin troca telefone ou Pixel ID → o site público reflete logo após salvar, não só depois de 5 minutos ou de um deploy (verificação na tarefa 3).
3. Arquivo "sem importador" que é chamado por nome de fora do código (n8n, `pg_cron`, script no servidor) → a regra de `grep` + conferência externa das Global Constraints; rotas `/api/carol/*` só saem com confirmação do Driano (tarefa 9).
4. `next/image` no contêiner `standalone` sem `sharp` → imagens com erro 500 em produção → conferido na imagem Docker, não só em `npm run dev` (tarefa 5).
5. `reactStrictMode: true` faz efeitos rodarem duas vezes em desenvolvimento → saudação ou PageView duplicados revelam efeito não idempotente (verificação na tarefa 11).

---

### Task 1: Tirar o polyfill de `crypto` do navegador (P1)

**Files:**
- Modify: `lib/tracking/utils.ts:8-45`
- Modify: `lib/tracking/meta-capi.ts` (recebe `hashData`), `app/api/contact/route.ts:5` e demais importadores de `hashData`
- Test: `lib/tracking/__tests__/utils.test.ts`

**Interfaces:**
- Produces: `generateEventId(): string` usa só `globalThis.crypto.randomUUID()` (existe no Node 20 e nos navegadores), com o mesmo fallback de `Date.now()` + aleatório; `hashData(data: string): string` passa a morar em `lib/tracking/meta-capi.ts` com `import { createHash } from 'crypto'`. Nenhum arquivo importado pelo cliente contém `require('crypto')`.

- [ ] **Step 1: Teste que falha:** `generateEventId()` casa `/^evt_[0-9a-f-]{36}$/`; `hashData(' A@B.com ')` (importado de `meta-capi`) é igual a `createHash('sha256').update('a@b.com').digest('hex')`; `hashData('')` é `''`.
- [ ] **Step 2:** `npm test -- lib/tracking` → FAIL → implementar → PASS.
- [ ] **Step 3:** `npm run build`; conferir que o polyfill saiu: `grep -rl "browserify\|createHash" .next/static/chunks | wc -l` → `0`. Anotar no commit o "First Load JS" da rota `/` antes e depois (esperado: cerca de 125 KB gzip a menos).
- [ ] **Step 4:** Commit `perf: drop Node crypto polyfill from the public bundle`.

### Task 2: Páginas públicas com HTML de verdade (P2, P8-PageView)

**Files:**
- Modify: `components/tracking/tracking-provider.tsx:95,222-257`
- Modify: `app/(public)/layout.tsx:55-66`

**Interfaces:**
- Produces: componente interno `PageViewTracker` (em `tracking-provider.tsx`) que contém `usePathname`/`useSearchParams` e o efeito de PageView, renderizado dentro de `<Suspense fallback={null}>` **dentro** do provider. O `Suspense` que hoje embrulha a árvore toda no layout sai.

- [ ] **Step 1:** Mover hook e efeito para `PageViewTracker`; remover o `Suspense` global do layout. No snippet de inicialização do pixel, acrescentar `fbq.disablePushState = true` antes do `init` (o PageView de troca de rota passa a ser só o do `PageViewTracker`).
- [ ] **Step 2:** `npm run build` — a tabela de rotas mostra `/privacy` e `/terms` como estáticas (`○`).
- [ ] **Step 3:** `npm start` e, em outro terminal:

```bash
curl -s http://localhost:3000/privacy | grep -c "<h1"                         # >= 1
curl -s http://localhost:3000/privacy | grep -c "BAILOUT_TO_CLIENT_SIDE_RENDERING"   # 0
curl -s http://localhost:3000/privacy | grep -c "fbq("                        # >= 1 quando há Pixel ID configurado
```
- [ ] **Step 4:** No navegador, com a extensão Meta Pixel Helper ou a aba Rede: abrir `/`, navegar para `/privacy` e voltar — um PageView por navegação, não dois.
- [ ] **Step 5:** Commit `fix(public): server-render legal pages, single PageView per navigation`.

### Task 3: Home com uma leitura de configuração (P3)

**Files:**
- Modify: `lib/business-config.ts` (`getBusinessSettingsServer`; apagar `getBusinessSettingsClient`)
- Modify: `components/landing/footer.tsx:10-12`, `before-after.tsx:7-18`, `faq.tsx:18-35`, `about-us.tsx:13-22`, `pricing.tsx:42-79`, `app/(public)/page.tsx`
- Modify: `lib/actions/revalidate.ts:5` (`revalidateLandingPage`)

**Interfaces:**
- Consumes: `createStaticClient()` de `lib/supabase/static.ts`; `useBusinessSettings()` (contexto já existente).
- Produces: `getBusinessSettingsServer()`, a lista de antes/depois e os preços lidos no servidor por `unstable_cache(..., { revalidate: 300, tags: ['public-config'] })` usando `createStaticClient()`; `revalidateLandingPage()` passa a chamar também `revalidateTag('public-config')`.

- [ ] **Step 1:** Envolver as três leituras no cache. Comentário: `// shortcut: home stays dynamic because CHAT_MODE is a runtime env; switch to ISR if traffic grows`.
- [ ] **Step 2:** `faq.tsx` e `about-us.tsx` deixam de consultar o Supabase no navegador e usam `useBusinessSettings()`; `pricing.tsx` recebe os preços por props, lidos no servidor em `page.tsx`. Apagar `getBusinessSettingsClient`.
- [ ] **Step 3:** Verificar:

```bash
curl -s http://localhost:3000/ | grep -c "Frequently Asked Questions"   # >= 1: FAQ no HTML do servidor
```
  Na aba Rede do navegador, a home não faz nenhuma chamada a `*.supabase.co` nem a `/api/pricing`.
- [ ] **Step 4:** Como admin, trocar o telefone em Configurações → Empresa e recarregar a home: o número novo aparece na hora.
- [ ] **Step 5:** Commit `perf(public): cached server-side settings, no client fetches on the home page`.

### Task 4: SEO básico (P4, A14)

**Files:**
- Modify: `app/layout.tsx:17-20`, `app/(public)/layout.tsx`
- Create: `app/robots.ts`, `app/sitemap.ts`
- Test: `app/__tests__/seo.test.ts`

**Interfaces:**
- Consumes: chaves `seo_title`, `seo_description` (e a de imagem social, se existir) de `getBusinessSettingsServer()`; `NEXT_PUBLIC_APP_URL`.
- Produces: `generateMetadata()` em `app/(public)/layout.tsx` com `title`, `description`, `metadataBase`, `alternates.canonical`, `openGraph` (título, descrição, URL, imagem = logo configurado) e `twitter.card = 'summary_large_image'`. Título padrão do layout raiz: `Chesque Premium Cleaning`. `robots()` libera `/` e bloqueia `/admin`, `/api`, `/login`, `/auth`, `/contrato`. `sitemap()` lista `/`, `/privacy`, `/terms`.

- [ ] **Step 1: Teste que falha:** com `NEXT_PUBLIC_APP_URL='https://example.test'`, `robots().rules` contém `disallow` com `/admin` e `/api`, e `robots().sitemap === 'https://example.test/sitemap.xml'`; `sitemap().map(e => e.url)` é `['https://example.test/', 'https://example.test/privacy', 'https://example.test/terms']`.
- [ ] **Step 2:** `npm test -- app/__tests__/seo` → FAIL → implementar → PASS.
- [ ] **Step 3:** `curl -s http://localhost:3000/ | grep -o "<title>[^<]*"` mostra o título configurado no admin (não "Plataforma de Atendimento e Gestão"); `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/robots.txt` → `200`; o mesmo para `/sitemap.xml`.
- [ ] **Step 4:** Commit `feat(seo): metadata from admin settings, robots and sitemap`.

### Task 5: Fotos de antes/depois leves (P5)

**Files:**
- Modify: `components/landing/before-after-slider.tsx:40-52`, `before-after-hover.tsx:41-48`, `before-after-carousel.tsx:148-154`

- [ ] **Step 1:** Trocar `<img>` por `next/image` com `fill` e `sizes="(max-width: 768px) 100vw, 50vw"`; miniaturas do carrossel com `width={64} height={64}`; só a primeira imagem visível leva `priority`.
- [ ] **Step 2:** Modo slider: `touch-none` → `touch-pan-y` (o dedo rola a página na vertical e arrasta o divisor na horizontal).
- [ ] **Step 3:** Conferir na imagem Docker, não só em dev: `docker build -t chesque-test .`, subir o contêiner e abrir a home — as imagens respondem `200` por `/_next/image` em `image/avif` ou `image/webp`. Se der `500`, acrescentar `sharp` às `dependencies` (é o que o Next usa para otimizar em `standalone`).
- [ ] **Step 4:** Aba Rede: a seção antes/depois transfere menos de 600 KB (antes: cerca de 6 MB). Commit `perf(public): optimized before/after images, vertical scroll on touch`.

### Task 6: Um dado, um lugar (P6, A14)

**Files:**
- Modify: `app/(public)/privacy/page.tsx:72-73`, `app/(public)/terms/page.tsx:34`
- Modify: `lib/business-config.ts:176-290` (`DEFAULT_SETTINGS`)
- Modify: `hooks/use-carol-chat.ts:38`, `hooks/use-lead-chat.ts:38`, `components/chat/chat-widget.tsx:24`, `chat-bubble-notification.tsx:19`, `chat-input.tsx:54`, `chat-messages.tsx:28`, `components/landing/how-it-works.tsx:10`
- Modify: `components/landing/hero.tsx:30,96`, `footer.tsx:83`, `trust-badges.tsx:15`, `app/(public)/layout.tsx:63`

- [ ] **Step 1 (Driano decide):** a política de cancelamento verdadeira — "24 h de antecedência, com taxa" (Termos) ou "48 h, sem taxa" (FAQ). O valor escolhido fica na resposta do FAQ configurável, e a página de Termos passa a dizer o mesmo.
- [ ] **Step 2:** Privacidade e Termos leem telefone e e-mail de `getBusinessSettingsServer()`.
- [ ] **Step 3:** `DEFAULT_SETTINGS`: tirar "Tampa Bay", "123 Ocean Drive, Miami" e "New York and New Jersey" — endereço padrão vazio; textos de área montados com as cidades de `getServiceAreaCities()`. `trust-badges.tsx` usa a mesma chave de contagem das outras seções, sem número próprio.
- [ ] **Step 4:** Saudação e nome do assistente vêm de `ai_greeting` e `chat_bot_name` (via `useBusinessSettings()`), com o texto atual como padrão em `DEFAULT_SETTINGS`. `hero.tsx` e `footer.tsx` mostram as áreas configuradas.
- [ ] **Step 5:** `chat_enabled === false` → o layout público não monta o `ChatWidget`.
- [ ] **Step 6:** `grep -rnE "Tampa|Miami|New Jersey|551\) 389|contact@" app components lib` → vazio. No navegador: desligar o chat no admin (o balão some), trocar a saudação (aparece no chat). Commit `fix(public): business facts come from one place`.

### Task 7: Links e navegação (P7)

**Files:**
- Modify: `components/landing/hero.tsx:64-75`, `testimonials.tsx:45-46`, `cta-section.tsx:45`, `header.tsx:33-39,123`, `footer-contact-links.tsx:31,41`
- Modify: `app/globals.css`, `app/(public)/layout.tsx`

- [ ] **Step 1:** Link de avaliações só é renderizado quando a URL existe (nada de `href="#"` em nova aba).
- [ ] **Step 2:** Menu do cabeçalho: na home rola até a seção; fora dela navega para `/#secao` (`<Link href="/#services">`).
- [ ] **Step 3:** `tel:` e `sms:` usam `+1${normalizePhone(telefone)}`; o texto visível continua com máscara.
- [ ] **Step 4:** `globals.css`: declarar `--breakpoint-xs: 30rem` no `@theme` (as 8 classes `xs:` passam a existir).
- [ ] **Step 5:** O balão do chat não aparece em `/contrato/[id]/assinar`.
- [ ] **Step 6:** No navegador (largura 375 e 1280): clicar em cada item do menu a partir de `/privacy`; tocar em "Call" e "Text". Commit `fix(public): working nav outside home, valid tel/sms links, xs breakpoint`.

### Task 8: Cabeçalhos de segurança num lugar só e nomes acessíveis (P8)

**Files:**
- Modify: `next.config.ts:5,33-47`, `middleware.ts:8-21`
- Modify: `components/chat/chat-widget.tsx:166`, `chat-input.tsx:43`, `chat-header.tsx:30,34`, `components/landing/header.tsx:157`, `footer.tsx:45-57`

- [ ] **Step 1:** `next.config.ts` fica como única fonte: `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`; **sai** `X-XSS-Protection`; acrescentar `poweredByHeader: false`. Apagar `applySecurityHeaders` do middleware e suas chamadas.
- [ ] **Step 2:** `curl -sI http://localhost:3000/ | grep -iE "strict-transport|x-frame|referrer-policy|permissions-policy|x-xss|x-powered"` → os quatro primeiros aparecem uma vez; os dois últimos não aparecem. Repetir para `/api/health`.
- [ ] **Step 3:** Cada botão só com ícone ganha `aria-label` em inglês (`Open chat`, `Send message`, `Minimize chat`, `Close chat`, `Open menu`, e o nome da rede em cada ícone social).
- [ ] **Step 4:** Commit `chore: single source for security headers, accessible names on icon buttons`.

### Task 9: Apagar o que ninguém usa (X1, X2, D10, D12)

**Files (Delete, cada um depois do `grep` das Global Constraints):**
- Cadeia de webhook: `lib/services/webhookService.ts`, `lib/actions/webhook.ts`, `hooks/use-webhook.ts`, `lib/config/webhooks.ts`, `types/webhook.ts`
- Admin: `components/admin/config/areas-tab.tsx`, `components/admin/config/pricing-tab.tsx`, `app/(admin)/admin/configuracoes/servicos/`, `configuracoes/addons/`, `configuracoes/equipe/`
- IA: `lib/ai/prompts.ts`; métodos de `lib/services/carol-services.ts` sem chamador depois do plano 03
- UI: `components/ui/calendar.tsx`, `components/ui/popover.tsx`, `components/ui/sonner.tsx`, `components/landing/meet-carol.tsx`, `components/analytics/google-analytics.tsx`, `components/financeiro/expense-categories.tsx`; constantes sem uso em `components/financeiro/constants.ts`
- Rotas: `app/api/slots/`, `app/api/config/public/`, `app/api/chat/status/`, `app/api/tracking/config/` (e o fallback em `tracking-provider.tsx:102-121`), `app/api/pricing/` se a tarefa 3 a deixou sem chamador, `app/(public)/chat/page.tsx`
- **Só com o "não uso" do Driano sobre o n8n:** `app/api/carol/query/`, `app/api/carol/actions/` e os schemas `CarolQuerySchema`/`CarolActionsSchema`

**Files (Modify):**
- `components/admin/sidebar.tsx:94-97` (saem os itens das três páginas apagadas)
- `lib/admin-i18n/translations.ts` (saem, dos dois idiomas, os blocos que só as páginas apagadas usavam: `services.modals.addons`, `pricing` de nível superior, `settingsWebhooks`, `webhooksCard`)
- `README.md`, `docs/` (menções a rotas e arquivos apagados)

- [ ] **Step 1:** Para cada item, rodar o `grep`; apagar só o que voltar vazio; o que tiver uso inesperado fica e é anotado no commit.
- [ ] **Step 2:** `npm run type-check`, `npm test`, `npm run build`. Abrir o admin: o menu não tem link morto.
- [ ] **Step 3:** Commit `chore: remove dead code, duplicate settings pages and uncalled routes`, com a contagem de linhas removidas (`git diff --shortstat`).

### Task 10: Dependências e raiz do repositório (X3, X4, D13)

**Files:**
- Modify: `package.json`, `package-lock.json`, `tsconfig.json`, `.dockerignore`, `README.md`, `CLAUDE.md`
- Delete: `_smoke_lead_chat.js`, `_smoke_retry.js`, `_smoke_suite.js`, `build.log`, `docs/archive/`, os 5 SVGs de exemplo em `public/` (`file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg`), `AGENTS.md`, `.cursorrules`
- Delete: tudo em `scripts/` exceto `backup.sh`
- Move: `email-templates.html`, `email-templates-en.html`, `SECURITY_AUDIT_REPORT.md` → `docs/`

- [ ] **Step 1:** `npm uninstall @radix-ui/react-toast @radix-ui/react-presence @radix-ui/react-compose-refs tw-animate-css @types/dotenv next-themes react-day-picker @radix-ui/react-popover dotenv` — cada pacote só depois de `grep -rn "<pacote>" app components hooks lib *.ts *.mjs` voltar vazio. `tailwindcss-animate` **fica** (usado em `globals.css:3`); `ts-node` **fica** (o Jest lê `jest.config.ts` com ele).
- [ ] **Step 2:** Apagar e mover os arquivos listados. Antes de apagar `scripts/`, confirmar com o Driano que nenhum cron do servidor chama algum deles.
- [ ] **Step 3:** `tsconfig.json` e `.dockerignore`: tirar as três exclusões de arquivos que não existem. `package.json`: remover o script `validate-env` (faz `require` de um `.ts` e nunca funcionou).
- [ ] **Step 4:** Reescrever `CLAUDE.md` e a abertura do `README.md` com o que o projeto é: app de uma empresa de limpeza residencial (Chesque Premium Cleaning); Next.js 15; Supabase; OpenRouter; Twilio; Evolution API; um contêiner Docker no Easypanel; `CHAT_MODE` (`lead` | `full`); comandos (`npm run dev`, `npm test`, `npm run type-check`, `npm run build`); convenções (código em inglês, domínio em português, migrações numeradas com `ASSERT`). No máximo 80 linhas. `AGENTS.md` e `.cursorrules` eram cópias idênticas do `CLAUDE.md` antigo: saem.
- [ ] **Step 5:** `npm ci && npm run type-check && npm test && npm run build`. Commit `chore: drop unused dependencies and repository clutter, accurate project docs`.

### Task 11: CI que roda e barra erro (X5)

**Files:**
- Modify: `.github/workflows/deploy.yml:6,31-40`, `.github/workflows/preview.yml`
- Modify: `next.config.ts:5,9-11`

- [ ] **Step 1:** Workflows: `branches: [master]`; descomentar e manter, nesta ordem, `npm ci`, `npm run lint`, `npm run type-check`, `npm test`, `npm run build`.
- [ ] **Step 2 (Driano decide):** o job de deploy do `deploy.yml` (linhas 97–112) é usado? Se o Easypanel já publica sozinho a cada push, o job sai e o workflow fica só de verificação.
- [ ] **Step 3:** `npm run lint` — corrigir o que acusar (sem desligar regra em massa); depois `eslint.ignoreDuringBuilds` sai do `next.config.ts`.
- [ ] **Step 4:** `reactStrictMode: true`. Em `npm run dev`: abrir a home e o chat — uma saudação, um PageView por navegação, nenhum aviso de efeito duplicado no console; abrir Agenda e Clientes no admin. Efeito que dispara duas vezes é corrigido na origem (guarda por `ref` ou limpeza do efeito), não voltando o modo estrito para `false`.
- [ ] **Step 5:** Abrir um PR de teste a partir do branch: o workflow roda e fica verde. Commit `ci: run lint, types, tests and build on master; strict mode on`.

---

## Fecho do plano

- [ ] `npm ci`, `npm run lint`, `npm run type-check`, `npm test`, `npm run build` — todos verdes, localmente e no GitHub Actions.
- [ ] Lighthouse (aba do Chrome, modo celular) na home em produção, antes e depois: registrar Performance, SEO e Acessibilidade no PR.
- [ ] `git diff --shortstat master` no PR: registrar o total de linhas removidas no conjunto dos cinco planos.
