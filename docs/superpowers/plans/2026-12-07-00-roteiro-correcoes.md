# Roteiro de correções e melhorias — Chesque Premium Cleaning

> Índice dos cinco planos. Serve também de **spec**: cada achado da auditoria de 2026-12-07 tem um código e aponta para a tarefa que o resolve. Nenhum código foi alterado até aqui.

**Objetivo:** app limpo, otimizado e funcional — sem brechas de acesso, com o chat de leads e a Carol registrando tudo certo (sem inventar dados), o painel mostrando números reais e sem código morto.

## Planos e ordem

| # | Plano | Arquivo | Depende de |
|---|-------|---------|------------|
| 01 | Segurança e banco | [2026-12-07-01-seguranca-e-banco.md](2026-12-07-01-seguranca-e-banco.md) | acesso ao banco real |
| 02 | Chat de leads e fluxo de leads | [2026-12-07-02-chat-de-leads.md](2026-12-07-02-chat-de-leads.md) | 01 (tarefas 1 e 2) |
| 03 | Carol IA: sem alucinação, agendamento correto | [2026-12-07-03-carol-ia.md](2026-12-07-03-carol-ia.md) | 01, 02 (tarefa 1: telefone) |
| 04 | Admin e rotinas automáticas | [2026-12-07-04-admin-e-rotinas.md](2026-12-07-04-admin-e-rotinas.md) | 01, 02 (tarefa 1) |
| 05 | Site público, desempenho, limpeza e CI | [2026-12-07-05-publico-desempenho-limpeza.md](2026-12-07-05-publico-desempenho-limpeza.md) | 01–04 (apaga o que os outros deixaram de usar) |

Cada plano entrega software funcionando sozinho, num branch próprio (`fix/01-seguranca`, `fix/02-leads`, …) saído do `master`. Executar na ordem; 03 e 04 podem andar em paralelo depois do 02.

## O que só o Driano pode fazer (antes de começar)

1. **Acesso ao banco real.** `supabase login` e `supabase link --project-ref gkgogtmtlktsabkjvfom` nesta máquina, e a URL de conexão do Postgres em `.env.local` como `SUPABASE_DB_URL` (nunca commitada). Sem isso o plano 01 para na tarefa 2.
2. **Apagar o usuário de teste** cujo e-mail e senha estão em `_smoke_admin.js` / `_smoke_crud.js` (painel do Supabase → Authentication → Users).
3. **Conferir no Easypanel:** valor de `CHAT_MODE` em produção (`lead` ou `full`), se existe `TZ`, e se há Cloudflare na frente do domínio.
4. **Conferir no n8n:** algum fluxo chama `/api/carol/query`, `/api/carol/actions`, `/api/slots` ou `/api/config/public`? (no código ninguém chama).
5. **Twilio:** está configurado em produção? A verificação por código SMS da Carol (plano 03) depende dele.

## Decisões que tomei por padrão (vete o que não quiser)

| # | Decisão | Onde |
|---|---------|------|
| D1 | Painel `/admin` só abre para `role = 'admin'`. Novo usuário nasce `staff`; promover é feito por SQL. | 01 |
| D2 | Telefone guardado sempre com 10 dígitos (`7045551234`); a máscara é só na tela. | 02 |
| D3 | Carol: toda resposta que contém fato (data, hora, endereço, lista de horários, confirmação) sai de texto fixo montado pelo código. O modelo de IA só interpreta o que o cliente escreveu e responde dúvidas gerais. | 03 |
| D4 | Carol só grava o agendamento **depois** do "sim" do cliente no resumo. | 03 |
| D5 | Para ver, cancelar ou remarcar visitas de um cliente já cadastrado, a Carol envia um código por SMS e pede para digitar. | 03 |
| D6 | Mensagens ao cliente (SMS de lembrete, contrato, confirmação) em inglês. Avisos aos admins continuam em português. | 04 |
| D7 | Excluir cliente vira "arquivar" (`deleted_at`), sem apagar histórico. | 04 |
| D8 | Indicadores com número inventado no Analytics são removidos, não substituídos por métrica nova. | 04 |
| D9 | Campo de configuração que nada lê: ligo os baratos (`chat_enabled`, `seo_*`, `ai_greeting`) e removo o resto da tela. | 04, 05 |
| D10 | Fica `/admin/servicos`; saem `configuracoes/servicos` e `configuracoes/addons` (duplicadas). | 05 |
| D11 | Um só visualizador de conversas: **Chat Logs** (serve aos dois modos). A página **Mensagens** sai; a retenção dos logs sobe de 30 para 90 dias. | 04 |
| D12 | Rotas sem chamador são apagadas: `/api/slots`, `/api/config/public`, `/api/chat/status`. `/api/carol/*` só sai se o item 4 acima confirmar que o n8n não usa. | 05 |
| D13 | Scripts soltos na raiz e em `scripts/` (≈4.300 linhas) são apagados; fica um script de avaliação da Carol. | 05 |

## Regras que valem para todos os planos

- Código e nomes exportados em inglês; domínio em português (`agendamentos`, `clientes`). TypeScript estrito; `npx tsc --noEmit` passa ao fim de cada tarefa.
- Git nesta máquina: `git -c safe.directory=D:/Workspace/caroline-cleaning <comando>`.
- Testes: `npm test -- <caminho>` (o script nasce no plano 01, tarefa 1). Jest roda em ambiente `node` e só casa `**/__tests__/**/*.test.ts`; mudança de tela é conferida com `npx tsc --noEmit` e no navegador (`npm run dev`), sem criar infraestrutura nova de teste.
- Migrações novas continuam a numeração: `supabase/migrations/34_…sql` em diante, cada uma dentro de `BEGIN … COMMIT` e terminando com um bloco `DO $$ … ASSERT … $$` que desfaz tudo se a verificação falhar.
- **Nenhuma migração é aplicada no banco de produção sem o OK do Driano na hora.** Aplicar com `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -1 -f <arquivo>` ou colando no SQL Editor.
- Nada de dependência nova. Nada de abstração que nenhuma tarefa usa.
- Nunca imprimir chaves, senhas ou tokens em log, commit ou resposta.

## Mapa de achados → tarefa

Formato: código · achado · `plano/tarefa`.

### S — Segurança e banco
- S1 · Qualquer conta logada vira admin (gatilho copia `role` do cadastro; usuário edita o próprio `role`; layout não confere) · `01/T3`
- S2 · Login de teste e chave antiga commitados · `01/T1`
- S3 · SQL do repositório não bate com o banco; instalação limpa falha · `01/T2`
- S4 · Sete views sem `security_invoker`; policies abertas em tabelas que as migrações de segurança pularam · `01/T4`
- S5 · Storage: qualquer logado troca/apaga logo e fotos · `01/T5`
- S6 · `/api/notify` e `/api/tracking/cache-invalidate` aceitam qualquer logado; checagem de admin copiada em 10 rotas · `01/T6`
- S7 · Formulário de contato, webhook n8n e `/api/notifications/send` usam cliente anônimo onde o banco exige admin (falham ou fingem sucesso); contato não avisa os admins · `01/T7`
- S8 · Webhook n8n: carimbo de hora opcional; responde sucesso com 0 linhas alteradas · `01/T7`
- S9 · XSS guardado pelo nome do cliente (diálogo de exclusão, exportar PDF); CSV não escapa aspas · `01/T8`
- S10 · Limite de requisições: todo visitante cai no balde `'unknown'`; Meta recebe IP `'unknown'` · `01/T9`
- S11 · `/api/tracking/event` aceita qualquer nome de evento e corpo sem limite · `01/T10`
- S12 · Link de recuperação de senha redireciona para `https://0.0.0.0:3000` · `01/T11`
- S13 · Dados pessoais (nome, telefone) em logs do servidor e no console do navegador · `02/T7`
- S14 · Carol: quem informa o telefone de outra pessoa vê e cancela as visitas dela · `03/T8`
- S15 · `cancelAppointment` altera por `id` sem conferir o dono · `03/T7`

### L — Chat de leads e fluxo de leads
- L1 · Telefone salvo em dois formatos → cliente do admin não é reconhecido, leads duplicados · `02/T1`
- L2 · Servidor descarta metade do contexto a cada mensagem (schema zod) · `02/T2`
- L3 · ZIP corrigido nunca é aceito depois de um ZIP recusado · `02/T3`
- L4 · Frases comuns viram nome ("Need a deep cleaning") · `02/T3`
- L5 · Telefone com 9 dígitos trava o salvamento e não pode ser corrigido · `02/T3`
- L6 · Sinal de encerramento por `endsWith` ("Reno" termina em "no") · `02/T4`
- L7 · Lead que volta pelo chat não gera aviso aos admins · `02/T5`
- L8 · `status 'lead_incomplete'` / `origem 'lead_chat'` fora dos CHECKs do repositório · `01/T2` (baseline) + `02/T5` (verificação)
- L9 · Modal do lead grava status inválidos sem ler o erro (`contatado`, `descartado`, `retorno_futuro`) · `02/T6`
- L10 · Converter lead em cliente duplica o cadastro; widget de leads recentes ignora leads do chat e mostra arquivados · `02/T6`
- L11 · Formulário de contato aceita telefone inútil e mostra erro em português · `02/T8`
- L12 · Lead do formulário chega ao Meta sem identidade do navegador e sem evento no pixel · `02/T8`
- L13 · Sessão do chat se perde ao recarregar; despedida some em 1,5 s; dois hooks montados em toda página · `02/T9`
- L14 · Erros do chat nunca aparecem; teclado do celular fecha a cada envio; zoom no iOS · `02/T9`
- L15 · Testes do chat de leads desatualizados · `02/T2–T5` (reescritos junto)

### C — Carol (modo `full`)
- C1 · Toda resposta passa pelo modelo, que pode trocar datas, horas e nomes · `03/T2, T3`
- C2 · Agendamento é gravado antes do resumo; resposta não entendida cancela a visita · `03/T4`
- C3 · "Sem horários": o código passa `alternatives`, o texto lê `days` → o modelo inventa datas · `03/T2`
- C4 · Chaves divergentes entre handler e prompt ("Phone: undefined" no resumo; `number` × `index` no cancelamento; `correction` × `client_update`) · `03/T2, T3, T7`
- C5 · Remarcar cancela a visita antiga antes de existir a nova · `03/T7`
- C6 · Modelo lento → resposta vazia, agendamento órfão ou em dobro; sem trava por sessão · `03/T1, T4`
- C7 · Trocando o `sessionId` cria-se agendamento falso à vontade; nada expira · `03/T4`
- C8 · FAQ com conhecimento fixo no código, contexto inteiro da sessão e temperatura 0,7; lê chaves `business_*` que o admin nunca grava; consulta tabela `business_settings` que não existe · `03/T6`
- C9 · Conversão `Schedule` contada duas vezes · `03/T4`
- C10 · Visita falsa de "deslocamento" 1 h antes; conflito ignora equipe; sem trava no banco contra horário duplicado; RPC de horários ambígua (2 e 3 argumentos) · `03/T5`
- C11 · Endereço novo de cliente antigo não é salvo · `03/T9`
- C12 · Lead com visita marcada não consegue cancelar em nova conversa · `03/T9`
- C13 · Fluxo de "ligue para mim" sem saída · `03/T9`
- C14 · Informação de alergia sobrescreve as notas do cliente · `03/T9`
- C15 · `metrics.llmCalls` sempre vazio; os mesmos `llmCalls` gravados na linha do usuário e na do assistente · `03/T10`
- C16 · Testes de fluxo vermelhos (20 de 139); dezenas de scripts de cenário soltos · `03/T2–T9` (reescritos como conversas-modelo) + `03/T11`
- C17 · Mensagens de erro de `/api/chat` em português · `03/T10`
- C18 · `agendamentos.tipo` recebe `'deslocamento'`/`'post_construction'` que o CHECK pode não aceitar · `03/T5`

### W — Rotinas automáticas
- W1 · Recorrência: editar cliente grava 08:00 e US$ 0; contrato novo grava coluna que não existe · `04/T3`
- W2 · Cron de recorrências ignora `dias_semana`, `servicos_por_dia`, `data_fim`; "mensal" = 28 dias; uma consulta por data; botão do navegador sempre 401 · `04/T4`
- W3 · Lembrete "1 hora antes" sai de madrugada (UTC × horário local), vai para linhas de deslocamento, repete, e diz "é amanhã" em português · `04/T5`
- W4 · Textos ao cliente em português · `04/T5`
- W5 · Contrato: link de assinatura não abre para o cliente; envio diz "sucesso" sem Twilio; `enviado_em`; página do contrato dá 404 por join sem FK · `04/T6`
- W6 · Terceiro contrato do ano falha (`SPLIT_PART` errado) · `04/T6`
- W7 · Funções SQL: `update_cliente_status` reativa cancelados; `get_client_stats` soma custos; `CURRENT_DATE` em UTC · `04/T7`

### A — Painel admin
- A1 · `formatDate` lê data como UTC (um dia a menos) e quebra com `'short'` → `/admin/analytics/receita` não abre · `04/T1`
- A2 · Períodos errados: `-31` em mês de 30 dias, mês em UTC, "mês passado" sem data final; nove cópias do cálculo de período · `04/T2`
- A3 · Financeiro: receita do painel por `data_pagamento`; `forma_pagamento ''` viola CHECK; não dá para desvincular cliente; opções do filtro somem; "hoje" em UTC · `04/T8`
- A4 · Analytics: números inventados exibidos como reais · `04/T9`
- A5 · Analytics: três definições de taxa de conversão; colunas erradas; filtro `origem='chat_carol'` não pega `'lead_chat'` · `04/T9`
- A6 · Listas cortadas em 1.000 linhas; 60–180 consultas por gráfico · `04/T10`
- A7 · Chat Logs: "apagar" apaga a tabela inteira; `tool_calls` não aparece · `04/T11`
- A8 · Mensagens: vazio no modo lead; quebra sem linha em `chat_sessions`; dois visualizadores · `04/T11`
- A9 · Clientes: excluir apaga histórico em cascata; `+1` duplicado em telefone de 11 dígitos · `04/T12`
- A10 · Agenda: duração cresce a cada edição; série recorrente salva pela metade; fatura ignora adicionais e desconto · `04/T13`
- A11 · Configurações: falha de leitura é silenciosa e o Salvar regrava o grupo com valores de fábrica · `04/T14`
- A12 · Configurações: `parseValue` transforma telefone e nota em número · `04/T14`
- A13 · Configurações: Pricing quebra em inglês (54 chaves ausentes) · `04/T15`
- A14 · Configurações: campos que nada lê; `hero_cta_secondary` nem é salvo · `04/T15`, `05/T4`
- A15 · Configurações: área nova nasce "Miami/FL"; chave de buffer duplicada; Trackeamento não revalida páginas · `04/T15`
- A16 · Equipe: apaga todos os membros e reinsere sem ler erro · `04/T16`
- A17 · Antes/Depois: upload sobrescreve a foto pública antes do Salvar; arquivos órfãos · `04/T16`

### P — Site público e desempenho
- P1 · ~125 KB (gzip) de polyfill de `crypto` em toda página pública · `05/T1`
- P2 · `/privacy`, `/terms`, `/chat` saem sem HTML e sem pixel (`useSearchParams` sob um `Suspense` global) · `05/T2`
- P3 · Home renderizada a cada visita, lê `configuracoes` 5×, busca preços no navegador · `05/T3`
- P4 · SEO: título de "plataforma de gestão", sem OG/canonical, sem `robots.txt`/`sitemap.xml` · `05/T4`
- P5 · Antes/Depois carrega ~6 MB de originais; modo slider impede rolar a página no celular · `05/T5`
- P6 · Dados contraditórios (telefone/e-mail na privacidade, 24 h × 48 h, "Tampa Bay", "Miami", "New York") e textos fixos no código que o admin acha que edita · `05/T6`
- P7 · Links quebrados: avaliações `#` em nova aba, menu morto fora da home, `tel:`/`sms:` com máscara, `xs:` sem breakpoint · `05/T7`
- P8 · PageView duplicado em troca de rota; cabeçalhos de segurança definidos duas vezes; `X-Powered-By`; botões só com ícone sem nome acessível · `05/T8`

### X — Limpeza, testes e CI
- X1 · Código morto: cadeia de webhook (≈690 linhas), abas antigas de config, `lib/ai/prompts.ts`, componentes e rotas sem uso · `05/T9`
- X2 · Páginas duplicadas de serviços/adicionais; placeholder "em breve" · `05/T9`
- X3 · Dependências sem uso (8) · `05/T10`
- X4 · Raiz do repositório: scripts, logs, HTMLs, docs arquivados; `CLAUDE.md`/`AGENTS.md`/`.cursorrules` descrevem outro app · `05/T10`
- X5 · CI aponta para `main` (nunca roda), testes comentados, `eslint.ignoreDuringBuilds`, `reactStrictMode: false` · `05/T11`
- X6 · Helpers duplicados (`formatPhone` × `formatPhoneUS`, "hoje em NY", `MAX_COLLECTION_RETRIES`) · `02/T1`, `03/T1`

## Fora do escopo (dito para não parecer esquecido)

- Trocar o provedor de IA, o banco ou a hospedagem.
- Redesenho visual de qualquer tela.
- Limite de requisições compartilhado entre vários contêineres (hoje é um só; o contador em memória basta).
- Reescrever o histórico do Git para apagar as credenciais antigas: revogá-las resolve; o histórico fica.
- Trava no banco que proíba duas visitas no mesmo horário: o admin sobrepõe visitas de propósito (duas equipes). A Carol continua conferindo a vaga antes e depois de gravar, e agora uma mensagem por vez por conversa.
- Lista de serviços da home (`components/landing/services.tsx`) continua fixa no código; ligá-la à tabela de serviços é funcionalidade nova.
- Durações por tipo de serviço da Carol (`getDurationForService`) continuam fixas no código.
