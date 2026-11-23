---
gsd_state_version: 1.0
milestone: melhorias-m217-w67
milestone_name: — Branch de melhorias M-217…M-238 + W-45…W-68 (só recursos gratuitos)
status: Código pronto e commitado na branch melhorias/m217-w67 — NÃO deployado (nem motor, nem web); migração 0022 NÃO aplicada no banco
stopped_at: Itens M-217…M-232 (motor) e W-45…W-61, W-63…W-67 (web) commitados um a um em melhorias/m217-w67; testes verdes (motor 145 arquivos / 2134 testes + 2 skipped; web 27 arquivos / 196 testes). Pendente com o dono: migração 0022, push (Vercel) e npm run deploy (motor).
last_updated: "2026-11-20T00:30:00.000Z"
last_activity: 2026-11-19
progress:
  total_phases: 1
  completed_phases: 0
  total_plans: 45
  completed_plans: 45
  percent: 100
---

# GSD State

## Project Reference

**Produto:** SaaS de automação de conteúdo para Instagram/Threads/YouTube/TikTok (motor Trigger.dev na raiz + painel Next.js 15 em `web/`).
**Core value:** Qualquer pessoa, sem conhecimento técnico, publica conteúdo de qualidade no automático através do painel web.
**Backlog estratégico:** `docs/MELHORIAS.md` (§4.1/§4.2 têm as linhas desta branch com status "CODADO 2026-11-19, aguardando deploy").
**Current focus:** entregar a branch `melhorias/m217-w67` em produção com segurança (migração 0022 antes de qualquer deploy).

---

## Current Position

- **Branch:** `melhorias/m217-w67` (base `master`), não enviada (sem push) e não deployada.
- **Banco:** Postgres no **Supabase** (free), via pooler na porta 6543 com `prepare: false` — o Neon foi abandonado na migração de emergência M-177 (23/07/2026). Migrações SQL manuais em `web/drizzle/`, aplicadas por `web/scripts/apply-migrations.mjs` (idempotente, tabela `_migrations_applied`). A última é `0022_m229_w62_metricas_indices.sql`, **ainda não aplicada**.
- **Trigger.dev:** plano free; com o M-224 o `reply-comments` deixa de ser schedule (10 → 9 de 10 usados) — só vale após o deploy.
- **Testes (2026-11-19, nesta branch):** motor `npm test` = 145 arquivos / 2134 testes passando (+2 skipped); web `../node_modules/.bin/vitest run --config vitest.config.ts` = 27 arquivos / 196 testes passando.

**Itens da branch (detalhe no ledger dos commits e em `docs/MELHORIAS.md`):**

```
Motor: M-217 publicação incerta fail-closed · M-218 retry de tema genérico no rascunho · M-219 timeouts + fallback de modelo
       M-220 checagem pré-geração · M-221 saída cedo do otimizador · M-222 cota Gemini (disjuntor diário/retryDelay)
       M-223 thinkingBudget 0 em juízes · M-224 schedules 10→9 + pré-filtro de comentários · M-225 JSON por formato
       M-226 prompts sem contradição · M-227 CTA de pergunta fechada + 1º comentário · M-228 bandit de CTA
       M-229 migração 0022 + insights por conta · M-230 janelas adaptativas V2 · M-231 recomendações no relatório
       M-232 .env.example completo + teste de contrato
       M-233 teto de 5 hashtags · M-234 1ª linha ≤ 125 · M-235 legenda PT-BR queimada no tweet-reel
       M-236 gancho curto + área segura do overlay · M-237 card final com pergunta + emenda do replay
       M-238 ponte Agent-Reach → radar (task ingest-external-candidates)
       M-239 conta do dono só posta tweet-reel do X de tendência de IA (X_TRENDS_ONLY)
Web:   W-45 alertas só admin · W-46 paywall da estratégia + radar do dono · W-47 /engajar no matcher · W-48 presign com cota
       W-49 checkout sem duplicar assinatura · W-50 erros sem mensagem crua · W-51 headers de segurança
       W-52 e-mail de auth com alerta · W-53 exclusão de conta completa (LGPD) · W-54 SEO · W-55 páginas legais (rascunho)
       W-56 onboarding · W-57 base de UX · W-58 funil no /admin · W-59 sessão em cache · W-60 auto-refresh adaptativo
       W-61 períodos no /insights · W-63 rate limit em banco (0022) · W-64 prefs do onboarding (0022)
       W-65 teto diário da estratégia (0022) · W-66 CI do web com testes + ESLint · W-67 remove driver Neon + docs Supabase
       W-68 erro do login com Google não trava o botão
```

---

## Accumulated Context

### Key Decisions

| Decision | Rationale |
|----------|-----------|
| Edge TTS instead of ElevenLabs | ElevenLabs free tier proíbe uso comercial — Edge TTS é gratuito sem restrições |
| Gemini (free tier) para geração e juízes | Custo zero; a cota (429) é o gargalo — M-219/M-222/M-223 atacam isso |
| Pillow (Python) for image/carousel | Custo zero, previsível; DALL-E/Midjourney = custo alto e imprevisível |
| Direct Meta API calls (no SDK) | Wrapper npm abandonado há 2 anos; REST direto é mais confiável. Versão única em `src/publish/meta-api-version.ts` |
| AWS SDK v3 for R2 | R2 é S3-compatible; egress gratuito é crítico pois Meta API busca vídeo da URL |
| accessTokenEnvVar pattern: schema armazena nome da env var, nunca o token | Segurança FUND-04 — Information Disclosure prevention |
| Meta Insights period=day (nunca period=hour) | API não suporta granularidade horária — limitação confirmada |
| Next.js 15 para dashboard | Frontend + API unificados, deploy Vercel simples |
| Better Auth em vez de Clerk | Sem custo por usuário, open source |
| Supabase Postgres (free) + Drizzle ORM | Substituiu o Neon após a cota estourar (M-177); schema canônico em `web/db/schema.ts`, espelho em `src/db/schema.ts` |
| Tweet-reel SEM narração/voz/TTS (decisão do dono, 2026-11-19) | É o formato que mais performa (alcance mediano ~145 vs ~5 da imagem); melhorias só por texto na tela (M-235 legenda, M-236 gancho, M-237 card final) |
| Mudança de comportamento arriscada atrás de flag com default seguro | Flags lidas por `envFlag`/`envInt`/`envEnum` (`src/config/env.ts`); inventário por NOME em `.env.example` (teste de contrato M-232) |

### Architectural Constraints

- Motor (Trigger.dev SDK 4.4.3) e painel (Vercel) deployam separados: `npm run deploy` na raiz (roda o gate de render Python antes) e push para a Vercel.
- Trigger.dev free tier: 10 schedules — após o deploy desta branch ficam 9 usados.
- Objetivo do dono: otimizar resultados usando SOMENTE recursos gratuitos.

---

## Session Continuity

**Stopped at:** branch `melhorias/m217-w67` com todos os itens commitados e testes verdes; nada foi enviado nem deployado e a migração 0022 não foi aplicada.

**Próximos passos do dono (em ordem):**

1. **(a)** Confirmar se M-202…M-216 (branch anterior) já foram deployados no motor, e **reconectar o Threads** no painel — o token vencia em 21/09/2026.
2. **(b)** **Verificar o domínio no Resend.** Sem isso o cadastro por e-mail (verificação/reset) e todos os alertas por e-mail não chegam (W-52 passa a registrar a falha em `system_alerts`, mas não entrega o e-mail).
3. **(c)** **Aplicar a migração 0022 no Supabase ANTES de qualquer deploy** (motor ou web): de dentro de `web/`, `node scripts/apply-migrations.mjs` com `DATABASE_URL`, e conferir `+ 0022_m229_w62_metricas_indices.sql aplicada`. Sem ela quebram os SELECTs de `publications`/`publication_targets`/`user`/`brand_strategies`, o rate limit (W-63), as prefs do onboarding (W-64) e o teto da estratégia (W-65).
4. **(d)** Revisar juridicamente `/privacidade` e `/termos` (W-55) e preencher `[RAZÃO SOCIAL]`, `[CNPJ]`, `[ENDEREÇO]`, `[E-MAIL DO ENCARREGADO]`, `[FORO]` em `web/lib/legal.ts`; depois remover a faixa RASCUNHO/noindex e incluir as rotas no sitemap. Conferir também `ADMIN_EMAILS`, `VIRAL_RADAR_USER_ID` e `NEXT_PUBLIC_APP_URL` na Vercel (fail-closed sem elas).
5. **(e)** Push da branch (deploy do web na Vercel) e `npm run deploy` na raiz (motor). Nunca `npx trigger.dev deploy` direto.
6. **(f)** Após 1–2 semanas de logs, decidir as flags (env do Trigger.dev, salvo indicação):
   - `GENERIC_THEME_DRAFT_RETRY` — default on (M-218)
   - `PREGEN_PRODUCIBLE_CHECK` — default on (M-220)
   - `CONTENT_OPTIMIZE_SKIP_AT` — default desligado (vazio); sugerido 80 (M-221)
   - `QUOTA_WAIT_CHECKPOINT` — default off; `QUOTA_WAIT_CHECKPOINT_EXCLUDE` — default video-task,assemble-tweet-reel,carousel-task (M-222)
   - `GEMINI_JUDGE_THINKING` — default vazio (comportamento atual); "0" liga (M-223)
   - `REPLY_COMMENTS_FAST` — default off; `COMMENT_REPLY_CANNED` — default off; `COMMENTS_COUNT_PREFILTER` — default on (M-224)
   - `JSON_INSTRUCTION_SCOPED` — default off; `JSON_RESPONSE_SCHEMA` — default off, só com a anterior (M-225)
   - `CTA_COMMENT_MODE` — default on desde 2026-11-22 (decisão do dono); `FIRST_COMMENT` — default off (M-227)
   - `CTA_BANDIT` — off/shadow/on, default shadow (M-228)
   - `INSIGHTS_REEL_METRICS` — default on; pôr off se a Graph não devolver views/ig_reels_avg_watch_time (M-229)
   - `ADAPTIVE_WINDOWS_V2` — off/shadow/on, default shadow (M-230)
   - `STRATEGY_DAILY_LIMIT` — default 5, na Vercel (W-65)
   - `MAX_HASHTAGS` — default 5 (M-233); só definir se quiser outro teto
   - `FIRST_LINE_GUARD` — default on (M-234); medir pela linha de log `[tweet-reel-copy] M-234 primeira linha:`
   - `TWEET_REEL_SUBTITLES` — default on desde 2026-11-22, amostra aprovada pelo dono (M-235; +1 chamada Gemini por reel, modelo `GEMINI_TRANSCRIBE_MODEL`)
   - `TWEET_REEL_HOOK_MAX_WORDS` — default 8; 0 volta ao gancho antigo de 15–25 palavras (M-236; afeta também o print do X e a 1ª linha da legenda)
   - `TWEET_REEL_END_CARD` — default on desde 2026-11-22, amostra aprovada pelo dono (M-237; o card só aparece se a legenda fechar com pergunta fechada, ou seja, com `CTA_COMMENT_MODE` ou `CTA_BANDIT=on`)
   - `AGENT_REACH_INGEST_ENABLED` — default on (kill-switch da task); `AGENT_REACH_WINDOW_HOURS` — default 48 (M-238)
   - `X_TRENDS_ONLY` — default on (M-239); vale SÓ para a conta do dono (`VIRAL_RADAR_USER_ID`; sem essa env não age); clientes do SaaS e posts manuais do painel não mudam; `off` volta ao comportamento antigo. `X_TRENDS_ONLY_SINCE` — default no código (2026-11-23T19:30:00Z); definir com o instante do deploy para segurar os aprovados não-X antigos do dono
7. **(g)** **Tweet-reel (sem narração, decisão do dono):** ver as amostras e, se aprovar, ligar no Trigger.dev:
   - Legenda M-235 → `TWEET_REEL_SUBTITLES=on`. Amostras: `C:\Users\RODRIG~1\AppData\Local\Temp\claude\6e588d63bb0d7d2d\6eb828d2-0567-413e-9cad-a35beb9d72a8\scratchpad\amostra-tweet-reel-legenda.mp4` e `...\scratchpad\amostra-tweet-reel-legenda-meio.png`.
   - Card final M-237 → `TWEET_REEL_END_CARD=on`. Amostras: `...\scratchpad\m237\sample.mp4`, `...\scratchpad\m237\f_card.png`, `...\scratchpad\m237\strip.png`.
   - Overlay M-236 (já no default): `...\scratchpad\m236-curto.png` e `...\scratchpad\m236-puro.png`. (O scratchpad é temporário: copiar as amostras para fora se quiser guardá-las.)
8. **(h)** **Ponte Agent-Reach (M-238):** exige o deploy do motor (a task `ingest-external-candidates` é nova) e o PC ligado. Confirmar de qual ambiente é a `TRIGGER_SECRET_KEY` do `.env` da raiz; testar uma vez com `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\agent-reach-bridge.ps1 --send --limit 2` e conferir a linha em `radar_runs` (trigger `agent-reach-x`); depois decidir se registra no Agendador de Tarefas os dois `schtasks` (09:00 e 18:00) documentados no topo de `scripts/agent-reach-bridge.ps1`.
9. **(i)** **Refazer o login do Instagram no Agent-Reach** — está bloqueado por senha; só o dono pode entrar.
10. **(j)** Lane web: aplicar em `web/lib/caption-preview.ts` o mesmo teto de 5 hashtags do M-233 (a prévia "Ver como vai sair" ainda pode mostrar mais tags que o publicado). Validar o W-68 no preview da Vercel.

**Observação de ambiente:** `web/` tem um `.git` aninhado e obsoleto; todo git (status/diff/commit) deve ser feito pela raiz do repositório.

**Next action:** dono executa os passos (a)–(e) acima; depois disso, nova sessão lê `docs/MELHORIAS.md` §4 e move para o §7 os itens confirmados em produção.
