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
- **Medido em produção em 01/12/2026, já com o M-242 no ar (IP de datacenter do Trigger.dev):** com pausa de 2,5 s e 1 retentativa no MESMO endpoint, 11 de 18 contas falharam (404 ou 500) e a varredura levou 150 s para 4 candidatos. Do IP residencial a mesma leitura acerta bem mais. Ou seja: repetir o mesmo endpoint logo em seguida não resolve.
- `fetchFxTimelinesPaced` (301-347): a segunda tentativa vai ao OUTRO endpoint (`/statuses` ↔ `/media`), sem esperar 6 s no mesmo; timeout de 8 s por requisição; orçamento de tempo por varredura (no pior caso de hoje, 25 contas com dois timeouts de 15 s passam dos 900 s de `maxDuration`). Falha de leitura nunca rebaixa conta.
- **Segunda passada:** no fim da varredura, reler só as contas que falharam (primeiro pelo endpoint que ainda não foi tentado por último), enquanto houver orçamento de tempo. O log final diz quantas contas foram lidas na 1ª passada, quantas foram recuperadas na 2ª e por qual endpoint, para dar para medir em produção qual endpoint acerta mais do datacenter.
- Contas que falharam nas duas passadas entram primeiro no rodízio da varredura seguinte (com 6 varreduras por dia, cada conta acaba sendo lida várias vezes).
- `readXWatchlist()` devolve candidatos + leitura por conta; `fetchXWatchlistCandidates` (402-433) fica como casca.
- Rodízio: a 1ª varredura do dia lê todas; as outras leem as "quentes" (autores com candidato inserido nos últimos 7 dias, lidos de `viral_candidates`) + rodízio do resto com `rotateQueries` (`viral-radar.ts:220-252`) e a semente de `rotationWindowIndex` (266-268).
- `X_WATCHLIST_BANCO` separada de `DEFAULT_X_WATCHLIST`: `_akhaliq`, `bilawalsidhu`, `TheHumanoidHub`, `LumaLabsAI`, `heyshrutimishra`, `UnitreeRobotics`, `aisearchio`. Conta do banco NÃO é autor confiável: `isXTrendCandidate` (`x-trends-only.ts:89-117`) continua confiando só nas sementes; o resto precisa de sinal forte de IA.
- Flags: `VIRAL_X_READ_MODE` (`statuses|media|alternado`, default `alternado`), `VIRAL_X_MAX_ACCOUNTS_PER_SWEEP` (25), `VIRAL_X_BANK_PER_SWEEP` (6), `VIRAL_X_SWEEP_BUDGET_MS` (300000).
- **Ajustes da revisão do 1b (01/12/2026)** — a revisão mostrou que a casca fazia sempre varredura completa e nada levava as pendentes de uma varredura para a outra (as regras acima não agiam em produção), e que a varredura de rodízio custava o mesmo que a completa.
  - Memória: tabela nova `x_watchlist_sweeps` (migration `web/drizzle/0025_fase14_x_watchlist_sweeps.sql` + os dois `schema.ts`; uma linha por varredura; leitura e escrita em `try/catch`). `runXWatchlistSweep` (em `x-watchlist.ts`) lê a varredura anterior, devolve as pendentes (quem ficou sem tentativa entra antes de quem falhou), decide o tipo — a 1ª do dia de Brasília é a completa; `completa: true` força — e desloca a semente pela rodada do dia. `trigger/discover-viral-clips.ts` já chama essa função no lugar da casca.
  - Varredura de rodízio com orçamento próprio: `VIRAL_X_ROTATION_BUDGET_MS` (150000; vale o menor entre ele e o geral). No rodízio as pendentes passam na frente em até metade das vagas. `VIRAL_X_SWEEP_MEMORY` (on; off = toda varredura completa e sem pendentes, como a casca).
  - Com `X_TRENDS_ONLY=off` o banco de contas desliga sozinho. A pauta de comentários lê com modo fixo (`alternado`) e 120 s. Candidato dispensado como `expirado` conta para as contas quentes.

**1c. Tabela de apoio** — migration `web/drizzle/0024_m246_viral_candidate_signals.sql` + os dois `schema.ts` + novo `src/intelligence/radar-signals.ts`.
- `viral_candidate_signals` (PK `candidate_id` uuid, FK `ON DELETE CASCADE` para `viral_candidates`): `posted_at`, `duration_s`, `author_followers`, `views_first`, `likes_first`, `sampled_first_at`, `views_last`, `likes_last`, `sampled_last_at`, `vph` (views por hora), `author_ratio`, `pre_score`, `judge_class`, `judge_score` (0–10), `clip_check` (texto/JSON da conferência visual), `clip_class`, `legend_failures` (default 0), `updated_at`. Só tipos que `scripts/check-schema-drift.mjs` enxerga (`text`, `integer`, `real`, `boolean`, `timestamp`, `uuid`).
- `radar-signals.ts`: `saveSignals`, `loadSignals(ids)`, `bumpLegendFailure`, todos em `try/catch` (sem a tabela → log único e segue). Flag `RADAR_SIGNALS` (on).
- Da revisão do 1b: a migration `0025_fase14_x_watchlist_sweeps.sql` já existe (memória da varredura do X); a `0024` continua sendo a deste item — são tabelas independentes. Pendência de severidade baixa que cabe aqui: gravar também a conta LIDA (`source_handle`, sem @). No repost o `author` de `viral_candidates` é o autor original, então conta que rende por repost (`@_akhaliq`) nunca vira "quente" em `loadHotXAuthors`; com a coluna, as quentes passam a sair dela. O handle lido é o segundo argumento de `mapFxTimeline` e precisa viajar no candidato em memória até a gravação.
- **Ajustes da revisão do 1c (01/12/2026)** — dois achados de severidade baixa, e o que eles pedem dos próximos itens:
  - Views que o fxtwitter não manda (`views: null` ou sem o campo) chegam como 0 no candidato em memória. `signalsFromCandidate` não grava esse 0 como medida: `views_first`/`views_last`, `vph`, `author_ratio` e `pre_score` ficam vazios (data do post, duração, seguidores e curtidas são gravados). No 1e, `vph` vazio conta como "sem sinais gravados": o candidato cai no `computeRelevanceScore`, nunca na velocidade mínima.
  - Contrato de escopo (`src/intelligence/__tests__/radar-signals.test.ts`): quem importa `radar-signals.js` é lista fechada — `TASKS_SO_DO_DONO`, `SO_ATRAS_DA_GUARDA_DO_DONO` e, para módulos de `src/`, `IMPORTAM_OS_SINAIS_EM_SRC` (1e: `radar-autopilot.ts` entra aqui, com o teste de conta de cliente). Task em `SO_ATRAS_DA_GUARDA_DO_DONO` (1g e 2b na montagem; 1d na ponte, que aceita `payload.userId` e por isso não é "só do dono") tem cada uso do módulo DENTRO de `if (isOwnerAccount(…))` ou `if (xTrendsOnlyFor(…))`: a chamada da guarda direto na condição, sozinha ou com `&&`. Guarda negada, com `||`, guardada em variável ou com `return` antecipado, o teste reprova.

**1d. Descoberta e juiz** — `trigger/discover-viral-clips.ts`, `src/intelligence/radar-phrase.ts`, `trigger/ingest-external-candidates.ts`.
- Leitura do X (ligação feita no ajuste da revisão do 1b — manter): a task chama `runXWatchlistSweep({ userId, sementes, seedOffset, completa: gatilho === "manual" ? true : undefined })`; não voltar para a casca `fetchXWatchlistCandidates`, que não tem memória. Com as 6 horas do cron, a varredura das 08:30 UTC é a 1ª do dia de Brasília (completa, até 300 s) e as outras são de rodízio (até 150 s). `leitura.completa` no retorno diz se a varredura foi a completa (1ª do dia ou "Vasculhar agora") — é o mesmo critério da pauta de comentários abaixo. Antes de ligar as 6 varreduras, conferir a duração real em `x_watchlist_sweeps.duration_ms` (ou na linha de log `[x-watchlist] varredura …`).
- Ordenar `fresh` por `preScore` antes do teto de 20 (296-302; hoje corta pela ordem da lista de contas). `groupByTopic` ganha comparador opcional (hoje compara `score` cru, `topic-overlap.ts:205`).
- Gravar o reprovado pelo juiz como `status='dismissed'` com `fail_reason='reprovado pelo juiz: …'` (335-346), com o mesmo `onConflictDoNothing` de 353-370; juiz caído continua sem gravar nada. `contarDescobertosHoje` (`daily-guard.ts:123-129`) passa a contar só candidato utilizável. Flag `RADAR_PERSIST_REJECTED` (on).
- Juiz (`radar-phrase.ts:53-146`): cada item passa a levar os números (views, views/h, idade em horas, duração em s). O JSON ganha `classe` (`demo-visual`, `ima-de-audiencia`, `interesse-humano`, `noticia-visual`, `anuncio-corporativo`, `para-desenvolvedor`, `pessoa-falando`, `outro`) e `nota` (0–10, "quanto uma pessoa leiga pararia para ver"). Critério (d) apertado: notícia quente só vale com prova VISUAL (demo, tela mostrando o resultado, cena); anúncio corporativo, novidade para programador, benchmark e pessoa só falando são `relevant=false` (regra 2 do Cérebro Viral + dado da conta: esses ficaram entre 10 e 60 de alcance). Temperatura do juiz 0,9 → 0,2 (157). Campos novos são opcionais no parse: resposta sem eles continua válida.
- Veredito, classe, nota e sinais gravados em `viral_candidate_signals`.
- Pauta de comentários (421-434) só na 1ª varredura do dia e no "Vasculhar agora".
- Cron da descoberta: `30 1,8,12,16,19,22 * * *` (BRT 22h30, 5h30, 9h30, 13h30, 16h30, 19h30). No fim de cada varredura que NÃO seja a das 08:30 UTC, disparar a reposição do dono (item 1f). Flag `RADAR_ROUNDS` (on; off = as horas extras retornam sem fazer nada).
- **Ajustes da implementação do 1d (02/12/2026)** — o que mudou em relação ao texto acima e o que os próximos itens precisam respeitar:
  - Escopo: o 1d só age no regime `X_TRENDS_ONLY` do dono. Com `X_TRENDS_ONLY=off` a descoberta é a de antes (juiz antigo, fila na ordem das fontes, reprovado não gravado) e as horas extras do cron também retornam sem nada (seis varreduras com YouTube e Reddit gastariam a cota diária do YouTube).
  - Juiz: o modo novo é opção do lote (`judgeAndPhraseBatch(lote, { descobertaDoDono })`), pedida só pela varredura e pela ponte quando a conta é a do dono; flag nova `RADAR_JUDGE_V2` (on). A frase do piloto automático (roda para toda conta) e o link colado no painel (`enrich-radar-candidate`) seguem no juiz de antes, com o prompt travado por hash no teste. No modo novo, classe `anuncio-corporativo`, `para-desenvolvedor` ou `pessoa-falando` reprova mesmo com `relevant=true`. O veredito traz `judged`: só o item que o modelo de fato julgou é gravado como reprovado (juiz caído ou item ausente da resposta voltam na varredura seguinte).
  - Reprovado gravado: `status='dismissed'`, `fail_reason` começando por `reprovado pelo juiz` (`JUDGE_REJECTED_FAIL_PREFIX`, em `viral-radar.ts`), sem frase; classe e nota vão para `viral_candidate_signals` (aprovados e reprovados). `judge_score` pode ficar vazio mesmo com sinais gravados (juiz de antes, `RADAR_JUDGE_V2=off` ou resposta sem o campo): no 1e isso é "sem nota". O que conta como material é `candidatoUtilizavel` (`daily-guard-core.ts`) ou `status='new'` — nunca `count(*)` das linhas do dia. Colar no painel o link de um reprovado o revive como `new` (M-131), mas a classe e a nota da descoberta continuam gravadas.
  - Cron: a rodada sai do horário agendado (`radarRoundOf(payload.timestamp)`; a hora 08 UTC é a principal). Sem a memória (0025 não aplicada) a hora extra é de rodízio (`completaSemMemoria: false`); principal, guarda e painel seguem completas. A task de trabalho roda uma por vez (`queue: { concurrencyLimit: 1 }`): o 1f dispara a reposição com `trigger` (sem esperar) e nunca chama a varredura com `triggerAndWait` de dentro dela.
  - A reposição do dono no fim das horas extras NÃO foi ligada: fica para o 1f, depois que `enqueue-for-active-accounts-run` aceitar `{ somenteUserId }`.
  - Juiz conferido com o Gemini de verdade (02/12, `gemini-2.5-flash`): os 3 anúncios de 02/12 saem reprovados (classe `anuncio-corporativo`/`para-desenvolvedor`, nota 2 a 4) e o Seedance e o jogo do Sonnet aprovados (`demo-visual`, 8 a 9); o juiz de antes aprova os 5. A régua da demo foi acertada depois da conferência: vale o RESULTADO que a IA criou na tela, também em post de lançamento de modelo de código; a tela do produto mostrando um recurso é anúncio. Nos 33 tweet-reels publicados em 30 dias, o juiz novo aprova 9 (2 dos 3 que passaram de 1.000 de alcance e 1 dos 9 que ficaram abaixo de 60); antes do acerto aprovava 3. Efeito para o 2c e o 1e: "o modelo X construiu Y" de conta de empresa passa como `demo-visual` com nota 8 a 9 mesmo com alcance histórico médio (18 a 140) — quem separa é a conferência dos quadros (2c) e a ordem da fila; a nota tem pouca faixa entre os aprovados (8 a 9).
  - Duração medida antes de ligar as 6 rodadas (`radar_runs` de produção; `x_watchlist_sweeps` ainda não existe lá): varredura das 07:00 UTC de 02/12 em 95 s (4 achados, 3 inseridos); "Vasculhar agora" de 01/12 em 150 s.
- **Ajustes da revisão do 1d (02/12/2026)** — cinco achados de severidade baixa, todos tratados (o da pauta, em parte):
  - `judged` só com veredito claro: `relevant` booleano e coerente com a classe. Sem `relevant` (ou com `"true"` em texto) e aprovado com classe barrada (resposta que se contradiz) saem reprovados na rodada, mas NÃO são gravados como dispensados — voltam na varredura seguinte. Linha com `fail_reason` "reprovado pelo juiz" é só o "não" explícito do modelo.
  - No lote da descoberta o dado de terceiros (texto do post com o citado, autor, fonte) vai numa linha só, com " ⏎ " no lugar de cada quebra de linha: toda linha do bloco que começa com rótulo é do motor (o post não forja `números:` nem `autor:`). O prompt explica o ⏎ e diz que número dentro do texto não é medida.
  - O dedup por `source_url` é lido ANTES das fontes (passo 0 da task): banco de dados fora do ar derruba a tentativa em milissegundos (antes cada tentativa lia o X inteiro — até 54 leituras por dia com as repetições do Trigger.dev) e a memória do X só é gravada depois que o banco de dados respondeu, então a repetição da rodada principal segue completa e monta a pauta. Fica de fora a tentativa que morre DEPOIS da leitura do X (estouro de `maxDuration`, queda do processo): a completa fica gravada e a repetição sai sem pauta. Se aparecer, o conserto é disparar a pauta também com `rodada === "principal"`, com `idempotencyKey` por dia de Brasília (escopo global). O `retry` da casca do cron não mudou.
  - Sem a memória (0025 não aplicada ou `VIRAL_X_SWEEP_MEMORY=off`) a varredura de rodízio sorteia pela HORA (`floor(nowMs / 1 h) + seedOffset`), não pela janela de 6 h: 12:30/16:30 e 19:30/22:30 UTC não releem as mesmas contas. A completa segue com a semente da janela.

**1e. Escolha** — `src/intelligence/radar-autopilot.ts`.
- Incluir `sourceUrl` nos SELECTs de 1012-1037 e 1278-1292. Predicado ÚNICO de elegibilidade usado pelo picker (482-548) e por `summarizeRadarSupply` (1230-1258) — lição do M-192/M-198.
- Sob `options.xTrendsOnly`: frescor pela data do id (hoje `discoveredAt`, 326-328); acima de `RADAR_MAX_TWEET_AGE_HOURS` (72) não entra na fila automática; nada é apagado e o clique manual em `/radar` não muda.
- Ordem nova (só dono): `rank = notaJuiz/10 × frescor(idade real) × velocidade × preferenciaDuracao × pesoDaClasse`, com `velocidade = clamp(log10(1+vph)/4, 0.2, 1)`, `preferenciaDuracao` = 1,0 até 60 s, 0,8 até 120 s, 0,6 até 180 s, fora acima de 180 s; `pesoDaClasse` = 1 até a Etapa 4. Sem sinais gravados, cai no `computeRelevanceScore` atual (299-352), que fica intacto como caminho antigo e de rollback.
- Candidato com `legend_failures` ≥ 2 perde prioridade (×0,5); ≥ 3 sai da fila automática.
- Flags: `RADAR_REAL_AGE` (on), `RADAR_MAX_TWEET_AGE_HOURS` (72), `RADAR_RANK_V2` (`off|shadow|on`, default `on` para o dono; `shadow` loga as duas escolhas lado a lado).
- Mutação obrigatória: tirar o gate `xTrendsOnly` tem de quebrar um teste com fixture de cliente.
- **Ajustes da implementação do 1e (02/12/2026)** — o que os próximos itens precisam respeitar:
  - Predicado único `elegivelNaFilaAutomatica` (`radar-autopilot.ts`): o picker e `summarizeRadarSupply`/`loadRadarSupply` perguntam a ele. No dono, o estoque de vídeo do rodízio e da guarda diária (`contarEstoqueVideo`, 1f) deixa de contar post com idade real acima do teto, com 3+ falhas de legenda e, com a ordem nova decidindo, vídeo acima de 180 s.
  - Idade real = id do link → `posted_at` gravada → descoberta (sem data nenhuma, sem teto). `RADAR_MAX_TWEET_AGE_HOURS=0` = sem teto; `RADAR_REAL_AGE=off` = idade pela descoberta e sem teto. O 1g usa a mesma régua: `referenciaDeIdade` + `idadeNaFilaH` contra `regrasDaFilaDoDono().idadeMaximaH`.
  - Duas escalas na mesma fila: sem nota, `vph` ou duração gravados o candidato vai pelo `computeRelevanceScore` (intacto, com a idade real) × `fatorDeEscala` — a mediana, entre os que têm sinais na mesma fila, de rank novo ÷ relevância antiga (o frescor é o mesmo nas duas contas e se cancela). Com um só candidato com sinais decide a régua antiga; sem nenhum, a fila toda fica nela.
  - Falhas de legenda valem em qualquer modo de `RADAR_RANK_V2` (o M-240 devolve à fila o candidato cuja legenda falhou). O 2b só conta (`bumpLegendFailure`); a regra é do picker. Vídeo acima de 180 s sai só da fila da ordem nova (modo `on`), e só com `duration_s` gravada.
  - `pesoDaClasse(classe)` devolve 1: o 4c entra ali (multiplica só o rank novo; o fator de escala o repassa a quem não tem sinais).
  - `shadow` e `on` logam uma linha por escolha (`[radar-autopilot] Fase 14 (1e) ordem da fila (…): antiga → … · nova → …`). Rollback da escolha: `RADAR_REAL_AGE=off` + `RADAR_RANK_V2=off` (as falhas de legenda seguem; `RADAR_SIGNALS=off` tira também elas). Os SELECTs do picker e do suprimento ganharam `sourceUrl` (o do suprimento, também `id`) para toda conta — só colunas; consultas e filtros do cliente são os de antes.
- **Ajustes da revisão do 1e (02/12/2026)** — dois achados de severidade média e um de baixa:
  - Duas escalas: o `fatorDeEscala` (mediana de rank novo ÷ relevância antiga) saiu. A régua antiga é linear nas views e a nova comprime (velocidade em log), então a razão varia com o inverso das views e o sem sinais caía nas pontas da fila quando as views eram dispersas (com sinais 100 mil e 6 mil, o sem sinais de 15 mil saía antes do de 100 mil). Agora `escalaPelaPosicao`: o sem sinais segue no `computeRelevanceScore` e fica, entre os que têm sinais na mesma fila, na posição em que a régua antiga o põe (entre dois vizinhos, a mesma fração do caminho em escala logarítmica; nas pontas, a proporção do vizinho). Com um só candidato com sinais decide a régua antiga, como antes. O 4c segue entrando em `pesoDaClasse`: multiplica o rank novo de quem tem sinais e chega a quem não tem pela posição.
  - Link do dono colado de novo no `/radar` (M-131 revive o reprovado da descoberta): nota de classe barrada (`anuncio-corporativo`, `para-desenvolvedor`, `pessoa-falando`) conta como "sem nota" na ordem nova — num `new` essa classe só aparece no revivido. E o `enrich-radar-candidate`, quando o juiz do painel aprova o link do dono, apaga `judge_class` e `judge_score` da descoberta (`clearJudgeVerdict` em `radar-signals.ts`, atrás de `isOwnerAccount`; a task entrou em `SO_ATRAS_DA_GUARDA_DO_DONO`), o que cobre também a reprovação por `relevant=false` com outra classe. Fica de fora só o paste em que o fxtwitter falhou (sem enrich) de um reprovado por `relevant=false` com classe não barrada: segue ordenado pela nota da reprovação.
  - Rastro das exclusões: o predicado devolve o motivo (`motivoForaDaFilaAutomatica`; `elegivelNaFilaAutomatica` pergunta a ele) e a fila do dono loga uma linha por leitura de suprimento e uma por escolha: `[radar-autopilot] Fase 14 (1e) fora da fila automática (suprimento|escolha): N acima de 72 h de idade real, N com 3 ou mais falhas de legenda, N acima de 180 s`. Fica para o 1f (que já edita `trigger/enqueue-for-active-accounts.ts`): levar esses números ao `emptyReason` do slot vazio, hoje o genérico "X_TRENDS_ONLY: sem tweet-reel do X de IA (M-239)".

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

## Etapa 3 — Vídeo no padrão profissional

Área segura do Instagram no canvas 1080×1920: topo 230, base 1440, direita 850.

**3a. Geometria e legenda embaixo** — `src/media/tweet-reel-builder.ts` (190-316), `src/media/tweet-reel-subtitles.ts` (`subtitleLayout` 227-245, `buildSubtitleDrawtext` 278-297), novo `src/media/tweet-reel-layout.ts` (`computeLayoutV2`, única fonte da geometria).
- Fonte horizontal (15 de 16 são): título no topo, vídeo no meio, faixa de legenda ABAIXO do vídeo e acima de y=1440. Se a faixa não couber (fonte 3:2, 5:4, quadrada ou vertical): legenda na base da área segura, sobre o vídeo, com caixa escura.
- Legenda: 58 px (hoje 44), 24 caracteres por linha (hoje 34), 2 linhas, branco sobre caixa escura. `segmentsToCues` (179-206) recebe o limite de caracteres da geometria.
- Sem a geometria nova (`TWEET_REEL_LAYOUT=v1`), o comando ffmpeg fica byte a byte o atual; os testes de `tweet-reel-subtitles.test.ts:216-260` continuam verdes.
- Card final (`tweet-reel-end-card.ts`) e variante de Story reposicionados pela mesma geometria.
- Testes de geometria para 16:9, 3:2, 5:4, 1:1, 4:5 e 9:16: texto dentro da área segura, legenda sem cruzar o vídeo na fonte horizontal, dimensões pares.

**3b. Título grande e gancho simples** — `src/python/generate_image.py` (modo `tweet_overlay`, reusa `fit_text` 351 e `load_inter` 247), `trigger/assemble-tweet-reel.ts:424-431`, `src/generation/tweet-reel-hook.ts` (92-106), `src/intelligence/radar-phrase.ts:124`.
- Overlay v2: frase maior (alvo ~80–88 px, até 3 linhas), `showReadCaption: false`; avatar e @ pequenos. O Python devolve a base do bloco do título para a geometria.
- Regra 3 do Cérebro Viral no prompt: fala simples, do que se vê ou do que muda para a pessoa; nome da ferramenta + número OU pergunta; nunca abrir com "Esse/Essa"; nunca "segredo que ninguém conta"; sem jargão; só fatos do post.
- `validateHook` puro: 3 a 8 palavras, dígitos e nomes próprios só se existirem no título/transcrição, listas de jargão e clickbait, `detectHardSlopInText` (`anti-slop-guard.ts`). Inválido → usa a frase da descoberta.
- Flags: `TWEET_REEL_HOOK_STYLE` (`descritivo|leigo`, default `descritivo`), `TWEET_REEL_LAYOUT` (`v1|v2`, default `v1`).

**3c. Abertura no resultado** — `src/media/tweet-reel-builder.ts`, `trigger/assemble-tweet-reel.ts`.
- `buildTweetReelArgs` ganha `startAt?` (`-ss` antes do `-i` do vídeo e do áudio separado). Usa `quadro_do_resultado` (2c) quando o começo é introdução e o quadro está nos primeiros 40% do vídeo; se cair no meio de uma fala, recua até 1,5 s para o início do trecho de fala do detector. O FIM nunca é cortado (o fundador já reclamou de vídeo cortado, M-164). Legendas e card final deslocados no mesmo tanto.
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

Revisão do 1b (simulado com a função real, no perfil medido do datacenter — 7 de 18 contas respondendo): com o leitor resiliente, toda varredura ficava entre 267 e 291 s, o que daria ~1.650 s/dia com 6 varreduras (≈ US$ 1,70/mês só de leitura do X em small-1x; a projeção acima supõe ~150 s por varredura). Depois do ajuste, a completa leva até 300 s e cada varredura de rodízio até 150 s: no pior caso 1.050 s/dia (≈ US$ 1,06/mês); com o fxtwitter respondendo tudo, ~710 s/dia.
