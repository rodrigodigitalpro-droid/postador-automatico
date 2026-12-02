# Fase 14 — Varredura contínua e vídeo que se entende (especificação de execução)

Plano aprovado pelo fundador em 01/12/2026. Este arquivo é a especificação técnica para quem implementa; o backlog continua em `docs/MELHORIAS.md` (IDs a partir de M-246 e W-69, uma linha por item, regra do §8).

## Diretrizes do fundador (valem para todo item)

1. Nada do zero: ajustar o que existe (`x-watchlist`, `discover-viral-clips`, `radar-autopilot`, `radar-phrase`, `assemble-tweet-reel`, `tweet-reel-subtitles`, `tweet-reel-builder`, `visual-qa`, `collect-insights`, `/insights`).
2. Varredura contínua que confere o que é atual, viral e do nicho antes de postar.
3. Legenda na parte de baixo da tela, grande, fora do vídeo.
4. Não postar o que não se entende (fala em inglês sem legenda; texto em inglês dominando a tela).
5. Foco nos reels que aumentam audiência e engajamento.
6. Padrão profissional = regras do `referencias/internas/cerebro-viral-2026.md` (1, 2, 3, 4, 8, 10).
7. Sem narração/voz/TTS no tweet-reel (decisão anterior, mantida).

## Regras de execução

- Escopo: tudo o que é novo vale só para a conta do dono (`isOwnerAccount`/`xTrendsOnlyFor` em `src/orchestration/x-trends-only.ts`) ou fica atrás de flag com default seguro (`envFlag`/`envInt`/`envEnum` em `src/config/env.ts`). Todo nome de env novo entra em `.env.example` (o teste `src/config/__tests__/env-example-contract.test.ts` barra o que faltar). Clientes do SaaS e posts manuais do painel não mudam: cada item tem teste com conta de cliente.
- Banco: só TABELA nova. Nunca coluna nova em `publications`, `social_accounts` ou `viral_candidates` (há `select()` sem lista de colunas e o Drizzle lista todas as colunas em todo INSERT; coluna nova quebra tudo se o deploy chegar antes da migration). Toda leitura/escrita de tabela nova em `try/catch`: sem a tabela, o fluxo antigo continua. Espelhar `web/db/schema.ts` ↔ `src/db/schema.ts`; `node scripts/check-schema-drift.mjs`.
- Schedules: o plano gratuito do Trigger.dev tem 10; hoje são 9 e continuam 9 (teste `src/publish/__tests__/schedules-m224.test.ts`). Um cron pode ter várias horas.
- Commits: um por item, conventional commit + trailers do CLAUDE.md global. Sem push e sem deploy por agentes: migration → push → `npm run deploy` ficam com a sessão principal.
- Gates: raiz `npm run typecheck && npm test`, `node scripts/check-schema-drift.mjs`, `npm run test:render`; em `web/`, `npm run build` e `npm test`.
- Segredos: nunca imprimir nem gravar valores; só nomes de env.
- `web/lib/admin.ts` aparece modificado só por fim de linha: nunca commitar.

## Etapa 1 — Varredura contínua: atual, viral e do nicho

### Fatos medidos em 01/12/2026 (fxtwitter, GETs de leitura)

- `https://api.fxtwitter.com/2/profile/{handle}/statuses`: 18–22 itens + `cursor{top,bottom}`. Cada tweet traz `created_timestamp`, `views`, `likes`, `reposts`, `replies`, `quotes`, `bookmarks`, `lang`, `possibly_sensitive`, `replying_to`, `reposted_by{screen_name,…}`, `quote{…}`, `author.followers` e `media.videos[]{url,duration,width,height,type,formats[]}` (variantes 480×270, 640×360, 1280×720, 1920×1080 e 4K).
- `/2/profile/{handle}/media` existe: 9–13 itens, só posts com mídia; paginação `?cursor=<bottom>`. `/status/{id}` usa `retweets` em vez de `reposts`; `/2/status/{id}` usa `reposts` e traz o tweet em `status`. `/2/search` responde 503. `?count=` é ignorado.
- Falha típica: 404 com corpo `{"code":404,"results":[]}` após ~3 s, ou 500, inclusive "User not found" para conta que existe. **404 não significa conta inexistente.** `/media` e `/statuses` falham em momentos diferentes: um serve de segunda tentativa do outro. Os endpoints por id responderam 6 de 6.
- Data do post pelo id: `(BigInt(id) >> 22n) + 1288834974657n` ms (id `2127474840118702200` → 2026-11-30T18:48:23Z).
- Oferta em 48 h (vídeos originais de 5–300 s, 18 contas): piso 50k views/1k curtidas → 1; 10k/200 → 17; 5k/100 → 23. GIF chega como vídeo de duração 0.
- Plano B por id (não descobre posts): `cdn.syndication.twimg.com/tweet-result?id&token` (sem views) e `yt-dlp -J` (com views).

### Itens

**1a. Leitura rica e pisos de vídeo** — `src/intelligence/x-watchlist.ts`, novo `src/intelligence/radar-prescore.ts`.
- Ampliar `FxTimelineTweet` (80-94) com os campos acima, aceitando `reposts` e `retweets`.
- Em `mapFxTimeline` (129-258): resolver o vídeo ANTES do piso (hoje o piso roda em 152-154); piso próprio de vídeo; descartar duração 0 (GIF), abaixo do mínimo e `possibly_sensitive`; gravar em `videoUrl` a melhor variante de até 1080p (a maior hoje chega a 186 MB e estoura o teto de 200 MB).
- Quando o chamador passa `minViews`/`minLikes` explícitos (pauta de comentários, 366-371), o piso de vídeo herda esses valores: a pauta não muda.
- `radar-prescore.ts` (puro, com testes): `xPostedAtFromUrl` (reusa `xStatusIdFromUrl` de `src/intelligence/external-candidates.ts:59-69`), `viewsPorHora`, `projecao = views / max(0.15, 1 − exp(−idadeH/12))`, `razaoAutor = clamp(projecao / medianaDoAutor, 0.25, 8)` (mediana das projeções dos outros posts originais do autor na mesma página; com menos de 5 posts vale 1), `preScore = log10(1 + views/max(1, idadeH)) × sqrt(razaoAutor)`.
- Candidato carrega `sinais` em memória (como já fazem `openDiscovery`/`audienceMagnet` em `viral-radar.ts:289,301`).
- Flags: `VIRAL_X_VIDEO_MIN_VIEWS` (5000), `VIRAL_X_VIDEO_MIN_LIKES` (100), `VIRAL_X_VIDEO_MIN_SECONDS` (6), `VIRAL_X_VIDEO_MAX_HEIGHT` (1080). `VIRAL_X_MIN_VIEWS`/`VIRAL_X_MIN_LIKES` seguem valendo para texto.

**1b. Leitor resiliente e banco de contas** — `src/intelligence/x-watchlist.ts`, `src/orchestration/x-trends-only.ts`.
- `fetchFxTimelinesPaced` (301-347): a segunda tentativa vai ao OUTRO endpoint (`/statuses` ↔ `/media`), sem esperar 6 s no mesmo; timeout de 8 s por requisição; orçamento de tempo por varredura (no pior caso de hoje, 25 contas com dois timeouts de 15 s passam dos 900 s de `maxDuration`). Falha de leitura nunca rebaixa conta.
- `readXWatchlist()` devolve candidatos + leitura por conta; `fetchXWatchlistCandidates` (402-433) fica como casca.
- Rodízio: a 1ª varredura do dia lê todas; as outras leem as "quentes" (autores com candidato inserido nos últimos 7 dias, lidos de `viral_candidates`) + rodízio do resto com `rotateQueries` (`viral-radar.ts:220-252`) e a semente de `rotationWindowIndex` (266-268).
- `X_WATCHLIST_BANCO` separada de `DEFAULT_X_WATCHLIST`: `_akhaliq`, `bilawalsidhu`, `TheHumanoidHub`, `LumaLabsAI`, `heyshrutimishra`, `UnitreeRobotics`, `aisearchio`. Conta do banco NÃO é autor confiável: `isXTrendCandidate` (`x-trends-only.ts:89-117`) continua confiando só nas sementes; o resto precisa de sinal forte de IA.
- Flags: `VIRAL_X_READ_MODE` (`statuses|media|alternado`, default `alternado`), `VIRAL_X_MAX_ACCOUNTS_PER_SWEEP` (25), `VIRAL_X_BANK_PER_SWEEP` (6), `VIRAL_X_SWEEP_BUDGET_MS` (300000).

**1c. Tabela de apoio** — migration `web/drizzle/0024_m246_viral_candidate_signals.sql` + os dois `schema.ts` + novo `src/intelligence/radar-signals.ts`.
- `viral_candidate_signals` (PK `candidate_id` uuid, FK `ON DELETE CASCADE` para `viral_candidates`): `posted_at`, `duration_s`, `author_followers`, `views_first`, `likes_first`, `sampled_first_at`, `views_last`, `likes_last`, `sampled_last_at`, `vph` (views por hora), `author_ratio`, `pre_score`, `judge_class`, `judge_score` (0–10), `clip_check` (texto/JSON da conferência visual), `clip_class`, `legend_failures` (default 0), `updated_at`. Só tipos que `scripts/check-schema-drift.mjs` enxerga (`text`, `integer`, `real`, `boolean`, `timestamp`, `uuid`).
- `radar-signals.ts`: `saveSignals`, `loadSignals(ids)`, `bumpLegendFailure`, todos em `try/catch` (sem a tabela → log único e segue). Flag `RADAR_SIGNALS` (on).

**1d. Descoberta e juiz** — `trigger/discover-viral-clips.ts`, `src/intelligence/radar-phrase.ts`, `trigger/ingest-external-candidates.ts`.
- Ordenar `fresh` por `preScore` antes do teto de 20 (296-302; hoje corta pela ordem da lista de contas). `groupByTopic` ganha comparador opcional (hoje compara `score` cru, `topic-overlap.ts:205`).
- Gravar o reprovado pelo juiz como `status='dismissed'` com `fail_reason='reprovado pelo juiz: …'` (335-346), com o mesmo `onConflictDoNothing` de 353-370; juiz caído continua sem gravar nada. `contarDescobertosHoje` (`daily-guard.ts:123-129`) passa a contar só candidato utilizável. Flag `RADAR_PERSIST_REJECTED` (on).
- Juiz (`radar-phrase.ts:53-146`): cada item passa a levar os números (views, views/h, idade em horas, duração em s). O JSON ganha `classe` (`demo-visual`, `ima-de-audiencia`, `interesse-humano`, `noticia-visual`, `anuncio-corporativo`, `para-desenvolvedor`, `pessoa-falando`, `outro`) e `nota` (0–10, "quanto uma pessoa leiga pararia para ver"). Critério (d) apertado: notícia quente só vale com prova VISUAL (demo, tela mostrando o resultado, cena); anúncio corporativo, novidade para programador, benchmark e pessoa só falando são `relevant=false` (regra 2 do Cérebro Viral + dado da conta: esses ficaram entre 10 e 60 de alcance). Temperatura do juiz 0,9 → 0,2 (157). Campos novos são opcionais no parse: resposta sem eles continua válida.
- Veredito, classe, nota e sinais gravados em `viral_candidate_signals`.
- Pauta de comentários (421-434) só na 1ª varredura do dia e no "Vasculhar agora".
- Cron da descoberta: `30 1,8,12,16,19,22 * * *` (BRT 22h30, 5h30, 9h30, 13h30, 16h30, 19h30). No fim de cada varredura que NÃO seja a das 08:30 UTC, disparar a reposição do dono (item 1f). Flag `RADAR_ROUNDS` (on; off = as horas extras retornam sem fazer nada).

**1e. Escolha** — `src/intelligence/radar-autopilot.ts`.
- Incluir `sourceUrl` nos SELECTs de 1012-1037 e 1278-1292. Predicado ÚNICO de elegibilidade usado pelo picker (482-548) e por `summarizeRadarSupply` (1230-1258) — lição do M-192/M-198.
- Sob `options.xTrendsOnly`: frescor pela data do id (hoje `discoveredAt`, 326-328); acima de `RADAR_MAX_TWEET_AGE_HOURS` (72) não entra na fila automática; nada é apagado e o clique manual em `/radar` não muda.
- Ordem nova (só dono): `rank = notaJuiz/10 × frescor(idade real) × velocidade × preferenciaDuracao × pesoDaClasse`, com `velocidade = clamp(log10(1+vph)/4, 0.2, 1)`, `preferenciaDuracao` = 1,0 até 60 s, 0,8 até 120 s, 0,6 até 180 s, fora acima de 180 s; `pesoDaClasse` = 1 até a Etapa 4. Sem sinais gravados, cai no `computeRelevanceScore` atual (299-352), que fica intacto como caminho antigo e de rollback.
- Candidato com `legend_failures` ≥ 2 perde prioridade (×0,5); ≥ 3 sai da fila automática.
- Flags: `RADAR_REAL_AGE` (on), `RADAR_MAX_TWEET_AGE_HOURS` (72), `RADAR_RANK_V2` (`off|shadow|on`, default `on` para o dono; `shadow` loga as duas escolhas lado a lado).
- Mutação obrigatória: tirar o gate `xTrendsOnly` tem de quebrar um teste com fixture de cliente.

**1f. Reposição no mesmo dia e guarda em dois tempos** — `trigger/enqueue-for-active-accounts.ts`, `trigger/daily-guard.ts`, `src/orchestration/daily-guard-core.ts`.
- `enqueue-for-active-accounts-run` aceita `{ somenteUserId }` (filtro na query de contas, 151-159). Sem payload, tudo idêntico (cron das 09:00 UTC, para todos).
- Função pura `slotsParaRepor`: `postsPerDay − posts de hoje − candidatos em 'building'`; "posts de hoje" no padrão M-138 (pending/approved/publishing/published desde a meia-noite BRT, já em `assemble-tweet-reel.ts` ~660-685). O índice do slot passado ao picker vira `posts de hoje + reels deste run` (hoje reinicia em 0).
- Guarda: cron `0 11,23 * * *`. Fase manhã conserta como hoje, sem `setTimeout` cobrado (205-208) e sem o aviso "faltam posts"; fase fechamento (20h BRT) faz a última reposição do dono, mede e avisa. Relatório semanal (80-89) só na fase manhã. Flags `RADAR_REPLAN_ROUNDS` (on), `DAILY_GUARD_CLOSING` (on).
- Efeitos a tratar: `enqueue_run_slots` sem unicidade por janela (quem lê usa o último estado, tolerância de 30 min); slot em montagem contado como reserva; `RADAR_MAX_REELS_PER_RUN` passa a valer por execução (o limite diário é o que falta).

**1g. Conferência na montagem** — `trigger/assemble-tweet-reel.ts`.
- Antes do download, reler o post por id (função que a ponte usa em `src/intelligence/external-candidates.ts:154-203`). Post confirmado como removido ou acima da idade máxima: candidato `dismissed` com motivo e a task retorna `{ ok: false }` sem montar. Falha de leitura (fxtwitter fora) NÃO dispensa: segue. Atualiza `views_last`/`likes_last`. Flag `RADAR_PRECHECK` (on, só dono).

## Etapa 2 — Só vai ao ar o que dá para entender

**2a. 503 do Gemini** — `src/generation/model-fallback.ts` (`isQuotaError` 59-62, `quotaSleep` 167-179, `withModelFallback` 231-307).
- `isOverloadError(err)`: `err.status` 500/502/503/504 ou mensagem `UNAVAILABLE|overloaded|fetch failed|ECONNRESET`. Quarto parâmetro opcional `{ overload?: boolean }`. Escada: primário 503 → reserva na hora (capacidade é por modelo) → reserva 503 → espera 15 s → primário → espera 45 s → reserva → lança. Esperas pelo `quotaSleep`. Disjuntor curto de 2 min por modelo no processo.
- Quem liga: só `tweet-reel-transcript.ts:218`, `tweet-reel-copy.ts:440`, `radar-phrase.ts:150` e a conferência visual nova. Geração de clientes não muda; o teste "erro NÃO-quota propaga na hora" (`model-fallback.test.ts:78-86`) continua verde sem a opção.
- `generateTweetReelCopyDetailed` devolve o motivo (`erro-api` | `fora-do-contrato`); a função atual vira casca.
- Flag `GEMINI_OVERLOAD_RETRY` (on), lida por `process.env` direto (módulo folha).
- **Reserva da legenda queimada (item 2d, 02/12/2026):** a transcrição (`tweet-reel-transcript.ts`) tem reserva própria, `GEMINI_TRANSCRIBE_FALLBACK_MODEL` (default `gemini-3.1-flash-lite`), nos dois caminhos que chegam à reserva (sobrecarga e cota); legenda do post, juiz, conferência visual e clientes seguem com `GEMINI_FALLBACK_MODEL`, e o talking-head segue sem reserva. Medido em 01/12/2026 contra o Whisper local (faster-whisper small), 4 reels com fala em inglês (Embo, OpenWorks, GPT-Rosalind, RSA), desvio do início da legenda, mediana/p90 em s: `gemini-2.5-flash` 0,8/1,3 · 1,4/4,1 · 1,7/4,0 · 0,7/1,3; `gemini-3.1-flash-lite` 1,0/2,3 · 1,4/3,4 · 1,0/3,2 · 0,9/3,3 (4–12 s de resposta, segmentos de até 11 s); `gemini-2.5-flash-lite` 3,4/7,8 · 2,6/5,1 · 2,4/4,1 · 0,8/1,9 (atrasa até ~8 s e inventa tempo depois do fim da fala). O `primaryFirst` e a regra do "sem fala" da reserva continuam: a medição só usou clipes com fala. Volta atrás: `GEMINI_TRANSCRIBE_FALLBACK_MODEL=gemini-2.5-flash-lite`.
- **Revisão do 2d (02/12/2026):** (a) a regra do "sem fala" da reserva vale também na COTA (com pool próprio, a reserva responde nesse caminho): vira "falhou" sem causa, o candidato volta à fila, e só a medida `sem-fala` do detector local libera o reel sem legenda; (b) reserva RECUSADA pelo Gemini (HTTP 400/403/404) sai no log como erro pedindo para conferir `GEMINI_TRANSCRIBE_FALLBACK_MODEL` e, com o primário sobrecarregado, a chamada recomeça só no primário, com as esperas de 15 s e 45 s (antes, a reserva quebrada deixava a legenda pior que sem reserva). Antes do deploy: conferir o nome com a chave de produção (GET `/v1beta/models/gemini-3.1-flash-lite`, sem gerar).

**2b. Detector de fala local** — novos `src/python/detect_speech.py`, `src/python/models/silero_vad.onnx`, `src/media/speech-check.ts`, `src/media/media-probe.ts`; `requirements.txt` (`onnxruntime`, `numpy`), `trigger.config.ts` (`additionalFiles` com `./src/python/models/*.onnx`).
- `detect_speech.py`: PCM s16le 16 kHz → JSON `{ok, speech_seconds, ratio, longest_run, p_max, segments}`; nunca lança (padrão `fail()` de `download_video.py`). Modelo Silero VAD (MIT), ~1,3 MB.
- `speech-check.ts` (puro): `classifySpeech` e `decideSubtitleVerdict`. Réguas medidas em 16 reels reais (5 com fala: 65–88% das janelas com p > 0,5 e p_max 1,00; 8 só música: p_max ≤ 0,54; 2 sem faixa; 1 limítrofe com 1,0 s): `sem-audio` = sem faixa; `sem-fala` = menos de 1,0 s de fala e p_max < 0,6; `fala` = 3 s ou mais; `duvidoso` = o resto.
- Matriz: `fala` → legenda obrigatória; se o Gemini responder "sem fala", refaz com os intervalos do detector no prompt; persistindo, `falhou`. Áudio existe e a extração falhou → `falhou` (hoje vira "sem fala" em `tweet-reel-subtitles.ts:363-369`). Detector quebrou → `indeterminado` → vale o comportamento do M-240.
- Reuso: injeção de dependência de `prepareTweetReelSubtitles` (350-388); `extractTranscriptionAudio` (305-340) ganha uma segunda saída PCM no mesmo ffmpeg; `classificaRespostaLegenda` (137-182).
- `media-probe.ts`: duração, largura, altura, rotação e áudio em três estados (`sim|nao|erro`).
- Falha de legenda incrementa `legend_failures` (1c).
- Flag `TWEET_REEL_SPEECH_CHECK` (`off|on`, default `on`). O CI só instala Pillow: nenhum teste do `npm test` importa onnxruntime (harness manual para o Python).

**2c. Conferência visual** — `src/generation/visual-qa.ts` (reusa `runVisualJudge`, 409-449), novo `src/media/tweet-reel-keyframes.ts`, `trigger/assemble-tweet-reel.ts`.
- Quadros-chave: `ffmpeg -skip_frame nokey` (o X grava keyframe a cada 3 s), até 8 quadros espaçados, 768 px, JPEG, com o tempo de cada um.
- Função exportada `reviewRadarClip(frames, { titulo, temFala, temLegenda })` → `{ texto_na_tela: 'nenhum'|'pouco'|'muito', idioma_do_texto, entende_so_pela_imagem: boolean, apelo_visual: 0–10, classe, quadro_do_resultado: índice|null, motivo }`. Parse tolerante (Zod), `null` em qualquer indisponibilidade.
- Regra de dispensa (só dono): `texto_na_tela='muito'` em idioma que não é português e `entende_so_pela_imagem=false`; ou classe `anuncio-corporativo`/`para-desenvolvedor`; ou `pessoa-falando` com `apelo_visual` < 5. Dispensado: candidato `dismissed` com motivo; a task retorna sem montar. Juiz indisponível depois da escada do 2a: candidato volta à fila (rodada seguinte), não publica às cegas.
- Roda no começo da montagem, depois do download e antes do ffmpeg caro. A classe aprovada vai para `publications.pillar` (tweet-reel não preenche hoje; `/insights` já mostra por pilar).
- Antes de ligar: rodar nos 16 reels recentes já medidos (script em `scripts/`); tem de barrar os anúncios corporativos de alcance 10–60 e aprovar os que passaram de 1.000.
- Flag `RADAR_CLIP_CHECK` (`off|shadow|on`, default `on`, só dono).
- **Como ficou (02/12/2026) — o default da flag é `shadow`, não `on`.** O backtest de 01/12 (`node scripts/backtest-clip-check.mjs`, 16 reels recentes + 2 extras) não fechou o critério e mediu menos do que parecia. Dos 5 tweet-reels do dono acima de 1.000 de alcance, entraram 3 (`57673c98` 1.269, `a9943aa0` 1.208, `1159a6c5` 1.081); ficaram de fora `ac369dd5` (1.756, @testingcatalog, modelo de voz Dessa, 173 s) e `f67bd855` (1.061, @OpenAI, GPT-6.1 Terra). Rodada 1 (gemini-2.5-flash, pedido v1): aprovou o `57673c98` e o `a9943aa0` — este com resposta da RESERVA (flash-lite) —, dispensou o `1159a6c5` e barrou 4 dos 5 anúncios/novidades de 10–60. Rodada 2 (gemini-2.5-flash-lite, pedido v2 — o do código): aprovou o `1159a6c5`, barrou 4 dos 5 e ficou sem cota no `57673c98` e no `a9943aa0`: com a configuração do código, só 1 dos 5 acima de 1.000 foi avaliado. O pedido v2 foi ajustado em cima dos erros da R1 nesses mesmos 18 vídeos (as cláusulas novas espelham o `9f87b6f4` e o `1159a6c5`): a R2 é medida dentro da amostra e tende a sair otimista; o veredito mudou em 5 dos 14 vídeos entre as rodadas (modelo e pedido diferentes). E 2 dos 5 acima de 1.000 são anúncios da @OpenAI: a premissa "os reels desse tipo ficaram entre 10 e 60" não vale para todos. A cota gratuita medida é de **20 requisições por dia por modelo**; a conferência usa o flash-lite (`RADAR_CLIP_CHECK_MODEL`), cuja cota é separada da do flash (legenda queimada, legenda do post, juiz da descoberta).
- **Para ligar (`on`) — protocolo (revisão do 2c):** duas rodadas com o MESMO modelo e o MESMO pedido, em dias diferentes (`--rodada=d1`, depois `--rodada=d2`), logo depois das 05h BRT, quando a cota volta. O script inclui sozinho todo tweet-reel do dono com alcance ≥ 1.000 (hoje `ac369dd5`, `57673c98`, `a9943aa0`, `1159a6c5`, `f67bd855`) e os confere primeiro; somar `--extras=47cadc73,59be4dcd,f04ada99` (alcance 10–60, fora do ajuste do pedido) e deixar a rodada em ~15 vídeos (`--limite`, default 10; a conferência em shadow também gasta a cota do flash-lite). O juiz do backtest faz UMA requisição por vídeo, sem reserva: a resposta é sempre do modelo medido. Só ligar se, nas duas rodadas, a linha `critério:` disser `FECHOU` (todos os acima de 1.000 aprovados pelo modelo medido; vídeo sem veredito conta como não aprovado) e os aprovados de 10–60, conferidos a olho, não forem anúncio nem novidade para programador. Se a conferência dispensar os anúncios da @OpenAI de alto alcance, a decisão volta ao fundador — muda a regra (`anuncio-corporativo`), não o pedido; não ajustar o pedido de novo em cima da mesma amostra.
- **Antes de ligar, também (achados da revisão, adiados):** (a) o relatório semanal calcula o "pilar com melhor engajamento" a partir de `publications.pillar` (`src/reporting/weekly-report.ts:190-203`, frase na linha 479): com `on`, o e-mail do dono mostraria o slug da classe (`demo-visual`) e "O estrategista vai priorizá-lo nas próximas gerações", falso para classe do radar (o editorial-planner só lê os pilares da estratégia) — ignorar ali as `RADAR_CLIP_CLASSES` ou rotulá-las com `RADAR_CLIP_CLASS_LABEL`, sem essa frase; (b) o candidato dispensado vira `dismissed` e some do `/radar` (a página lista só `new` e `failed`): o motivo fica só em `fail_reason` e no log do Trigger.dev — mostrar no painel os dispensados pela conferência (item de web próprio, ou o 4d a partir do `clip_check`) para o dono auditar as dispensas. Até lá, a auditoria das dispensas só existe no banco e no log.
- **Revisão do 2c (02/12/2026):** em `shadow` a conferência faz UMA requisição ao modelo da conferência — sem a reserva (o gemini-2.5-flash, cota da legenda queimada) e sem as esperas de 15 s/45 s da escada do 2a; a escada vale só em `on`. Em `on`, se o Gemini recusar o modelo da conferência (HTTP 400/403/404: nome errado, modelo aposentado, sem acesso), há UMA tentativa na reserva; nos dois modos a recusa sai no log como erro pedindo para conferir `RADAR_CLIP_CHECK_MODEL`. O texto do post é cortado nos 600 caracteres sem partir emoji.
- **Para os próximos itens:** `conferirClipeDoRadar` (`src/media/tweet-reel-keyframes.ts`) devolve `RadarClipOutcome`: com `kind: "conferido"` vêm `review` (os sete campos + `modelo`) e `resultadoEmSegundos`, o instante do `quadro_do_resultado` no clipe fonte. Os quadros são o keyframe de 0 s, o seguinte (~3 s no X) e depois espaçados; quadro 0 = abertura. A classe só vai para `publications.pillar` com a flag em `on` (em `shadow` o resultado existe dentro da montagem, na variável `conferencia`, e no log). Em `trigger/assemble-tweet-reel.ts` há dois trechos marcados "PONTO DE INTEGRAÇÃO": gravar `clip_check`/`clip_class` com `saveSignals` (1c) e contar a tentativa quando o juiz falha — só com `causa: "erro-api"`; com `sem-cota` a falha não é do candidato. Sem o contador, em `on`, um dia sem cota devolve todo candidato à fila a cada rodada.

## Etapa 3 — Vídeo no padrão profissional

Área segura do Instagram no canvas 1080×1920: topo 230, base 1440, direita 850.

**3a. Geometria e legenda embaixo** — `src/media/tweet-reel-builder.ts` (190-316), `src/media/tweet-reel-subtitles.ts` (`subtitleLayout` 227-245, `buildSubtitleDrawtext` 278-297), novo `src/media/tweet-reel-layout.ts` (`computeLayoutV2`, única fonte da geometria).
- Fonte horizontal (15 de 16 são): título no topo, vídeo no meio, faixa de legenda ABAIXO do vídeo e acima de y=1440. Se a faixa não couber (fonte 3:2, 5:4, quadrada ou vertical): legenda na base da área segura, sobre o vídeo, com caixa escura.
- Legenda: 58 px (hoje 44), 24 caracteres por linha (hoje 34), 2 linhas, branco sobre caixa escura. `segmentsToCues` (179-206) recebe o limite de caracteres da geometria.
- Sem a geometria nova (`TWEET_REEL_LAYOUT=v1`), o comando ffmpeg fica byte a byte o atual; os testes de `tweet-reel-subtitles.test.ts:216-260` continuam verdes.
- Nota do 2d: a reserva da legenda (`gemini-3.1-flash-lite`) devolve segmentos de até 11 s e acima de 80 caracteres; o teste com resposta no formato real (`src/generation/__tests__/tweet-reel-transcript-reserva.test.ts`, parte 4) confere telas de até 2 linhas e tempo pela proporção de caracteres — repetir com o limite novo. Com 24 caracteres por linha, 120 caracteres viram 3 telas. Revisão do 2d: as palavras já são repartidas por igual entre as telas (`splitSubtitleScreens(text, maxChars)` em `tweet-reel-subtitles.ts`: o mesmo número de telas da quebra de 2 em 2 linhas, a menor tela com o máximo de caracteres possível), então a última tela não fica mais com 1 palavra piscando — passar a ele o `maxChars` da geometria.
- Card final (`tweet-reel-end-card.ts`) e variante de Story reposicionados pela mesma geometria.
- Testes de geometria para 16:9, 3:2, 5:4, 1:1, 4:5 e 9:16: texto dentro da área segura, legenda sem cruzar o vídeo na fonte horizontal, dimensões pares.
- **Como ficou (02/12/2026):** `tweet-reel-layout.ts` (`computeLayoutV2`, `telaDaLegendaV2`, `geometriaDoTweetReel`); a v2 vale só para a conta do dono, com a flag em `v2` (cliente e flag em `v1` = o vídeo de antes, provado em 350 entradas por `tweet-reel-v1-identico.test.ts`). Título de y=230 até `TITULO_BASE_V2` = 612: o overlay recebe `title_bottom` e, na v2, já sai sem o chip "Leia a legenda" (com ele a frase encolhia demais); 16:9 → vídeo 1080x608 em y=628 e legenda em 1244–1440, abaixo dele; 3:2 em diante → vídeo a partir de y=628 e legenda na base da área segura; card final centrado em y=928 e faixa do Story em 728–1128. Para o 3b: `computeLayoutV2({ tituloBase })` já aceita a base real do título (abaixo de 612 o vídeo sobe junto). Para o 3c: as telas e o card final continuam em segundos do reel; o `-ss` entra antes do `-i` sem mexer no filtro. Achado: o `Inter-Bold.ttf` é a Inter variável e o drawtext desenha a instância padrão (peso 400) — a legenda queimada sempre saiu no peso regular; negrito de verdade pede uma instância estática da fonte (não feito). Conferência visual: `src/media/__tests__/_layout-v2-3a.harness.test.ts`.

**3b. Título grande e gancho simples** — `src/python/generate_image.py` (modo `tweet_overlay`, reusa `fit_text` 351 e `load_inter` 247), `trigger/assemble-tweet-reel.ts:424-431`, `src/generation/tweet-reel-hook.ts` (92-106), `src/intelligence/radar-phrase.ts:124`.
- Overlay v2: frase maior (alvo ~80–88 px, até 3 linhas), `showReadCaption: false`; avatar e @ pequenos. O Python devolve a base do bloco do título para a geometria.
- Regra 3 do Cérebro Viral no prompt: fala simples, do que se vê ou do que muda para a pessoa; nome da ferramenta + número OU pergunta; nunca abrir com "Esse/Essa"; nunca "segredo que ninguém conta"; sem jargão; só fatos do post.
- `validateHook` puro: 3 a 8 palavras, dígitos e nomes próprios só se existirem no título/transcrição, listas de jargão e clickbait, `detectHardSlopInText` (`anti-slop-guard.ts`). Inválido → usa a frase da descoberta.
- Flags: `TWEET_REEL_HOOK_STYLE` (`descritivo|leigo`, default `descritivo`), `TWEET_REEL_LAYOUT` (`v1|v2`, default `v1`).

**3c. Abertura no resultado** — `src/media/tweet-reel-builder.ts`, `trigger/assemble-tweet-reel.ts`.
- `buildTweetReelArgs` ganha `startAt?` (`-ss` antes do `-i` do vídeo e do áudio separado). Usa `quadro_do_resultado` (2c) quando o começo é introdução e o quadro está nos primeiros 40% do vídeo; se cair no meio de uma fala, recua até 1,5 s para o início do trecho de fala do detector. O FIM nunca é cortado (o fundador já reclamou de vídeo cortado, M-164). Legendas e card final deslocados no mesmo tanto.
- Nota do 2c: o instante já vem pronto em `RadarClipOutcome.resultadoEmSegundos` (é um keyframe do clipe fonte; a amostragem é grossa — um quadro a cada ~1/7 do vídeo depois da abertura). `quadro_do_resultado = 0` quer dizer que o resultado já está na abertura: sem corte. A conferência só roda para a conta do dono com `RADAR_CLIP_CHECK` em `shadow` ou `on`; fora disso não há quadro do resultado e a abertura fica como é hoje. Em `shadow` a conferência faz uma requisição só (revisão do 2c): um 503 deixa a montagem sem `resultadoEmSegundos`, e a abertura fica como é hoje.
- Capa (`extractCoverFromVideo`): `atSeconds` opcional, ~0,6 s no v2.
- Flag `TWEET_REEL_COLD_OPEN` (off).

**3d. Amostras** — harness no padrão de `src/media/__tests__/_tweetreel-m111.harness.test.ts`.
- 3 vídeos reais já publicados (publicações `1159a6c5…` demo sem fala, `9f87b6f4…` com fala, `ccae3d7d…` quadrado); aceita `AMOSTRA_IDS`. Salva em `_proofs_v2/` (ignorado pelo git): MP4 novo, o `media_url` antigo para comparar, 3 quadros, capa e Story. Só depois do OK do fundador as flags `LAYOUT=v2`, `HOOK_STYLE=leigo` e `COLD_OPEN=on` são ligadas em produção.

## Etapa 4 — Medir e focar no que cresce

**4a. Métricas diárias da conta** — `trigger/collect-insights.ts`, `src/intelligence/account-insights.ts`.
- Bloco no fim do `collect-insights`, em `try/catch`, só dono: dias pendentes → `fetchAccountDailyMetrics` (`account-insights.ts:114`) → upsert em `account_metrics_daily` (0023). Flag `ACCOUNT_DAILY_INSIGHTS` (`off|owner|all`, default `owner`).

**4b. YouTube** — `src/publish/youtube-client.ts:394-395`: `videos.list` passa a pedir `statistics` (o OAuth já tem `youtube.readonly`); views, curtidas e comentários vão para as colunas existentes de `publication_targets`. A checagem de bloqueio atual continua igual.

**4c. Foco por tipo e série** — `src/intelligence/performance-signal.ts`, `src/orchestration/performance-loader.ts`, `src/intelligence/outlier-series.ts`, `src/intelligence/radar-autopilot.ts`.
- `classWeights` (puro): posts com mais de 72 h, janela de 28 dias, mínimo 6 por classe (`publications.pillar`); peso entre 0,8 e 1,25 a partir do tempo assistido mediano e de envios por alcance, relativos à mediana da conta. Entra em `pesoDaClasse` (1e). Flag `RADAR_CLASS_FOCUS` (`off|shadow|on`, default `shadow`).
- Série: reaproveitar os limiares de `outlier-series.ts` (≥ 3× a mediana, pisos de 300 de alcance e 50 de mediana) para dar ×1,3, por 14 dias, a candidatos da mesma classe do vídeo que estourou.

**4d. Painel** — `web/app/(dashboard)/insights/page.tsx` (componentes `StatCard`, `SegmentTable`, `PeriodSelector` já existentes; `web/lib/insights-window.ts`).
- Cartões novos: seguidores ao longo do tempo (`follower_snapshots`), tempo assistido mediano, envios por alcance, melhor vídeo da semana. Consultas novas com `.catch(() => [])`. Linguagem simples.

## Custo (Trigger.dev gratuito: US$ 5/mês)

Medido em 01/12/2026: US$ 1,82/mês; `assemble-tweet-reel` ~55 s em `large-1x` (~1,9 centavo). Projeção com 6 varreduras e 3 vídeos por dia: US$ 3 a 3,70. Preços por segundo: small-1x 0,0000338; small-2x 0,0000675; large-1x 0,00034.
