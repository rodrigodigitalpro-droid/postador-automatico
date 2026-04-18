# Postador Automático SaaS

## What This Is

Plataforma SaaS que automatiza a criação e publicação de conteúdo personalizado em redes sociais. O sistema gera roteiros, narração, legendas e hashtags baseados no nicho e voz de cada cliente — publicando automaticamente sem intervenção manual.

## Core Value

Qualquer pessoa, sem conhecimento técnico, consegue ter conteúdo profissional e personalizado publicado automaticamente nas suas redes — sem apertar nenhum botão depois da configuração inicial.

## Current State — v1.0 SHIPPED (2026-04-18)

O motor de backend está 100% completo:
- Geração de conteúdo com Gemini 2.0 Flash Lite (formato, roteiro, legenda, hashtags)
- Produção de mídia: imagem (Pillow), carrossel (Pillow multi-slide), vídeo/reel (Edge TTS + FFmpeg)
- Publicação no Instagram via Meta Graph API com retry automático
- Orquestração completa via pipeline-run (geração → produção → publicação)
- Agendamento em 3 modos: manual (horários fixos), ia-sem-dados (Gemini sugere), ia-com-dados (Meta Insights + Gemini)
- 154 testes passando, 23/23 requirements cobertos

## Current Milestone: v2.0 — SaaS Dashboard

**Goal:** Dashboard web completo que permite qualquer pessoa usar o motor sem conhecimento técnico — com login, conexão de contas, agendamento visual, aprovação de conteúdo e cobrança automática.

**Planos (7 subfases):**
- 7.1: Fundação web (Next.js 15, Neon Postgres, Drizzle ORM, estrutura base)
- 7.2: Autenticação (email/senha + Google OAuth, onboarding, conectar Instagram)
- 7.3: Fila de conteúdo (aprovar, visualizar, editar legenda, regenerar)
- 7.4: Calendário visual (drag-and-drop, agendamento dos 3 modos)
- 7.5: Billing (Stripe, 3 planos + trial 7 dias + créditos avulsos)
- 7.6: Histórico + notificações por email
- 7.7: Landing page + deploy em produção (Vercel)

**Stack v2.0:** Next.js 15, TypeScript, Neon Postgres, Drizzle ORM, Better Auth, Tailwind v4 + shadcn/ui, Stripe, Resend, Vercel

**Planos de preços:**
| Plano | Mensal | Anual | Contas | Formatos |
|-------|--------|-------|--------|---------|
| Starter | R$ 97 | R$ 77/mês | 1–2 | Imagens |
| Pro | R$ 197 | R$ 157/mês | 3–5 | Imagens + Carrosséis |
| Agência | R$ 397 | R$ 317/mês | 10–15 | Imagens + Carrosséis + Reels |
| Trial | 7 dias grátis sem cartão | — | recursos Starter |

## Context

**Criador:** Rodrigo Felix — manipulador farmacêutico CLT, empreendedor digital.
**Motivação:** Sair do CLT até dezembro/2026. Postador Automático é a primeira fonte de receita digital recorrente.
**Público-alvo:** Criadores de conteúdo (autoridade e marca pessoal) e agências.
**Redes suportadas (v2.0):** Instagram, TikTok, YouTube, Kwai, Telegram.

## Key Decisions

| Decision | Rationale | Status |
|----------|-----------|--------|
| Gemini 2.0 Flash Lite em vez de Claude | API key indisponível no MVP | Validated |
| Edge TTS em vez de ElevenLabs | Free tier proíbe uso comercial | Validated |
| Pillow para imagens | Custo zero, previsível | Validated |
| Meta API direta (sem SDK) | Wrapper npm abandonado | Validated |
| AWS SDK v3 para R2 | Egress gratuito crítico | Validated |
| Sem banco de dados no motor | 1 cliente; env vars suficiente | Validated |
| Next.js 15 para dashboard | Frontend + API unificados, deploy Vercel simples | Active |
| Better Auth em vez de Clerk | Sem custo por usuário | Active |
| Neon Postgres + Drizzle | Gratuito para começar, escala bem | Active |

<details>
<summary>v1.0 — Histórico (2026-04-10 → 2026-04-18)</summary>

Motor backend completo: Trigger.dev + Cloudflare R2 + Gemini + Pillow + Edge TTS + FFmpeg + Meta Graph API + agendamento inteligente.
23/23 requirements, 154 testes, 7 fases, 12 planos, 66 commits.

</details>
