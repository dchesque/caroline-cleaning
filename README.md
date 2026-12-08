# Chesque Premium Cleaning - Plataforma de Gestão

> *"Professional cleaning, instantly scheduled."*

Plataforma completa de atendimento automatizado via IA e gestão operacional para serviços de limpeza residencial e comercial de alto padrão.

## Visão Geral

App de uma empresa de limpeza residencial (Chesque Premium Cleaning): site público com chat de IA e painel administrativo (`/admin`) para agenda, clientes, leads, contratos, financeiro, equipe, tracking e logs do chat.

- **Chat**: `CHAT_MODE=lead` (captura de leads, `/api/lead-chat`) ou `full` (Carol, atendimento completo com agendamento, `/api/chat`). Padrão: `full`. Lido em tempo de execução; trocar exige reiniciar, não rebuild.
- **Admin**: Supabase Auth; dados no Postgres do Supabase (RLS).

## Tech Stack

-   **Framework**: Next.js 15 (App Router), React 18, TypeScript estrito
-   **Estilização**: Tailwind CSS v4, shadcn/ui (Radix UI), Lucide React, Recharts
-   **Banco e Auth**: Supabase (migrações em `supabase/migrations/`)
-   **IA**: OpenRouter
-   **Mensagens**: Twilio (SMS), Evolution API (WhatsApp para os donos), webhooks n8n
-   **Deploy**: um contêiner Docker (Next.js standalone) no Easypanel

## Comandos

```bash
npm run dev         # servidor de desenvolvimento
npm test            # Jest
npm run type-check  # tsc --noEmit
npm run build       # build de produção
```

## 📂 Estrutura do Projeto

```
/
├── app/
│   ├── (public)/       # Landing Page e Chat de Atendimento (Rotas públicas)
│   ├── (auth)/         # Login administrativo
│   ├── (admin)/        # Painel Administrativo (Protegido)
│   │   ├── agenda/     # Calendário de serviços
│   │   ├── clientes/   # CRM e gestão de leads
│   │   ├── contratos/  # Gestão de contratos digitais
│   │   └── financeiro/ # Dashboard financeiro
│   └── api/            # API Routes (Webhooks n8n, Health checks)
├── components/         # Componentes React reutilizáveis
│   ├── admin/          # Componentes específicos do painel
│   ├── chat/           # Interface do Chat (Widget e Fullscreen)
│   ├── landing/        # Seções da Landing Page
│   └── ui/             # Componentes base (shadcn)
├── lib/                # Utilitários e configurações (Supabase, Utils)
├── docs/               # Documentação completa do projeto (PRD, Schema, etc)
├── supabase/           # Migrações e Seeds do banco de dados
└── types/              # Definições de tipos TypeScript
```

## ⚡ Instalação e Execução

### Pré-requisitos
-   Node.js 20+
-   Conta no Supabase

### 1. Clone o repositório
```bash
git clone <repo-url>
cd chesque-cleaning
```

### 2. Instale as dependências
```bash
npm install
```

### 3. Configure as variáveis de ambiente
Crie um arquivo `.env.local` na raiz baseado no `.env.example`:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
# Outras variáveis conforme necessário para n8n e integrações
```

### 4. Execute o servidor de desenvolvimento
```bash
npm run dev
```
Acesse `http://localhost:3000`.

## 🐳 Deployment (Docker)

O projeto está configurado para deploy via Docker, compatível com Easypanel/Coolify.

### Build da Imagem
```bash
docker build -t chesque-cleaning \
  --build-arg NEXT_PUBLIC_SUPABASE_URL=<url do projeto> \
  --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key> \
  --build-arg NEXT_PUBLIC_APP_URL=<url do site> .
```
As variáveis `NEXT_PUBLIC_*` entram no código durante o build: `docker run -e` depois não corrige. Sem os dois primeiros `--build-arg`, o build para com erro.

### Executar Container
```bash
docker run -p 3000:3000 --env-file <arquivo com as variáveis do servidor> chesque-cleaning
```

**Nota sobre Deploy**: O `Dockerfile` foi otimizado para produção usando Next.js Standalone output. Certifique-se de que sua plataforma de deploy suporte Dockerfile builds.

## 📚 Documentação

**Toda a documentação consolidada está em [`docs/`](docs/README.md)**

Acesse [**docs/README.md**](docs/README.md) para o índice completo com:
- [Getting Started](docs/GETTING_STARTED.md) — Setup local
- [Architecture](docs/ARCHITECTURE.md) — Design do sistema
- [API Reference](docs/API.md) — 30+ endpoints
- [Routes & Screens](docs/ROUTES_SCREENS.md) — 40+ páginas
- [Development Guide](docs/DEVELOPMENT.md) — Workflow de código
- [Deployment](docs/DEPLOYMENT.md) — Production setup
- [Security](docs/SECURITY.md) — Auth e proteção
- [Database Schema](docs/DATABASE.md) — Supabase
- [Design System](docs/DESIGN_SYSTEM.md) — UI guidelines
- [PRD](docs/PRD.md) — Product requirements
- [Changelog](docs/changelog.md) — Version history
- [Roadmap](docs/roadmap.md) — Future features

## 🤝 Colaboração

Instruções para desenvolvimento:
1.  Siga o **Design System** definido em `docs/DESIGN_SYSTEM.md`.
2.  Mantenha a estrutura de pastas do **App Router**.
3.  Use **Server Components** por padrão, adicione `'use client'` apenas quando necessário.
4.  Commits devem seguir o padrão [Conventional Commits](https://www.conventionalcommits.org/).

---

Desenvolvido para **Chesque Premium Cleaning**.
