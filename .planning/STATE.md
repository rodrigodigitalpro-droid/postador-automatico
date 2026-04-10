# GSD State

## Project Reference

**Milestone:** v1.0 — Pipeline Completo de Conteúdo
**Core value:** Qualquer pessoa, sem conhecimento técnico, consegue ter conteúdo profissional e personalizado publicado automaticamente nas suas redes — sem apertar nenhum botão depois da configuração inicial.
**Current focus:** Phase 1 — Fundação

---

## Current Position

**Phase:** 1 — Fundação
**Plan:** Not started
**Status:** Roadmap created — ready for phase planning
**Progress:** 0/6 phases complete

```
[Phase 1] [ ] Fundação
[Phase 2] [ ] Geração
[Phase 3] [ ] Produção de Mídia
[Phase 4] [ ] Publicação
[Phase 5] [ ] Orquestração
[Phase 6] [ ] Agendamento
```

**Last activity:** 2026-04-10 — Roadmap v1.0 created (6 phases, 23 requirements mapped)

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

Next action: `/gsd-plan-phase 1`

Phase 1 scope: FUND-01 (client config schema), FUND-02 (Trigger.dev TypeScript project), FUND-03 (Cloudflare R2 bucket + S3 client), FUND-04 (environment variables / secrets)
