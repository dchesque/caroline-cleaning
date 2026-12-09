# Lista do dono e decisões — correções de dezembro de 2026

Este arquivo tem duas partes. A Parte 1 é o que só você pode fazer. A Parte 2 é o que eu decidi por você.

- Os cinco planos estão numa só branch: `fix/05-publico-limpeza`, no commit `cbc1a4f`.
- Nada foi enviado (push). Nada foi mesclado no `master`. Nenhuma migração foi aplicada.
- Verificações nesse commit: 51 suítes de teste, 1751 testes passaram, 21 pulados (a avaliação ao vivo da assistente, que nunca rodou). O type-check está limpo. O lint tem 0 erros. O build de produção passa com o lint ligado.
- Ninguém conferiu: um navegador, um servidor de desenvolvimento, uma imagem Docker, uma conversa real com a assistente, o banco ao vivo.

## Antes de publicar (o que trava o deploy)

- Gire a chave de serviço antiga do Supabase e confirme que a velha foi revogada. (plano 01)
- Aplique as migrações antes do deploy: 33, 34, 36, 38, 39 e 41 (depois do ensaio com ROLLBACK). A 40 vai junto com o deploy. A 39 tem de ir ANTES por causa de `post_construction`. (planos 02, 03 e 04)
- Confirme que as migrações 21 e 32 já estão no ar hoje. Aplique a 35 e a 37 logo depois do deploy, sem pausa. Sem a lista branca anônima, o token da Meta fica público. (planos 01, 02 e 05)
- Olhe a linha `chat_enabled` em `configuracoes`. Desligada, o chat some do site no deploy. (plano 05)
- Confirme a política de cancelamento (48h sem taxa ou 24h com taxa). A página Terms mostra o que o FAQ diz. (plano 05)
- Faça uma conversa de teste com o SMS desligado. (plano 03)
- Publique fora do horário de movimento. (plano 03)
- Nunca rode mais de uma réplica. (plano 03)

## Parte 1 — O que só você pode fazer

### 1. Segurança, antes de tudo

- [ ] Gire a chave de serviço (service role) antiga do Supabase. Ela ficou no histórico do git, então só apagar o arquivo não basta. Confirme que a chave velha foi revogada. (plano 01)
- [ ] Apague o usuário de teste (smoke-test) da lista de usuários do Auth. (plano 01)
- [ ] Desligue os cadastros novos (signups) no painel do Supabase. Faça isso ANTES de aplicar a migração 34. (plano 01)
- [ ] Confirme que o seu próprio perfil tem `role='admin'` ANTES do deploy. Por quê: o layout agora manda para `/` quem não é admin. (plano 01)
- [ ] Compare o corpo de `handle_new_user` no banco ao vivo com o da migração 34. Revise a lista de roles. (plano 01)
- [ ] Logo depois de aplicar a migração 35 (passo 4 da ordem abaixo), veja em `pg_policies` da tabela `chat_sessions`. A policy antiga "Anon can upsert chat sessions" (FOR ALL) tem de ter sumido. Por quê: se ela existir, qualquer pessoa com a chave anon escreve `phone_verified`. (plano 03)
- [ ] Confirme que as migrações 21, 32 e 35 estão no ar (lista branca anônima de `configuracoes`). Por quê: se a policy antiga `USING (true)` da migração 08 ainda existe, o token da Meta CAPI pode ser lido com a chave anon. (plano 05)

### 2. Banco de dados: migrações, na ordem

Nenhuma migração foi aplicada. Todas foram escritas só pelo texto do repositório.

**Ordem das migrações (decidida por mim — veja a Parte 2).** Os planos foram escritos para deploys separados, mas agora é UM deploy só com os cinco planos. Faça tudo numa sentada, fora do horário de movimento:

1. **Dias antes:** ensaio da 35, 36, 38 e 39 com `psql`, trocando COMMIT por ROLLBACK. Leia e guarde todos os NOTICE. Nada muda no banco.
2. **Antes do deploy:** desligue os cadastros novos, depois aplique 33, 34, 38, 39 e 41 (e a 36, depois do ensaio). São migrações que só acrescentam ou alargam; o código antigo continua funcionando com elas.
3. **Deploy** do branch (a 40 vai junto com o deploy).
4. **Logo em seguida, sem intervalo:** aplique a 35 e a 37.
   - A 35 não pode ir antes: o código antigo ainda usa a escrita anônima que ela remove (assinatura de contrato).
   - A 37 não pode ir antes: o código antigo mandaria SMS para um número no formato errado.
5. **Confira:** em `pg_policies`, a policy "Anon can upsert chat sessions" de `chat_sessions` sumiu; com a chave anon não dá para ler `tracking_meta_access_token` em `configuracoes`.

O que custa: entre os passos 3 e 4 o chat roda alguns minutos com a policy antiga aberta (quem tem a chave anon poderia marcar uma sessão como verificada). Por isso é fora do horário e sem pausa.

- [ ] Faça a auditoria do banco ao vivo (dump das policies, `handle_new_user`, CHECKs). Ela ficou parada. Por quê: sem ela, as migrações 34 a 36 não foram comparadas com o banco real. (plano 01)
- [ ] Rode a consulta de leitura dos CHECKs: `select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.clientes'::regclass and contype='c'`. Por quê: se forem iguais aos do repositório, os saves do chat de leads (origem 'lead_chat', status 'lead_incomplete') já falham hoje. (plano 02)
- [ ] Liste os triggers: `select tgname, tgrelid::regclass from pg_trigger where not tgisinternal`. Veja `clientes`, `agendamentos`, `configuracoes`, `equipes`. Por quê: um trigger que faz chamada HTTP dispararia dentro do teste da migração 39. (plano 03)
- [ ] Migração 33 (`clientes.deleted_at`): aplique antes do deploy (passo 2). Por quê: listas de clientes, buscas por telefone e o gerador de recorrências filtram por `deleted_at` e quebram sem a coluna. (plano 04)
- [ ] Migração 34: aplique depois de comparar o `handle_new_user` e de desligar os cadastros. (plano 01)
- [ ] Migração 35: faça primeiro o ensaio (dry run) com `psql`, trocando COMMIT por ROLLBACK. Leia todos os NOTICE e guarde a saída. Por quê: os NOTICE são o único registro do que foi mudado. (plano 01)
  - Se o ensaio parar com "lista branca sem SELECT anonimo", crie à mão a policy de SELECT anônimo da tabela citada (`configuracoes`, `areas_atendidas`, `pricing_config` ou `before_after`).
  - Aplique de verdade logo depois do deploy, sem pausa, junto com a 37 (passo 4 da ordem). Antes do deploy ela quebra o código antigo (assinatura de contrato). O ensaio vai dias antes (passo 1).
  - Antes, confirme quem usa `/api/slots` e `/api/chat/status`, e os fluxos do n8n com a chave anon. Eles perdem escrita.
  - Se o primeiro ensaio abortar nas checagens de anon, é a falha que foi desenhada. Se abortar, o banco ao vivo é diferente do repositório.
- [ ] Migração 36: ensaio com ROLLBACK, leia os NOTICE, depois aplique antes do deploy (passo 2). Por quê: os buckets `contratos` e `fotos-servico` perdem a escrita de usuários logados, e o código não escreve neles. Ela também dá ao admin o direito de apagar arquivos antigos (planos 04 e 05). (plano 01)
- [ ] Migração 37 (telefones com 10 dígitos): aplique logo depois do deploy, junto com a 35 (passo 4). Por quê: o código antigo mandaria SMS para um número no formato errado. (plano 02)
  - Ela aborta listando ids de clientes se dois ativos tiverem o mesmo telefone depois de normalizar. Decida qual fica.
  - O plano 03 também precisa dela. Sem ela, um cliente guardado em outro formato não é achado e vira lead duplicado.
- [ ] Migração 38 (CHECKs de `clientes`): aplique antes do deploy (passo 2), depois de um ensaio com ROLLBACK. Guarde os NOTICE, porque as definições antigas dos CHECKs só aparecem ali. Por quê: ela só alarga. (plano 02)
- [ ] Migração 39 (função de horários livres e buffer): ensaio com ROLLBACK, depois aplique antes do deploy (passo 2). Guarde os NOTICE (eles mostram o corpo da função de 3 argumentos que está no ar, e esse corpo não existe em arquivo nenhum). (plano 03)
  - Rode a 39 de novo depois do deploy do código. Isso remove linhas de deslocamento que o código antigo gravou no meio.
  - Por quê antes do deploy: reservas `post_construction` precisam do CHECK alargado.
  - Hoje as chamadas de `/api/carol/query` e `/api/slots` provavelmente falham com PGRST203. A 39 corrige.
- [ ] Migração 40 (índice das recorrências): ensaio com ROLLBACK e aplique junto com o deploy. Por quê: `runRecurrencesNow` roda em três telas. (plano 04)
- [ ] Migração 41 (contratos): aplique antes do deploy (passo 2). Por quê: ela cria `contratos.enviado_em`. Sem ela, todo envio entrega o SMS e depois mostra falha. (plano 04)
  - Antes, olhe os `contratos.numero` existentes. A função antiga usava ano+1 como sequência (procure `CPC-<ano>-<ano+1>`).
  - Ensaio com ROLLBACK.
- [ ] Migração 42 (triggers e views de status): ensaio com ROLLBACK e leia os NOTICE. Os ledgers não dizem quando aplicar. Por quê: ela substitui 2 funções e 3 views só com o texto do repositório. O ensaio é o primeiro teste real. (plano 04)
- [ ] Migração 43 (configurações): antes de aplicar, compare as duas linhas de buffer com o SELECT do cabeçalho do arquivo. Por quê: a tela Sistema pode estar mostrando o valor órfão (30) enquanto a função de horários usa a linha certa. (plano 04)
- [ ] Migração 44 (view `v_clientes_inativos` sem clientes arquivados): aplique depois da 33 e da 42. Se ela abortar, o texto da view ao vivo é diferente: adicione `AND c.deleted_at IS NULL` à mão. (plano 04)
- [ ] Confira se a tabela `notificacoes` aceita as novas linhas `visit_reminder`. Opcional: crie um índice único em (`template`, `dados->>'appointment_id'`) para dois cron rodando juntos não mandarem SMS duplicado. (plano 04)

### 3. Variáveis e configuração do servidor

- [ ] Defina `TRUST_PROXY=1` no Easypanel. Depois confira uma vez em produção que o IP muda de visitante para visitante. Por quê: a regra de IP usa o último item de `x-forwarded-for`, que só está certo se o proxy do Easypanel for o último salto. (plano 01)
- [ ] Se houver Cloudflare na frente, defina também `TRUST_CLOUDFLARE=1`. Por quê: só com `TRUST_PROXY=1`, todos os clientes dividem o endereço da borda e o limite por IP quebra. (planos 01 e 03)
- [ ] Confirme que `NEXT_PUBLIC_APP_URL` está com a URL pública https no Easypanel. Por quê: o conserto do redirecionamento aberto depende dela. (plano 01)
- [ ] Configure o Twilio em produção (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`). Por quê: sem ele, cliente que já existe não consegue o código por SMS e só recebe a oferta de retorno de ligação. (plano 03)
- [ ] Nunca rode o app com mais de uma réplica. Hoje `easypanel.yml` tem `replicas: 1`. Por quê: o contador de tentativas de código e os limites ficam na memória. Para escalar, é preciso um incremento atômico no banco. (plano 03)
- [ ] Publique fora do horário de movimento. Por quê: chats abertos no meio do resumo ou da identificação são reiniciados. (plano 03)
- [ ] Em um ambiente de teste, use `CHAT_MODE=full` para o teste final do Carol. (plano 03)

### 4. Conferir dados já gravados

- [ ] Antes do deploy, olhe estas linhas de `configuracoes`: `chat_enabled` (se estiver desligado, o chat some do site no deploy), `ai_greeting` (encurte, porque a pergunta de nome/telefone é anexada sozinha), `before_after_stat_region` e os textos do "Sobre". Valores antigos ("Tampa Bay", "New York and New Jersey") vencem os padrões limpos. Edite em Admin > Página inicial. (plano 05)
- [ ] Antes do deploy, procure em `configuracoes` linhas chamadas `business_name`, `business_phone`, `business_email`, `operating_start`, `operating_end` ou `chat_bot_name` que não têm gêmea `empresa_*`/`horario_*`. A consulta está em `final-fix-report.md` (plano 04). Essa linha passa a mostrar o texto padrão, inclusive no site público. (plano 04)
- [ ] Confirme que `configuracoes` tem uma linha `faq_items` (salva na tela de FAQ da home) e que `operating_days` está guardado. Sem elas, Carol responde "I don't have that information". (plano 03)
- [ ] Antes da primeira rodada de recorrências, liste `recorrencias` com `ativo=true` e `valor=0`. Desligue as que não são clientes reais. (plano 04)
- [ ] Abra cada cliente recorrente criado pelas telas antigas e defina o horário e o preço certos. Todos têm preço 0 e horário 08:00, e o gerador copia isso para cada visita. (plano 04)
- [ ] Confirme que `recorrencias.duracao_minutos` existe no banco ao vivo. (plano 04)
- [ ] Procure clientes duplicados por telefone em `clientes`. Por quê: com duas linhas no mesmo telefone, o cliente fica "desconhecido" no chat. (planos 02 e 03)
- [ ] Veja leads de lista de espera ou fora de área que têm `endereco_completo` preenchido (status waitlist/out-of-area). Por quê: ainda podem ser agendados pelo admin ou por um chat novo. (plano 03)
- [ ] Clientes cadastrados com vários dias da semana, para quem o job antigo criou só um dia: adicione à mão as visitas que faltam. Por quê: os outros dias só entram depois da última visita já gerada (até ~90 dias). (plano 04)
- [ ] Visitas já geradas nunca mudam quando dias, horário ou preço da recorrência mudam, quando se põe data final ou quando se desliga. Conserte ou apague as visitas futuras à mão. (plano 04)
- [ ] Clientes arquivados: lembretes ainda saem para as visitas que sobraram até você cancelar. Não há tela de restaurar (restaurar = limpar `deleted_at` à mão). Quem arquivado escreve no chat de leads vira cliente NOVO com o mesmo telefone. (plano 04)
- [ ] Quando um lead do chat é convertido e o telefone já é de outro cliente, o cliente antigo é reativado e o lead fica no hub. Descarte esse lead à mão. (plano 02)
- [ ] Confirme que `financeiro.forma_pagamento` aceita nulo no banco ao vivo. (plano 04)
- [ ] Confirme que `convertido` é o único status de lead convertido em `contact_leads`. Confirme o join de feedback com `agendamentos` sob RLS. Confirme a tela "Receita por dia da semana", que lê `agendamentos.valor_final`. (plano 04)
- [ ] Confirme que `agendamentos.tipo` é NOT NULL no banco ao vivo. Por quê: o limite de visitas e a revisão pós-insert não enxergam uma linha com `tipo` nulo. (plano 03)

- [ ] Confirme que `tracking_meta_test_event_code` está vazio em produção, a menos que você esteja testando eventos. Por quê: ele ainda vai no objeto de configurações que chega ao navegador. É um código de teste da Meta, não uma credencial. (plano 05)

### 5. Decisões de negócio

- [ ] A primeira visita de um cliente novo é a visita grátis de 60 minutos (`service_type: 'visit'`) ou uma limpeza completa? Hoje Carol diz "Your first visit is free" e depois marca limpeza completa. (plano 03)
- [ ] Se sábado (ou outro dia) está fechado nas configurações, Carol ainda marca. Só o domingo é recusado. Você quer recusar outros dias? (plano 03)
- [ ] Qual é a política de cancelamento real: 24h com taxa ou 48h sem taxa? Escreva a política no FAQ do admin. A página Terms mostra o que o FAQ diz (padrão: 48h, sem taxa). (plano 05)
- [ ] Recorrência "mensal" significa mesma posição no mês (2ª terça) ou a cada 4 semanas? Hoje é a mesma posição no mês. (plano 04)
- [ ] Uma visita concluída deve promover um lead a cliente? Hoje o lead continua `lead` até ser convertido à mão. (plano 04)
- [ ] O preço das visitas de recorrência de um contrato é o valor final com desconto (como está) ou o preço de lista? Reverter é uma linha. (plano 04)
- [ ] O que os botões do site devem dizer quando o chat está desligado? Hoje eles rolam até o formulário de contato (`#contact`), e o texto continua "Talk to Carol". Os links de telefone do topo e do rodapé ficam. (plano 05) (substitui decisão anterior: antes abriam o app de SMS)
- [ ] Pushes no master devem montar a imagem Docker e publicar pelo GitHub Actions? Hoje o deploy é só manual. Para ligar, remova as duas linhas `if: github.event_name == 'workflow_dispatch'` de `.github/workflows/deploy.yml`. Depois, abra um PR de teste para ver o CI verde. (plano 05)
- [ ] Em produção com `CHAT_MODE=lead`, o modo do chat fica "assado" nas páginas `/privacy` e `/terms` no build. O primeiro visitante de cada uma, depois de o container subir, vê o modo do build. A cura é `await connection()`, e ela custa as páginas estáticas. Você decide. (plano 05)
- [ ] O `RawHtmlInjector` (`tracking-provider.tsx:46-75`) roda os scripts que você colou duas vezes em desenvolvimento (strict mode). Em produção roda uma vez por montagem do layout público. Pôr uma guarda muda o comportamento de remontagem. Você decide. (plano 05)
- [ ] Confirmar cada frase abaixo. Os valores vêm do código quando o banco não tem nenhum. (plano 05)

  | Onde | O que afirma |
  |---|---|
  | `app/(public)/terms/page.tsx:39` com `lib/business-config.ts:230` | Cancelamento: a resposta padrão do FAQ "48-hour notice, no fees" agora aparece como regra. Os Termos antigos diziam 24 horas com taxa. Confirme primeiro. |
  | `app/(public)/privacy/page.tsx:18`, `terms/page.tsx:18` | "Last Updated: December 21, 2025", fixo, enquanto o texto dos Termos agora muda com o FAQ |
  | `privacy/page.tsx:24,51`; `terms/page.tsx:74` | Atua e é regido pela lei da Carolina do Norte ou da Carolina do Sul |
  | `privacy/page.tsx:36,58` | Processadores de pagamento de terceiros, nenhum dado de cartão guardado, ferramentas de CRM |
  | `privacy/page.tsx:49,68` | Promoções; cancelar inscrição por e-mail. Não diz nada sobre SMS, logs de chat nem os pixels de anúncio do site |
  | `terms/page.tsx:31` | Limpeza residencial e comercial |
  | `terms/page.tsx:38` | Pagamento na conclusão; cartões e pagamentos eletrônicos |
  | `terms/page.tsx:40` | Taxa de "lock-out" (não conseguir entrar) |
  | `terms/page.tsx:60` | Garantia de nova limpeza em até 24 horas |
  | `terms/page.tsx:67` | "Fully insured" |
  | `components/landing/hero.tsx:66` | "schedule a visit, usually within 5 minutes". É falso no modo lead e com o chat desligado |
  | `hero.tsx:92`, `testimonials.tsx:56`, `trust-badges.tsx:14` | Nota de reserva 4.9 |
  | `trust-badges.tsx:19` contra `lib/business-config.ts:280` | "5+ Years" contra "over 2 years" |
  | `trust-badges.tsx:24-25`, `lib/business-config.ts:226` | Equipe com antecedentes checados (background-checked) |
  | `trust-badges.tsx:29-30`, `lib/business-config.ts:234` | "No contracts, pause anytime". O app tem assinatura de contrato |
  | `lib/business-config.ts:198`, `:316` | "150+" avaliações e o subtítulo da nota |
  | `lib/business-config.ts:203`, `before-after-carousel.tsx:162`, `before-after.tsx:11` | 500 casas |
  | `lib/business-config.ts:177-179`, `components/landing/footer.tsx:78-79,83` | Telefone e e-mail padrão |
  | `lib/business-config.ts:183,218,270,340`, `components/landing/cta-section.tsx:28` | Cidades (Fort Mill, Charlotte) |
  | `lib/business-config.ts:246` | Os produtos de limpeza são do cliente por padrão |
  | `lib/business-config.ts:262,269` | "Make it right", sem custo |
  | `lib/business-config.ts:317-335`, `components/landing/testimonials.tsx:11-30` | Depoimentos marcados "Verified Review" |
  | `lib/business-config.ts:352`, `components/landing/pricing.tsx:127` | Orçamento em menos de 5 minutos |
  | `lib/business-config.ts:355,360` | "Free estimate 24/7", "available 24/7" |
  | `lib/business-config.ts:363-365`, `app/api/carol/query/route.ts:314` | Horário de funcionamento. Carol diz segunda a sábado, vindo do código |
  | `components/landing/how-it-works.tsx:11,17,23` | Os três passos e suas promessas |
  | `components/landing/services.tsx:13,23`, `:18,28,37,46` | "Most Popular", "Best Value" e as listas de itens |
  | `components/landing/whats-included.tsx:12-27` | O que uma limpeza inclui |
  | `components/landing/header.tsx:133-144`, `footer-contact-links.tsx:59-70` | O número da empresa está no WhatsApp |
  | `hooks/use-lead-chat.ts:116` | "free evaluation visit", "no-commitment quote" |
  | `app/layout.tsx:19` | "Professional cleaning, instantly scheduled." |
  | `lib/ai/replies.ts:79-80` | A assistente se chama Carol, não importa o que `ai_name` diga |
  | cartões de `components/landing/pricing.tsx` | Os preços aparecem como guardados em `pricing_config` |
  | página de login (ledger linha 74; não reli) | "4.9★" e "150+" |
- [ ] Recomendação: no passo em que a Carol oferece uma ligação de retorno, trocar o texto livre por botões (Sim / Não, e opções de horário). Por quê: quatro rodadas de correção mostraram que frases livres nesse passo não fecham com listas de palavras; os casos que sobraram estão na Parte 2. (plano 05)
- [ ] Anos de experiência: o selo diz "5+" e a bio diz "over 2 years". Qual vale? (plano 05)
- [ ] Papel `manager`: agora não entra mais no painel, mas `evolutionService.ts:102` ainda notifica managers. Está certo? (plano 01)
- [ ] Quando dois clientes ativos têm o mesmo telefone (aborto da migração 37), qual deles fica? (plano 02)

### 6. Testes manuais depois do deploy

- [ ] Depois da migração 35: abra `/`, `/privacy` e `/terms` sem login. Abra Agenda, Clientes, Financeiro e Analytics como admin. (plano 01)
- [ ] Depois da 35: confira que os pixels (Meta e GA) ainda recebem as chaves `tracking_*` de `configuracoes`. Por quê: a lista branca pode ter cortado a leitura anônima. (plano 01)
- [ ] Depois da 36: troque o logo e o avatar como admin. (plano 01)
- [ ] Confira em produção que o IP muda por visitante (veja `TRUST_PROXY`). (plano 01)
- [ ] Chat de leads, em 375px: mande 3 mensagens e recarregue (a conversa continua, sem nova saudação). Desligue a rede, mande, ligue e reenvie o mesmo texto. Complete um lead e diga "no" (despedida visível ~3 s). No iPhone, o campo não dá zoom. (plano 02)
- [ ] Formulário de contato: envie com 8 dígitos (erro em inglês no campo). Cole "+1 803 792 1351" (o campo mostra (803) 792-1351). Um envio válido gera agradecimento, UMA linha em `contact_leads` e UM evento Lead (tracking_events e Meta pixel helper, mesmo event id). (plano 02)
- [ ] Hub de leads: mude um lead do chat para "contatado" e recarregue. Converta um lead de formulário cujo telefone já é cliente (sem duplicar). Veja que o widget do painel mostra um lead do chat. (plano 02)
- [ ] Conversas de teste do Carol com `CHAT_MODE=full`: cliente novo (a visita só aparece depois do "yes"), cliente existente (pede o código), um cancelamento, um reagendamento. Faça mais uma com o SMS desligado. Teste a etapa do código com um telefone real depois do deploy. (plano 03)
- [ ] Teste ao vivo do Carol: `$env:CAROL_LIVE_EVAL='1'; npm test -- lib/ai/__tests__/carol-live.eval`, três vezes, com `OPENROUTER_API_KEY` no shell. Depois decida o modelo de produção. Ele nunca rodou ao vivo. (plano 03)
- [ ] No chat, aceitar a ligação de retorno e responder o horário com frases como 'not in the morning', 'no rush', 'no, it's too late'; e recusar com 'I don't want a call, it's too late'. Conferir o que foi gravado. (plano 05)
- [ ] Rode `npm run dev`, abra a home e o chat uma vez. O strict mode roda os efeitos duas vezes em desenvolvimento, e os scripts que você colou rodam duas vezes só em dev. (plano 05)
- [ ] Confirme que o HTML construído tem as respostas do FAQ e o `og:url` de cada página. (plano 05)
- [ ] Em Admin > Agenda, confira que os vizinhos de uma visita ficam bloqueados pelo buffer. A tela nunca chama a função, então confira também pelo Carol ou por `/api/slots`. (plano 03)
- [ ] Depois do deploy, salve uma recorrência e confira que as visitas são criadas. (plano 04)
- [ ] Passeio no admin: confira as checagens de navegador dos tasks T1, T3, T6, T8, T9, T10, T12, T13, T15 e T16 do plano 04. Inclua o modal de Pricing em inglês. Confira que `/admin/analytics` faz cerca de 18 chamadas (aceito). (plano 04)
- [ ] Confira se o lembrete do dia seguinte sai depois do deploy. (plano 04)
- [ ] Clique por Agenda, Clientes, Serviços, Equipe e Analytics depois da limpeza de lint. Efeitos foram religados com `useCallback` e só foram checados por tipos, testes e build. (plano 05)
- [ ] Abra o admin e veja que o submenu Configurações não tem link morto (foram removidas as páginas duplicadas `configuracoes/servicos`, `addons`, `equipe`). (plano 05)
- [ ] `curl` dos cabeçalhos em `/`, `/api/health`, uma resposta 429 e um redirect. Os comandos estão em `task-8-report.md`. (plano 05)
- [ ] `curl` para título, `/robots.txt` e `/sitemap.xml`, todos com 200. Comandos em `task-4-report.md`. (plano 05)
- [ ] `docker build` e confira que `/_next/image` responde 200 em avif/webp. Na aba Network, a seção antes/depois fica abaixo de 600 KB. No celular, teste a rolagem vertical sobre o slider e o arrasto horizontal. Comandos em `task-5-report.md`. (plano 05)
- [ ] Troque o telefone no admin e recarregue a home. Faça também o `curl` e a aba Network do task 3. (plano 05)
- [ ] Teste a 375px e a 1280px: menu a partir de `/privacy`, toques em Call e Text, e a página de assinatura sem a bolha do chat. (plano 05)
- [ ] No GA4, veja Enhanced measurement > Page views > "page changes based on browser history events". Ligado, uma troca de rota pode contar 2 `page_view`. (plano 05)
- [ ] Depois do deploy, olhe os logs para o evento do limite global de 30 códigos/hora. (plano 03)

### 7. n8n e integrações

- [ ] ANTES do deploy: em todo nó HTTP do n8n que chama `/api/webhook/n8n`, adicione o cabeçalho `x-webhook-timestamp` = `{{$now.toISO()}}`. Sem ele, as chamadas respondem 401. (plano 01)
- [ ] Qualquer fluxo do n8n que use a chave anon perde as escritas depois da migração 35. Revise antes de aplicá-la. (plano 01)
- [ ] Descubra quem faz ping em `sistema_heartbeat`. Depois da 35, o UPDATE anon vira só admin e esse ping atualiza 0 linhas em silêncio. (plano 01)
- [ ] Em `/api/carol/actions`, `cancel_appointment` agora exige `client_id` (400 sem ele; o antigo `cliente_id` é rejeitado). Responde 404 para não achado e 500 em erro. (plano 03)
- [ ] Quem chama `/api/carol/actions` deve mandar um horário que esteja na grade de horários. (plano 03)
- [ ] `update_lead` em `/api/carol/actions` responde sucesso (HTTP 200) mesmo para `not_found` ou sem mudanças. Confira que nada depende do id de evento antigo `lead_chat_<id>`. Admins com a notificação `newAppointment` recebem WhatsApp quando um reagendamento não consegue remover a visita antiga. (plano 03)
- [ ] Veja se algum leitor fora do repositório (n8n) usa `operating_days`, `notification_*` ou `booking_*`. Isso não foi checado. (plano 04)
- [ ] Confirme que nenhum caller externo (n8n, pg_cron) usa as rotas `slots`, `config/public`, `chat/status`, `tracking/config`, `pricing`, `carol/*`. Nenhuma rota foi apagada por isso. (plano 05)

### 8. Limpeza depois

- [ ] Depois de girar a chave, apague os arquivos `*.diff` de revisão em `.superpowers/sdd/`. Eles contêm credenciais apagadas. (pedido do controlador; os ledgers só dizem que as credenciais estão no histórico do git)
- [ ] Confirme que nenhum cron do servidor chama algo em `scripts/`. Se não chamar, apague tudo lá, exceto `backup.sh`. (plano 05)
- [ ] Desinstale o `dotenv` (`npm uninstall dotenv`) depois de limpar `scripts/`. Os outros oito pacotes já foram removidos. (plano 05)
- [ ] Regenere `types/supabase.ts` com `npm run db:generate` (precisa do Supabase CLI). O arquivo está velho (cerca de 10 das 27 colunas de `clientes`). (plano 05)
- [ ] Apague as rotas mortas de `app/api` (`slots`, `config/public`, `chat/status`, `tracking/config`, `pricing`, `carol/*`) só depois de confirmar que ninguém de fora as chama. (plano 05)
- [ ] Os cinco planos estão numa só branch, `fix/05-publico-limpeza`. Decida quando juntar no `master` e quando enviar. Nada foi enviado nem mesclado. `git checkout master` desfaz a mudança de branch no seu working copy. (planos 01 e 02)
- [ ] Se o gerador de docs externo rodar de novo, ele sobrescreve o novo `CLAUDE.md`. (plano 05)

## Parte 2 — Decisões que eu tomei por você

| Plano | O que decidi | Por quê | O que custa se eu errei |
|---|---|---|---|
| 01 | Nova ordem para achar o IP: `cf-connecting-ip` só com `TRUST_CLOUDFLARE=1`. Depois, o último item de `x-forwarded-for` (com `TRUST_PROXY`/VERCEL). `x-real-ip` só se não houver XFF. Senão, 'unknown' | O proxy sempre acrescenta o último item do XFF. Os outros dois podem vir do cliente | Mais uma variável de ambiente. Se o Easypanel não mandar XFF, usa `x-real-ip` como antes |
| 01 | Task 4 deve listar toda escrita anônima feita com o cliente anon (chat, lead-chat, tracking, assinatura pública) e o cabeçalho da migração 35 lista os pré-requisitos de código | Fechar escrita anônima quebra o que não usa service role | A função pública quebra quando se aplica a 35 |
| 01 | Se a migração liga RLS numa tabela sem policy, cria `admin_all_<tabela>`. Mais uma nota de ensaio (ROLLBACK) no cabeçalho | Mantém os admins funcionando sem abortar em tabelas só do banco ao vivo | Uma policy de admin numa tabela que devia ser só do serviço (admins são de confiança) |
| 01 | Adicionei o bucket `public-assets` ao conjunto de escrita admin na migração 36 | O painel é só de admin depois do T3, então todo upload de avatar vem de admin | Um staff não-admin não poderia trocar o avatar (e já não entra no painel) |
| 01 | Aceitei 401 quando `requireAdmin` retorna null (o plano dizia 401; minha nota de envio dizia 403) | O helper só devolve null e nenhum código do cliente testa 403 | Um consumidor externo que trate 401 como "faça login de novo" entraria em loop para staff |
| 01 | Migrações 34 a 36 escritas e NÃO aplicadas. Tasks 4 e 5 descobrem as policies na hora de aplicar, com um laço em `pg_policies` | Restrição global do projeto. Falta a auditoria do banco ao vivo | Precisa ser lida contra a auditoria antes de aplicar |
| 01 | O Task 2 (dump do banco ao vivo) ficou PARADO | Sem `SUPABASE_DB_URL`, sem psql, sem CLI, MCP sem autorização. Só o Driano pode | Migrações 34 a 36 sem verificação contra o esquema ao vivo |
| 01 | "Deletar `/api/slots` e `/api/chat/status` antes da 35" foi relaxado | Já não veem nada como anon e não têm caller | Não registrado (o portão real é a checagem do n8n) |
| 01 | Uma só rodada de correções (Importantes 1, 2, 4 e menores): leitura do bucket só admin na 36, NOTICE para policies compostas, `lock_timeout`, linhas de cabeçalho velhas, `TRUST_PROXY` comentado no `.env.example` | Achados da revisão final | Mais SQL que nunca foi executado |
| 01 | Todo passo "(Driano)" e todo teste de navegador foi pulado e juntado em "Left for Driano" | Subagentes não têm acesso | Não registrado |
| 01 | Em vez de worktree, usei a branch no lugar | Worktree exigiria copiar `node_modules` e `.env` (segredos) | O seu working copy fica na branch de correção. `git checkout master` desfaz |
| 01 | A revisão da task N roda enquanto a N+1 é implementada | Economiza tempo nas 59 tasks | Um achado tardio é corrigido depois do commit da N+1 |
| 01 | Importantes 3 e 5 (lista do dono) são respondidos por UMA lista final feita pelo controlador | Evitar listas soltas | Nenhum até o deploy |
| 02 | Migração 38 escrita sem auditoria: se um CHECK existe em `clientes.status`/`clientes.origem`, troca pela união (literais antigos, valores existentes, valores exigidos). Se não existe, não cria. Nunca estreita | Não existe auditoria dos CHECKs ao vivo | Um valor permitido só por CHECK escrito à mão num formato incomum seria perdido. O NOTICE imprime a definição antiga |
| 02 | Migração 38: tirei o interruptor `app.dry_run`. Mesmo método da 35/36 (só psql, trocar COMMIT por ROLLBACK) | O interruptor falhava aberto: a configuração se perdia no pooler e o "ensaio" gravava | Você edita uma linha para o ensaio |
| 02 | Migração 38: acrescentei `'chat_carol'` aos valores exigidos de `origem` | O app grava esse valor (`carol-services.ts:642`) | Nenhum (só alarga) |
| 02 | Telefone: o SQL do plano foi corrigido (`right(...,10)` com IN(10,11) corrompia 11 dígitos que não começam com 1). Válido = 10 dígitos ou 11 começando com 1 | Restrição global | Nenhum |
| 02 | Busca por telefone mascarado usa `phoneSearchTerm`. `sendSMS` monta +1 para números normalizáveis e mantém +dígitos nos outros | Senão, buscas deixavam de casar e números de 10 dígitos viravam E.164 inválido | Nenhum registrado |
| 02 | Chat de lead convertido: se outro cliente vivo já tem o telefone, ele tem prioridade (vira `ativo`, só preenche vazios, admin vai para ele). A linha do lead fica intacta | O briefing só cobria leads de formulário. Juntar ou descartar é decisão de produto | A linha duplicada do lead fica no hub até o admin descartar |
| 02 | O banner usa a mesma busca do clique. Todo UPDATE nos dois modais termina em `.select('id')` e resultado vazio é erro | Evitar sucesso falso | Não registrado |
| 02 | Buscas por `telefone` usam `.order('created_at').limit(1)` e leem `error` | Com duas linhas no mesmo telefone, `maybeSingle` errava e entrava uma TERCEIRA linha | Nenhum |
| 02 | A incompleta (ZIP não coberto ou não checável) grava com `zip_code: null` em vez de descartar o lead. Substitui a decisão anterior de recusar | Quem forja pode omitir o ZIP de qualquer jeito. Uma falha do banco custava o lead | Um lead parcial de fora da área aparece no hub sem ZIP (substitui decisão anterior) |
| 02 | Qualquer linha existente com status diferente de `ativo` dispara o aviso ao dono (completo e incompleto) | O plano listava só quatro status e ex-clientes ficavam sem aviso | O dono recebe um aviso para cliente pausado/cancelado que voltou (desejado) |
| 02 | Limite pós-salvamento do chat virou `=== 3` (uma frase pronta e depois o modelo responde de novo) | O laço respondia "yes" com a mesma pergunta para sempre | As chamadas ao modelo pós-save ficam limitadas só pelo limite por IP |
| 02 | Nome: a capitalização do visitante vence. Se os nomes diferem por mais que caixa e o visitante digitou o nome do modelo, o do modelo vence. Lista de saudações PT/ES entra em `NOT_NAME_WORDS` (substitui a decisão anterior de "lista literal" e a do T10-name) | O revisor mostrou "Pricing" ganhando de "Maria Silva" digitado | Quem tem o nome mal lido pelo modelo fica com a versão do modelo |
| 02 | Removi `dias`, `dia`, `tarde`, `noite` da lista de palavras-que-não-são-nome, direto, sem nova revisão | Revisão provou que isso rejeitava "Ana Dias" | Só essas quatro palavras mudaram. "Bom dia"/"Boa tarde" ainda bloqueados por bom/boa |
| 02 | Lista de palavras proibidas como nome ficou literal. Padrões explícitos divididos: forte (`my name is X`) e fraco (`i'm/i am/this is/it's X`, só 1 a 3 palavras, com regras) | A lista do briefing não rejeita "I'm looking for a cleaner" | "i'm maria" em minúsculas, dito antes de perguntar o nome, não é capturado pelo código. "I'm not sure" respondido à pergunta do nome vira nome |
| 02 | T3-1: o plano de usar o texto inteiro como telefone só vale se a mensagem só tem caracteres de telefone | A fórmula do briefing transformava um endereço em telefone | Nenhum conhecido |
| 02 | T3-2: ZIP rejeitado só conta se for da mensagem ATUAL. Um ZIP do histórico ainda pode confirmar | O texto do briefing relia o ZIP mais novo do histórico e derrotava o L3 | Depois de um ZIP rejeitado, uma mensagem sem relação não conta como segunda rejeição (Carol pergunta de novo) |
| 02 | T3-3: apóstrofo opcional nos padrões fracos (i'm/im, it's/its) | Regressão contra o código antigo | "Its Monday" vira nome (aceito) |
| 02 | Fecho do chat: 'nothing', 'none', 'done' só casam exatos ou antes de vírgula/ponto. Os demais sinais seguem a regra do briefing (sinal + espaço). Mantive a regra para `no`/`nope`/`see you`/`have a great` | O caso negativo do briefing é a intenção. Os positivos do briefing precisam do prefixo | "nothing more for now"/"done thanks" não fecha (inofensivo). Um visitante que acrescenta pedido começando com "No …" depois do save é cortado (o time liga mesmo assim) |
| 02 | Máscara do telefone do formulário: tira o 1 inicial quando passam de 10 dígitos | A regra "11 dígitos com 1 perdem o 1" era inalcançável pelo formulário | Nenhum |
| 02 | T7: corrigi os logs que imprimiam `String(err)` do JSON.parse (agora só nome do erro e tamanho). Renomeei as chaves booleanas. `twilio.ts:20` só loga o tamanho do corpo | Mesma porta de vazamento de dados pessoais, no caminho das notificações | Nenhum |
| 02 | T10: restaurei seis comportamentos como testes curtos em um segundo describe | A "conversa única" do briefing não podia custar cobertura que estava verde | Nenhum |
| 02 | T10-name: comparação exata de nome (`ctxName !== args.name`), com teste. Depois foi REVISADO na linha de nome acima | Os valores do servidor vencem | Nenhum |
| 02 | Correção final: só os itens do revisor mais M1 (travada por endereço longo) e M3 (telefone de admin em logs). O resto dos menores fica parado | Os dois que podem travar ou vazar | M4 texto bruto de erro ao visitante, M6, M7 dropdown "Convertido" sem busca de duplicado, M9, M13, M14 podem morder antes de alguém pegar |
| 02 | Resíduos parados: R2 (padrão de endereço casa "3 bed"), R3 (`save_lead` ignorado em turno de fallback), R4, aviso duplicado de lead que volta | Nenhum perde um lead | Alguns leads chegam como incompletos em vez de completos |
| 02 | Ordem: T8 e T9 antes do T7 | T7 mexe no arquivo que a revisão do T5 podia reabrir. Os arquivos de T8/T9 são separados | Nenhum |
| 02 | Branch fix/02-leads sai de fix/01-seguranca, não do master | O plano 02 depende do 01 e nada foi mesclado | As branches precisam ser mescladas na ordem 01 → 02 |
| 02 | T5-4: autorizei estender o mock em `lead-chat-flow.smoke.test.ts` (só o mock) | O mock não tinha `.order().limit()` e o T10 reescreve o arquivo | Nenhum |
| 03 | Migração 39 escrita pelo `schema.sql` e migrações 14 e 25. CHECK de `agendamentos.tipo` ganha `post_construction` com bloco sem estreitar (R6) | A auditoria ao vivo nunca rodou | A função ao vivo pode ser diferente. O ensaio mostra antes de gravar |
| 03 | R7: o auto-teste da 39 liga `plpgsql.check_asserts`, cria seu próprio cliente descartável e é desfeito por uma exceção `rollback-ok` | O esboço do plano usava `LIMIT 1` e asserts desligáveis | A migração aborta no auto-teste e nada muda |
| 03 | T5: a função mantém o nome do argumento AO VIVO `p_duracao_minutos` (default 180) e o filtro `.neq('tipo','deslocamento')` | Migração e deploy podem ir em qualquer ordem sem interrupção de agendamento | O nome difere do texto do plano. Nada mais lê |
| 03 | T5: visita sem equipe bloqueia todo pedido, com ou sem equipe | Visitas do chat não têm equipe. Pela regra literal, o primeiro pedido com equipe ofereceria horários em cima delas | Com várias equipes em paralelo, uma visita sem equipe bloqueia todas até ser atribuída |
| 03 | R8 emendado: o `cancel` da rota actions exige `client_id` (nome das outras ações), não `cliente_id`. 400 sem ele | S15: cancelar só a própria visita. Cancelar só por id era o buraco | Um fluxo do n8n que manda só `appointment_id` passa a receber 400 |
| 03 | R9: `verify_code_hash` e `verify_expires_at` saem do contexto antes de serem logados ou devolvidos | Um código de 6 dígitos tem hash adivinhável | Só admins veriam o hash de qualquer jeito |
| 03 | T8: em VERIFY_PHONE, toda mensagem sem o código certo que não é reenvio conta como tentativa errada. Código expirado não custa tentativa. Reenviar zera. Não há volta ao COLLECT_PHONE | Comportamento fechado mais simples numa etapa de segurança | Quem digitou o telefone errado termina na oferta de retorno de ligação |
| 03 | T8 C1: a tentativa errada é gravada na sessão ANTES de comparar, e sem veredito se a gravação falha. O schema recusa caracteres de controle | O limite de 3 chutes não pode depender de uma gravação sem garantia | Uma falha do banco na etapa do código obriga o cliente a digitar de novo |
| 03 | T8 C1: o contador vale para UM processo (leitura-modificação-escrita atrás de fila em memória) | Deploy de um container só | Com mais de uma réplica, chutes em paralelo contornam o contador |
| 03 | T8 I2+I3: a identidade (cliente_id, conta, verificação) é descartada se a sessão ficou ociosa 24 h ou se está "returning" sem `phone_verified` | Fechar sessões abertas antes do deploy | Quem volta numa aba antiga identifica de novo. Cliente no meio do chat no deploy recomeça |
| 03 | T8 I1: `/api/chat` responde só message, session_id, state, timestamp, conversion | É o que o widget lê | Algo de fora que lia `metrics` dessa rota deixa de receber |
| 03 | T8 I5: limite global em memória de 30 códigos/hora (sem limite por IP) | Por IP viraria teto do site todo quando os cabeçalhos do proxy não estiverem configurados | Quem quiser pode esgotar os 30 e mandar clientes que voltam para a oferta de retorno de ligação (sem exposição de dados). Aceito |
| 03 | T8 I4: o bloqueio de 3 códigos/hora/telefone foi aceito como limite do plano. O bloqueado recebe a oferta de retorno de ligação | Limite do plano | Alguém que sabe o telefone de um cliente pode mantê-lo na via de retorno de ligação |
| 03 | T4: o limite de visitas futuras só conta visitas com `recorrencia_id IS NULL` | O limite existe contra abuso do chat, não para bloquear quem tem plano | Um cliente recorrente pode somar até 3 visitas extras pelo chat |
| 03 | T4: sem migração, a idempotência é: se o horário não está aberto e há visita não cancelada do MESMO cliente na mesma data e hora, conta como esta reserva e devolve `created` com o id | Evitar duplicar numa nova tentativa | Quem quer uma segunda visita exatamente no mesmo horário não consegue pelo chat |
| 03 | T4: em `existing` no CREATE_LEAD, o endereço e o ZIP desta conversa são salvos na linha do cliente | O que o cliente confirmou deve ser o que fica gravado | O endereço antigo é trocado pelo digitado no chat |
| 03 | T4: "no" ou correção no resumo com `booking_id` antigo (visita do código anterior) cancela essa visita e limpa `booking_id` | Sessões abertas no deploy | Nenhum depois do primeiro dia |
| 03 | T4: a resposta de conflito segue o briefing (`time_not_available` com a lista nova). Retirei a decisão anterior "booking_conflict + pergunta normal" | O briefing é a intenção | Nenhum |
| 03 | T4: o terceiro erro no COLLECT_PREFERENCE vai para a confirmação com o canal padrão | A visita já existe. Uma oferta de ligação esconderia o "You're all set" | Desvia da regra literal de 3 tentativas num estado |
| 03 | R4: o T4 remove a linha falsa de deslocamento e o T5 confirma e é dono do SQL | As duas tasks reclamavam o mesmo trabalho | Nada no código. A migração 39 precisa estar no mesmo deploy, senão falta o buffer de deslocamento |
| 03 | R5: o T4 atualiza todos os chamadores de `createAppointment`, inclusive `app/api/carol/actions/route.ts` | O plano só listava os arquivos de handlers | Os consumidores da rota (n8n/API) veem o corpo da resposta mudar |
| 03 | R1: `isFutureDate` continua valendo hoje ou depois, só troca o relógio por `todayNY()`. `validDate` é o único que recusa hoje | O plano só diz "passam a usá-la" | Uma visita no mesmo dia poderia ser oferecida por um caminho que pule `validDate` |
| 03 | R2: `generate` mantém um terceiro parâmetro opcional ignorado | A restrição global manda não mudar a assinatura (~100 chamadas) | Um parâmetro morto para apagar depois |
| 03 | R3: durante a reescrita, o portão por task é testes da própria task verdes, `tsc` limpo e nenhuma suíte NOVA vermelha fora dos `flow-*`. A suíte completa só precisa ficar verde do T7 em diante | O plano T3 passo 5 | Uma regressão num teste de fluxo antigo se esconde até o T4/T7 |
| 03 | R10: os registros de chamadas ao modelo são coletados por `process()` e não numa lista compartilhada | Um só objeto `CarolLLM` atende várias sessões | O log de uma sessão mostraria chamadas de outra |
| 03 | R11: o T11 escreve a suíte ao vivo (pulada por padrão) e NÃO a roda | Precisa da chave do OpenRouter e manda prompts a um serviço externo. Regra da casa: sem chamar serviços externos com as chaves do dono | As expectativas da suíte nunca foram checadas contra um modelo real até você rodar |
| 03 | Carregado do plano 02: `extractPhoneFromText` ganha limite de dígitos no T1, com um teste | Estava parado para o plano 03 | Uma sequência longa de dígitos (número de pedido) que era lida como telefone agora é ignorada |
| 03 | Importante 6 aceito como estado intermediário (respostas descrevem o que as tasks 4 e 7 trazem) | `fix/03-carol` só é mesclada inteira | Se alguém publicar no meio, Carol pergunta "Should I book it?" depois de reservar |
| 03 | T2, rodada 1: todo texto ao cliente nos handlers passa para `REPLIES`. O revisor tinha 15 pontos. Alguns foram para outras tasks | A linha de arquitetura do plano ("Toda resposta sai de REPLIES") | A mudança mecânica de ~30 textos aumenta a superfície de revisão sem mudar comportamento |
| 03 | T3 C2: número solto no COLLECT_TIME é HORA, nunca posição na lista (só as palavras first/second/third/last) | A lista mostrada não é numerada e "2" é ambíguo com 2 PM | Um cliente que responde "1" querendo o primeiro horário é perguntado de novo |
| 03 | T3 I2: o modelo NÃO é consultado para sim/não nas 3 confirmações que gravam (resumo, cancelar, reagendar). Em outros lugares, só a opção exata conta | "Não entendida repergunta; nunca cria, cancela nem altera nada" | Um jeito incomum de dizer sim custa uma mensagem a mais |
| 03 | T3 I1: palavras de polaridade são por pergunta (cancel = sim em CONFIRM_CANCEL, etc.) | Evitar cancelar sem querer | Nenhum conhecido |
| 03 | T3 I4: um endereço novo precisa de ZIP. O ZIP segue o endereço. A checagem de cobertura do novo ZIP foi para o T9 | Evitar ZIP velho | Quem se mudou para fora da área ainda pode agendar até o T9 |
| 03 | T3: "no worries", "no problem", "that's fine", "it's fine" valem `null` (pergunta de novo) em CONFIRM_CANCEL e CONFIRM_RESCHEDULE | Num passo que cancela, uma expressão que pode significar "deixa pra lá" não pode agir | Uma mensagem a mais |
| 03 | T3: `classifyIntent(message, options, opts?)` mantém o terceiro parâmetro opcional `{ exact }` | Só o sim/não precisa de casamento exato e não quebra chamadores | Nenhum para chamadores |
| 03 | T3: nas 3 confirmações que gravam, só a gramática fechada vale (interjeição + frase da lista + cortesia). O resto é não/correção/nulo, nunca sim. Sim/não sem gravação mantém o parser permissivo | Três rodadas de remendos de lista abriram um falso sim a cada uma | "sure thing boss" pergunta de novo |
| 03 | T3: no resumo/cancelar/reagendar, mensagem em forma de pergunta (começa com is/are/can/will…) ou "I'm fine/ok/good" dá `null` | Um falso "pergunta de novo" é sempre aceitável, um falso sim nunca | "would you book it please" pergunta uma vez mais |
| 03 | T3: negadores casam sem apóstrofo (cant, dont, wont, never, no longer) para sim/não, hora e data | Evitar que "cant" escolha horário | Nenhum conhecido |
| 03 | T3: o passo de hora de ligação solta a guarda de "or"/negador | A hora é só uma dica para uma pessoa | Um horário negado pode ser guardado como dica |
| 03 | T3: "go ahead" e "do it" SÃO sim em CONFIRM_CANCEL/CONFIRM_RESCHEDULE. Emoji: 👍 👌 ✅ valem sim, carinhas amigáveis são ignoradas, qualquer outro pictograma ou ponto de interrogação em símbolo faz a resposta não-sim | Respondem a pergunta com clareza. Uma lista de emojis de recusa nunca fecha | "yes 🎉" pergunta de novo |
| 03 | Adjudicação no limite de rodadas: `yea right`, `yeah right`, `sure right`, `that is correct right` ficam como sim | Sarcasmo sem emoji ou "?" em resposta a "shall I book/cancel it?" não é realista e o resumo acabou de ser mostrado | Um cliente sarcástico recebe uma reserva/cancelamento que pode desfazer em seguida ou por telefone |
| 03 | T7: reagendar para um horário que sobrepõe a própria visita antiga no mesmo dia continua indisponível | O comportamento seguro mais simples (a função de horários não exclui uma visita) | O cliente escolhe outro horário ou pede retorno de ligação |
| 03 | T7: se a nova visita foi criada e a antiga não pôde ser cancelada, mantém a nova, avisa que o time remove a anterior, loga só ids | Desfazer uma reserva confirmada é pior que uma duplicada visível | Uma visita extra na Agenda até alguém cancelar |
| 03 | T7: `createAppointment` não conta a visita de `reschedule_from_id` no limite de 3 futuras | Senão, quem está no limite nunca reagenda | Nenhum visto |
| 03 | T7: CONFIRM_CANCEL/RESCHEDULE mantêm `parseConfirmation` (gramática fechada), embora o briefing diga `parseYesNo` | O ruling do T3 prevalece | Nenhum |
| 03 | T6: o horário no FAQ inclui `operating_days` quando guardado (sem padrão) | Senão "open on Sunday?" contradiz `date_is_sunday` | Se a forma guardada for inesperada, os dias simplesmente são omitidos |
| 03 | Segunda frente: worktree `.worktrees/03-carol-b`, branch fix/03-carol-b, para T6 e T10 e depois T11 | Você pediu mais frentes em paralelo | Mais um merge local (`carol-services.ts` e `query/route.ts` mexidos dos dois lados) |
| 03 | (Estado final) A rodada de correção terminou em a06033c e a re-revisão aprovou tudo. Os achados B1 e B2 (novos) foram para o plano 05. A decisão da linha 213 foi revogada (já listada acima). Uma rodada final de correções leva C1, C2, I1 a I8, I10 (parte `order`+`limit`) e as linhas baratas (guarda de número/URL no FAQ, prompt de hora com horários abertos, `parseYesNo` para `pending_callback`, M1, M9, higiene de logs, 10 dígitos na etapa do código não custa tentativa) | Pequenas e em costuras que o revisor rastreou | Um diff de correção maior para a única re-revisão |
| 03 | Estreitei a linha do plano "ASK_CALLBACK_TIME + qualquer texto -> SCHEDULE_CALLBACK": só mensagem vazia, sim ou hora de relógio avança. Recusa ou negação não grava nada. O resto vai para detecção de intenção | O estado agora é alcançado por dez ofertas de sim/não | Quem responde a uma oferta com frase sem relação precisa pedir a ligação de novo |
| 03 | I6: sem tipo de serviço, pergunta o tipo primeiro. A regra de negócio (visita grátis de 60 min ou limpeza completa) vai para você | Correção neutra | Clientes novos continuam marcando limpeza completa logo após "your first visit is free" (como antes) |
| 03 | A decisão da linha 213 (visita movida NÃO leva duração, adicionais e preço) foi REVOGADA. Agora leva | O revisor mostrou que uma limpeza de 300 min vira 180 min sem preço e a busca de horário permite sobreposição | Uma visita movida mantém preço/equipe que o admin talvez quisesse zerar (substitui decisão anterior) |
| 03 | Fica para a integração no branch do plano 05, não para a rodada: `.is('deleted_at', null)` nas buscas por telefone, logs de `app/api/notifications/send`, código morto M12, `/api/carol/query` M13 | Os arquivos pertencem a outra branch | Mais um commit pequeno depois do merge |
| 03 | T8: qualquer resíduo da re-revisão do T8 entra na rodada final em vez de uma terceira rodada | O diff da rodada 2 é de três itens e a revisão da branch cobre o mesmo código | O revisor final leu um HEAD que podia ainda ter um desses três itens |
| 03 | T9 NÃO leva: carregar duração/adicionais/preço da visita movida, segunda reserva reutilizando o serviço da primeira, o segundo evento Schedule de turno perdido. (A parte da visita movida foi revogada acima) | Cada um pede uma mudança maior que uma task de pontas soltas | Os outros dois seguem como estavam |
| 03 | T9, rodada de correção: lê a recusa primeiro nos dois handlers de retorno de ligação (vai para DETECT_INTENT, nada gravado). Retorno de ligação pendente fica no contexto até o telefone ser confirmado. A atualização de endereço roda a cobertura antes de gravar | Cada um é uma escrita errada ou um pedido de cliente perdido | Uma rodada de correção maior numa task de pontas soltas |
| 03 | T8 I5, resíduo: o limite global de 30/hora é ele mesmo um bloqueio barato, ACEITO. Não pus limite por IP | Por IP viraria um teto de poucos códigos/hora no site todo se os cabeçalhos do proxy não estiverem certos, falha pior que o ataque | Um atacante persistente mantém clientes que voltam na via de retorno de ligação hora após hora (sem dados expostos) |
| 03 | T11 (suíte ao vivo) roda já em outro worktree em paralelo ao T8, só arquivos novos | Mais frentes abertas | Mais um merge limpo |
| 03 | Sem segunda rodada de correção em fix/03-carol (a regra é uma rodada, uma re-revisão). B1 e B2 vão para a lista "deve corrigir" da rodada final do plano 05, com sua própria re-revisão | São reais, e a branch já está junta em fix/05-publico-limpeza | Os dois consertos saem uma revisão depois do resto |
| 03 | B2 consertado como o re-revisor propôs: uma hora de relógio numa oferta vinda de COLLECT_TIME/COLLECT_DATE/ASK_DATE volta para esse passo, sem gravar ligação | Um cliente que acha que marcou limpeza e só tem uma ligação é o pior resultado | Quem queria a ligação naquela hora precisa dizer "yes" antes |
| 03 | Parados: B3, B4, B5, B6 e a lista fora do escopo (terceira mensagem fora do assunto marca estado de ligação sem oferta, `createLead` casa um formato de telefone, mensagem de erro do banco devolvida à rota do n8n em `carol-services.ts:715`, qualquer resposta no passo do pet gravada com `tem_pets 'true'`, sessão com código vivo responde "type the code") | Reais, mas nenhum grava visita, cancela ou expõe conta | Uma pergunta a mais ou uma ligação que o cliente precisa pedir de novo |
| 04 | Plano 03 e 04 rodam ao mesmo tempo em worktrees separados, ambos cortados de fix/02-leads | Você pediu frentes em paralelo | O merge precisa de resolução à mão em `lib/utils.ts` (`todayNY`) e `carol-services.ts` |
| 04 | Plano 04 dividido em duas frentes depois do T1. T12 roda por último | T12 precisa de 02 e 03 dentro e mexe em muitos arquivos | Conflitos entre as duas frentes, resolvidos à mão |
| 04 | Um escritor por worktree. Revisores só leem | Evitar colisão | Não registrado |
| 04 | Merges locais entre as minhas branches fix/* (nunca no master, nunca enviadas) fazem parte do trabalho | O plano 05 precisa de base com 02 a 04 | Um merge para refazer. Nada sai da máquina |
| 04 | P1: as duas branches acrescentam o MESMO texto de `todayNY` ao fim de `lib/utils.ts` | A assinatura do T1 do plano 04 é a mais ampla | Um conflito de duas linhas no merge |
| 04 | P2: o T4 roda antes do T3 | O T3 chama a função do T4 | Nenhum |
| 04 | P3: datas do SMS ao cliente escritas `Monday, December 14` e horas `2:00 PM`, com dois helpers privados em `lib/notifications.ts` | O plano 03 fixa o texto, mas está em outra branch | O SMS mostra um estilo de data diferente do chat até alguém mudar um helper |
| 04 | P4: migrações 41 e 42 escritas pelo `schema.sql` mais as migrações do repo, com `ADD COLUMN IF NOT EXISTS`, e auto-teste com `rollback-ok` | A auditoria ao vivo nunca rodou | O ensaio com ROLLBACK mostra a diferença antes de gravar |
| 04 | P5: a rota do T11 usa `requireAdmin` como está e o teste afirma o status real para não-admin | O helper é o contrato | O teste fixa 401 onde o texto do plano dizia 403/401 |
| 04 | T5 rodada 1: grava a linha em `notificacoes` ANTES de mandar o SMS (se o insert falha, sem SMS; se o SMS falha, remove a reserva), contador `lookup_failed` separado, asserts de status | SMS duplicado ao cliente é exatamente o que o Review Focus 3 proíbe | Um SMS que falhou cuja remoção de reserva também falha nunca é tentado de novo (logado e contado) |
| 04 | Migração 44 (escrita, não aplicada) refaz `v_clientes_inativos` sem clientes arquivados | A view é o único leitor que não dá para filtrar no app | Mais uma migração para você aplicar (depois da 33 e da 42) |
| 04 | T7: `pausado` continua protegido | Só uma pessoa o define, e o trigger o desfazia na visita seguinte (mesmo defeito do `cancelado`) | Um cliente pausado que agenda de novo continua `pausado` até o admin mudar |
| 04 | T7: "intocado" = status intocado. `data_primeiro_servico` ainda é preenchido | Carol lê isso como `has_completed_services` | "Última atualização" da ficha do cliente muda quando uma visita de um cliente cancelado muda |
| 04 | T9, escopo da correção: uma pessoa por lead, perdido = só `descartado`, estado de erro substitui os cartões, `fetchAll` para contagens. Base do funil, rótulos "all-time" e o gráfico diário foram parados | São números honestos com rótulos confusos, não falsos | Uma barra do funil pode passar de 100% até alguém renomear |
| 04 | Um único `error.tsx` em `app/(admin)/admin/` (mensagem + tentar de novo) | Toda página de servidor do admin que quebra ganha uma tela usável | Uma página que queria erro próprio mostra o compartilhado |
| 04 | T11: limites da lista e da exclusão usam dias de New York via `toTimestampBounds` e não `to + 'T23:59:59.999Z'` | A restrição global de fuso `America/New_York` vale mais que o texto do briefing | Nenhum visto. A rota ainda exige as duas datas |
| 04 | T3: seção de recorrência intocada não escreve nada em `recorrencias`. A validação só vale para campos alterados | O objetivo da task (edições não podem sobrescrever) vale para as outras colunas | Linhas antigas ficam com `valor` 0 até o admin editar o preço |
| 04 | T3: no modal de criar, se a recorrência falha depois do cliente salvo, fecha o modal com erro específico | Tentar de novo inseriria o cliente duas vezes | O admin precisa reabrir o cliente para definir a recorrência |
| 04 | T3: o `valor` da recorrência do contrato é o valor final (com desconto) | O contrato mostra esse total | Se você cobra as visitas pelo preço de lista, é uma linha para reverter |
| 04 | T3: mudar um cliente para avulso desativa a recorrência ativa (`ativo=false`). As visitas geradas ficam | Senão o job noturno cria visitas que o admin acha que estão desligadas | Nenhum visto |
| 04 | T4: o gerador só cria datas DEPOIS de `ultimo_agendamento` quando ele existe. Mantém a deduplicação (recorrência, data) como segunda guarda | Uma visita apagada ou movida pelo admin não pode voltar. No deploy, nada é gerado ao lado das visitas do job antigo | Depois de mudar dias/serviço, o novo padrão só começa depois da última visita já gerada (até 60 dias). As geradas se corrigem à mão |
| 04 | T4: `monthly`: um mês que já tem visita da recorrência está coberto. Início na 5ª posição vira "última <dia> do mês" | Cliente mensal espera 12 visitas por ano e nenhuma segunda visita uma semana depois da do job antigo | Uma recorrência mensal com vários dias da semana vira uma visita por mês (nenhuma tela escreve isso) |
| 04 | T4: um insert só. Se falhar com erro diferente de 23505, tenta de novo por recorrência, loga id e código e ainda devolve o erro | Uma linha ruim não pode travar as outras | Só um caminho de falha mais lento |
| 04 | T4: `stats` e `message` ficam fora da resposta da rota | Ninguém no repo lê o corpo. Zeros falsos seriam pior | Um leitor de fora (n8n) notaria |
| 04 | T13 Importante 3: a rota do cron faz um insert por recorrência com leitura de erro. `ultimo_agendamento` só depois do insert | Fora dos arquivos do T13, vai para a dispatch do T4 | Nenhum. O cron diário é o que gera as séries hoje (a chamada do navegador recebia 401) |
| 04 | N meses = N meses de calendário incluindo o atual (era N+1) | O rótulo diz "3 months" | Os totais financeiros dessas opções ficam menores que antes. Uma linha em `getDateRange` |
| 04 | O laço diário do Carol NÃO foi corrigido no T2 (o T10 o reescreve) | Evitar escrever o laço duas vezes | O gráfico diário do Carol fica errado por um dia para um admin fora de NY até o T10 |
| 04 | T10: aceito ~18 chamadas em `/admin/analytics` (era 60 a 180). O plano pedia <15 | Mesclar páginas e componentes custaria acoplamento para 3 requisições | 3 requisições pequenas a mais por carga do painel |
| 04 | A revisão da branch inteira do plano 04 e sua rodada de correção rodam SEM esperar o T12 | Mantém o plano andando enquanto o 03 termina | O T12 só tem revisão de task, não de branch inteira |
| 04 | Contrato e formulário da Agenda NÃO criam segunda recorrência se o cliente já tem uma ativa (contrato: pula e avisa; Agenda: recusa) | Duas linhas ativas dobram toda visita e SMS | Se errei, o dia/horário/preço do contrato não é copiado para a recorrência existente e o admin edita à mão |
| 04 | Cliente recorrente criado pelo admin é salvo como `ativo` (avulso continua `lead`) | A migração 42 para de promover `lead`, então eles ficariam `lead` para sempre | Contagens de lead/ativo mudam. Uma linha para reverter (`client-modal.tsx`) |
| 04 | Recorrências ativas antigas com `valor = 0` são dado, não código. O gerador NÃO as pula | Clientes recorrentes reais também têm valor 0 | Você precisa listar e desligar as falsas antes da primeira rodada |
| 04 | Ao ligar de novo a recorrência de um cliente sem ativa: linha inativa COM visitas futuras vivas, reaproveita (mantém marca-d'água e `data_inicio`) e avisa. SEM visita futura viva (apagada ou cancelada), insere uma nova linha. Substitui a regra de "reiniciar a marca-d'água" | O deduplicador do gerador também pula datas com visitas canceladas, o que deixava buraco | Linhas inativas antigas se acumulam (inofensivo). Se o admin MOVEU as visitas para outra recorrência, pode dobrar (não é fluxo real) (substitui decisão anterior) |
| 04 | T12 roda já em fix/integration (02 + 04), sem esperar o plano 03, e não mexe em `carol-services.ts` nem em `lib/ai/state-machine/**` | Manter uma frente aberta | Uma edição pequena de acompanhamento depois do merge |
| 04 | Arquivar um cliente desliga as recorrências dele. As visitas já na Agenda não são tocadas e o diálogo diz isso | O job tem de parar de marcar um cliente arquivado. Cancelar visitas em lote é destrutivo e deve ser feito à mão | Lembretes ainda saem para visitas que sobraram até o admin cancelar |
| 05 | Ordem das migrações para o UM deploy que carrega os cinco planos, fora do horário e numa sentada: (1) dias antes, ensaio da 35 e da 39 com ROLLBACK, lendo todos os NOTICE; (2) antes do deploy, aplique as migrações que só acrescentam (38, 39 e as de número menor ainda não aplicadas); (3) deploy; (4) logo em seguida, aplique a 35 e a 37; (5) confira em `pg_policies` de `chat_sessions` que a policy anon antiga sumiu, e que o anon não lê o token da Meta | Os ledgers discordavam (plano 01: ensaio primeiro; plano 04: 35 depois do T6; plano 03: 35 antes do T8; plano 02: 38 antes e 37 depois). O código antigo precisa do que a 35 remove. O código antigo mandaria SMS em formato errado depois da 37. O código novo precisa da 35 | Entre os passos 3 e 4 o chat roda alguns minutos com a policy anon antiga aberta (quem tem a chave anon poderia marcar uma sessão como verificada). Por isso é fora do horário e sem pausa |
| 05 | N1 (e a recusa com hora de relógio na mesma linha de código) não fica parado: um commit residual (`cbc1a4f`) só em `callback.ts`, nos testes e em uma linha de `chat-off-fallback.tsx` (N2 e N3 vão junto), com uma tabela de 46 frases. Onde duas linhas brigam, "nada gravado numa recusa" vence "uma ligação aceita não se perde" | Uma ligação gravada numa recusa quebra a garantia fixa e dispara uma conversão Contact falsa. Esse trecho piorou em cada um dos três remendos | Um commit além da regra de "uma rodada". Quem aceitou a ligação e depois responde com frase de recusa tem de pedir a ligação de novo |
| 05 | O remendo desse trecho para aqui. Frases que sobraram: no passo da hora (ligação já aceita), "no, it's too late" duas vezes termina como ligação "any time"; "don't call me at 5" vai ao modelo e uma hora devolvida é gravada; "no rush" e "no specific time" vão ao modelo. Na oferta, "no worries, 3pm works" vira recusa (nada gravado). A cura real é produto: botões Sim / Não e opções de horário (está na sua lista como recomendação) | Quatro rodadas arrumaram as frases listadas e empurraram a borda para outro lugar. Texto livre num passo de sim/não não fecha com listas de palavras. Toda frase que sobrou vem depois de o cliente JÁ ter aceitado a ligação (gravar é defensável) ou termina sem gravar nada (lado seguro) | Quem aceita a ligação e responde a hora com uma frase que parece recusa e cita um horário pode receber uma ligação que não queria. Quem diz "no worries, 3pm works" tem de dizer "yes" de novo |
| 05 | Parados: N4 ("don't call me before noon" na oferta é recusa), N5 ("no rush"/"no specific time" vão ao modelo) e `tracking_meta_test_event_code` no objeto de configurações do navegador | Nenhum grava, cancela ou expõe algo. O código de teste da Meta não é credencial e fica vazio em produção, a não ser que você teste eventos | Uma pergunta a mais no chat. Um código de teste visível no código-fonte da página enquanto você testa eventos |
| 05 | T9: nenhuma rota de `app/api` e nenhuma página pública é apagada (a exceção é `/chat`, veja a linha de `/chat` abaixo) | n8n e pg_cron não podem ser inspecionados daqui | Rotas mortas (slots, config/public, chat/status, tracking/config, pricing, carol/*) ficam até você confirmar |
| 05 | T6 passo 1 (política de cancelamento 24h+taxa ou 48h sem taxa): a página Terms para de afirmar seu próprio número e mostra o do FAQ/configuração do admin. Não inventei texto novo | A restrição do plano manda o valor vir da configuração do admin ou ser perguntado ao Driano | Terms mostra o que o FAQ disser até você editar |
| 05 | T11 passo 1: em `deploy.yml`, os jobs `build` e `deploy` ganham `if: github.event_name == 'workflow_dispatch'`. Não mudei o gatilho de `main` para `master` | Mudar ligaria pela primeira vez um deploy Docker automático a cada push no master. Ligar deploy automático é decisão do dono | Se você queria deploy automático pelo GitHub, remove duas linhas `if` |
| 05 | T9, parte 1 e 2a: `lib/ai/prompts.ts` e os métodos de `carol-services` sem uso esperam o merge do plano 03. A cadeia do webhook sai agora | O plano 03 não toca nesses arquivos | Um commit de merge extra |
| 05 | T10: não rodei o `npm uninstall` na hora. Depois, no commit seguinte ao merge d1d70d9, os oito pacotes foram removidos (tsc limpo, build passa) | Outros agentes usam o mesmo `node_modules` | `package.json` manteve pacotes sem uso por alguns passos (já resolvido) |
| 05 | T10 passo 2: `scripts/` não foi apagado | Preciso da sua confirmação de que nenhum cron do servidor chama os scripts | A bagunça continua |
| 05 | T11 passo 2: o job de deploy fica intocado. O PR de teste do passo 5 não foi aberto | Sem push sem o dono | O CI novo não foi verificado no GitHub até o primeiro PR |
| 05 | T5 passo 3: Docker e checagens com navegador/curl contra servidor rodando ficam para você. Os portões aqui são `npm run build` e `npm test` | Sem servidor local contra dados de produção | Uma regressão só de execução (500 na imagem, PageView duplicado) só aparece na sua lista |
| 05 | T3: em `/chat`, `/privacy` e `/terms`, uma leitura de configurações que falha ainda renderiza com `DEFAULT_SETTINGS`, e esse HTML vive até 5 min | Relançar quebraria um build sem Supabase. Antes a janela era "até o próximo save" | Até 5 min de telefone/e-mail padrão nas páginas legais depois de uma leitura que falhou |
| 05 | T6 I1 (estado final): com o chat desligado, os botões de "abrir chat" rolam até o formulário de contato (`#contact`) na home, ou vão para `/#contact` nas outras páginas. Os links de telefone do topo e do rodapé ficam (substitui decisão anterior: antes mandava para o link de SMS) | Funciona em qualquer aparelho. O link `sms:` não funcionava no desktop | Um visitante de celular que preferia mandar texto recebe o formulário |
| 05 | T6 I2: a pergunta final da saudação antiga é removida de uma saudação guardada antes de anexar a pergunta do fluxo (frase exata) | Evitar duas perguntas seguidas | Quem digitou exatamente essa frase de propósito a perde na primeira mensagem |
| 05 | T5: nenhuma imagem antes/depois recebe `priority` | Nenhuma está visível no primeiro quadro (a seção vem depois de cinco outras) | Se você mover a seção para o topo, a primeira imagem carrega devagar |
| 05 | Plano 05 começa agora, antes do 03 mesclar, na branch fix/05-publico-limpeza cortada de fix/integration em b160d0b. Tasks 6, 9, 10 e 11 esperam o merge | Você pediu todas as frentes abertas | Conflitos de merge quando o plano 03 e a rodada do T12 entrarem |
| 05 | Segunda frente em `.worktrees/05-b` (T8, depois T4/T6/T7/T9 2a), com portão de type-check e testes. O build roda depois do merge | Worktrees não constroem | Um erro em `next.config` só aparece um merge depois |
| 05 | T4 (SEO) roda no worktree 05-b enquanto o T3 escreve no checkout principal | Arquivos separados | Uma possível correção à mão em `app/(public)/layout.tsx` |
| 05 | T7 (links de navegação/tel) roda no worktree 05-b em cima do T4 | Arquivos fora do conjunto do T3 | Uma possível correção à mão no merge |
| 05 | T6 roda agora no worktree 05-b, antes do 03 mesclar. Não edita `lib/ai` nem `carol-services` | Seus arquivos são páginas públicas e componentes | Uma linha do grep do passo 6 fica nos arquivos do plano 03 até o merge |
| 05 | T9 dividido: parte 1 agora no checkout principal. Parte 2 depois do merge do 03 | Evitar mexer em arquivos do plano 03 | Dois commits em vez de um |
| 05 | T11 dividido: parte 1 agora (ESLint ignora `.worktrees/**`, workflows, correções de lint fora dos arquivos que o plano 03 reescreve). Parte 2 depois do merge | Evitar conflito com o plano 03 | Duas passadas de lint |
| 05 | Os quatro `client: any` ganham um tipo local pequeno, sem esperar os tipos regenerados | O CLI precisa do projeto ao vivo | Um tipo local para apagar depois de regenerar |
| 05 | T9 parte 2a (cadeia do webhook) roda já no worktree 05-b. Depois, a parte 2b (prompts, métodos sem uso, código morto) e a cadeia do webhook foram removidas | O plano 03 não toca nesses arquivos | Um commit de merge extra |
| 05 | `/chat` vira um redirecionamento do servidor para `/`. É a exceção à regra de "nenhuma página pública é apagada" (substitui decisão anterior) | Nada linka para ela, ela ignora o modo e a chave do chat, e mostra dois chats | Um favorito para `/chat` cai na home |
| 05 | Juntei o plano 03 (a06033c) ao plano 05 (merge d1d70d9) antes de a re-revisão do 03 responder | A rodada de correção é a última mudança daquela branch, então o conteúdo já é final | Se eu quiser corrigir um resíduo, ele entra nesta branch e não em fix/03-carol |
| 05 | T11 parte 2 (lint nos arquivos do Carol, build sem `ignoreDuringBuilds`, `reactStrictMode` ligado) rodou enquanto a revisão do T9 parte 2b lia o commit | Ganhar tempo | Um commit de correção do T9 cairia depois do lint |
| 05 | A revisão final da branch inteira do plano 05 rodou em paralelo com a revisão da task T11 parte 2. Qualquer achado entra na única rodada de correção | Ganhar tempo | O revisor final leu uma árvore uma rodada mais velha que a da rodada de correção |
| 05 | UMA rodada de correção leva I1 a I6 (filtro de segredos, B1, B2, `/chat`, CTA com chat desligado, FAQ no HTML) e os menores baratos M2, M3, M4, M5, M6, M7, M9, M10, M11, M12, M15/B3, `meta_test_event_code` fora do navegador e um teste de `revalidateTag` | São de uma a dez linhas cada | Um diff de correção mais largo para a única re-revisão |
| 05 | I6: as respostas do FAQ passam a estar no HTML do servidor (`forceMount` e conteúdo fechado escondido). O FAQ perde a animação de fechar | Os rastreadores têm de ler as respostas | Um FAQ mais simples. A animação pode voltar com `<details>` |
| 05 | Menores parados, sem correção: M1 (`CHAT_MODE` assado em `/privacy` e `/terms` no build; a cura custa as páginas estáticas, decisão sua), M8 (telefone/e-mail fixos no rodapé), M13 (`remotePatterns` qualquer caminho em `*.supabase.co`), M14 ("error saving" depois de um save certo se a revalidação falha), M16 (endpoints do chat não leem a chave), M17 (execuções duplas do strict mode só em dev) | Não há exposição de dados nem escrita errada | Não registrado |

Fontes: ledgers `progress.md` dos cinco planos (lidos inteiros), mais `2026-12-07-03-carol-ia\final-review-findings.md` e a seção "Wording shown to customers that the code cannot know" de `2026-12-07-05-publico-desempenho-limpeza\final-review-findings.md`. Contagens minhas, por leitura; os itens contam pelo primeiro plano citado.
- `D:\Workspace\caroline-cleaning\.superpowers\sdd\2026-12-07-01-seguranca-e-banco\progress.md` — 20 itens, 13 decisões.
- `D:\Workspace\caroline-cleaning\.superpowers\sdd\2026-12-07-02-chat-de-leads\progress.md` — 9 itens, 27 decisões.
- `D:\Workspace\caroline-cleaning\.superpowers\sdd\2026-12-07-03-carol-ia\progress.md` — 19 itens, 60 decisões.
- `D:\Workspace\caroline-cleaning\.superpowers\sdd\2026-12-07-04-admin-e-rotinas\progress.md` — 24 itens, 35 decisões.
- `D:\Workspace\caroline-cleaning\.superpowers\sdd\2026-12-07-05-publico-desempenho-limpeza\progress.md` — 28 itens, 32 decisões.
- Itens sem plano citado: 1. Total: 101 itens, 167 decisões.
