# Relatório final — revisão, correções e otimização (dez/2026)

Branch `fix/05-publico-limpeza`, versão 3.5.31. Nada foi publicado: sem push, sem merge em `master`, sem migração aplicada.
Detalhes de cada decisão anterior: [lista do dono](2026-12-08-lista-do-dono-e-decisoes.md). Roteiro de deploy: [docs/DEPLOYMENT.md](../DEPLOYMENT.md).

## Estado do código

| Item | Antes | Agora |
|---|---|---|
| Testes | 51 suítes, 1751 passando | 70 suítes, 2142 passando, 0 falhas |
| Tipos (`tsc`) | limpo | limpo |
| Lint | — | 0 erros, 79 avisos antigos |
| Build de produção | — | passa |
| Página inicial (JS na 1ª carga) | 158 kB | 153 kB |
| Admin: painel / financeiro / analytics | 265 / 327 / 376 kB | 218 / 212 / 231 kB |

Teste no navegador (offline, sem banco): página inicial nos modos `full` e `lead`, chat abre, saúda, fecha e reabre sem perder a conversa. Nenhuma tela do admin foi vista no navegador (precisa de login e banco).

## O que foi feito

1. **Revisão 1** (7 revisores) → ~125 achados, 26 graves → 6 frentes de correção com revisão própria.
2. **Pontas entre frentes** → 13 itens (avisos da Carol pelo n8n, lembrete do dono por WhatsApp, textos do admin no arquivo de traduções).
3. **Revisão 2** (5 revisores) → 4 graves, 20 médios → 5 frentes de correção.
4. **Otimização** → 20 itens em 3 frentes + 1 correção minha (o cliente do Supabase tinha entrado em todas as páginas públicas).
5. **Documentação** → `CLAUDE.md`, roteiro de deploy, índice, `CAROL_AI.md`, `API.md`, changelog 3.5.31, README.

## O que só você pode fazer

### Segurança (antes de tudo)
- Trocar a chave `service_role` do Supabase e a chave do OpenRouter que estão no histórico do git (commits `d475410`, `b8da12d`, `e3b36b4`). Se a anon mudar junto, refazer o build.
- Apagar o usuário admin de teste; confirmar que o repositório no GitHub é privado.
- Desligar o cadastro público no Supabase e pôr a senha mínima em 12 caracteres (a tela já exige; a troca por e-mail só fica protegida no painel do Supabase).

### Migrações, nesta ordem
1. **Antes do deploy:** 33, 34 (com o cadastro já desligado), 38, 39, 41.
2. **Deploy.**
3. **Logo depois, sem pausa:** 37 (ensaie antes; para se houver telefones duplicados), 35, 36, 40, 46, 42, 43, 44.
4. **Opcional, por último:** 50 (limpeza noturna dos logs do chat). Antes rode `select jobname, schedule, command from cron.job;` e não aplique se já houver um job de limpeza.

Conferir antes: a coluna `recorrencias.motivo_pausa` existe em produção. As migrações 06 e 16 têm domínio e segredo de exemplo.

### Variáveis e servidor
- GitHub: secrets `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` e a variável `NEXT_PUBLIC_APP_URL`. Sem elas o build para (de propósito).
- Easypanel: passar os mesmos valores como build args; `TRUST_PROXY=1`; `TRUST_CLOUDFLARE=1` só se houver Cloudflare na frente; `EVOLUTION_*` preenchidas (sem elas nenhum aviso ao dono sai, nem o lembrete de 1 h, que agora é por WhatsApp).
- Telefones de admin e `EVOLUTION_ADMIN_PHONE` no formato americano de 10 dígitos.
- O `deploy.yml` não diz ao Easypanel qual imagem rodar: confira como o deploy é disparado hoje.

### Decisões de negócio pendentes
1. **Cliente que agenda pela Carol fica "lead" para sempre** depois da migração 42. Recomendo: a Carol marca o cliente como "ativo" quando grava a visita.
2. **Limite de leads por IP:** 3 avisos e 20 leads por hora. Do 4º ao 20º o lead entra sem WhatsApp.
3. **Telefone do site:** se os dois campos de telefone estiverem preenchidos e diferentes, vale o "Telefone" (o dos links). Confira a tela de Empresa.
4. **Contador de clientes em 0** mostra "500+". Esconder?
5. **Trava do FAQ da Carol:** seis formas de frase ("Yes, we do!", "Matthews is covered.") ainda passam. Fechar exige uma resposta fixa de área atendida.
6. **Modelos de aviso antigos** (`owner_reminder`, `owner_new_appointment`, `owner_new_customer`): algum fluxo do n8n usa? Se não, apago.
7. **Conversas guardadas para sempre** em `mensagens_chat` (os logs do chat duram 90 dias).
8. **Leads:** ordenar por último contato precisa de uma coluna nova; o formulário de contato ainda não olha a tabela de clientes.
9. **Deixados de fora da otimização:** admin em branco até o JavaScript carregar (maior risco); leitura em páginas (`fetchAll`) depende do "Max rows" do Supabase; trocar a biblioteca do Twilio por chamada direta.
10. **Imagem da fundadora** (`public/images/thayna.jpg`): o cache agora dura 31 dias, então ao trocar a foto troque também o nome do arquivo.

### Dados já gravados
- Contratos "pendente"/"enviado" criados antes do deploy já têm plano ligado e visitas na Agenda.
- Planos antigos de contrato estão com 180 minutos; planos antigos criados na Agenda estão com o preço base.
- Assinar um contrato agora põe o cliente em "Ativo", mesmo se estava pausado ou cancelado.

### Testes em tela depois do deploy
- **Admin:** busca de clientes (espera 300 ms), gráficos do financeiro e do analytics, pedidos de ligação no painel com o dia, pausar e reativar cliente, contrato em rascunho → enviar → assinar, totais do financeiro.
- **Chat `full`:** agendar com adicional, tirar o adicional no resumo, remarcar, cancelar; conferir um aviso por evento no WhatsApp.
- **Chat `lead`:** deixar telefone e sair; voltar no dia seguinte; formulário de contato preenchido duas vezes.
- **Chat desligado** (configuração `chat_enabled`): não deu para testar offline.
- **Container:** `node_modules/typescript` não existe na imagem; o container fica `healthy` em ~40 s; a página inicial e uma imagem do Supabase abrem.

## Limpeza
Os worktrees deste trabalho foram removidos. Os branches `fix/06-*`, `fix/07-*` e `perf/08-*` já estão juntados neste branch e podem ser apagados. O `.claude/launch.json` tem duas configurações minhas de teste offline (`offline-smoke`, `offline-smoke-lead`), não commitadas.
