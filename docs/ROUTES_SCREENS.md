# Routes & Screens - Chesque Premium Cleaning

**Purpose**: Complete map of all application pages and routes  
**Last Updated**: April 2026

---

## Table of Contents
1. [Public Routes](#public-routes)
2. [Protected Routes (Admin)](#protected-routes-admin)
3. [Auth Routes](#auth-routes)
4. [API Routes](#api-routes) (pointer to API.md)
5. [Navigation Structure](#navigation-structure)

---

## Public Routes

Routes accessible to anyone without authentication.

### Landing Page
**Route**: `/`  
**File**: `app/(public)/page.tsx`  
**Layout**: `app/(public)/layout.tsx`

**Sections**:
- Header (logo, phone link, chat CTA)
- Hero section (tagline, "Schedule a Visit" button)
- Services overview
- How it works (3-step process)
- Testimonials (4.9/5 stars, 150+ reviews)
- FAQ section
- Footer (links, contact)

**Features**:
- Embedded chat widget (bottom right)
- Mobile-responsive design
- Hero image/banner
- Service pricing grid

### Chat
**Route**: `/chat` (`app/(public)/chat/page.tsx`) redirects to `/`. The chat is the widget of the public layout (`app/(public)/layout.tsx`); `CHAT_MODE` and the admin switch decide which one shows. The address is kept for old links.

### Privacy Policy
**Route**: `/privacy`  
**File**: `app/(public)/privacy/page.tsx`

**Content**:
- Data collection practices
- GDPR/CCPA compliance
- Cookie policy

### Terms of Service
**Route**: `/terms`  
**File**: `app/(public)/terms/page.tsx`

**Content**:
- Usage terms
- Liability disclaimers
- Service limitations

### Contract Signing (Public)
**Route**: `/contrato/[id]/assinar`  
**File**: `app/(public)/contrato/[id]/assinar/page.tsx`

**Features**:
- Unauthenticated contract review
- Signature capture
- Contract status display
- Success confirmation

---

## Protected Routes (Admin)

**Access**: Requires Supabase authentication  
**Layout**: `app/(admin)/layout.tsx` (includes sidebar + header)  
**Redirect**: Unauthenticated users → `/login`

### Dashboard
**Route**: `/admin`  
**File**: `app/(admin)/admin/page.tsx`

**Displays**:
- Quick stats (total revenue, leads, appointments)
- Recent bookings
- Pending tasks
- KPI cards
- Quick actions

### Agenda (Scheduling)
**Route**: `/admin/agenda`  
**File**: `app/(admin)/admin/agenda/page.tsx`

**Features**:
- Interactive calendar view
- Day/week/month views
- Appointment creation/edit
- Team member assignment
- Color-coded service types
- Availability slots calculation
- Drag-to-reschedule

**Sub-features**:
- Appointment modal
- Recurring appointment setup
- Travel time calculation

### CRM (Customers)
**Route**: `/admin/clientes`  
**File**: `app/(admin)/admin/clientes/page.tsx`

**Features**:
- Client list with filters
- Search by name/phone/email
- Status indicators (active, inactive, VIP)
- Quick contact actions
- Bulk operations
- Import/export

#### Client Detail
**Route**: `/admin/clientes/[id]`  
**File**: `app/(admin)/admin/clientes/[id]/page.tsx`

**Tabs**:
1. **Info** — Contact details, address, preferences
2. **Financeiro** — Invoice history, payment status
3. **Contratos** — Associated contracts
4. **Agendamentos** — All past/future appointments
5. **Histórico** — Complete interaction log

### Contracts
**Route**: `/admin/contratos`  
**File**: `app/(admin)/admin/contratos/page.tsx`

**Features**:
- Contract templates
- Contract list with status
- Filter by status (draft, signed, expired)
- Bulk send (email templates)
- Archive contracts
- Version history

#### New Contract
**Route**: `/admin/contratos/novo`  
**File**: `app/(admin)/admin/contratos/novo/page.tsx`

**Features**:
- Contract builder
- Template selection
- Custom terms editor
- Client assignment
- Send via email
- Signing workflow

#### Contract Detail
**Route**: `/admin/contratos/[id]`  
**File**: `app/(admin)/admin/contratos/[id]/page.tsx`

**Features**:
- Document viewer
- Status timeline
- Signing status for each party
- Share link generation
- Signature verification

### Financial Module
**Route**: `/admin/financeiro`  
**File**: `app/(admin)/admin/financeiro/page.tsx`

**Displays**:
- Revenue summary
- Expense summary
- Net profit
- Cash flow chart
- Recent transactions
- Quick transaction add

#### Receitas (Income)
**Route**: `/admin/financeiro/receitas`  
**File**: `app/(admin)/admin/financeiro/receitas/page.tsx`

**Features**:
- Income list
- Filter by date range, service, client
- Add/edit income
- Category assignment
- Invoice attachment
- Reconciliation status

#### Despesas (Expenses)
**Route**: `/admin/financeiro/despesas`  
**File**: `app/(admin)/admin/financeiro/despesas/page.tsx`

**Features**:
- Expense list
- Category management
- Vendor tracking
- Receipt attachment
- Budget vs actual
- Recurring expense setup

#### Categorias (Categories)
**Route**: `/admin/financeiro/categorias`  
**File**: `app/(admin)/admin/financeiro/categorias/page.tsx`

**Features**:
- Income categories CRUD
- Expense categories CRUD
- Budget allocation per category
- Category usage reports

#### Relatórios (Reports)
**Route**: `/admin/financeiro/relatorios`  
**File**: `app/(admin)/admin/financeiro/relatorios/page.tsx`

**Reports**:
- P&L statement
- Revenue by service
- Expense breakdown
- Tax summary
- Cash flow forecast
- Export to Excel/PDF

### Analytics
**Route**: `/admin/analytics`  
**File**: `app/(admin)/admin/analytics/page.tsx`

**Overview Dashboard**:
- Key metrics (conversion, revenue, satisfaction)
- Last 30 days summary
- Links to detailed reports

#### Clientes (Customer Analytics)
**Route**: `/admin/analytics/clientes`  
**File**: `app/(admin)/admin/analytics/clientes/page.tsx`

**Metrics**:
- Total customers by status
- New customers (trend)
- Customer lifetime value
- Churn rate
- Repeat customer %

#### Conversão (Conversion Funnel)
**Route**: `/admin/analytics/conversao`  
**File**: `app/(admin)/admin/analytics/conversao/page.tsx`

**Funnel Stages**:
1. Website visitor
2. Chat initiated
3. Quote requested
4. Appointment booked
5. Service completed
6. Invoice paid
7. Repeat booking

#### Receita (Revenue Analytics)
**Route**: `/admin/analytics/receita`  
**File**: `app/(admin)/admin/analytics/receita/page.tsx`

**Metrics**:
- Total revenue (YTD, month, week)
- Average transaction value
- Revenue by service type
- Revenue by customer segment
- Projection vs actual

#### Carol (Chat Analytics)
**Route**: `/admin/analytics/carol`  
**File**: `app/(admin)/admin/analytics/carol/page.tsx`

**Metrics**:
- Chat volume (daily, hourly)
- Avg response time
- Chat resolution rate
- Customer satisfaction (CSAT)
- Common questions
- Unanswered questions

#### Satisfação (Satisfaction)
**Route**: `/admin/analytics/satisfacao`  
**File**: `app/(admin)/admin/analytics/satisfacao/page.tsx`

**Surveys**:
- NPS (Net Promoter Score)
- Customer feedback
- Service quality ratings
- Response rate trends

#### Tendências (Trends)
**Route**: `/admin/analytics/tendencias`  
**File**: `app/(admin)/admin/analytics/tendencias/page.tsx`

**Analysis**:
- Seasonal patterns
- Service popularity trends
- Peak booking times
- Customer acquisition trends

### Messages
`/admin/mensagens` and `/admin/mensagens/[sessionId]` redirect to `/admin/chat-logs` (`next.config.ts`).

### Chat Logs (Audit)
**Route**: `/admin/chat-logs`  
**File**: `app/(admin)/admin/chat-logs/page.tsx`

**Features**:
- All chat sessions
- Detailed logging
- Timestamp tracking
- Export capability
- Search & filter

#### Chat Log Detail
**Route**: `/admin/chat-logs/[sessionId]`  
**File**: `app/(admin)/admin/chat-logs/[sessionId]/page.tsx`

**Features**:
- Message transcript
- Context & metadata
- Export button
- View/Print

### Services Management
**Route**: `/admin/servicos`  
**File**: `app/(admin)/admin/servicos/page.tsx`

**Features**:
- Service list (cleaning types)
- Pricing per service
- Duration estimation
- Add-ons/extras
- Service availability
- Team capability mapping

### Team Management
**Route**: `/admin/equipe`  
**File**: `app/(admin)/admin/equipe/page.tsx`

**Features**:
- Team member roster
- Availability calendar
- Skills/certifications
- Performance metrics
- Contact information
- Schedule assignments

### Leads
**Route**: `/admin/leads`  
**File**: `app/(admin)/admin/leads/page.tsx`

**Features**:
- Lead list
- Lead source tracking
- Lead status (new, contacted, qualified, lost)
- Lead scoring
- Conversion tracking
- Follow-up reminders

### Before / After and Tracking
- `/admin/before-after`: photo pairs shown on the landing page.
- `/admin/tracking/events`: tracking events sent to the ad platforms, with status.
- `/admin/tracking/test-guide`: steps to test the Meta CAPI integration.

### Account
**Route**: `/admin/conta`  
**File**: `app/(admin)/admin/conta/page.tsx`

**Features**:
- User profile
- Email address
- Change password
- Preferences
- API key management
- Session management

### Settings/Configuration
**Route**: `/admin/configuracoes`  
**File**: `app/(admin)/admin/configuracoes/page.tsx`

**Sub-sections**:

#### Empresa (Company)
**Route**: `/admin/configuracoes/empresa`  
**Features**:
- Business name
- Logo upload
- Phone number
- Address
- Service areas (coverage map)
- Operating hours

#### Pricing
**Route**: `/admin/configuracoes/pricing`  
**File**: `app/(admin)/admin/configuracoes/pricing/page.tsx`
**Features**:
- Pricing structure
- Discount rules
- Promotional pricing
- Seasonal adjustments

#### Áreas (Service Areas)
**Route**: `/admin/configuracoes/areas`  
**File**: `app/(admin)/admin/configuracoes/areas/page.tsx`
**Features**:
- Geographic service areas
- Area-based pricing
- Travel time settings

#### Página Inicial (Landing Page)
**Route**: `/admin/configuracoes/pagina-inicial`  
**File**: `app/(admin)/admin/configuracoes/pagina-inicial/page.tsx`
**Features**:
- Hero section text
- Service showcase
- Testimonials management
- FAQ management
- CTA text customization

#### Rastreamento (Tracking)
**Route**: `/admin/configuracoes/trackeamento`  
**File**: `app/(admin)/admin/configuracoes/trackeamento/page.tsx`
**Features**:
- Google Analytics setup
- Conversion pixel management
- UTM tracking
- Event tracking configuration

#### Sistema (System)
**Route**: `/admin/configuracoes/sistema`  
**File**: `app/(admin)/admin/configuracoes/sistema/page.tsx`
**Features**:
- API endpoint status
- System health
- Error logs
- Backup status
- Version information

---

## Auth Routes

### Login
**Route**: `/login`  
**File**: `app/(auth)/login/page.tsx`  
**Layout**: `app/(auth)/layout.tsx`

**Features**:
- Supabase Auth form
- Email/password input
- Sign up link
- Password reset link
- Remember me checkbox
- Error handling
- Loading state

**Redirect**: After successful login → `/admin`

---

## API Routes

See [API.md](API.md).

---

## Navigation Structure

### Public Navigation
```
/ (Home)
├── Chat Widget (overlay)
├── /privacy
├── /terms
└── /login (admin login)
```

### Admin Sidebar Navigation (`components/admin/sidebar.tsx`)
```
/admin (Dashboard)
├── Agenda
├── Clientes
├── Leads
├── Serviços
├── Before / After
├── Contratos
├── Financeiro (Receitas, Despesas, Categorias, Relatórios: pages under /admin/financeiro)
├── Chat Logs
├── Eventos de tracking (/admin/tracking/events)
├── Equipe
├── Analytics (Overview, Clientes, Conversão, Receita, Carol, Satisfação, Tendências)
└── Configurações
    ├── Empresa
    ├── Página Inicial
    ├── Áreas
    ├── Pricing
    ├── Sistema
    └── Rastreamento (/admin/configuracoes/trackeamento)
```
`/admin/conta` (Account) opens from the user menu, not the sidebar.

---

**Related**: [ARCHITECTURE.md](ARCHITECTURE.md) for technical implementation details.
