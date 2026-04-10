# Postador Automático SaaS

## What This Is

Plataforma SaaS que automatiza a criação e publicação de conteúdo personalizado em redes sociais. O sistema gera roteiros, narração, legendas e hashtags baseados no nicho e voz de cada cliente — publicando automaticamente sem intervenção manual. Diferente dos concorrentes que entregam conteúdo genérico, cada publicação é autêntica e personalizada como se fosse feita por um social media humano.

## Core Value

Qualquer pessoa, sem conhecimento técnico, consegue ter conteúdo profissional e personalizado publicado automaticamente nas suas redes — sem apertar nenhum botão depois da configuração inicial.

## Current Milestone: v1.0 Pipeline Completo de Conteúdo

**Goal:** Pipeline end-to-end que gera, produz e publica os 3 formatos (imagem, carrossel, vídeo) automaticamente no Instagram com agendamento inteligente — custo zero.

**Target features:**
- Fundação: Trigger.dev + Cloudflare R2 + schema de config do cliente (inclui modo de agendamento)
- Geração: Claude API decide formato e gera roteiro, slides, legenda e hashtags
- Produção de mídia: image-task (Pillow), carousel-task (Pillow multi-slide), video-task (FFmpeg + Edge TTS)
- Publicação: publish-task por formato com retry automático
- Orquestração: pipeline-run que roteia para a task de produção correta
- Agendamento inteligente em 3 modos: manual (horários fixos), IA sem dados (Claude sugere), IA com dados (Meta Insights API → Claude reconfigura crons via Trigger.dev API)

## Requirements

### Validated

(None yet — ship to validate)

### Active

**Geração de conteúdo:**
- [ ] Geração automática de calendário editorial baseado no nicho do usuário
- [ ] Usuário pode opcionalmente definir tema ou palavra-chave para guiar a geração
- [ ] Roteiros gerados pelo Claude AI, personalizados por nicho, tom de voz e público-alvo
- [ ] Suporte multilingual — sistema adapta idioma conforme configuração do cliente
- [ ] Legendas com CTA e hashtags personalizadas por nicho (não genéricas)
- [ ] Variedade estratégica de formatos: Reels, Carrosséis e Imagens

**Produção de vídeo:**
- [ ] Reels com texto animado sobre vídeo/imagem de fundo (estilo faceless)
- [ ] Reels no formato slideshow de imagens com áudio e texto
- [ ] Narração natural via ElevenLabs (não robótica)
- [ ] Conteúdo visual único por publicação — sem templates repetidos

**Publicação automática:**
- [ ] Agendamento e publicação automática no Instagram via Meta API
- [ ] Jobs rodando na nuvem via Trigger.dev (sem PC ligado)
- [ ] Retry automático em caso de falha na API
- [ ] Monitoramento de status de cada publicação

**Configuração do cliente:**
- [ ] Perfil de negócio: nicho, tom de voz, público-alvo, idioma
- [ ] Vinculação de conta do Instagram (Meta API)
- [ ] Frequência de publicação configurável
- [ ] Tipos de conteúdo habilitados pelo cliente

**MVP — operação manual:**
- [ ] Sistema funciona via scripts/CLI sem interface web
- [ ] Rodrigo opera manualmente para primeiros clientes (onboarding manual)
- [ ] Validação nas redes do próprio Rodrigo (nicho saúde/emagrecimento)

### Out of Scope

- **Outras redes sociais no MVP** — TikTok, YouTube, Facebook ficam para fase 2 após validação no Instagram
- **Interface web / dashboard** — MVP opera via CLI, frontend entra após primeira receita
- **Aprovação manual de conteúdo** — publicação 100% automática desde o início
- **Sistema de pagamento integrado** — cobrança manual nos primeiros clientes, automatiza depois
- **Análise de métricas/engajamento** — monitoramento básico apenas, analytics completo é fase futura
- **Sistema de recrutamento de influencers** — projeto separado, construído após Postador gerar receita

## Context

**Criador:** Rodrigo Felix — manipulador farmacêutico CLT, empreendedor digital, sem background técnico em programação. Aprendendo Claude Code na prática.

**Motivação:** Sair do CLT até dezembro/2026. Postador Automático é a primeira fonte de receita digital recorrente.

**3 frentes de receita simultâneas:**
1. Próprias redes crescem com conteúdo automático → monetização do algoritmo
2. Clientes pagam mensalidade pelo serviço → SaaS
3. Link do HerbCitrun na bio → vendas de suplemento (afiliação)

**Stack escolhida:**
- Claude AI (Anthropic) — geração de roteiros, legendas, hashtags
- ElevenLabs — narração natural em qualquer idioma
- Trigger.dev — agendamento e execução na nuvem (free tier no MVP)
- Meta Graph API — publicação no Instagram (conta de desenvolvedor já existe)

**Concorrentes identificados:** MakeReels e similares — problema: conteúdo genérico, narração robótica, sem personalização real.

**Diferencial competitivo:** Personalização real por nicho + narração natural + variedade dinâmica de formatos.

## Constraints

- **Orçamento**: Zero investimento inicial — usar apenas free tiers (Trigger.dev $5/mês, Claude API, ElevenLabs free)
- **Infraestrutura**: Tudo na nuvem — sem servidor local, sem PC ligado
- **Usuário final**: Qualquer pessoa sem conhecimento técnico deve conseguir usar
- **Contato com cliente**: Zero interação manual — toda venda e entrega deve ser automática
- **Meta API**: Conta de desenvolvedor já existe, mas requer aprovação para permissões de publicação
- **ElevenLabs**: Free tier tem limite de caracteres/mês — monitorar uso no MVP
- **Plataforma inicial**: Instagram apenas no MVP — Meta API é a mais madura e documentada

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Instagram-first no MVP | API mais madura, maior retorno para negócios locais brasileiros | — Pending |
| Publicação 100% automática | Rodrigo quer zero interação manual — qualquer aprovação seria barreira de uso | — Pending |
| Trigger.dev para jobs | Roda na nuvem sem servidor, free tier suficiente para MVP, retry automático nativo | — Pending |
| ElevenLabs para narração | Qualidade humana, multilingual, API simples — diferencial vs. narrador robótico dos concorrentes | — Pending |
| MVP sem interface web | Reduz complexidade, permite validar o core (geração + publicação) antes de construir UI | — Pending |
| Conteúdo multilingual | Produto desde o início pensado para mercado amplo, não só Brasil | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-04-10 — Milestone v1.0 started*
