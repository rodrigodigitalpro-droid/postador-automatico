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
- [ ] **Phase 14: Varredura contínua e vídeo que se entende** — em andamento: Etapas 0, 1 e 2 no ar (01–02/12/2026), Etapa 3 em andamento (3d em curso; liga só com o OK do dono nas amostras), Etapa 4 pendente
- [ ] **Phase 15: Regras da marca para o robô** — em andamento: Prioridade 1 (M-271, M-272, M-273, migration 0026) no ar em 04/12/2026 (robô 20261204.1), conferência em produção pendente; Prioridade 2 (M-274, M-275, W-72) planejada
- [ ] **Phase 16: Produtor do Playbook** — em andamento: etapa 1 (Threads Demo em texto) codada e em ensaio na branch `fase-16/produtor-playbook`; etapas 2 (carrossel) e 3 (Reel e Short sem rosto, corte dos tweet-reels) a seguir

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

### Phase 14: Varredura contínua e vídeo que se entende
**Goal**: O robô vasculha o X o dia inteiro, só deixa entrar o que é atual, viral e do nicho, só publica o que se entende em português e monta o vídeo no padrão profissional (Cérebro Viral) — indicador-guia: tempo assistido
**Milestone**: v2.0 — a fase entra neste marco; o `milestone: fase-14` do `.planning/STATE.md` é o rótulo de trabalho da fase, não um marco novo
**Depends on**: Phase 13 (produto em produção); plano aprovado pelo dono em 01/12/2026
**Requirements**: — (sem REQ-IDs; os itens 1a–4d da 14-ESPEC, com os IDs M-/W- no `docs/MELHORIAS.md`)
**Spec**: `.planning/phases/14-varredura-continua-e-video-compreensivel/14-ESPEC.md` (itens 1a–4d); backlog em `docs/MELHORIAS.md` (Ciclo "Fase 14"); posição em `.planning/STATE.md`
**Etapas** (situação em 02/12/2026):
- [x] Etapa 0 — pôr no ar o que estava pronto (M-240…M-243, migration 0023) — no ar em 01/12/2026
- [x] Etapa 1 — varredura contínua: atual, viral e do nicho (1a–1g, migrations 0024 e 0025) — no ar em 02/12/2026
- [x] Etapa 2 — só vai ao ar o que dá para entender (2a–2d; conferência visual em `shadow`) — no ar em 02/12/2026
- [ ] Etapa 3 — vídeo no padrão profissional (3a–3d) — em andamento na branch `fase-14/etapa-3`; liga só com o OK do dono nas amostras
- [ ] Etapa 4 — medir e focar no que cresce (4a–4d) — pendente
**Success Criteria** (what must be TRUE; da seção "Verificação" do plano aprovado):
  1. Etapa 0: migrations 0020, 0021 e 0023 registradas em `_migrations_applied`; `radar_runs` e `system_alerts` recebendo linhas; logs do M-240 e do M-242 nas execuções de produção
  2. Etapa 1: 6 varreduras por dia nas execuções do Trigger.dev; 5 ou mais candidatos do X com vídeo por dia no banco; `enqueue_run_slots` mostrando o mesmo horário indo de `vazio` a tweet-reel no mesmo dia, sem conta de cliente nas reposições; idade real e classe gravadas em `viral_candidate_signals`
  3. Etapa 2: nenhum reel publicado com fala detectada e sem legenda; legenda do post em fallback abaixo de 10%; `RADAR_CLIP_CHECK=on` só depois do protocolo da 14-ESPEC (item 2c)
  4. Etapa 3: amostras conferidas quadro a quadro (texto dentro da área segura, legenda fora do vídeo na fonte horizontal, nada cortado) e aprovadas pelo dono; depois de ligado, tempo assistido mediano dos 20 primeiros reels comparado com o dos 42 anteriores
  5. Etapa 4: linha diária em `account_metrics_daily`; views do YouTube gravadas em `publication_targets` (coluna `reach`); cartões novos do `/insights` no preview local e em produção; custo real do mês lido pela API do Trigger.dev

### Phase 15: Regras da marca para o robô
**Goal**: Aplicar no Postador as regras do Playbook aprovado de @inteligenciafelix (§8), começando pelo que o loop de aprendizado precisa: números fixos de 24 h e 7 d, marcas de linha, molde e semente em cada post, e o rótulo de IA pela API em post com avatar
**Milestone**: v2.0
**Depends on**: Phase 14 (coleta de métricas em produção); plano aprovado pelo dono em 04/12/2026
**Requirements**: — (itens M-271…M-275 e W-72 no `docs/MELHORIAS.md`, Ciclo "Fase 15")
**Spec**: `.planning/phases/15-regras-da-marca-e-loop/15-ESPEC.md`
**Etapas** (situação em 04/12/2026):
- [ ] Prioridade 1 — retratos de 24 h e 7 d (M-271), marcas por post (M-272), rótulo de IA pela API (M-273), migration 0026 — no ar em 04/12/2026 (migration aplicada, robô 20261204.1, painel na Vercel); falta a conferência dos critérios 1 a 3
- [ ] Prioridade 2 — arquivo de parâmetros (M-274), conferência antes de publicar (M-275), ROI no `/insights` (W-72) — planejada
**Success Criteria**:
  1. Migration 0026 registrada em `_migrations_applied`; `publication_metric_snapshots` recebendo linhas de 24 h e 7 d nas 3 redes, com `hours_after_publish` entre 24 e 30 (e entre 168 e 174)
  2. Vídeo do avatar enviado pelo painel nasce com `has_ai_avatar` e as marcas escolhidas; post do radar nasce com `seed_type = outlier_terceiro`
  3. Post com avatar publicado com `ai_label_sent = true` e `ai_label_check` lido na coleta seguinte; nos 5 primeiros, conferir no app que o rótulo aparece (Instagram e Threads)

### Phase 16: Produtor do Playbook
**Goal**: O robô monta os posts da marca pelas regras do Playbook (vaga da grade, pauta, captura real, texto no molde, legenda da §5, conferência), no lugar dos geradores antigos e, na etapa 3, dos tweet-reels — só na conta do dono
**Milestone**: v2.0
**Depends on**: Phase 15; §8.18 do Playbook aprovada pelo dono em 04/12/2026 (vale para 3 deploys, cada um depois do Revisor aprovar o ensaio)
**Requirements**: — (M-279 no `docs/MELHORIAS.md`, Ciclo "Fase 16")
**Spec**: Playbook de @inteligenciafelix §8.18 (cofre Agency Machine)
**Etapas** (situação em 04/12/2026):
- [ ] Etapa 1 — Threads Demo em texto (migration 0029, OWNER_REGIME, parametros_marca, PRODUTOR_ENSAIO, núcleo comum) — codada; ensaio de 6 textos feito fora da produção, aguardando o Revisor; deploy 1 pré-aprovado depois do Revisor, com o Threads reconectado
- [ ] Etapa 2 — carrossel Demo no Instagram com captura real
- [ ] Etapa 3 — Reel e Short Demo sem rosto e saída dos tweet-reels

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
