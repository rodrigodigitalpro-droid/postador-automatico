# Fase 15 — Regras da marca para o robô (o que o loop precisa)

> **Status:** plano aprovado pelo dono em 04/12/2026 ("Aprovo, pode fazer", com as recomendações das perguntas abaixo). Prioridade 1 no ar em 04/12/2026 com o OK do dono ("Pode aplicar e deployar"): migration 0026 aplicada, motor na versão 20261204.1, painel no master 56a6dcf (Vercel).
> **Origem:** Playbook de Conteúdo aprovado de @inteligenciafelix (cofre Agency Machine, §8 e §9.1) e os requisitos do painel (Fontes de Dados, blocos A1–A5 e D1–D15). O cofre é só leitura; esta fase é a ponte para o código.
> **Diretriz do dono:** o que já existe no Postador é referência, não regra. Nada do zero: tudo entra nas tabelas, tasks e páginas que já existem.

## O que muda para o dono, em uma frase por item

1. **Retratos de 24 h e 7 dias.** Hoje o robô sobrescreve os números de cada post a cada 6 h; depois disso ninguém sabe quanto o post tinha no 1º dia ou na 1ª semana. Com o retrato fixo, a conta do "3x a mediana" (meta Máquina) passa a ser possível.
2. **Marcas em cada post.** Cada post passa a guardar a linha (Demo, Notícia com fonte, Do zero aos 100 mil, Por trás do avatar), o molde de abertura (D1 a P2), a semente, a série e o episódio, se tem avatar e se é comercial. Sem isso as regras R5, R8, R9 e R11 do loop não rodam.
3. **Rótulo de IA pela API.** Post com avatar sai com o rótulo oficial de cada rede, e o robô confere depois de publicar. Se a rede não aplicou, o dono recebe um aviso no painel.

## Prioridade 1 — o que será construído

### 1. Retratos fixos de 24 h e 7 d (M-271)

**Banco (migration 0026, só acrescenta, idempotente):** tabela nova `publication_metric_snapshots`, uma linha por post, rede e marco:

| coluna | para quê |
|---|---|
| `publication_id`, `platform` (`instagram`, `threads`, `youtube`), `checkpoint` (`24h`, `7d`) | chave única: o retrato nunca é reescrito |
| `views`, `reach`, `likes`, `comments`, `saves`, `shares`, `avg_watch_ms` | os números daquele momento (o que a rede devolver; o resto fica vazio) |
| `collected_at`, `hours_after_publish` | quando foi tirado e com quantas horas de post (o relatório mostra a idade real) |

**Regra do retrato (função pura, com testes):**
- 24 h: o primeiro passe da coleta com o post entre 24 h e 48 h de vida. Passou de 48 h sem retrato (ex.: robô parado), o marco fica **perdido** e não é inventado com número atrasado.
- 7 d: o primeiro passe entre 168 h e 216 h (7 a 9 dias).
- A coleta roda a cada 6 h, então o retrato sai entre 24 h e 30 h (e entre 7 d e 7 d + 6 h). A idade real fica gravada.
- Post com retrato vencendo entra **sempre** no lote da coleta, como já acontece com os posts de até 72 h (hoje um post de 7 dias pode ficar fora do rodízio).

**Por rede:**
- Instagram: o que a coleta já lê (alcance, salvamentos, envios, curtidas, comentários; em reel, views e tempo médio).
- Threads: o que a coleta já lê (views, curtidas, respostas, reposts).
- YouTube: a mesma chamada que hoje confere bloqueio passa a pedir também as estatísticas (views, curtidas, comentários). Custo de cota igual; absorve o M-261 da Fase 14 (views do YouTube nas colunas que já existem de `publication_targets`).

**Fora do escopo (P2):** retenção do Short ("visualizados x deslizados") e taxa de pulo do Reel; a API pública não entrega os dois do mesmo jeito. Fica no D10.

### 2. Marcas por post (M-272)

**Banco (mesma migration 0026), colunas novas em `publications`, todas opcionais:**

| coluna | valores |
|---|---|
| `brand_line` | `demo`, `noticia`, `do_zero`, `por_tras` |
| `opening_mold` | `D1`, `D2`, `N1`, `N2`, `Z1`, `Z2`, `P1`, `P2` |
| `seed_type`, `seed_url` | `noticia`, `lancamento`, `outlier_terceiro`, `bastidor` + endereço ou origem |
| `source_url` | a fonte primária que vai na tela e na legenda (RB02) |
| `series_name`, `episode_number` | série e episódio (R1, R2) |
| `has_ai_avatar` | sim ou não: liga o rótulo de IA (item 3) |
| `commercial`, `affiliate_program` | `nenhum`, `afiliado`, `publi`, `recebido` + o programa |

A duração já existe (`duration_seconds`) e continua sendo gravada na montagem.

**Quem preenche:**
- **Vídeo do avatar enviado pelo dono** (o caminho "talking-head", que é como o vídeo do Flow entra no Postador): o formulário de envio ganha a caixa "É o avatar de IA" (marcada por padrão; desmarcar para gravação de verdade) e, num bloco opcional, linha, molde, série e episódio. Nenhuma linha vem pré-escolhida (o robô não chuta); nada é obrigatório, para não travar o envio. Escolher o molde preenche a linha dele.
- **Posts que o robô monta do radar** (tweet-reel e tweet-print): a semente é gravada sozinha (`outlier_terceiro` + link do post do X), porque o robô sabe de onde veio. A linha **não** é chutada: fica vazia até haver a regra do arquivo de parâmetros (P2), e o relatório diz "sem linha".
- **Validação pura** num módulo único (`src/brand/post-marks.ts`) com os valores aceitos; o painel tem a cópia espelhada, como já acontece com o schema.

### 3. Rótulos de IA pela API (M-273)

Conferido na documentação da Meta (04/12/2026): o Instagram aceita `is_ai_generated=true` no container (no carrossel, só no pai; nos filhos dá erro). Para o Threads, o campo `is_made_with_ai` aparece no changelog citado por bibliotecas de terceiros; a página oficial não foi aberta, então o robô trata esse campo com cuidado (abaixo).

**Envio (só quando `has_ai_avatar = sim`):**
- Instagram: `is_ai_generated=true` no container de reel, imagem e Story, e no pai do carrossel.
- Threads: `is_made_with_ai=true` no container (no carrossel, só no pai).
- YouTube: `status.containsSyntheticMedia=true` já vai em todo Short desde 30/07 (Frente-3). Continua assim; ver a pergunta 1 abaixo.
- **Proteção:** se a rede recusar o container por causa do campo (erro de parâmetro), o robô publica de novo **sem** o campo, marca o alvo como "rótulo não enviado" e avisa o dono no painel. O post não deixa de sair por causa do rótulo, mas o selo na tela continua obrigatório (RB23).
- Flag `AI_LABEL_API` (ligada por padrão; desliga sem deploy).

**Conferência depois de publicar (RB57):** a coleta seguinte lê o rótulo de volta (`GET /{id}?fields=is_ai_generated` no Instagram, o campo equivalente no Threads, `status.containsSyntheticMedia` no YouTube) e grava em `publication_targets` (`ai_label_sent`, `ai_label_check` = `ok` | `falso` | `nao_verificavel`, `ai_label_checked_at`). Se voltar falso num post com avatar: alerta ao dono no painel (o `system_alerts` que já existe). Se a rede não devolver o campo, fica `nao_verificavel` (não é falha).

## Testes e entrega da Prioridade 1

- Vitest: regra do retrato (marcos, janela, perdido), seleção do lote com retrato vencendo, montagem dos parâmetros do container com e sem avatar (incluindo carrossel: só o pai), plano B sem o campo, leitura do rótulo, parse das estatísticas do YouTube, validação das marcas.
- `npm test`, `npm run test:render` e `npm run build` em `web/`.
- Migration 0026 escrita e testada só localmente. **Não** aplico em produção, **não** faço push nem deploy sem o seu OK.
- Tudo numa branch; o motor lê as colunas novas em `try/catch` para que um deploy antes da migration não quebre a coleta.

## Prioridade 2 — plano escrito no backlog (`docs/MELHORIAS.md`), implementação depois

- **M-274 Arquivo de parâmetros da marca** (§8.10): uma linha por conta no banco (JSON validado), editável no painel em `Configurações`; o robô lê `noticia_ligada`, `grade`, `horarios`, `moldes_ativos`, `duracao_alvo_s`, `series` e `afiliados` antes de montar a semana; cada mudança grava data, regra, número que disparou, antes e depois, e quem decidiu (D14). Mudança fora do que o robô pode fazer sozinho vai para a fila do dono (A5).
- **M-275 Conferência antes de publicar** (§8.14): bloqueia só o que a Identidade, a lei e a plataforma exigem, a F02 e a lista P (aviso de IA com avatar, fonte na Notícia, aviso de afiliado/publi); regra [HIPÓTESE] remonta uma vez e sai marcada; o resultado vai para `selos_ok`, `rotulo_api_ok`, `legenda_ok` e o motivo do bloqueio (A3).
- **W-72 Blocos P1 do ROI no `/insights`** (sem página nova, como o dono decidiu em 01/12): custos R$ 0 lançados (D4), receita por fonte gerada e recebida (D1, D2, lançada à mão pelo dono uma vez por mês), ROI que mostra "custos zero" em vez de infinito (D5), receita por mil visualizações (D6), seguidores somados (D8), metas até 03/03/2027 (D7) e posts acima de 3x a mediana (D9, que depende dos retratos de 7 d).

## Decisões do dono (04/12/2026, aprovadas com o plano)

1. **YouTube:** todo Short segue declarado como conteúdo sintético (desde 30/07), não só os com avatar.
2. **Linha dos posts do radar:** fica vazia até o arquivo de parâmetros existir (M-274); o robô não adivinha.

## Como ficou no código (Prioridade 1)

| Peça | Arquivo |
|---|---|
| Migration 0026 (tabela de retratos, marcas em `publications`, rótulo em `publication_targets`) | `web/drizzle/0026_fase15_regras_da_marca.sql`; `web/db/schema.ts` e o espelho `src/db/schema.ts` |
| Regra dos marcos (pura) | `src/intelligence/metric-snapshots.ts` |
| Lote da coleta com o marco vencendo | `src/intelligence/insights-selection.ts` (`alwaysInclude`) |
| Coleta: retratos IG, Threads e YouTube; números do Short; leitura dos rótulos | `trigger/collect-insights.ts` |
| Estatísticas e rótulo do YouTube | `src/publish/youtube-client.ts` (`parseYouTubeStats`, `part=statistics`) |
| Rótulo no container, com plano B | `src/publish/meta-client.ts`, `src/publish/threads-client.ts` (`setAiLabel`, `aiLabelSent`) |
| Flag e leitura de volta | `src/publish/ai-label.ts` (`AI_LABEL_API`) |
| Envio pelo dispatcher e gravação no alvo, alerta no plano B | `src/publish/multi-publisher.ts`, `trigger/publish-approved.ts` |
| Marcas (validação única) | `src/brand/post-marks.ts`, espelho `web/lib/post-marks.ts` |
| Marcas no envio do vídeo e semente do radar | `web/components/upload-video-button.tsx`, `web/app/(dashboard)/actions.ts`, `trigger/assemble-tweet-reel.ts`, `trigger/assemble-tweet-print.ts` |
| Testes | `src/__tests__/fase15-regras-da-marca.test.ts` |

**Ordem do deploy (com o OK do dono):** 1) `node web/scripts/apply-migrations.mjs` (aplica a 0026); 2) `npm run deploy` do motor; 3) push para o `master` (o painel vai pela Vercel). A migration vem antes porque o Drizzle passa a selecionar as colunas novas de `publications` e `publication_targets`.

**O que conferir depois do deploy:** nos 5 primeiros posts com avatar, abrir o post no Instagram e no Threads e ver se o rótulo "Informações de IA" aparece (o campo do Threads só foi confirmado por fontes de terceiros); conferir `ai_label_check` no banco e a primeira leva de retratos de 24 h.

## Playbook v1.1 — fase sem avatar (aprovado pelo dono em 04/12/2026)

O dono suspendeu os vídeos com avatar até a receita pagar HeyGen + ElevenLabs. Vale a v1.1 para a Prioridade 2 e o que vier depois: §8.10 (`fase_video: sem_avatar`, `avatar_ligado: false`, voz desligada, `duracao_alvo_s_sem_voz`, `grade` com `por_tras: 0` e `por_tras_robo`, `gatilho_volta_avatar`), §8.10.1 (o gatilho só avisa, nunca liga), §8.15 (vídeo sem rosto, layouts LV1–LV3, regras dormentes) e a linha "Por trás do robô".

**Ajuste ao que já estava no ar (M-276): aprovado pelo dono em 04/12/2026 ("Sim, faça e deploye", com o YouTube declarando IA só nos vídeos do radar e com avatar) e no ar no robô 20261204.2:**
1. "Enviar meu vídeo": a caixa "É o avatar de IA" passa a vir desmarcada. Marcada por padrão, um vídeo sem avatar sairia com o rótulo de IA (RB53s e RB54s pedem que não saia).
2. Marcas: aceitar a linha `por_tras_robo` e os moldes D2s, Z2s, PR1 e PR2.
3. YouTube: a v1.1 pede `containsSyntheticMedia=false` sem avatar, sem voz e sem cena fotorrealista (RB55s), e `true` no trecho de terceiro fotorrealista do radar (RB55t). Isso muda a decisão de 04/12 de manter `true` em todo Short; precisa da decisão do dono. Sem marca de "trecho fotorrealista" no post, a opção segura no curto prazo é: `true` nos tweet-reels do radar (vídeo de terceiro) e `false` no resto.
