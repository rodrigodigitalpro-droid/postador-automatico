---
gsd_state_version: 1.0
milestone: v1.0
milestone_name: milestone
status: planning
last_updated: "2026-04-11T12:15:09.919Z"
last_activity: 2026-04-10 — Roadmap v1.0 created (6 phases, 23 requirements mapped)
progress:
  total_phases: 6
  completed_phases: 0
  total_plans: 2
  completed_plans: 1
  percent: 50
---

# GSD State

## Project Reference

**Milestone:** v1.0 — Pipeline Completo de Conteúdo
**Core value:** Qualquer pessoa, sem conhecimento técnico, consegue ter conteúdo profissional e personalizado publicado automaticamente nas suas redes — sem apertar nenhum botão depois da configuração inicial.
**Current focus:** Phase 1 — Fundação

---

## Current Position

**Phase:** 1 — Fundação
**Plan:** 01 complete (1/2 plans done)
**Status:** Phase 1 in progress — Plan 01 complete
**Progress:** [█████░░░░░] 50%

```
[Phase 1] [~] Fundação (1/2 plans complete)
[Phase 2] [ ] Geração
[Phase 3] [ ] Produção de Mídia
[Phase 4] [ ] Publicação
[Phase 5] [ ] Orquestração
[Phase 6] [ ] Agendamento
```

**Last activity:** 2026-04-11 — Phase 1 Plan 01 (Fundação scaffolding) complete — 12 tasks, 12 tests passing

---

## Performance Metrics

- Phases complete: 0/6
- Requirements covered: 23/23
- Plans complete: 0

---

## Accumulated Context

### Key Decisions

| Decision | Rationale |
|----------|-----------|
| Edge TTS instead of ElevenLabs | ElevenLabs free tier proíbe uso comercial — Edge TTS é gratuito sem restrições |
| Claude 3.5 Haiku for generation | Mais barato ($0.0004/post típico), suficiente para conteúdo curto estruturado |
| Pillow (Python) for image/carousel | Custo zero, previsível; DALL-E/Midjourney = custo alto e imprevisível |
| Direct Meta API calls (no SDK) | Wrapper npm abandonado há 2 anos; REST direto é mais confiável |
| AWS SDK v3 for R2 | R2 é S3-compatible; egress gratuito é crítico pois Meta API busca vídeo da URL |
| FFmpeg via Trigger.dev build extension | Trigger.dev inclui FFmpeg na imagem de deploy automaticamente — sem provisionamento manual |
| No database in MVP | 1 cliente inicial; configs como JSON + env vars evitam complexidade desnecessária |
| Zod v4 usa parâmetro `error` (string) em vez de `errorMap` | API mudou na v4 — errorMap foi removido |
| accessTokenEnvVar pattern: schema armazena nome da env var, nunca o token | Segurança FUND-04 — Information Disclosure prevention |
| trigger.config.ts usa project ref real `postador-automatico-X2gr` | Instrução do usuário — valor real disponível, sem placeholder |

### Architectural Constraints

- Trigger.dev free tier: 10 schedules (~10 clientes máximo no MVP)
- R2 free tier: 10 GB/mês — cleanup após publicação confirmada é necessário
- Meta API: Meta API approval para permissões de publicação pode bloquear Phase 4 — aplicar antecipadamente
- Node.js 20 LTS: requerido por `@trigger.dev/sdk` e `@anthropic-ai/sdk`

### Blockers / Risks

- Meta API approval: aplicar para `instagram_business_content_publish` em paralelo com o desenvolvimento das fases iniciais
- Pillow em Node.js: imagens geradas por Python precisam ser chamadas via child process — testar integração na Phase 3

---

## Session Continuity

**Stopped at:** Completed Phase 1 Plan 01 — Fundação scaffolding
**Next action:** Execute Phase 1 Plan 02 (if exists) or proceed to Phase 2

Phase 1 Plan 01 complete: FUND-01, FUND-02, FUND-03, FUND-04 all implemented and tested.
Smoke test manual pendente: bucket R2 precisa de acesso público configurado antes de `npx trigger.dev@latest deploy`.
