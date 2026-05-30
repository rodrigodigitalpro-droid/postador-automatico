---
gsd_state_version: 1.0
milestone: v2.0
milestone_name: — SaaS Dashboard
status: Fases 10–13 COMPLETAS — código v2.0 completo, falta deploy manual na Vercel
stopped_at: Fases 10 (Calendário), 11 (Billing/Stripe), 12 (Histórico/Notificações) e 13 (Landing/Deploy) implementadas e comitadas. Build de produção verde (13 rotas), 154 testes do motor passando, smoke test runtime OK (DB Neon conectado, rotas protegidas, webhook/cron exigem secret). Pendente: configurar Stripe (conta + 3 prices + webhook), domínio/env vars na Vercel e deploy — ver web/DEPLOY.md.
last_updated: "2026-05-30T21:10:00.000Z"
last_activity: 2026-05-30
progress:
  total_phases: 7
  completed_phases: 7
  total_plans: 6
  completed_plans: 6
  percent: 100
---

# GSD State

## Project Reference

**Milestone:** v2.0 — SaaS Dashboard
**Core value:** Qualquer pessoa, sem conhecimento técnico, consegue usar o motor de publicação automática através de um dashboard web com login, conexão de contas e agendamento visual.
**Current focus:** Phase 09 — Fila de Conteúdo

---

## Current Position

Phase: 07 (Fundação Web) — COMPLETA ✓
Plan: 2 of 2 — COMPLETO
**Milestone v1.0:** ARQUIVADO → `.planning/milestones/v1.0-ROADMAP.md`
**Milestone v2.0:** EM PROGRESSO

```
[Fase 07] [x] Fundação web (Next.js 15, Neon Postgres, Drizzle)
[Fase 08] [x] Autenticação + Onboarding
[Fase 09] [x] Fila de Conteúdo + Aprovação
[Fase 10] [x] Calendário Visual (drag-and-drop + 3 modos + limites)
[Fase 11] [x] Billing (Stripe: trial, checkout, gating, webhook)
[Fase 12] [x] Histórico + Notificações (email via Resend + cron)
[Fase 13] [x] Landing Page + preparação de Deploy Vercel
```

**Last activity:** 2026-05-30

---

## Performance Metrics (v1.0 — SHIPPED)

- Phases complete: 7/7 (incluindo 4.5)
- Requirements covered: 23/23
- Plans complete: 12/12
- Tests: 154 passando, 0 falhas

---

## Accumulated Context

### Key Decisions (herdadas do v1.0)

| Decision | Rationale |
|----------|-----------|
| Edge TTS instead of ElevenLabs | ElevenLabs free tier proíbe uso comercial — Edge TTS é gratuito sem restrições |
| Gemini 2.0 Flash Lite replaces Claude 3.5 Haiku | Anthropic API key unavailable — Gemini free tier sufficient for MVP content generation |
| Pillow (Python) for image/carousel | Custo zero, previsível; DALL-E/Midjourney = custo alto e imprevisível |
| Direct Meta API calls (no SDK) | Wrapper npm abandonado há 2 anos; REST direto é mais confiável |
| AWS SDK v3 for R2 | R2 é S3-compatible; egress gratuito é crítico pois Meta API busca vídeo da URL |
| FFmpeg via Trigger.dev build extension | Trigger.dev inclui FFmpeg na imagem de deploy automaticamente |
| accessTokenEnvVar pattern: schema armazena nome da env var, nunca o token | Segurança FUND-04 — Information Disclosure prevention |
| Meta Insights period=day (nunca period=hour) | API não suporta granularidade horária — limitação confirmada |
| Next.js 15 para dashboard | Frontend + API unificados, deploy Vercel simples |
| Better Auth em vez de Clerk | Sem custo por usuário, open source |
| Neon Postgres + Drizzle ORM | Gratuito para começar, escala bem, TypeScript nativo |

### Planos de Preços (v2.0)

| Plano | Mensal | Anual | Contas | Formatos |
|-------|--------|-------|--------|---------|
| Starter | R$ 97 | R$ 77/mês | 1–2 | Imagens |
| Pro | R$ 197 | R$ 157/mês | 3–5 | Imagens + Carrosséis |
| Agência | R$ 397 | R$ 317/mês | 10–15 | Imagens + Carrosséis + Reels |
| Trial | 7 dias grátis sem cartão | — | recursos Starter |

### Architectural Constraints

- Motor backend (Trigger.dev) permanece inalterado — dashboard chama tasks via Trigger.dev SDK
- Banco de dados necessário agora: usuários, planos, histórico de publicações, tokens OAuth
- Deploy inicial: local para validação → Vercel (frontend) + Railway (se necessário) para produção
- Trigger.dev free tier: 10 schedules — migrar para plano pago ao escalar

---

## Session Continuity

**Stopped at:** Fase 09 planejada — UI-SPEC aprovada + 2 planos criados (Schema/Actions wave 1, UI wave 2)
**Next action:** `/gsd-execute-phase 09` — Executar fila de conteúdo
