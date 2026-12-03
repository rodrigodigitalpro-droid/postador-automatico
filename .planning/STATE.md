---
gsd_state_version: 1.0
milestone: fase-14
milestone_name: — Fase 14, varredura contínua e vídeo que se entende (plano aprovado pelo dono em 01/12/2026)
status: Etapas 0, 1 e 2 em produção; Etapa 3 com o código no ar e as flags desligadas, aguardando o OK do dono nas amostras; Etapa 4 pendente
stopped_at: Etapa 3 (3a–3d) integrada com o master (89a2931) e no ar em 03/12/2026 no robô 20261203.2, com TWEET_REEL_LAYOUT/HOOK_STYLE/COLD_OPEN nos defaults (reel igual ao v1). Amostras enviadas ao dono em 03/12 (idênticas, byte a byte, às refeitas depois da integração). W-71 no ar (painel). Falta o OK do dono para ligar as 3 flags.
last_updated: "2026-12-03T11:50:00.000Z"
last_activity: 2026-12-03
progress:
  # contado por etapa da Fase 14 (0 a 4); o detalhe por item está na 14-ESPEC
  total_phases: 1
  completed_phases: 0
  total_plans: 5
  completed_plans: 3
  percent: 60
---

# GSD State

## Referência

- **Produto:** SaaS de automação de conteúdo (motor Trigger.dev na raiz + painel Next.js 15 em `web/`).
- **Fase atual:** 14 — o robô vasculha o X o dia inteiro, só deixa entrar o que é atual, viral e do nicho, só publica o que se entende em português e monta o vídeo no padrão do Cérebro Viral. Indicador-guia: tempo assistido.
- **Especificação técnica:** `.planning/phases/14-varredura-continua-e-video-compreensivel/14-ESPEC.md` (itens 1a–4d, com as notas "Ajustes da implementação/revisão" de cada um).
- **Plano aprovado:** `~/.claude/plans/analise-o-projeto-de-synthetic-galaxy.md` (fora do repositório).
- **Backlog:** `docs/MELHORIAS.md` — ativos da fase no §4.1/§4.2 (Ciclo "Fase 14"), concluídos no §7, o que ficou de fora no §6.
- **Roadmap:** `.planning/ROADMAP.md` → Phase 14, dentro do marco v2.0 (o `milestone: fase-14` acima é o rótulo de trabalho da fase, não um marco novo).

---

## Posição atual (03/12/2026, horário de Brasília)

| Etapa | Itens | Situação |
|---|---|---|
| 0 — pôr no ar o que estava pronto | M-240, M-241, M-242, M-243 · migration 0023 (tabela do M-244) | **no ar desde 01/12** |
| 1 — varredura contínua (atual, viral, do nicho) | 1a M-247 · 1b M-248 · 1c M-246 · 1d M-249 · 1e M-250 · 1f M-251 · 1g M-252 | **no ar desde 02/12** |
| 2 — só vai ao ar o que dá para entender | 2a M-253 · 2b M-254 · 2c M-255 · 2d M-256 | **no ar desde 02/12** — M-255 em `shadow` |
| 3 — vídeo no padrão profissional | 3a M-257 · 3b M-258 · 3c M-259 · 3d M-260 | **código no ar desde 03/12** (robô 20261203.2) com as 3 flags nos defaults — reel igual ao v1; amostras enviadas ao dono em 03/12; liga com o OK dele |
| 4 — medir e focar no que cresce | 4a M-244 (coleta) · 4b M-261 · 4c M-262 · 4d W-69 | **pendente** |

**Produção:**
- Código em produção: `89a2931` (`master` = `fase-14/etapa-1` = `fase-14/etapa-3`; o web na Vercel a partir do `master`, com o W-71 desde 03/12).
- Robô no Trigger.dev na versão **20261203.2** (03/12): 31 tasks; imagem com `onnxruntime` e `numpy` (detector de fala). A 20261203.1 (02/12) foi a das Etapas 1 e 2.
- Ordem da montagem do dono depois da integração da Etapa 3: 1g (relê o post) → download → 3a (sonda da geometria, antes da legenda por causa do teto de 24 caracteres) → 2c em paralelo com 2b (com o `clip_check`) → destinos (dispensar › encerrar › devolver) → 3b (título e gancho) → 3c (abertura) → montagem com o card final v2 (3d) → capa e Story → janela no INSERT (1g).
- Banco (Supabase): todas as migrations até a **0025** aplicadas — 0023 em 01/12; 0024 (`viral_candidate_signals`) e 0025 (`x_watchlist_sweeps`) em 02/12.
- Schedules: **9 de 10** (plano gratuito) — `discover-viral-clips` `30 1,8,12,16,19,22 * * *` (6 varreduras/dia; a das 08:30 UTC é a completa), `daily-guard` `0 11,23 * * *` (manhã conserta, 20h de Brasília repõe e avisa), `enqueue-for-active-accounts` `0 9 * * *`, `publish-approved` `*/10`, `collect-insights` `0 */6`, `comment-dm` `*/15`, `enqueue-threads-text` `0 * * * *`, `refresh-tokens` `0 3 * * *`, `watchdog` `*/30`.

---

## Flags da Fase 14 (só nomes e defaults; inventário em `.env.example`)

Só a conta do dono (`VIRAL_RADAR_USER_ID`, regime `X_TRENDS_ONLY`): M-241 a M-243, 1a–1g, 2c e 3a–3c (3b e 3c só na fila automática; 4a e 4c, previstos, também). M-240, 2a, 2b e 2d valem para toda montagem de tweet-reel, atrás de flag com default seguro: não há guarda do dono nesse caminho — o clique manual do `/radar` ganhou o destino "montar-com-aviso" do 2b; desde o W-71 (03/12) as actions do `/radar` só aceitam o dono, então na prática só ele monta tweet-reel. Com `TWEET_REEL_LAYOUT=v2`, o clique manual do dono também sai na geometria v2, com a frase dele no título grande (3b e 3c não mexem no manual) — decisão do dono antes de ligar. A geração de conteúdo dos clientes não muda. Rollback por flag, sem deploy.

| Etapa | Flag = default |
|---|---|
| 0 (M-240…M-242) | `TWEET_REEL_SUBTITLES_REQUIRED=on` · `RADAR_PERF_SIGNAL=off` · `VIRAL_X_PACE_MS=2500` · `VIRAL_X_RETRY_DELAY_MS=6000` |
| 1a | `VIRAL_X_VIDEO_MIN_VIEWS=5000` · `VIRAL_X_VIDEO_MIN_LIKES=100` · `VIRAL_X_VIDEO_MIN_SECONDS=6` · `VIRAL_X_VIDEO_MAX_HEIGHT=1080` |
| 1b | `VIRAL_X_READ_MODE=alternado` · `VIRAL_X_SWEEP_BUDGET_MS=300000` · `VIRAL_X_ROTATION_BUDGET_MS=150000` · `VIRAL_X_MAX_ACCOUNTS_PER_SWEEP=25` · `VIRAL_X_BANK_PER_SWEEP=6` · `VIRAL_X_SWEEP_MEMORY=on` |
| 1c | `RADAR_SIGNALS=on` |
| 1d | `RADAR_ROUNDS=on` · `RADAR_PERSIST_REJECTED=on` · `RADAR_JUDGE_V2=on` |
| 1e | `RADAR_REAL_AGE=on` · `RADAR_MAX_TWEET_AGE_HOURS=72` · `RADAR_RANK_V2=on` (off/shadow/on) |
| 1f | `RADAR_REPLAN_ROUNDS=on` · `DAILY_GUARD_CLOSING=on` |
| 1g | `RADAR_PRECHECK=on` |
| 2a / 2b / 2d | `GEMINI_OVERLOAD_RETRY=on` · `TWEET_REEL_SPEECH_CHECK=on` (+ `PYTHON_BIN_PATH`) · `GEMINI_TRANSCRIBE_FALLBACK_MODEL=gemini-3.1-flash-lite` |
| 2c | `RADAR_CLIP_CHECK=shadow` (off/shadow/on) · `RADAR_CLIP_CHECK_MODEL=gemini-2.5-flash-lite` |
| 3 (no ar desde 03/12; defaults até o OK do dono — ligar por variável no Trigger.dev, sem deploy) | `TWEET_REEL_LAYOUT=v1` · `TWEET_REEL_HOOK_STYLE=descritivo` · `TWEET_REEL_COLD_OPEN=off` |
| 4 (previstas na 14-ESPEC, ainda sem código) | `ACCOUNT_DAILY_INSIGHTS` (off/owner/all, default owner) · `RADAR_CLASS_FOCUS` (off/shadow/on, default shadow) |

`RADAR_CLIP_CHECK=on` só com o protocolo da 14-ESPEC (2c): duas rodadas de backtest em dias diferentes + W-70 + M-264 + M-263.

---

## Conferir em produção nos próximos dias

1. **Duração das 6 varreduras:** `x_watchlist_sweeps.duration_ms` (ou o log `[x-watchlist] varredura …`) — completa até 300 s, rodízio até 150 s; contas lidas na 1ª e na 2ª passada.
2. **Juiz com classe e nota:** `judge_class`/`judge_score` gravados em `viral_candidate_signals`; reprovados como `dismissed` com `fail_reason` "reprovado pelo juiz: …".
3. **Primeira montagem (`assemble-tweet-reel`):** logs `[tweet-reel-subtitles] fase 14 (2b): detector de fala …` e `fase 14 (2c): conferência visual (shadow) …`; `clip_check`/`clip_class` gravados.
4. **Reposições só do dono:** `enqueue-for-active-accounts-run` com `{ somenteUserId }` nunca lê conta de cliente; `enqueue_run_slots` mostrando horário indo de `vazio` a tweet-reel no mesmo dia.
5. **Cota do Gemini:** 429 nos logs da legenda, do juiz e da conferência (ver M-266).
6. **Primeiras montagens na 20261203.2 (flags da Etapa 3 desligadas):** o reel tem de sair como na 20261203.1 (v1); conferência agendada pela sessão para 03/12 às 08h23 de Brasília.
7. **Depois de ligar as 3 flags:** a primeira montagem da fila automática com título grande, legenda abaixo do vídeo, `[Editor de montagem] Abertura no resultado` quando houver corte e o card final v2.

**Conferido em 03/12 (08h23 de Brasília, só leitura):**
- Itens 1–3, 5 e 6 conferidos (nenhum 429 nem sobrecarga do Gemini nas execuções do dia): completa das 05:30 com 23 de 25 contas em 164 s (60 candidatos; @xai deu 500 e @mreflow 404); juiz com classe e nota, 8 reprovados gravados como dispensados.
- Nas montagens das 06:00 e na das 08:00, todas na 20261203.2:
  - a releitura do post (1g) achou os quatro no ar, com 10,8 a 33,5 h de idade;
  - o detector de fala mediu 44 s e 31 s de fala (legenda de 20 e de 12 telas), 0 s num clipe e um clipe sem faixa de áudio;
  - a conferência visual em `shadow` gravou a classe dos quatro;
  - o reel saiu no v1 (quadro conferido: título do overlay e "Leia a legenda"); nenhuma `TWEET_REEL_*` nas variáveis de produção.
- Guarda das 08:00: achou 2 de 3 posts, replanejou e repôs a vaga sem aviso nem espera cobrada. As duas tasks da guarda somaram 0,9 s de execução; em 01/12, na versão antiga, foram 481 s.
- Item 4: só o dono tem conta de rede social conectada e nenhuma linha de outra conta entrou no radar.
- Os 3 posts do dia estão aprovados (15h, 18h e 21h), com legenda do post de verdade.
- Achados: M-269 (legenda queimada sem acentos no reel do Zapier) e M-270 (clipe de 8 s escolhido pela fila e recusado pela montagem; a guarda cobriu).
- Dado para o M-255: a conferência visual classificou como anúncio de empresa ou para programador 3 dos 4 clipes que o juiz de texto aprovou.

---

## Só o dono pode fazer

1. **Aprovar as 3 amostras da Etapa 3** (M-260; enviadas em 03/12, arquivos em `.temp\w2\_proofs_v2\`) — só depois ligam `TWEET_REEL_LAYOUT=v2`, `TWEET_REEL_HOOK_STYLE=leigo` e `TWEET_REEL_COLD_OPEN=on`. Junto: se o clique manual do `/radar` também usa a v2, e os ajustes opcionais da 14-ESPEC ("Para o fundador decidir", 3d): faixa vazia no vídeo sem fala, quebra de linha do título no meio de nome/número, legenda em negrito, card final por baixo da faixa do Story.
2. **Reconectar o Threads** no painel (o acesso venceu em 13/11/2026).
3. **Instagram → Configurações → Status da conta:** conferir se a conta está apta a ser recomendada.
4. **Verificar o domínio no Resend:** sem isso, e-mails de cadastro, reset e alertas não chegam.

Pendências antigas, não conferidas nesta etapa: revisão jurídica de `/privacidade` e `/termos` (W-55, placeholders em `web/lib/legal.ts`) e o login do Instagram no Agent-Reach.

---

## Riscos abertos

- **Cota do Gemini (M-266, P1):** no pior caso, só com a conta do dono, ~29 requisições/dia no `gemini-2.5-flash` sem clique manual (+5 a 11 por "Vasculhar agora") e ~23/dia no `gemini-2.5-flash-lite` (+1 por pauta enquanto a M-265 ocorrer), contra 20/dia por modelo medidos na chave gratuita local (o limite da chave de produção não foi medido). Sem cota, a legenda falha e o vídeo volta à fila, e a conferência em `shadow` não grava o `clip_check` que decide o `on`. Opções: `COMMENT_AGENDA_MAX` menor, pauta e juiz fora do pool do flash, medir a chave de produção.
- **Laço sem cota (M-267, P3):** a falha de legenda por falta da cota do dia não é contada; até a cota voltar (05h de Brasília), cada reposição do mesmo dia repete a montagem do mesmo vídeo (no máximo 6 vezes).
- **Pauta de comentários (M-265, P2):** redescobre perfis a cada execução quando nenhum perfil é aprovado — gasta à toa uma chamada por pauta ao `MARKET_INTEL_MODEL` (default `gemini-2.5-flash-lite`, com busca).
- **Leitura do X do datacenter:** antes do 1b, 11 de 18 contas falhavam. Em produção, em 02/12: varredura completa com 19 de 25 contas lidas em 179 s e rodízio com 19 de 24 em 141 s, 2 recuperadas na 2ª passada em cada uma; as que ficam sem leitura entram primeiro na seguinte.
- **Legenda queimada fora do tempo sem detecção (M-268, P1):** a resposta do Gemini pode atrasar as telas ~5 s e pular frases dentro de um trecho contínuo de fala; achado na revisão do 3d (mesmo clipe e mesmo prompt, no tempo num dia e fora no outro). A produção não confere; as saídas medidas estão na 14-ESPEC (revisão do 3d).
- **Legenda queimada sem acentos (M-269, P1):** em 03/12 o Gemini devolveu a tradução do reel do Zapier inteira sem acento (o do Fish Audio, no mesmo dia, veio acentuado); o prompt não pede acentuação e nada confere o texto antes de queimar.
- **Clipe curto demais na fila (M-270, P2):** o radar aceita vídeo de 6 s e a montagem recusa abaixo de 10 s; em 03/12 um clipe de 8 s tomou a vaga das 18h e só a guarda das 08:00 a repôs.
- **W-71 resolvido em 03/12:** as server actions do `/radar` (`addManualCandidate`, `buildViralReel`, `buildTweetPrint`) recusam quem não é dono antes de qualquer efeito; nenhum candidato de outra conta existia em produção.
- **Custo do Trigger.dev:** projeção de US$ 3 a 3,70/mês dos US$ 5 gratuitos com 6 varreduras e 3 vídeos por dia (medir o real pela API).

---

## Como retomar

- **Branches:** `master` = `fase-14/etapa-1` = `fase-14/etapa-3` em `89a2931` (tudo integrado e em produção); `fase-14/etapa-2` já integrada. O worktree `.temp\w2` (branch `fase-14/etapa-3`) guarda as amostras que o dono está avaliando (`_proofs_v2\`, ignorada pelo git) e a cópia de controle (`_proofs_v2_pos_merge\`, 440 MB): remover só depois do OK do dono.
- **Ordem de entrega:** item a item (commit por item, revisão independente, gates) → aprovação das amostras pelo dono → migration (se houver) → push → `npm run deploy`. Nunca `npx trigger.dev deploy` direto (pula o gate de render).
- **Gates:** raiz `npm run typecheck && npm test`, `node scripts/check-schema-drift.mjs`, `npm run test:render`; em `web/`, `npm run build` e `npm test`.
- **Regras da fase:** só tabela nova (nunca coluna nova em `publications`, `social_accounts` ou `viral_candidates`); tudo novo só para a conta do dono ou atrás de flag com default seguro; schedules continuam 9; nome de env novo entra em `.env.example`.
- **Leitura de produção (só leitura, nunca imprimir valores):** API do Trigger.dev com `TRIGGER_PROD_KEY` (só no `.env` da raiz: chave do operador, o motor não a lê; documentada como comentário no `.env.example`) e banco com `DATABASE_URL` de `web/.env.local`.
- **Ambiente:** `web/lib/admin.ts` aparece modificado só por fim de linha — nunca commitar; `web/` tem um `.git` aninhado obsoleto — todo git pela raiz.
- **Dívida de documentação:** M-217…M-239 e W-45…W-68 seguem no §4 de `docs/MELHORIAS.md` como "aguardando deploy", embora o `master` que os contém esteja em produção — conferir a data em que foram ao ar e movê-los para o §7, junto com as demais linhas "codado/aguardando deploy" do §4. Prazo: fechamento da Fase 14 (exceção ao teto de ~80 registrada no histórico do MELHORIAS).

**Próxima ação:** esperar o OK do dono nas amostras; com o OK, ligar as 3 flags nas variáveis de produção do Trigger.dev (sem deploy) e conferir a primeira montagem (item 7). Correções propostas ao dono em 03/12: M-269 (acentos da legenda) e M-270 (piso de duração). Em seguida, M-268 (sincronia da legenda queimada) e a Etapa 4.
