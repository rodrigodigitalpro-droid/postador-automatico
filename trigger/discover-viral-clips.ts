// trigger/discover-viral-clips.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { and, eq, desc } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts, viralCandidates } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { envInt } from "../src/config/env.js";
import { withModelFallback } from "../src/generation/gemini-client.js";
import { GoogleGenerativeAI } from "@google/generative-ai";
import {
  passesHeuristicQuality,
  fetchYouTubeViewCounts,
  youtubeIdFromUrl,
  fetchRedditViralVideos,
  fetchYouTubeViralShowcases,
  dedupeCandidates,
  overCapIds,
  parseCsvEnv,
  DEFAULT_SUBREDDITS,
  DEFAULT_YT_QUERIES,
  NEW_CANDIDATES_CAP,
  EXPIRED_FAIL_REASON,
  type RadarCandidate,
} from "../src/intelligence/viral-radar.js";

/** Score mínimo do Reddit (upvotes) pra um post entrar no radar. Env sobrepõe. */
const REDDIT_MIN_SCORE = Number(process.env.VIRAL_REDDIT_MIN_SCORE ?? "150");

/** Quantos candidatos NOVOS inserir por run (teto de custo do Gemini/lote). */
const MAX_NEW_PER_RUN = 20;

/**
 * discover-viral-clips — O RADAR (M-111): descoberta automática DIÁRIA de vídeos
 * virais de IA prontos pra recontextualizar num tweet-reel.
 *
 * Agendada (1x/dia). Também disparável manualmente.
 *
 * FONTES (ambas DE GRAÇA): Reddit top do dia (JSON público) + YouTube Data API
 * (Bearer do token EXISTENTE do canal do dono). Falha de fonte é GRACIOSA (loga
 * e segue — nunca crash).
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
 * Returns: { enabled, redditFound, youtubeFound, deduped, inserted,
 *            phrasesGenerated, expired }
 */
export const discoverViralClipsTask = schedules.task({
  id: "discover-viral-clips",
  // 1x/dia às 07:00 UTC (antes do pico de geração das 09:00 — dá tempo do humano
  // triar candidatos antes de montar reels no dia).
  cron: "0 7 * * *",
  run: async () => {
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
        deduped: 0,
        inserted: 0,
        phrasesGenerated: 0,
        expired: 0,
      };
    }

    // ── 1. FETCH das fontes (falha isolada por fonte, já tratada dentro) ──
    const subreddits = parseCsvEnv(
      process.env.VIRAL_SUBREDDITS,
      DEFAULT_SUBREDDITS
    );
    const reddit = await fetchRedditViralVideos(subreddits, REDDIT_MIN_SCORE);

    const youtube = await fetchYouTubeFromDono(userId);

    const found: RadarCandidate[] = [...reddit, ...youtube];
    logger.info("discover-viral-clips: fontes coletadas", {
      redditFound: reddit.length,
      youtubeFound: youtube.length,
    });

    // ── 2. DEDUP por source_url (contra os já existentes deste usuário) ──
    // Puxa os source_url que já temos pra este dono (qualquer status — não
    // re-descobrir algo já triado/usado/descartado).
    const existingRows = await db
      .select({ sourceUrl: viralCandidates.sourceUrl })
      .from(viralCandidates)
      .where(eq(viralCandidates.userId, userId));
    const knownUrls = new Set(existingRows.map((r) => r.sourceUrl));

    // M-111b — filtro heurístico barato ANTES do dedup: derruba spam óbvio
    // (título ilegível pro público / farm de hashtag) sem gastar juiz de IA.
    const heuristicPass = found.filter(passesHeuristicQuality);
    const rejectedHeuristic = found.length - heuristicPass.length;
    if (rejectedHeuristic > 0) {
      logger.info("discover-viral-clips: rejeitados por heurística", {
        rejectedHeuristic,
      });
    }

    let fresh = dedupeCandidates(heuristicPass, knownUrls);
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
    let verdicts: Array<{ relevant: boolean; phrase: string | null }> =
      fresh.map(() => ({ relevant: true, phrase: null }));
    let phrasesGenerated = 0;
    if (fresh.length > 0) {
      try {
        verdicts = await judgeAndPhraseBatch(fresh);
        phrasesGenerated = verdicts.filter((v) => v.phrase).length;
      } catch (err) {
        // M-111c — juiz caído: YouTube (busca aberta) NÃO entra sem juiz —
        // repetiria o painel cheio de lixo; a fonte volta no próximo run.
        // Reddit/manual (pré-curados) seguem passando sem frase.
        logger.warn(
          "discover-viral-clips: juiz/frases falhou — YouTube segurado neste run",
          { error: err instanceof Error ? err.message : String(err) }
        );
        verdicts = fresh.map((c) => ({
          relevant: c.sourcePlatform !== "youtube",
          phrase: null,
        }));
      }
    }
    const judged = fresh.filter((_, i) => verdicts[i].relevant);
    const rejectedByJudge = fresh.length - judged.length;
    const phrases = fresh
      .map((_, i) => verdicts[i])
      .filter((v) => v.relevant)
      .map((v) => v.phrase);
    if (rejectedByJudge > 0) {
      logger.info("discover-viral-clips: rejeitados pelo juiz de relevância", {
        rejectedByJudge,
      });
    }
    fresh = judged;

    // ── 4. INSERT como 'new' (a fonte é creditada; nada publica) ──
    let inserted = 0;
    for (let i = 0; i < fresh.length; i++) {
      const c = fresh[i];
      try {
        await db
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
            suggestedPhrase: phrases[i] ?? null,
            status: "new",
          })
          // Dedup no banco (UNIQUE user_id+source_url): corrida entre runs ou
          // com o candidato manual vira no-op silencioso, não erro.
          .onConflictDoNothing();
        inserted++;
      } catch (err) {
        // Um insert com conflito/erro não derruba o lote (ex.: corrida de dedup).
        logger.warn("discover-viral-clips: insert de candidato falhou", {
          sourceUrl: c.sourceUrl,
          error: err instanceof Error ? err.message : String(err),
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

    const result = {
      enabled: true,
      redditFound: reddit.length,
      youtubeFound: youtube.length,
      deduped: fresh.length,
      inserted,
      phrasesGenerated,
      expired,
    };
    logger.info("discover-viral-clips: concluído", result);
    return result;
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
async function fetchYouTubeFromDono(userId: string): Promise<RadarCandidate[]> {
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

    const queries = parseCsvEnv(
      process.env.VIRAL_YT_QUERIES,
      DEFAULT_YT_QUERIES
    );
    const out: RadarCandidate[] = [];
    for (const q of queries) {
      out.push(...(await fetchYouTubeViralShowcases(q, accessToken)));
    }
    // M-111b — "viral" precisa de NÚMERO: a search API não traz views, então
    // 1 chamada videos.list enche o score com as views REAIS e o piso corta o
    // que não viralizou de verdade (VIRAL_YT_MIN_VIEWS; default 50k em 7 dias).
    const ids = out
      .map((c) => youtubeIdFromUrl(c.sourceUrl))
      .filter((x): x is string => Boolean(x));
    const views = await fetchYouTubeViewCounts(ids, accessToken);
    const minViews = envInt("VIRAL_YT_MIN_VIEWS", 50_000);
    const floored = out
      .map((c) => {
        const id = youtubeIdFromUrl(c.sourceUrl);
        const v = id ? (views.get(id) ?? 0) : 0;
        return { ...c, score: v };
      })
      // Sem estatística (Map vazio = falha graciosa do fetch) → não corta.
      .filter((c) => views.size === 0 || c.score >= minViews);
    logger.info("discover-viral-clips: piso de views do YouTube", {
      antes: out.length,
      depois: floored.length,
      minViews,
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
  const data = (await res.json()) as { access_token?: string };
  return res.ok && data.access_token ? data.access_token : null;
}

/**
 * Gera as frases de recontextualização PT-BR em UM ÚNICO lote (1 chamada). Usa
 * withModelFallback (free tier resiliente — flash → flash-lite sob 429). Retorna
 * um array ALINHADO por índice com `candidates` (null onde o modelo não devolveu
 * frase). LANÇA em falha dura (sem chave / 429 persistente / JSON inválido) — o
 * chamador trata (candidatos entram sem frase). NÃO inventa fato além do título.
 */
async function judgeAndPhraseBatch(
  candidates: RadarCandidate[]
): Promise<Array<{ relevant: boolean; phrase: string | null }>> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY ausente — sem geração de frases");
  }
  const genAI = new GoogleGenerativeAI(apiKey);

  // Lista numerada com título + contexto mínimo (plataforma + autor). NUNCA
  // passamos "fatos" além do título — a frase não pode alegar nada sobre o vídeo.
  const list = candidates
    .map((c, i) => {
      const ctx = [c.title ?? "(sem título)", c.author ? `— ${c.author}` : ""]
        .filter(Boolean)
        .join(" ");
      return `${i + 1}. [${c.sourcePlatform}] ${ctx}`;
    })
    .join("\n");

  // M-111b/c — o lote JULGA a relevância ANTES de frasear. Endurecido após a
  // 2ª varredura (fazendas de conteúdo "história emocional de IA" passaram):
  // critérios com exemplos explícitos e NA DÚVIDA → IRRELEVANTE.
  const systemInstruction =
    "Você é o curador EXIGENTE de uma página brasileira sobre FERRAMENTAS DE " +
    "INTELIGÊNCIA ARTIFICIAL (estilo @diegoalmeida.ia). Para CADA vídeo, decida " +
    "se você POSTARIA. RELEVANTE (postaria) = APENAS: (a) showcase " +
    "cinematográfico de ferramenta de IA NOMEADA (Sora, Higgsfield, Kling, Veo, " +
    "Runway...); (b) recriação/meme de IA envolvendo marca, filme, jogo ou " +
    "celebridade CONHECIDA GLOBALMENTE, compreensível só pela imagem; (c) clipe " +
    "tech-viral sobre IA (ex.: 'vídeo revelado como IA'); (d) footage/screen-" +
    "recording ligado a NOTÍCIA QUENTE de IA — vazamento, demo de laboratório, " +
    "momento de keynote, polêmica de empresa de IA (OpenAI, Anthropic, Google...). " +
    "IRRELEVANTE (nunca " +
    "postaria) = fazenda de conteúdo: 'história emocional/inspiracional feita " +
    "com IA', animação infantil/familiar, personagens religiosos ou mitológicos, " +
    "conteúdo de apelo REGIONAL de outra cultura (não global/brasileiro), vlog, " +
    "spam, qualquer coisa fora do universo de ferramentas de IA. " +
    "NA DÚVIDA: relevant=false (o padrão é REJEITAR). " +
    "Se relevante, escreva UMA frase em português do Brasil, de 15 a 25 " +
    "palavras, que RECONTEXTUALIZA o vídeo pro nicho: OU a tradução/leitura da " +
    "piada, OU um reframe motivacional sobre IA. " +
    "REGRA DURA: NUNCA invente um fato além do que o título diz. " +
    "Responda APENAS JSON válido, sem markdown, EXATAMENTE: " +
    '{"items":[{"i":<número>,"relevant":<true|false>,"phrase":"<frase pt-BR ou vazio>"}]}';

  const prompt = `Vídeos:\n${list}`;

  const result = await withModelFallback((modelName) =>
    genAI
      .getGenerativeModel({
        model: modelName,
        systemInstruction,
        generationConfig: {
          responseMimeType: "application/json",
          temperature: 0.9,
        },
      })
      .generateContent(prompt)
  );

  const raw = result.response
    .text()
    .trim()
    .replace(/^```(?:json)?\n?/, "")
    .replace(/\n?```$/, "");
  const parsed = JSON.parse(raw) as {
    items?: Array<{ i?: number; relevant?: boolean; phrase?: string }>;
  };

  // M-111c — default POR FONTE quando o modelo não devolveu veredito do item:
  // YouTube vem de busca aberta (suja) → sem veredito = REJEITA (fail-closed);
  // Reddit/manual são pré-curados (upvotes do nicho / escolha do fundador) →
  // sem veredito = passa sem frase (fail-open). Evidência da 2ª varredura:
  // a benevolência deixava fazenda de conteúdo chegar ao painel.
  const byIndex: Array<{ relevant: boolean; phrase: string | null }> =
    candidates.map((c) => ({
      relevant: c.sourcePlatform !== "youtube",
      phrase: null,
    }));
  for (const p of parsed.items ?? []) {
    const idx = Number(p.i) - 1; // itens são 1-based no prompt
    if (!Number.isInteger(idx) || idx < 0 || idx >= candidates.length) continue;
    const phrase = typeof p.phrase === "string" ? p.phrase.trim() : "";
    byIndex[idx] = {
      relevant: p.relevant === true,
      phrase: phrase || null,
    };
  }
  return byIndex;
}
