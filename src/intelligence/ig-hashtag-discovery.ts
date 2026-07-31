// src/intelligence/ig-hashtag-discovery.ts
//
// M-183 — FONTE IG VIA HASHTAG: descobre posts PÚBLICOS do nicho SEM precisar
// de uma lista de perfis-alvo pré-configurada.
//
// TÉCNICA: IG Hashtag Search API (Graph API v22) — 2 chamadas por hashtag:
//   1. GET /ig_hashtag_search?user_id={id}&q={hashtag} → hashtag_id
//   2. GET /{hashtag-id}/top_media?user_id={id}&fields=... → posts
//
// COTA (atenção!): 30 hashtags ÚNICAS por 7 dias por conta IG (octa-limit do
// Meta). REUSAR a MESMA hashtag dentro da janela NÃO consome cota — por isso
// as hashtags são FIXAS (determinísticas): após a primeira semana, todas as
// execuções diárias custam cota ZERO. Env COMMENT_AGENDA_IG_HASHTAGS (CSV)
// permite sobrepor a lista (use com cuidado: cada hashtag NOVA gasta 1 unidade
// da cota de 30).
//
// NÃO retorna o autor do post (a API só entrega o permalink) — isso é aceitável:
// o permalink basta para o fundador abrir o post e comentar manualmente.
//
// DOUTRINA (mantida do M-182): o motor sugere, o humano comenta — automação de
// comentário em post de terceiro É PROIBIDA pela Meta e é gatilho de shadowban.

import { META_GRAPH_BASE } from "../publish/meta-api-version.js";
import { envInt } from "../config/env.js";
import type { IgCommentTarget } from "./ig-comment-targets.js";

// ── Hashtags fixas do nicho de IA em PT-BR ─────────────────────────────────
//
// FIXAS de propósito: a cota da Meta é de 30 hashtags ÚNICAS por 7 dias, mas
// REPETIR a mesma dentro da janela NÃO consome cota nova — logo, um conjunto
// estável roda todo dia de graça, e cada troca custa uma vaga da semana.
//
// CRITÉRIO (revisão do orquestrador sobre a 1ª lista do agente): a pauta serve
// pra o fundador COMENTAR onde está o público DELE. Hashtag genérica traz post
// fora do nicho, que o gerador vai descartar (SKIP) depois de gastar chamada de
// IA — custo sem retorno. Por isso foram CORTADAS: "ia" (2 letras: em PT-BR é
// também verbo — "ele ia" — e globalmente carrega conteúdo aleatório),
// "tecnologia", "inovacao" e "produtividade" (amplas demais: trazem gadget,
// coach e rotina, não IA).
//
// AS 3 CAMADAS QUE FICARAM:
//   1. NÚCLEO — quem fala de IA de fato (inteligenciaartificial, iagenerativa,
//      chatgpt, ferramentasdeia, agentesdeia, promptengineering, midjourney);
//   2. APLICAÇÃO — quem USA IA pra trabalhar (iaparanegocios, automacao);
//   3. PÚBLICO ADJACENTE ESTRATÉGICO — marketingdigital e
//      empreendedorismodigital ficaram DE PROPÓSITO: é gente que quer usar IA e
//      ainda não sabe como, exatamente o cliente do Postador. Chegar nesse
//      público é o objetivo comercial, não ruído.
//
// Grafias verificadas (sem acento e sem espaço, como o Instagram indexa).
// Evitadas por ambiguidade: "gemini" (signo do zodíaco domina a hashtag) e
// "sora" (nome próprio comum).
const DEFAULT_NICHE_HASHTAGS_AI_PTBR: readonly string[] = [
  "inteligenciaartificial",
  "iagenerativa",
  "chatgpt",
  "promptengineering",
  "ferramentasdeia",
  "agentesdeia",
  "midjourney",
  "iaparanegocios",
  "automacao",
  "chatgptbrasil",
  "marketingdigital",
  "empreendedorismodigital",
];

/**
 * Retorna o conjunto de hashtags para o nicho dado. Determinístico:
 * a mesma entrada sempre produz a mesma saída (importante para a cota).
 *
 * Hoje suporta apenas o nicho de IA em PT-BR; extensível futuramente.
 * Env COMMENT_AGENDA_IG_HASHTAGS (CSV) sobrepõe QUALQUER nicho — use quando
 * quiser ajustar sem redeploy, mas cuidado com a cota de hashtags novas.
 *
 * PURA e testável (sem rede, sem estado).
 */
export function deriveNicheHashtags(nicho: string): readonly string[] {
  const envOverride = (process.env.COMMENT_AGENDA_IG_HASHTAGS ?? "").trim();
  if (envOverride) {
    return envOverride
      .split(",")
      .map((h) => h.trim().toLowerCase().replace(/^#/, ""))
      .filter(Boolean);
  }

  // Normaliza para matching tolerante (remove acento, lowercase).
  const normalized = nicho
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");

  // Nicho de IA é o caso principal; qualquer menção a "ia", "intelig" ou "ai"
  // (PT-BR) cai aqui. Outros nichos recebem o mesmo default por ora — a env
  // COMMENT_AGENDA_IG_HASHTAGS permite customizar sem mudar código.
  if (/\b(ia|ai|intelig|artific|gpt|gemini)\b/.test(normalized)) {
    return DEFAULT_NICHE_HASHTAGS_AI_PTBR;
  }

  // Fallback: retorna o default do nicho de IA (produto atual é 100% IA).
  return DEFAULT_NICHE_HASHTAGS_AI_PTBR;
}

/** Cache em memória do hashtag-id por nome (válido durante a run). */
const hashtagIdCache = new Map<string, string>();

/**
 * Resolve o ID de uma hashtag via /ig_hashtag_search. Cache em memória evita
 * chamadas duplicadas dentro do mesmo run. NUNCA lança — retorna null em erro.
 */
async function resolveHashtagId(
  igUserId: string,
  accessToken: string,
  hashtag: string
): Promise<string | null> {
  const cached = hashtagIdCache.get(hashtag);
  if (cached) return cached;

  const url =
    `${META_GRAPH_BASE}/ig_hashtag_search` +
    `?user_id=${encodeURIComponent(igUserId)}` +
    `&q=${encodeURIComponent(hashtag)}` +
    `&access_token=${encodeURIComponent(accessToken)}`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const data = (await res.json()) as {
      data?: { id?: string }[];
      error?: { code?: number; message?: string };
    };

    if (data.error) {
      // Código 200 = limitação de permissão; 4 = limite de taxa da app.
      // Cota esgotada (30 hashtags únicas/7 dias) retorna código de erro da API.
      if (
        data.error.code === 4 ||
        (data.error.message ?? "").toLowerCase().includes("quota")
      ) {
        console.warn(
          `[ig-hashtag-discovery] M-183: COTA de hashtags IG provavelmente esgotada (${data.error.code}: ${data.error.message ?? ""}) — pulando #${hashtag}`
        );
      } else {
        console.warn(
          `[ig-hashtag-discovery] M-183: erro ao resolver #${hashtag} (${data.error.code}: ${data.error.message ?? ""}) — pulando`
        );
      }
      return null;
    }

    const id = data.data?.[0]?.id;
    if (!id) {
      console.info(
        `[ig-hashtag-discovery] M-183: #${hashtag} não encontrada ou sem id — pulando`
      );
      return null;
    }

    hashtagIdCache.set(hashtag, id);
    return id;
  } catch (err) {
    console.warn(
      `[ig-hashtag-discovery] M-183: falha na resolução de #${hashtag} (${
        err instanceof Error ? err.message : String(err)
      }) — pulando`
    );
    return null;
  }
}

/** Shape bruto de um item de top_media da Hashtag Search API. */
interface HashtagMediaItem {
  id?: string;
  caption?: string;
  like_count?: number;
  comments_count?: number;
  permalink?: string;
  timestamp?: string;
  media_type?: string;
  media_url?: string;
}

/** Opções para fetchIgHashtagPosts. */
export interface FetchIgHashtagPostsOptions {
  igUserId: string;
  accessToken: string;
  /** Lista de hashtags (sem #). Defaults para deriveNicheHashtags(nicho). */
  hashtags: readonly string[];
  /** Piso de curtidas (default 12 — M-191). O 50 do M-184 continuava ALTO DEMAIS, e
   * agora isso foi MEDIDO em chamada real à API (30/07/2026): #agentesdeia devolveu
   * 15 posts com MEDIANA DE 4 CURTIDAS (máximo 8723 — distribuição muito assimétrica).
   * Com piso 50, exatamente 1 post de 15 passava; com isso a pauta não se sustenta.
   * top_media JÁ vem curado pela API, então o piso serve só pra cortar ruído puro. */
  minLikes?: number;
  /** Janela de frescor em horas (default 72 — M-184: ampliada de 48h pra 72h;
   * post de 3 dias ainda rende comentário relevante, 48h estava cortando cedo demais). */
  windowHours?: number;
  /** Máx. resultados por hashtag (default 6 — M-191). Era 15, e ISSO QUEBRAVA A FONTE:
   * a Meta responde erro código 1 ("Please reduce the amount of data you're asking
   * for") em hashtag grande quando limit×fields passa do orçamento interno dela.
   * Medido em 30/07/2026: com limit=15, #inteligenciaartificial, #iagenerativa e
   * #chatgptbrasil TODAS falharam; só #agentesdeia (pequena) respondeu. O erro caía
   * num console.warn e a hashtag era pulada em silêncio — daí a pauta nascer vazia
   * sem ninguém perceber. 6 × 12 hashtags ainda dá 72 candidatos brutos. */
  maxPerHashtag?: number;
  /** Âncora de tempo em ms (injetável para testes). */
  nowMs?: number;
}

/**
 * Mapeia os itens brutos do top_media de uma hashtag para IgCommentTarget.
 * Como a API NÃO retorna o autor, usamos "#hashtag" como autor substituto
 * (indica a origem, não um perfil). PURA e testável.
 */
export function mapHashtagMedia(
  items: HashtagMediaItem[],
  hashtag: string,
  opts: { nowMs: number; minLikes: number; windowHours: number }
): IgCommentTarget[] {
  const windowMs = opts.windowHours * 3_600_000;
  const out: IgCommentTarget[] = [];

  for (const item of items) {
    if (!item.id || !item.permalink || !item.timestamp) continue;

    const publishedMs = new Date(item.timestamp).getTime();
    if (!Number.isFinite(publishedMs)) continue;
    if (opts.nowMs - publishedMs > windowMs) continue;

    const likes = typeof item.like_count === "number" ? item.like_count : 0;
    if (likes < opts.minLikes) continue;

    const comments =
      typeof item.comments_count === "number" ? item.comments_count : 0;

    // M-191 — TERCEIRA ocorrência da doença do M-189 (cap que servia pra ranquear
    // vira bug quando o campo vira matéria-prima). Este title é o CONTEÚDO DO POST
    // que o gerador de rascunho lê pra escrever o comentário: com 400 chars, um
    // post denso chegava pela quinta parte e a IA comentava sobre o que não viu.
    // 2000 acomoda o post real (o teto do Instagram é 2200).
    const title = item.caption ? item.caption.slice(0, 2000) : null;

    // Para imagens, a API pode devolver media_url diretamente.
    const thumbnailUrl = item.media_url ?? null;

    out.push({
      sourcePlatform: "instagram",
      sourceUrl: item.permalink,
      // Sem autor disponível na Hashtag API — usamos a hashtag como rótulo.
      author: `#${hashtag}`,
      title,
      likes,
      comments,
      thumbnailUrl,
      publishedAt: item.timestamp,
    });
  }

  return out.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));
}

/**
 * Busca posts recentes de alta performance via IG Hashtag Search API.
 * É a espinha dorsal da pauta M-183: não depende de nenhum perfil-alvo.
 *
 * - Falha POR HASHTAG é isolada (loga e segue).
 * - Erro de cota é identificado com log claro e a hashtag é pulada.
 * - NUNCA lança — retorna [] em qualquer falha global.
 */
export async function fetchIgHashtagPosts(
  opts: FetchIgHashtagPostsOptions
): Promise<IgCommentTarget[]> {
  const {
    igUserId,
    accessToken,
    hashtags,
    // M-191: os dois defaults do M-184 foram calibrados contra a API REAL (ver os
    // comentários das opções). Piso 50→12 (mediana medida = 4 curtidas) e limit
    // 15→6 (limit alto = erro 1 da Meta e hashtag pulada em silêncio).
    minLikes = envInt("COMMENT_AGENDA_IG_MIN_LIKES", 12),
    windowHours = envInt("COMMENT_AGENDA_IG_WINDOW_HOURS", 72),
    maxPerHashtag = envInt("COMMENT_AGENDA_IG_MAX_PER_HASHTAG", 6),
    nowMs = Date.now(),
  } = opts;

  if (!hashtags.length) {
    console.warn(
      "[ig-hashtag-discovery] M-183: lista de hashtags vazia — fonte hashtag não roda"
    );
    return [];
  }

  const mediaFields = [
    "id",
    "caption",
    "like_count",
    "comments_count",
    "permalink",
    "timestamp",
    "media_type",
    "media_url",
  ].join(",");

  const all: IgCommentTarget[] = [];

  for (const hashtag of hashtags) {
    const cleanTag = hashtag.trim().toLowerCase().replace(/^#/, "");
    if (!cleanTag) continue;

    try {
      const hashtagId = await resolveHashtagId(igUserId, accessToken, cleanTag);
      if (!hashtagId) continue;

      // M-191 — RETRY COM LIMIT MENOR NO ERRO 1. A Meta responde código 1 ("Please
      // reduce the amount of data you're asking for") em hashtag GRANDE quando
      // limit×fields passa do orçamento interno dela — e o tamanho que ela aceita
      // varia por hashtag e por momento, então não existe limit fixo seguro.
      // Medido em 30/07/2026: com limit=15, 3 das 4 hashtags testadas falharam.
      // Antes deste retry o erro virava "pular a hashtag", e a pauta nascia vazia.
      const buscarTopMedia = async (limite: number) => {
        const url =
          `${META_GRAPH_BASE}/${hashtagId}/top_media` +
          `?user_id=${encodeURIComponent(igUserId)}` +
          `&fields=${encodeURIComponent(mediaFields)}` +
          `&limit=${limite}` +
          `&access_token=${encodeURIComponent(accessToken)}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        return (await r.json()) as {
          data?: HashtagMediaItem[];
          error?: { code?: number; message?: string };
        };
      };

      let data = await buscarTopMedia(maxPerHashtag);
      if (data.error?.code === 1 && maxPerHashtag > 3) {
        console.warn(
          `[ig-hashtag-discovery] M-191: #${cleanTag} estourou o orçamento da Meta com limit=${maxPerHashtag} — repetindo com limit=3`
        );
        data = await buscarTopMedia(3);
      }

      if (data.error) {
        console.warn(
          `[ig-hashtag-discovery] M-183: #${cleanTag} top_media erro (${data.error.code}: ${data.error.message ?? ""}) — pulando`
        );
        continue;
      }

      const items = data.data ?? [];
      const mapped = mapHashtagMedia(items, cleanTag, {
        nowMs,
        minLikes,
        windowHours,
      });

      console.info(
        `[ig-hashtag-discovery] M-183: #${cleanTag} → ${mapped.length} posts acima do piso de ${minLikes} curtidas`
      );
      all.push(...mapped);
    } catch (err) {
      console.warn(
        `[ig-hashtag-discovery] M-183: #${cleanTag} falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }

  // Dedup por permalink (top_media pode retornar o mesmo post em hashtags sobrepostas).
  const seen = new Set<string>();
  const deduped = all.filter((item) => {
    if (seen.has(item.sourceUrl)) return false;
    seen.add(item.sourceUrl);
    return true;
  });

  // Ordena globalmente por engajamento.
  return deduped.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));
}
