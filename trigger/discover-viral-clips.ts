// trigger/discover-viral-clips.ts
// M-205 — `task` além de `schedules`: o trabalho da varredura virou task
// NORMAL (disparável por API/painel) e o cron ficou como casca que a invoca.
import { schedules, task, tasks, logger } from "@trigger.dev/sdk";
import { and, eq, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts, viralCandidates, radarRuns } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { envInt } from "../src/config/env.js";
// M-119c — o juiz+fraseador virou módulo compartilhado (src/intelligence/
// radar-phrase.ts): o radar-autopilot gera a MESMA frase quando o candidato
// entrou sem ela. Comportamento idêntico ao local antigo.
// Fase 14 (1d) — no regime X_TRENDS_ONLY do dono a varredura pede o juiz da
// DESCOBERTA (números, classe, nota, critério (d) com prova visual).
import {
  judgeAndPhraseBatch,
  type JudgeVerdict,
} from "../src/intelligence/radar-phrase.js";
import {
  passesHeuristicQuality,
  fetchYouTubeViewCounts,
  youtubeIdFromUrl,
  fetchRedditViralVideos,
  fetchYouTubeViralShowcases,
  dedupeCandidates,
  overCapIds,
  parseCsvEnv,
  judgeDownDefaultRelevant,
  judgeRejectedFailReason,
  radarRoundOf,
  DEFAULT_SUBREDDITS,
  DEFAULT_YT_QUERIES,
  DEFAULT_YT_QUERIES_SURGING,
  QUERY_POOL_PROVEN,
  QUERY_POOL_SURGING,
  rotateQueries,
  rotationWindowIndex,
  NEW_CANDIDATES_CAP,
  EXPIRED_FAIL_REASON,
  type RadarCandidate,
  type RadarRound,
} from "../src/intelligence/viral-radar.js";
// Fase 14 (1d) — a pré-nota da leitura (item 1a) decide quem entra quando há
// mais achado do que vaga, e quem fica entre dois posts do mesmo assunto.
import {
  compararPorPreScore,
  ordenarPorPreScore,
} from "../src/intelligence/radar-prescore.js";
// M-185 — DIVERSIDADE DENTRO DA VARREDURA: quando a watchlist traz N posts
// sobre o MESMO evento (caso real: vários sobre a coalizão de IA aberta),
// agrupamos por assunto e mantemos só o de MAIOR score. Os demais entram como
// dismissed com motivo legível no log — invisibilidade era o problema central.
import { groupByTopic } from "../src/intelligence/topic-overlap.js";
// M-168 — watchlist do X (fxtwitter): a fonte que replica o fluxo manual
// comprovado, depois que o Reddit negou a API (request 18088301, 21/07).
// Fase 14 (1b, revisão) — a varredura com MEMÓRIA (runXWatchlistSweep) no
// lugar da casca fetchXWatchlistCandidates; ver o passo 1.
import {
  runXWatchlistSweep,
  DEFAULT_X_WATCHLIST,
} from "../src/intelligence/x-watchlist.js";
// M-195 — FONTES ABERTAS: descobrem por TEMA, não por lista de contas. Existem
// porque a watchlist acima é uma lista fixa escrita à mão, e o mandato do
// fundador (02/08) é buscar "pela relevancia do conteúdo, independente da fonte".
import { fetchBskyDiscoveryCandidates } from "../src/intelligence/bluesky-discovery.js";
import { fetchMastodonTrendCandidates } from "../src/intelligence/mastodon-discovery.js";
import { fetchHnAlgoliaCandidates } from "../src/intelligence/hn-algolia-discovery.js";
import { envFlag } from "../src/config/env.js";
import { playbookRegimeFor } from "../src/orchestration/owner-regime.js";
import { ponteDesligada, MOTIVO_PONTE_DESLIGADA } from "../src/brand/ponte.js";
import {
  isXTrendCandidate,
  radarOwnerId,
  xTrendsOnlyFor,
  xTrendsSkipLine,
} from "../src/orchestration/x-trends-only.js";
// Fase 14 (1c) — os sinais da leitura e a conta LIDA de cada candidato vão para
// a tabela de apoio viral_candidate_signals (ver o passo 4). O módulo tem o
// próprio try/catch: sem a tabela, a varredura segue como antes.
import {
  saveSignals,
  signalsFromCandidate,
} from "../src/intelligence/radar-signals.js";
// M-182b — a pauta de comentários não tem cron próprio (teto de 10 schedules
// do plano); é disparada no fim deste run. Ver o comentário no passo 6.
import { mountCommentAgendaTask } from "./mount-comment-agenda.js";
// Fase 14 (1f) — a reposição do dono no fim da varredura (passo 7) é disparada
// pelo id da task: o import é só de tipo, para a varredura não carregar o
// planejamento inteiro (montagens, geração) só para pedir um disparo.
import type { enqueueForActiveAccountsRunTask } from "./enqueue-for-active-accounts.js";

/** Score mínimo do Reddit (upvotes) pra um post entrar no radar. Env sobrepõe. */
const REDDIT_MIN_SCORE = Number(process.env.VIRAL_REDDIT_MIN_SCORE ?? "150");

/** Quantos candidatos NOVOS inserir por run (teto de custo do Gemini/lote). */
const MAX_NEW_PER_RUN = 20;

/**
 * O veredito do juiz como a varredura o usa. `relevant` e `phrase` vêm sempre;
 * a nota, a classe, a pontuação e a marca `judged` são do juiz da descoberta
 * (Fase 14, 1d) e faltam quando o juiz caiu — aí o veredito é só o default
 * por fonte, montado aqui mesmo.
 */
type Veredito = Pick<JudgeVerdict, "relevant" | "phrase"> &
  Partial<Omit<JudgeVerdict, "relevant" | "phrase">>;

/**
 * discover-viral-clips — O RADAR (M-111): descoberta automática DIÁRIA de vídeos
 * virais de IA prontos pra recontextualizar num tweet-reel.
 *
 * Agendada (até 6x/dia desde a Fase 14 — ver a casca do cron no fim do
 * arquivo). Também disparável manualmente.
 *
 * FONTES (todas DE GRAÇA), em ordem de prioridade editorial: watchlist do X
 * via fxtwitter (M-168 — réplica do fluxo manual comprovado: candidatos 'x' e
 * 'x-text'), YouTube Data API (Bearer do token EXISTENTE do canal do dono) e
 * Reddit (best-effort: a aplicação de API foi NEGADA em 21/07/2026 — request
 * 18088301 — e o .json público dá 403; o fetch fica pelo custo zero, caso o
 * acesso volte). Falha de fonte é GRACIOSA (loga e segue — nunca crash).
 *
 * SEGURANÇA EDITORIAL (inegociável): o radar SÓ DESCOBRE. Cada achado entra como
 * viral_candidate status 'new' — NÃO vira reel nem publica sozinho. Montar o
 * reel exige ação humana no painel (assemble-tweet-reel), e a publication
 * resultante entra como 'pending'. A fonte (source_url/author) é creditada.
 *
 * v1: roda pro FUNDADOR apenas — env VIRAL_RADAR_USER_ID (o id do dono do radar).
 * Sem essa env → no-op com log (NADA de coluna nova por conta neste v1).
 *
 * Fluxo: fetch → dedup por source_url (contra o que já existe) → gera a
 * suggested_phrase em LOTE (1 chamada Gemini; 429 → candidatos entram sem frase,
 * o painel deixa escrever) → insere como 'new' → aplica o CAP de 30 'new' vivos
 * por usuário (mais antigos além do cap viram 'dismissed'/'expirado').
 *
 * Returns: { enabled, redditFound, youtubeFound, xWatchlistFound, deduped,
 *            inserted, phrasesGenerated, expired }
 */
// ============================================================
// M-205 — A VARREDURA VIROU TASK NORMAL; O CRON É SÓ UM GATILHO.
//
// CASO REAL (11/08/2026): o fundador reclamou que o dia saiu sem reel e sem
// Story. Medindo: NENHUM candidato descoberto desde 09/08 10:01 — 61h de
// silêncio — e ZERO candidatos de vídeo na fila (os 13 do YouTube todos
// 'used'). Sem material de vídeo o rodízio nem tenta o slot de reel, e sem
// reel não existe Story. O conteúdo publicado veio de um estoque de ~50h, o
// que também explica o "não vi nada de interessante".
//
// AS FONTES ESTAVAM SAUDÁVEIS. Testei uma a uma: o refresh token do Google
// troca (HTTP 200), a YouTube Data API responde, o Gemini do juiz responde.
// Reproduzi a varredura desta janela: 80 vídeos achados, 79 seriam NOVOS.
// Ou seja — a varredura não estava rodando, ponto.
//
// E O ÚNICO JEITO DE FORÇAR TAMBÉM ESTAVA QUEBRADO: o botão "Vasculhar
// agora" (M-155) chama triggerTask('discover-viral-clips'), mas
// `schedules.task` NÃO É disparável pela API — o run entra QUEUED e expira
// em 10min. O botão devolvia "sucesso" e não fazia nada. É a MESMA armadilha
// que me pegou em 08/08 tentando disparar o publish pela API.
//
// FIX ESTRUTURAL: o trabalho todo virou `discoverViralClipsRunTask` (task
// NORMAL, disparável por API e por outra task) e o `schedules.task` ficou
// como casca de 3 linhas que só a invoca. Assim o cron continua igual, o
// botão do painel passa a funcionar de fato, e dá para forçar uma varredura
// quando o estoque secar — sem depender de esperar as 4 da manhã.
// ============================================================
/** M-213 — payload opcional da varredura (todos os chamadores podem passar {}). */
export interface DiscoverViralClipsPayload {
  /**
   * Deslocamento da semente de rotação. A guarda passa 1: cron (08:30 UTC;
   * eram 07:00) e guarda (11:00 UTC) caem na MESMA janela de 6h → mesma
   * semente → as 16 queries que o dedup acabou de esgotar. Deslocar varre
   * outro trecho.
   */
  seedOffset?: number;
  /** Quem disparou — vai para radar_runs. Ausente = 'manual' (painel). */
  trigger?: "cron" | "guard" | "manual";
  /**
   * Fase 14 (1d) — rodada do cron: a principal (08:30 UTC) ou uma das horas
   * extras. Só a casca do cron manda; guarda e painel não têm rodada.
   */
  rodada?: RadarRound;
}

export const discoverViralClipsRunTask = task({
  id: "discover-viral-clips-run",
  // A varredura bate em 4-6 fontes externas + juiz; o teto generoso evita
  // que uma fonte lenta mate a varredura inteira.
  maxDuration: 900,
  // Fase 14 (1d) — UMA VARREDURA POR VEZ. Com 6 horas de cron, a guarda
  // (11:00 UTC) e o "Vasculhar agora" do painel, duas varreduras podiam
  // rodar juntas: as duas leriam o mesmo dedup por URL antes de qualquer
  // insert, julgariam os MESMOS posts (juiz pago em dobro) e as duas veriam
  // "a completa de hoje ainda não rodou". Em fila, a segunda começa depois
  // que a primeira gravou: enxerga os candidatos e a memória dela. (Mesmo
  // recurso do enqueue-content.)
  queue: { concurrencyLimit: 1 },
  run: async (payload: DiscoverViralClipsPayload) => {
    const inicio = Date.now();
    const seedOffset = payload?.seedOffset ?? 0;
    const gatilho = payload?.trigger ?? "manual";
    // Fase 14 (1d) — hora extra do cron (não é a das 08:30 UTC)?
    const rodadaExtra = gatilho === "cron" && payload?.rodada === "extra";
    const userId = process.env.VIRAL_RADAR_USER_ID?.trim();
    if (!userId) {
      // v1 sem env = radar desligado. No-op explícito (não é falha).
      logger.info(
        "discover-viral-clips: VIRAL_RADAR_USER_ID ausente — radar desligado (no-op)"
      );
      return {
        enabled: false,
        redditFound: 0,
        youtubeFound: 0,
        xWatchlistFound: 0,
        deduped: 0,
        inserted: 0,
        phrasesGenerated: 0,
        expired: 0,
      };
    }

    // M-239 — X_TRENDS_ONLY: o dono só publica tweet-reel do X de IA, então
    // as fontes não-X nem são buscadas (economiza quota do YouTube e o juiz
    // Gemini) e não ocupam o teto por run (MAX_NEW_PER_RUN) nem o cap de 'new'
    // vivos (NEW_CANDIDATES_CAP), que expiraria candidatos X bons.
    const xOnly = xTrendsOnlyFor(userId);
    if (xOnly) {
      logger.info(
        xTrendsSkipLine("descoberta reddit/youtube/bluesky/mastodon/hn")
      );
    }

    // ── 0. O que este dono JÁ TEM (o dedup por source_url do passo 2) ──
    // Puxa os source_url que já temos pra este dono (qualquer status — não
    // re-descobrir algo já triado/usado/descartado).
    //
    // Fase 14 (1d, revisão) — LIDO ANTES DAS FONTES, de propósito. Esta é a
    // primeira consulta que pode derrubar a varredura (não tem try/catch: sem
    // saber o que já existe, não há dedup). Depois da leitura das fontes, o
    // banco de dados fora do ar custava a leitura do X inteira a cada tentativa
    // (até 300 s), para nada — com 6 rodadas por dia e as repetições do
    // Trigger.dev (3 da task × 3 da casca), até 54 leituras do X num dia. E a
    // memória da varredura do X é gravada no fim da leitura: um erro passageiro
    // aqui deixava gravada uma "completa de hoje" que não terminou, e a
    // repetição da rodada principal virava rodízio, sem a pauta de comentários.
    // Lido antes, o erro derruba a tentativa em milissegundos, sem ler fonte
    // nenhuma e sem gravar a memória. O que entrar no banco de dados durante a
    // leitura (link colado no painel, ponte) fica fora desta lista: o ON
    // CONFLICT DO NOTHING dos INSERTs do passo 4 segura.
    const existingRows = await db
      .select({ sourceUrl: viralCandidates.sourceUrl })
      .from(viralCandidates)
      .where(eq(viralCandidates.userId, userId));
    const knownUrls = new Set(existingRows.map((r) => r.sourceUrl));

    // ── 1. FETCH das fontes (falha isolada por fonte, já tratada dentro) ──
    const subreddits = parseCsvEnv(
      process.env.VIRAL_SUBREDDITS,
      DEFAULT_SUBREDDITS
    );
    const reddit = xOnly
      ? []
      : await fetchRedditViralVideos(subreddits, REDDIT_MIN_SCORE);

    const youtube = xOnly ? [] : await fetchYouTubeFromDono(userId, seedOffset);

    // M-168 — watchlist do X (default LIGADA; VIRAL_X_WATCHLIST_ENABLED=0
    // desliga, VIRAL_X_WATCHLIST sobrepõe as contas via CSV).
    //
    // Fase 14 (1b, revisão) — A VARREDURA TEM MEMÓRIA. A casca que estava aqui
    // (fetchXWatchlistCandidates) fazia sempre varredura completa e não levava
    // nada de uma para a outra: o rodízio nunca rodava em produção e, quando o
    // orçamento da leitura acabava, ficava sem tentativa sempre o mesmo fim de
    // fila. runXWatchlistSweep lê a varredura anterior (tabela
    // x_watchlist_sweeps), põe na frente quem ficou sem leitura e decide o
    // tipo: a 1ª do dia lê TODAS (até 300 s); as outras — guarda e horas
    // extras do cron — leem pendentes + quentes + rodízio até onde couber em
    // 150 s, que é o que segura o custo com várias varreduras por dia.
    // "Vasculhar agora" (gatilho manual) segue lendo todas: o dono pediu.
    // Sem a tabela, ou com VIRAL_X_SWEEP_MEMORY=off, é a varredura de antes.
    //
    // Fase 14 (1d) — …menos nas HORAS EXTRAS do cron: sem a memória não há
    // como saber que a completa de hoje já rodou, e as 6 varreduras do dia
    // seriam todas completas (até 300 s cada, com a pauta de comentários
    // disparada em todas). `completaSemMemoria: false` faz a hora extra, sem
    // memória, ser de rodízio; a completa fica na rodada principal, na guarda
    // e no painel, como antes. Com a memória de pé quem decide é ela — se a
    // das 08:30 não rodou, a 1ª hora extra do dia é a completa.
    const xLeitura = envFlag("VIRAL_X_WATCHLIST_ENABLED", true)
      ? await runXWatchlistSweep({
          userId,
          sementes: parseCsvEnv(process.env.VIRAL_X_WATCHLIST, DEFAULT_X_WATCHLIST),
          seedOffset,
          completa: gatilho === "manual" ? true : undefined,
          completaSemMemoria: !rodadaExtra,
        })
      : null;
    const xWatchlist = xLeitura?.candidatos ?? [];

    // ── M-195 — FONTES ABERTAS: descoberta por RELEVÂNCIA, não por lista ──
    //
    // Mandato do fundador (02/08/2026): "não quero que tenha fontes fixas,
    // quero que sempre busque pela relevancia do conteúdo (...) independente
    // da fonte". A watchlist do X é uma lista de 14 contas escrita à mão em
    // julho — ela existe porque o X não tem busca gratuita (a API encerrou o
    // tier free em fev/2026 e o proxy só resolve por handle), não porque seja
    // a melhor fonte. Estas três buscam por TEMA:
    //   • Bluesky — única além do YouTube que entrega VÍDEO nativo (= reel);
    //   • Mastodon — trends públicos, com vídeo; audiência menor e técnica;
    //   • Hacker News (Algolia) — busca por tema; SEM vídeo, vira card/texto.
    // Cada uma tem kill-switch próprio e falha isolada: fonte que cai vira log
    // e a varredura segue com as outras (padrão do x-watchlist).
    const bluesky = !xOnly && envFlag("BLUESKY_DISCOVERY_ENABLED", true)
      ? await fetchBskyDiscoveryCandidates()
      : [];
    const mastodon = !xOnly && envFlag("MASTODON_DISCOVERY_ENABLED", true)
      ? await fetchMastodonTrendCandidates({})
      : [];
    const hn = !xOnly && envFlag("HN_DISCOVERY_ENABLED", true)
      ? await fetchHnAlgoliaCandidates()
      : [];

    // M-168 — a watchlist entra ANTES do YouTube na concatenação de propósito:
    // o teto MAX_NEW_PER_RUN corta o fim da lista, e a fonte com maior
    // fidelidade ao fluxo manual comprovado (posts do X, dados do M-167)
    // nunca deve ser a sacrificada num dia de YouTube farto.
    //
    // M-195 — as fontes novas entram DEPOIS das antigas nesta lista, mas isso
    // NÃO é hierarquia de qualidade: desde o M-194 quem escolhe o vencedor é o
    // score de relevância (engajamento normalizado × frescor), e a ordem aqui
    // só decide quem é cortado pelo teto de inserções por run.
    const allFound: RadarCandidate[] = [
      ...reddit,
      ...xWatchlist,
      ...youtube,
      ...bluesky,
      ...mastodon,
      ...hn,
    ];
    // M-239 — sob X_TRENDS_ONLY só entra vídeo do X sobre IA (mesma régua do
    // picker do autopilot); 'x-text' e X sem sinal de IA não gastam juiz.
    const found: RadarCandidate[] = xOnly
      ? allFound.filter((c) => isXTrendCandidate(c))
      : allFound;
    if (xOnly && found.length < allFound.length) {
      logger.info(xTrendsSkipLine("candidatos x-text / X sem tema IA"), {
        descartados: allFound.length - found.length,
      });
    }
    logger.info("discover-viral-clips: fontes coletadas", {
      redditFound: reddit.length,
      youtubeFound: youtube.length,
      xWatchlistFound: xWatchlist.length,
      blueskyFound: bluesky.length,
      mastodonFound: mastodon.length,
      hnFound: hn.length,
    });

    // ── 2. DEDUP por source_url (contra os já existentes deste usuário) ──
    // A lista do que o dono já tem (knownUrls) foi lida no passo 0, antes das
    // fontes.

    // M-111b — filtro heurístico barato ANTES do dedup: derruba spam óbvio
    // (título ilegível pro público / farm de hashtag) sem gastar juiz de IA.
    const heuristicPass = found.filter(passesHeuristicQuality);
    const rejectedHeuristic = found.length - heuristicPass.length;
    if (rejectedHeuristic > 0) {
      logger.info("discover-viral-clips: rejeitados por heurística", {
        rejectedHeuristic,
      });
    }

    // M-185 — DIVERSIDADE DENTRO DA VARREDURA: agrupa candidatos por ASSUNTO
    // e mantém só o de MAIOR score de cada grupo. Caso real: a coalizão de IA
    // aberta gerou 5+ posts da watchlist sobre o MESMO evento (Jensen Huang /
    // NVIDIA / IA aberta) — todos com URLs distintas, então o dedup por URL
    // não ajudava. Com o groupByTopic, só o melhor entra; os demais são
    // logados com motivo legível (prefixo [radar] M-185: auditável no painel).
    // IMPORTANTE: roda APÓS a heurística (evita gastar groupBy em spam) e
    // ANTES do dedup por URL (o dedup remove o já visto; o group remove o
    // duplicado dentro da MESMA varredura).
    //
    // Fase 14 (1d) — no regime do dono, "o melhor do grupo" é o de maior
    // PRÉ-NOTA (o que está estourando agora), não o que juntou mais views em
    // dois dias. Fora do regime (X_TRENDS_ONLY=off) segue o maior score.
    const { winners: heuristicGrouped, dismissed: dismissedByTopic } =
      groupByTopic(heuristicPass, xOnly ? compararPorPreScore : undefined);
    if (dismissedByTopic.length > 0) {
      logger.info(
        "[radar] M-185: candidatos descartados por assunto duplicado na varredura",
        {
          dismissed: dismissedByTopic.length,
          details: dismissedByTopic.map((d) => ({
            sourceUrl: d.candidate.sourceUrl,
            reason: d.reason,
            winnerUrl: d.winnerUrl,
          })),
        }
      );
    }

    let fresh = dedupeCandidates(heuristicGrouped, knownUrls);
    // M-213 — quantos caíram no dedup por URL (telemetria radar_runs).
    const dedupedByUrl = heuristicGrouped.length - fresh.length;
    // Fase 14 (1d) — A FILA PELA PRÉ-NOTA, ANTES DO TETO. O teto abaixo corta
    // o FIM da lista, e a lista vinha na ordem das contas lidas: com mais de
    // 20 achados, quem ficava de fora era simplesmente a última conta — podia
    // ser o vídeo que mais estava crescendo. Agora o que sobra para a próxima
    // varredura é o de menor pré-nota. Só no regime do dono (lá todo candidato
    // é vídeo do X e traz os sinais); com X_TRENDS_ONLY=off a ordem é a de
    // antes, com as fontes na sequência da concatenação.
    if (xOnly) fresh = ordenarPorPreScore(fresh);
    // Teto de custo: no máximo N novos por run (o Gemini gera as frases em lote).
    if (fresh.length > MAX_NEW_PER_RUN) {
      fresh = fresh.slice(0, MAX_NEW_PER_RUN);
    }
    logger.info("discover-viral-clips: candidatos novos após dedup", {
      deduped: fresh.length,
    });

    // ── 3. JUIZ de relevância + frase em LOTE (1 chamada Gemini) ──
    // M-111b — o mesmo lote decide relevância E frase. Juiz indisponível
    // (429/sem chave) → fail-open: todos passam SEM frase (as heurísticas já
    // seguraram o spam óbvio; o humano continua sendo o gate final no painel).
    //
    // Fase 14 (1d) — no regime do dono o lote vai ao juiz da DESCOBERTA: cada
    // item com os números da leitura, critério (d) só com prova visual,
    // classe e nota na resposta, temperatura 0,2 (radar-phrase.ts; a flag
    // RADAR_JUDGE_V2 desliga). Com X_TRENDS_ONLY=off o lote mistura fontes e
    // posts de texto — segue no juiz de antes.
    let verdicts: Veredito[] = fresh.map(() => ({ relevant: true, phrase: null }));
    let phrasesGenerated = 0;
    if (fresh.length > 0) {
      try {
        verdicts = await judgeAndPhraseBatch(fresh, { descobertaDoDono: xOnly });
        phrasesGenerated = verdicts.filter((v) => v.phrase).length;
      } catch (err) {
        // M-111c/M-168 — juiz caído: descoberta ABERTA (YouTube e watchlist
        // do X) NÃO entra sem juiz — repetiria o painel cheio de lixo (e
        // conta oficial posta muito não-postável); as fontes voltam no
        // próximo run. Reddit/manual (pré-curados) seguem passando sem frase.
        // Regra única em judgeDownDefaultRelevant (compartilhada com o
        // default por índice do radar-phrase).
        logger.warn(
          "discover-viral-clips: juiz/frases falhou — descoberta aberta segurada neste run",
          { error: err instanceof Error ? err.message : String(err) }
        );
        verdicts = fresh.map((c) => ({
          relevant: judgeDownDefaultRelevant(c),
          phrase: null,
        }));
      }
    }
    // Cada candidato com o veredito dele (o juiz devolve o lote alinhado).
    const julgados = fresh.map((c, i) => ({
      c,
      v: verdicts[i] ?? { relevant: false, phrase: null },
    }));
    const aprovados = julgados.filter(({ v }) => v.relevant);
    // Fase 14 (1d) — reprovado PELO JUIZ: o modelo devolveu veredito do item
    // (`judged`) e disse não. O item que ficou no default por fonte — juiz
    // caído, ou resposta sem aquele item — não foi julgado por ninguém: não
    // entra aqui, não é gravado e volta na varredura seguinte.
    const reprovados = julgados.filter(
      ({ v }) => !v.relevant && v.judged === true
    );
    const rejectedByJudge = fresh.length - aprovados.length;
    if (rejectedByJudge > 0) {
      logger.info("discover-viral-clips: rejeitados pelo juiz de relevância", {
        rejectedByJudge,
      });
    }
    fresh = aprovados.map(({ c }) => c);

    // ── 4. INSERT como 'new' (a fonte é creditada; nada publica) ──
    let inserted = 0;
    for (const { c, v } of aprovados) {
      try {
        const [linha] = await db
          .insert(viralCandidates)
          .values({
            userId,
            sourcePlatform: c.sourcePlatform,
            sourceUrl: c.sourceUrl,
            videoUrl: c.videoUrl,
            audioUrl: c.audioUrl,
            title: c.title,
            author: c.author,
            score: c.score,
            thumbnailUrl: c.thumbnailUrl,
            suggestedPhrase: v.phrase ?? null,
            status: "new",
          })
          // Dedup no banco (UNIQUE user_id+source_url): corrida entre runs ou
          // com o candidato manual vira no-op silencioso, não erro.
          .onConflictDoNothing()
          // Fase 14 (1c) — o id do candidato que ACABOU de entrar, para gravar
          // os sinais dele. No conflito não volta linha: o candidato já
          // existia e os sinais da descoberta dele ficam como estão.
          .returning({ id: viralCandidates.id });
        inserted++;
        // Fase 14 (1c) — os sinais da leitura (data real do post, números,
        // velocidade, pré-nota) e a conta LIDA saem da memória da varredura e
        // vão para viral_candidate_signals. É a conta lida gravada que faz a
        // conta que rende por repost virar "quente" no rodízio. Nunca lança:
        // sem a tabela, ou com RADAR_SIGNALS=off, o candidato entra do mesmo
        // jeito; fonte que não mede sinais (YouTube, Reddit…) não grava nada.
        // Fase 14 (1d) — junto vão a classe e a nota que o juiz deu: é com a
        // nota que o piloto automático ordena a fila (item 1e). Juiz de antes,
        // ou resposta sem os campos, não grava nenhuma das duas.
        if (linha) {
          await saveSignals(linha.id, {
            ...signalsFromCandidate(c),
            judgeClass: v.judgeClass,
            judgeScore: v.judgeScore,
          });
        }
      } catch (err) {
        // Um insert com conflito/erro não derruba o lote (ex.: corrida de dedup).
        logger.warn("discover-viral-clips: insert de candidato falhou", {
          sourceUrl: c.sourceUrl,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 4b. Fase 14 (1d) — O REPROVADO PELO JUIZ FICA GRAVADO, como dispensado ──
    // Antes ele não era gravado: com 6 varreduras por dia o mesmo post voltava
    // ao juiz de 3 em 3 horas (lote pago de novo) e, com a temperatura de
    // antes, podia entrar numa delas por sorte. Gravado como 'dismissed', com
    // o motivo, ele cai no dedup por URL do passo 2 e o veredito vale de uma
    // vez. O MESMO onConflictDoNothing dos aprovados: se a linha já existe
    // (link colado no painel, corrida com outra varredura), nada é regravado.
    //
    // NÃO É MATERIAL — fica fora de tudo que conta oferta: o teto de 'new'
    // vivos e o piloto automático só leem status 'new'; as contas quentes do
    // rodízio pulam o dispensado (loadHotXAuthors); a guarda diária só conta
    // candidato utilizável; e o painel /radar lista 'new' e 'failed'. Vai sem
    // frase de propósito: se o dono colar o mesmo link, o painel revive a
    // linha e o juiz do painel julga de novo, como sempre fez.
    //
    // Só no regime do dono: com X_TRENDS_ONLY=off quem julga é o juiz de
    // antes (temperatura 0,9) e o reprovado segue voltando no dia seguinte,
    // como era. RADAR_PERSIST_REJECTED=off desliga a gravação.
    let rejectedPersisted = 0;
    if (xOnly && envFlag("RADAR_PERSIST_REJECTED", true)) {
      for (const { c, v } of reprovados) {
        try {
          const [linha] = await db
            .insert(viralCandidates)
            .values({
              userId,
              sourcePlatform: c.sourcePlatform,
              sourceUrl: c.sourceUrl,
              videoUrl: c.videoUrl,
              audioUrl: c.audioUrl,
              title: c.title,
              author: c.author,
              score: c.score,
              thumbnailUrl: c.thumbnailUrl,
              status: "dismissed",
              failReason: judgeRejectedFailReason(v.note, v.judgeClass),
            })
            .onConflictDoNothing()
            .returning({ id: viralCandidates.id });
          if (linha) {
            rejectedPersisted++;
            // Os sinais do reprovado também ficam (leitura, classe e nota):
            // é com eles que se confere depois se o juiz está barrando certo.
            await saveSignals(linha.id, {
              ...signalsFromCandidate(c),
              judgeClass: v.judgeClass,
              judgeScore: v.judgeScore,
            });
          }
        } catch (err) {
          // Não gravar o reprovado só o devolve ao juiz na próxima varredura.
          logger.warn("discover-viral-clips: gravação do reprovado pelo juiz falhou", {
            sourceUrl: c.sourceUrl,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      if (rejectedPersisted > 0) {
        logger.info("discover-viral-clips: reprovados pelo juiz gravados como dispensados", {
          rejectedPersisted,
        });
      }
    }

    // ── 5. CAP: mantém no máx. 30 'new' vivos por usuário ──
    // Os mais antigos além do cap viram 'dismissed' com fail_reason 'expirado'.
    let expired = 0;
    try {
      const liveNew = await db
        .select({ id: viralCandidates.id })
        .from(viralCandidates)
        .where(
          and(
            eq(viralCandidates.userId, userId),
            eq(viralCandidates.status, "new")
          )
        )
        .orderBy(desc(viralCandidates.discoveredAt));
      const toExpire = overCapIds(
        liveNew.map((r) => r.id),
        NEW_CANDIDATES_CAP
      );
      for (const id of toExpire) {
        await db
          .update(viralCandidates)
          .set({ status: "dismissed", failReason: EXPIRED_FAIL_REASON })
          .where(eq(viralCandidates.id, id));
        expired++;
      }
    } catch (err) {
      // Cap é limpeza — falha aqui não invalida a descoberta do run.
      logger.warn("discover-viral-clips: aplicação do cap falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── 6. M-182b — a PAUTA DE COMENTÁRIOS pega carona neste cron ──
    // O plano do Trigger tem teto de 10 schedules e já estava cheio (o deploy
    // do M-182 falhou com "10/10 schedules"). Em vez de comprar limite, a
    // pauta é disparada AQUI: mesma janela matinal, mesma conta (o dono do
    // radar), mesma natureza (descobrir o que está em alta). Dispara e
    // ESQUECE (sem triggerAndWait): a pauta é independente — se ela falhar, a
    // descoberta do radar já está persistida e o retorno abaixo segue honesto.
    // Falha do próprio disparo só loga (nunca derruba o run do radar).
    //
    // Fase 14 (1d) — SÓ NA VARREDURA COMPLETA DO DIA E NO "VASCULHAR AGORA".
    // A pauta é diária: com 6 horas de cron ela seria montada 6 vezes (leitura
    // do Instagram, rascunhos por IA e até 10 itens novos a cada vez). O
    // critério é o da própria leitura do X: `leitura.completa` é true na 1ª
    // varredura do dia de Brasília e quando o painel pede; nas de rodízio —
    // horas extras e a varredura de resgate da guarda — é false. Sem a
    // leitura do X (fonte desligada) vale a rodada: toda execução menos a
    // hora extra do cron, que é como era antes. (Repetição da rodada principal
    // depois de erro do banco de dados segue completa: ver o passo 0.)
    const varreduraCompleta = xLeitura
      ? xLeitura.leitura.completa
      : !rodadaExtra;
    let commentAgendaRunId: string | null = null;
    if (gatilho === "manual" || varreduraCompleta) {
      try {
        const handle = await mountCommentAgendaTask.trigger();
        commentAgendaRunId = handle.id;
        logger.info(
          "[comment-agenda] M-182b: pauta de comentários disparada pelo radar",
          { runId: handle.id }
        );
      } catch (err) {
        logger.warn(
          "[comment-agenda] M-182b: disparo da pauta falhou (o radar segue OK)",
          { error: err instanceof Error ? err.message : String(err) }
        );
      }
    } else {
      logger.info(
        "[comment-agenda] pauta de comentários não disparada: esta não é a varredura completa do dia",
        { gatilho, rodada: payload?.rodada ?? null }
      );
    }

    // ── 7. Fase 14 (1f) — REPOSIÇÃO DO DONO NO MESMO DIA ──
    // O material que esta varredura trouxe ficava parado até o planejamento
    // do dia seguinte. Agora, no fim de cada varredura que NÃO é a das 08:30
    // UTC (o planejamento de todas as contas roda às 09:00 logo depois) nem a
    // da guarda (que replaneja ela mesma em seguida), o planejamento roda SÓ
    // para a conta do dono e repõe o que falta hoje: horas extras do cron e
    // "Vasculhar agora". Só no regime X_TRENDS_ONLY do dono (a conta desta
    // varredura É o dono) e com RADAR_REPLAN_ROUNDS ligada.
    //
    // Dispara e ESQUECE (sem triggerAndWait): esta task roda uma por vez, e
    // esperar o planejamento aqui seguraria a fila das varreduras. O
    // planejamento também roda um por vez — duas reposições seguidas não
    // montam a mesma janela. Falha do disparo só loga: a descoberta já está
    // gravada e o retorno abaixo segue honesto.
    let reposicaoRunId: string | null = null;
    if (
      (gatilho === "manual" || rodadaExtra) &&
      xOnly &&
      envFlag("RADAR_REPLAN_ROUNDS", true) &&
      !(await ponteDoDonoDesligada(userId))
    ) {
      try {
        const handle = await tasks.trigger<typeof enqueueForActiveAccountsRunTask>(
          "enqueue-for-active-accounts-run",
          { somenteUserId: userId }
        );
        reposicaoRunId = handle.id;
        logger.info("discover-viral-clips: Fase 14 (1f) — reposição do dono disparada", {
          runId: handle.id,
          gatilho,
          rodada: payload?.rodada ?? null,
        });
      } catch (err) {
        logger.warn(
          "discover-viral-clips: Fase 14 (1f) — disparo da reposição do dono falhou (a varredura segue OK)",
          { error: err instanceof Error ? err.message : String(err) }
        );
      }
    }

    const result = {
      enabled: true,
      redditFound: reddit.length,
      youtubeFound: youtube.length,
      xWatchlistFound: xWatchlist.length,
      deduped: fresh.length,
      inserted,
      phrasesGenerated,
      expired,
      // Fase 14 (1d) — reprovados pelo juiz gravados como dispensados.
      rejectedPersisted,
      commentAgendaRunId,
      // Fase 14 (1f) — o planejamento só do dono, quando esta varredura o pediu.
      reposicaoRunId,
    };
    // M-213 — TELEMETRIA: uma linha por varredura (cron / guarda / manual).
    // Separa "rodou e achou 0" de "não rodou" — em 9 de 22 dias o radar
    // inseriu 0 e o dado não dizia qual dos dois (o único traço era um efeito
    // colateral em comment_drafts). Best-effort: nunca derruba a varredura.
    try {
      await db.insert(radarRuns).values({
        userId,
        trigger: gatilho,
        seed: rotationWindowIndex() + seedOffset,
        seedOffset,
        found: found.length,
        rejectedHeuristic,
        deduped: dedupedByUrl + dismissedByTopic.length,
        rejectedJudge: rejectedByJudge,
        inserted,
        expired,
        durationMs: Date.now() - inicio,
      });
    } catch (err) {
      logger.warn("discover-viral-clips: telemetria radar_runs falhou (segue)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    logger.info("discover-viral-clips: concluído", result);
    return result;
  },
});

/**
 * M-205 — O CRON. Casca fina: só invoca a task de trabalho e espera.
 *
 * `schedules.task` existe para uma coisa só — ser acordada pelo relógio do
 * Trigger. Ela NÃO é disparável pela API (o run fica QUEUED e expira), então
 * pôr o trabalho aqui dentro tornava a varredura impossível de forçar: se um
 * dia ela deixasse de rodar, o único caminho era esperar o dia seguinte. Foi
 * exatamente o que aconteceu entre 09 e 11/08 — 61h sem material, dois dias
 * de conteúdo velho, e nenhuma alavanca para reagir.
 *
 * `triggerAndWait` para o run do cron refletir o resultado real da varredura:
 * se a task de trabalho falhar, o cron falha junto e aparece no painel em vez
 * de sumir em silêncio.
 *
 * Fase 14 (1d) — VARREDURA CONTÍNUA: 6 HORAS NUM SCHEDULE SÓ (o plano tem 10
 * schedules e o projeto usa 9; um cron pode ter várias horas). Em Brasília:
 * 22h30, 5h30, 9h30, 13h30, 16h30 e 19h30.
 *   • 08:30 UTC é a rodada PRINCIPAL: a 1ª varredura do dia de Brasília (lê
 *     todas as contas), antes do planejamento das 09:00 UTC. É a que existia
 *     (eram 07:00 UTC) e roda sempre.
 *   • As outras cinco são HORAS EXTRAS (varredura de rodízio, até 150 s): só
 *     trabalham com RADAR_ROUNDS ligada E no regime X_TRENDS_ONLY do dono.
 *     Desligadas, a casca retorna aqui mesmo — sem disparar a task de
 *     trabalho, sem ler nada e sem gastar tempo. Com X_TRENDS_ONLY=off a
 *     varredura busca também YouTube, Reddit e as fontes abertas: seis por dia
 *     gastariam quase toda a cota diária do YouTube, por isso as horas extras
 *     desligam junto (mesma regra do banco de contas do X).
 * A guarda diária (11:00 UTC) e o "Vasculhar agora" seguem disparando a task
 * de trabalho direto; a fila dela (uma por vez) impede duas varreduras juntas.
 */
export const discoverViralClipsTask = schedules.task({
  id: "discover-viral-clips",
  cron: "30 1,8,12,16,19,22 * * *",
  run: async (payload) => {
    // A rodada sai do horário AGENDADO (não do relógio): atraso na fila não
    // transforma a principal em extra.
    const rodada = radarRoundOf(payload?.timestamp);
    if (
      rodada === "extra" &&
      !(envFlag("RADAR_ROUNDS", true) && xTrendsOnlyFor(radarOwnerId()))
    ) {
      logger.info(
        "discover-viral-clips: hora extra do cron desligada (RADAR_ROUNDS=off ou fora do regime X_TRENDS_ONLY do dono) — nada a fazer"
      );
      return { enabled: false, skipped: true, rodada };
    }
    const r = await discoverViralClipsRunTask.triggerAndWait({
      trigger: "cron",
      rodada,
    });
    logger.info("discover-viral-clips: varredura disparada pelo cron", {
      ok: r.ok,
      runId: r.id,
      rodada,
    });
    if (!r.ok) throw new Error(`varredura falhou: ${JSON.stringify(r.error)}`);
    return r.output;
  },
});

/**
 * Resolve o token do canal YouTube do dono e busca as showcases virais.
 *
 * O YouTube Data API usa o refresh_token OAuth do canal conectado (mesmo modelo
 * do publish do Short). Aqui trocamos o refresh_token por um access token
 * efêmero (mesma troca OAuth do youtube-client — GOOGLE_CLIENT_ID/SECRET) e
 * passamos o Bearer pro fetcher. Sem canal YouTube ativo / sem credenciais →
 * lista vazia (graceful, sem crash). Roda todas as queries default (ou env).
 */
async function fetchYouTubeFromDono(
  userId: string,
  seedOffset = 0
): Promise<RadarCandidate[]> {
  try {
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, "youtube"),
          eq(socialAccounts.isActive, true)
        )
      )
      .limit(1);

    if (!account?.refreshToken) {
      logger.info(
        "discover-viral-clips: sem canal YouTube ativo do dono — pulando fonte YouTube"
      );
      return [];
    }

    const accessToken = await youtubeAccessToken(
      decryptToken(account.refreshToken)
    );
    if (!accessToken) return [];

    // M-146 — ROTAÇÃO DIÁRIA: sem env, cada dia usa uma janela diferente do
    // pool ampliado (o topo estável das 5 queries fixas esgotava no dedup —
    // deduped=0 em TODOS os runs de 10-14/07). Env presente → lista fixa do
    // usuário (sem rotação), comportamento antigo preservado.
    // M-156b — semente por JANELA DE 6H (não por dia): o "Vasculhar agora"
    // em horário diferente varre um trecho NOVO do pool (a semente diária
    // fazia o manual repetir as queries da manhã e voltar vazio).
    // M-213 — seedOffset desloca a janela (a guarda passa 1; ver payload).
    const seed = rotationWindowIndex() + seedOffset;
    // M-153 — 5→8 queries por modo/varredura: 16 searches ≈ 1.6k units da
    // quota de 10k do YouTube Data API. Env VIRAL_QUERIES_PER_DAY ajusta.
    const queriesPerDay = envInt("VIRAL_QUERIES_PER_DAY", 8);
    const queries = process.env.VIRAL_YT_QUERIES
      ? parseCsvEnv(process.env.VIRAL_YT_QUERIES, DEFAULT_YT_QUERIES)
      : rotateQueries(QUERY_POOL_PROVEN, queriesPerDay, seed);
    // M-119b — o surging usa a PRÓPRIA lista (curta): a matriz de teste real
    // provou que as queries ancoradas longas retornam ZERO em 48h/order=date.
    const surgingQueries = process.env.VIRAL_YT_QUERIES_SURGING
      ? parseCsvEnv(
          process.env.VIRAL_YT_QUERIES_SURGING,
          DEFAULT_YT_QUERIES_SURGING
        )
      : rotateQueries(QUERY_POOL_SURGING, queriesPerDay, seed);
    logger.info("discover-viral-clips: queries da janela (M-146/M-156b rotação)", {
      seed,
      queries,
      surgingQueries,
    });
    const proven: RadarCandidate[] = [];
    const surging: RadarCandidate[] = [];
    // M-119b — dois modos: "proven" (campeões da semana, queries ancoradas) tem
    // topo ESTÁVEL que o dedup esgota em 1-2 dias e o radar secava (caso real:
    // varredura achou 7, inseriu 0 — tudo repetido); "surging" (últimas 48h por
    // data, queries curtas, piso de 10k logo abaixo) traz sangue novo todo dia.
    for (const q of queries) {
      proven.push(...(await fetchYouTubeViralShowcases(q, accessToken, "proven")));
    }
    for (const q of surgingQueries) {
      surging.push(...(await fetchYouTubeViralShowcases(q, accessToken, "surging")));
    }
    const out = [...proven, ...surging];
    // M-111b — "viral" precisa de NÚMERO: a search API não traz views, então
    // 1 chamada videos.list enche o score com as views REAIS e o piso corta o
    // que não viralizou de verdade. M-119b — PISO POR MODO: 50k em 7 dias
    // (proven) vs 10k em 48h (surging) — 10k em 2 dias nestas queries de nicho
    // é decolagem real (varredura provou: com piso único de 50k, o surging
    // zerava e o radar continuava seco). O juiz Gemini segue filtrando depois.
    const surgingUrls = new Set(surging.map((c) => c.sourceUrl));
    const ids = out
      .map((c) => youtubeIdFromUrl(c.sourceUrl))
      .filter((x): x is string => Boolean(x));
    const views = await fetchYouTubeViewCounts(ids, accessToken);
    const minViews = envInt("VIRAL_YT_MIN_VIEWS", 50_000);
    const minViewsSurging = envInt("VIRAL_YT_MIN_VIEWS_SURGING", 10_000);
    const floored = out
      .map((c) => {
        const id = youtubeIdFromUrl(c.sourceUrl);
        const v = id ? (views.get(id) ?? 0) : 0;
        return { ...c, score: v };
      })
      // Sem estatística (Map vazio = falha graciosa do fetch) → não corta.
      .filter(
        (c) =>
          views.size === 0 ||
          c.score >= (surgingUrls.has(c.sourceUrl) ? minViewsSurging : minViews)
      );
    logger.info("discover-viral-clips: piso de views do YouTube", {
      antes: out.length,
      depois: floored.length,
      minViews,
      minViewsSurging,
    });
    return floored;
  } catch (err) {
    // Fonte YouTube fora do ar / token inválido: graceful (loga e segue).
    logger.warn(
      "discover-viral-clips: fonte YouTube falhou — seguindo só com Reddit",
      { error: err instanceof Error ? err.message : String(err) }
    );
    return [];
  }
}

/**
 * Troca o refresh_token OAuth do Google por um access token efêmero (mesma troca
 * do youtube-client; replicada aqui pra não acoplar o motor de descoberta ao
 * módulo de PUBLICAÇÃO). GOOGLE_CLIENT_ID/SECRET são os mesmos do login Google.
 * Tokens NUNCA são logados. null em qualquer falha (o chamador segue sem YouTube).
 */
async function youtubeAccessToken(refreshToken: string): Promise<string | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    logger.info(
      "discover-viral-clips: GOOGLE_CLIENT_ID/SECRET ausentes — pulando fonte YouTube"
    );
    return null;
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || !data.access_token) {
    // M-146 — a falha do refresh era SILENCIOSA (return null e a fonte some):
    // o radar zerou 15-16/07 (invalid_grant/invalid_client) e ninguém viu.
    // Loga o motivo SEM vazar token — 'invalid_grant' = reconectar o canal
    // no painel; 'invalid_client' = OAuth client do Google morto/trocado.
    logger.warn(
      "discover-viral-clips: refresh do token YouTube FALHOU — fonte YouTube fora deste run",
      {
        status: res.status,
        error: data.error ?? "sem access_token",
        description: data.error_description ?? "",
      }
    );
    return null;
  }
  return data.access_token;
}

// judgeAndPhraseBatch morava aqui; movido SEM mudança de comportamento para
// src/intelligence/radar-phrase.ts (M-119c — o radar-autopilot reusa o mesmo
// juiz/prompt pra gerar a frase que faltou na varredura).

/**
 * P-0009 (09/12/2026) — todas as contas Instagram ativas do dono no regime
 * playbook estão com a ponte do tweet-reel desligada? Então a reposição só
 * montaria tweet-reel que não sai em rede nenhuma. Falha na leitura → false
 * (a regra de sempre).
 */
async function ponteDoDonoDesligada(userId: string): Promise<boolean> {
  try {
    const contas = await db
      .select({ userId: socialAccounts.userId, parametrosMarca: socialAccounts.parametrosMarca })
      .from(socialAccounts)
      .where(and(eq(socialAccounts.userId, userId), eq(socialAccounts.platform, "instagram"), eq(socialAccounts.isActive, true)));
    const params = contas.map((c) => playbookRegimeFor(c.userId, c.parametrosMarca)).filter((p) => p !== null);
    const off = params.length > 0 && params.every((p) => ponteDesligada(p));
    if (off) logger.info(`discover-viral-clips: reposição do dono não disparada — ${MOTIVO_PONTE_DESLIGADA}`);
    return off;
  } catch (err) {
    logger.warn(`discover-viral-clips: ponte não lida, segue a regra de sempre: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
