# Roadmap

## Milestones

- **v1.0** — Pipeline Completo de Conteúdo — COMPLETE (2026-04-18) → [archive](.planning/milestones/v1.0-ROADMAP.md)
- **v2.0** — SaaS Dashboard — In Progress

---

## Current Milestone: v2.0 — SaaS Dashboard

**Milestone goal:** Dashboard web completo que permite qualquer pessoa usar o motor de publicação automática sem conhecimento técnico — com login, conexão de contas, agendamento visual, aprovação de conteúdo e cobrança automática.

**Created:** 2026-04-18

---

## Phases

- [x] **Phase 07: Fundação Web** — Next.js 15 + Neon Postgres + Drizzle ORM + estrutura base do dashboard
- [x] **Phase 08: Autenticação e Onboarding** — Email/senha + Google OAuth + fluxo de onboarding + conexão de contas sociais
- [x] **Phase 09: Fila de Conteúdo** — Aprovação, preview visual, edição de legenda, regeneração com limites por plano
- [x] **Phase 10: Calendário Visual** — Agendamento drag-and-drop, integração com os 3 modos do motor, até 21 pub/mês
- [x] **Phase 11: Billing** — Stripe, 3 planos + trial 7 dias sem cartão + créditos avulsos
- [x] **Phase 12: Histórico e Notificações** — Histórico de publicações, métricas básicas, emails transacionais (falha, token expirado, trial expirando)
- [x] **Phase 13: Landing Page e Deploy** — Landing page com vídeo institucional + deploy Vercel em produção (código pronto; deploy é ação manual — ver web/DEPLOY.md)

---

## Phase Details

### Phase 07: Fundação Web
**Goal**: Criar a base técnica do dashboard SaaS — projeto Next.js 15 configurado, banco de dados Neon Postgres conectado via Drizzle ORM, estrutura de rotas e componentes base com Tailwind v4 + shadcn/ui, light/dark mode funcional, rodando localmente
**Depends on**: Phase 06 (motor backend completo)
**Requirements**: DASH-01, DASH-02, DASH-03
**Plans:** 2 plans
Plans:
- [ ] 07-01-PLAN.md — Setup Next.js 15 + Tailwind v4 + shadcn/ui + rotas + light/dark mode
- [ ] 07-02-PLAN.md — Neon Postgres + Drizzle ORM schema (6 tabelas) + healthcheck com DB
**Success Criteria** (what must be TRUE):
  1. `npm run dev` sobe o dashboard localmente sem erros em http://localhost:3000
  2. Drizzle ORM conecta ao Neon Postgres e migrations rodam sem erros (`npx drizzle-kit push`)
  3. Light/dark mode alterna corretamente em todos os componentes base
  4. Estrutura de rotas do Next.js 15 (App Router) está organizada para as features futuras (auth, dashboard, settings, billing)

### Phase 08: Autenticação e Onboarding
**Goal**: Usuário consegue criar conta, fazer login e conectar sua primeira conta do Instagram — com email/senha e Google OAuth, fluxo de onboarding guiado, e persistência de sessão segura
**Depends on**: Phase 07
**Requirements**: AUTH-01, AUTH-02, AUTH-03, AUTH-04, AUTH-05
**Plans:** 2 plans
Plans:
- [ ] 08-01-PLAN.md — Fundação de autenticação (Better Auth + schema push + middleware + formulários login/register)
- [ ] 08-02-PLAN.md — Onboarding multi-step + Instagram OAuth + proteção autoritativa do dashboard
**Success Criteria** (what must be TRUE):
  1. Usuário cria conta com email/senha e recebe email de verificação
  2. Usuário faz login com Google (OAuth) e é redirecionado ao dashboard
  3. Fluxo de onboarding guia o usuário: criar conta → conectar Instagram → configurar nicho/tom/frequência → agendar
  4. Sessão persiste após fechar e reabrir o navegador
  5. Usuário sem conta é redirecionado para login ao tentar acessar rotas protegidas

### Phase 09: Fila de Conteúdo
**Goal**: Usuário vê o conteúdo gerado antes de publicar — com preview de imagem/legenda, opção de editar, solicitar nova geração ou aprovar para publicação automática
**Depends on**: Phase 08
**Requirements**: CONT-01, CONT-02, CONT-03, CONT-04
**Plans:** 2 plans
Plans:
- [ ] 09-01-PLAN.md — Schema migration (regenerationsUsedThisMonth) + drizzle-kit push + Server Actions (updateCaption, approvePublication, requestRegeneration) + rota de seed
- [ ] 09-02-PLAN.md — Componentes shadcn (tabs, textarea, alert-dialog, tooltip, skeleton) + PublicationCard + ContentQueue + dashboard page integration
**Success Criteria** (what must be TRUE):
  1. Dashboard exibe fila de conteúdo pendente com preview da imagem e legenda gerada
  2. Usuário edita legenda inline e salva sem recarregar a página
  3. Usuário solicita nova geração (limitado por plano) e o novo conteúdo aparece na fila
  4. Usuário aprova conteúdo e ele é marcado como "pronto para publicar"

### Phase 10: Calendário Visual
**Goal**: Usuário agenda publicações em um calendário visual com drag-and-drop, configurando os 3 modos de agendamento (manual, IA sem dados, IA com dados) com até 21 publicações por mês
**Depends on**: Phase 09
**Requirements**: AGEN-WEB-01, AGEN-WEB-02, AGEN-WEB-03
**Success Criteria** (what must be TRUE):
  1. Calendário exibe publicações agendadas com preview em miniatura
  2. Usuário arrasta publicação para novo horário via drag-and-drop
  3. Configuração dos 3 modos de agendamento (manual/ia-sem-dados/ia-com-dados) disponível via UI
  4. Sistema impede agendar mais de 21 publicações por mês (3/dia) conforme limite do plano

### Phase 11: Billing
**Goal**: Usuário assina um plano via Stripe, o trial de 7 dias funciona sem cartão, e o acesso às features é controlado pelo plano ativo
**Depends on**: Phase 08
**Requirements**: BILL-01, BILL-02, BILL-03, BILL-04
**Success Criteria** (what must be TRUE):
  1. Usuário novo entra em trial de 7 dias sem inserir cartão
  2. Usuário assina plano Starter/Pro/Agência via Stripe Checkout e é redirecionado ao dashboard
  3. Features bloqueadas pelo plano (ex: carrossel no Starter) mostram CTA de upgrade
  4. Webhook do Stripe atualiza status da assinatura automaticamente (upgrade, cancelamento, renovação)

### Phase 12: Histórico e Notificações
**Goal**: Usuário vê histórico completo de publicações com status e métricas básicas, e recebe emails quando algo precisa de atenção
**Depends on**: Phase 10
**Requirements**: HIST-01, HIST-02, NOTIF-01, NOTIF-02
**Success Criteria** (what must be TRUE):
  1. Histórico exibe todas as publicações (publicado / falhou / pendente) com data, formato e rede social
  2. Métricas básicas visíveis: total publicado no mês, taxa de sucesso
  3. Email enviado automaticamente quando publicação falha (com link para resolução)
  4. Email enviado 3 dias antes do trial expirar com CTA para assinar

### Phase 13: Landing Page e Deploy
**Goal**: Landing page pública apresenta o produto com vídeo institucional, e o dashboard está deployado em produção na Vercel com domínio configurado
**Depends on**: Phase 12
**Requirements**: LAND-01, LAND-02, DEPLOY-01
**Success Criteria** (what must be TRUE):
  1. Landing page exibe hero com vídeo institucional, seção de planos com preços e CTA de cadastro
  2. Deploy na Vercel bem-sucedido com variáveis de ambiente configuradas
  3. Dashboard acessível via domínio público (ou URL Vercel) sem erros de produção

---

## Coverage Map

| REQ-ID | Phase | Requirement |
|--------|-------|-------------|
| DASH-01 | Phase 07 | Next.js 15 com App Router configurado |
| DASH-02 | Phase 07 | Neon Postgres + Drizzle ORM conectados |
| DASH-03 | Phase 07 | Tailwind v4 + shadcn/ui com light/dark mode |
| AUTH-01 | Phase 08 | Cadastro com email/senha |
| AUTH-02 | Phase 08 | Login com Google OAuth |
| AUTH-03 | Phase 08 | Fluxo de onboarding guiado |
| AUTH-04 | Phase 08 | Conexão de conta do Instagram |
| AUTH-05 | Phase 08 | Rotas protegidas com redirecionamento |
| CONT-01 | Phase 09 | Fila de conteúdo com preview |
| CONT-02 | Phase 09 | Edição de legenda inline |
| CONT-03 | Phase 09 | Regeneração de conteúdo com limite por plano |
| CONT-04 | Phase 09 | Aprovação de conteúdo |
| AGEN-WEB-01 | Phase 10 | Calendário visual com drag-and-drop |
| AGEN-WEB-02 | Phase 10 | Configuração dos 3 modos de agendamento |
| AGEN-WEB-03 | Phase 10 | Limite de 21 publicações/mês aplicado |
| BILL-01 | Phase 11 | Trial 7 dias sem cartão |
| BILL-02 | Phase 11 | Checkout Stripe para os 3 planos |
| BILL-03 | Phase 11 | Controle de acesso por plano |
| BILL-04 | Phase 11 | Webhook Stripe para atualizações |
| HIST-01 | Phase 12 | Histórico de publicações com status |
| HIST-02 | Phase 12 | Métricas básicas do mês |
| NOTIF-01 | Phase 12 | Email de falha de publicação |
| NOTIF-02 | Phase 12 | Email de trial expirando |
| LAND-01 | Phase 13 | Landing page com vídeo e planos |
| LAND-02 | Phase 13 | Deploy Vercel em produção |
| DEPLOY-01 | Phase 13 | Domínio e variáveis de ambiente configurados |
