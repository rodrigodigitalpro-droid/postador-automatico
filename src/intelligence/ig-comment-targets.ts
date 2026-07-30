// src/intelligence/ig-comment-targets.ts
//
// M-182 — FONTE IG DA PAUTA DE COMENTÁRIOS: business_discovery sem OAuth da
// conta-alvo.
//
// DOUTRINA (mandato do fundador): o motor sugere, o humano comenta — automação
// de comentário em post de terceiro É PROIBIDA pela Meta e é gatilho de
// shadowban. Esta feature existe justamente para dar a alavanca SEM o risco:
// o motor busca posts em alta de perfis-alvo, ordena por engajamento e entrega
// a lista curada + rascunho; o fundador comenta MANUALMENTE. Nada publica
// sozinho, nunca.
//
// TÉCNICA: a Graph API business_discovery permite ler posts de outras contas
// Business/Creator SEM que elas autorizem nada, usando os escopos que o
// Postador já possui (instagram_basic, instagram_manage_insights,
// pages_read_engagement — confirmados em web/app/api/auth/instagram/start/
// route.ts:17-46). Cada conta-alvo é 1 chamada; falha por conta é isolada;
// conta que não é business/creator ou tem age-gate simplesmente não retorna
// mídia — tratamos como "pulei essa" (sem ruído de erro).
//
// CONFIGURAÇÃO:
//   COMMENT_AGENDA_IG_PROFILES — CSV de @ (ex: "@rowancheung,@TheRundownAI").
//     Ausente/vazio → fonte IG não roda (log claro).
//   COMMENT_AGENDA_IG_MAX_PER_PROFILE — máx. posts por conta (default 6).
//   COMMENT_AGENDA_IG_MIN_LIKES — piso de curtidas (default 200).
//   COMMENT_AGENDA_IG_WINDOW_HOURS — janela de frescor em horas (default 48).

import { META_GRAPH_BASE } from "../publish/meta-api-version.js";
import { envInt } from "../config/env.js";

/** Shape de um post de terceiro captado via business_discovery. */
export interface IgCommentTarget {
  sourcePlatform: "instagram";
  sourceUrl: string;
  author: string; // "@username" do perfil-alvo
  /** Caption truncada a ~400 chars (suficiente pro rascunho sem ser pesada). */
  title: string | null;
  likes: number;
  comments: number;
  thumbnailUrl: string | null;
  publishedAt: string; // ISO-8601 timestamp
}

/** Shape mínimo de um item de mídia na resposta do business_discovery. */
interface BizDiscoveryMedia {
  id?: string;
  caption?: string;
  like_count?: number;
  comments_count?: number;
  permalink?: string;
  timestamp?: string;
  media_type?: string;
  thumbnail_url?: string;
}

/** Shape da resposta completa do business_discovery para uma conta. */
interface BizDiscoveryResponse {
  business_discovery?: {
    followers_count?: number;
    media?: {
      data?: BizDiscoveryMedia[];
    };
  };
  error?: { code?: number; message?: string; type?: string };
}

/** Opções injetáveis por parâmetro (facilita testes sem rede). */
export interface FetchIgCommentTargetsOptions {
  igUserId: string;
  accessToken: string;
  /** Lista de handles (com ou sem @). */
  usernames: string[];
  /** Máx. posts por perfil buscados na API (default 6). */
  maxPerProfile?: number;
  /** Piso de curtidas (default 200). */
  minLikes?: number;
  /** Janela de frescor em horas (default 48). */
  windowHours?: number;
  /** Âncora de tempo em ms (default Date.now()). Injetável para testes puros. */
  nowMs?: number;
}

/**
 * Mapeia os dados brutos do business_discovery de UMA conta em IgCommentTargets.
 * PURA e testável (sem rede). Filtra: janela de frescor + piso de curtidas.
 * Ordena pelo engajamento total (likes + comments), do maior para o menor.
 */
export function mapBizDiscoveryMedia(
  media: BizDiscoveryMedia[],
  username: string,
  opts: { nowMs: number; minLikes: number; windowHours: number }
): IgCommentTarget[] {
  const windowMs = opts.windowHours * 3_600_000;
  const out: IgCommentTarget[] = [];

  for (const item of media) {
    if (!item.id || !item.permalink || !item.timestamp) continue;

    // Filtra pela janela de frescor — post velho não rende comentário.
    const publishedMs = new Date(item.timestamp).getTime();
    if (!Number.isFinite(publishedMs)) continue;
    if (opts.nowMs - publishedMs > windowMs) continue;

    const likes = typeof item.like_count === "number" ? item.like_count : 0;
    if (likes < opts.minLikes) continue;

    const comments =
      typeof item.comments_count === "number" ? item.comments_count : 0;

    // Caption truncada a 2000 chars (cap do IG é 2200) — 400 era insuficiente
    // para posts densos (listas, tutoriais), gerando rascunhos sobre fragmento.
    const title = item.caption ? item.caption.slice(0, 2000) : null;

    // Thumbnail: vídeos devolvem thumbnail_url; imagens não precisam.
    const thumbnailUrl = item.thumbnail_url ?? null;

    out.push({
      sourcePlatform: "instagram",
      sourceUrl: item.permalink,
      author: username.startsWith("@") ? username : `@${username}`,
      title,
      likes,
      comments,
      thumbnailUrl,
      publishedAt: item.timestamp,
    });
  }

  // Ordena por engajamento total (likes + comments), maior primeiro.
  return out.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));
}

/**
 * Busca os posts recentes de perfis-alvo via Instagram business_discovery.
 * Falha POR CONTA é isolada (loga e segue). Conta não-business/creator ou
 * age-gated simplesmente não retorna mídia — tratado como "pulo essa".
 * NUNCA lança — retorna [] em qualquer falha.
 *
 * Rate limit: 1 chamada por conta (business_discovery aninha media.limit(N)).
 */
export async function fetchIgCommentTargets(
  opts: FetchIgCommentTargetsOptions
): Promise<IgCommentTarget[]> {
  const {
    igUserId,
    accessToken,
    usernames,
    maxPerProfile = envInt("COMMENT_AGENDA_IG_MAX_PER_PROFILE", 6),
    minLikes = envInt("COMMENT_AGENDA_IG_MIN_LIKES", 200),
    windowHours = envInt("COMMENT_AGENDA_IG_WINDOW_HOURS", 48),
    nowMs = Date.now(),
  } = opts;

  if (!usernames.length) {
    console.warn(
      "[ig-comment-targets] M-182: lista de perfis vazia — fonte IG não roda"
    );
    return [];
  }

  const all: IgCommentTarget[] = [];

  for (const rawHandle of usernames) {
    const handle = rawHandle.trim().replace(/^@/, "");
    if (!handle) continue;

    // Campos aninhados via business_discovery: 1 chamada por perfil.
    const mediaFields = [
      "id",
      "caption",
      "like_count",
      "comments_count",
      "permalink",
      "timestamp",
      "media_type",
      "thumbnail_url",
    ].join(",");
    const biz = `business_discovery.fields(followers_count,media.limit(${maxPerProfile}){${mediaFields}})`;
    const url =
      `${META_GRAPH_BASE}/${igUserId}` +
      `?fields=${encodeURIComponent(biz)}` +
      `&username=${encodeURIComponent(handle)}` +
      `&access_token=${encodeURIComponent(accessToken)}`;

    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15_000),
      });

      const data = (await res.json()) as BizDiscoveryResponse;

      // Conta não-business/creator ou age-gated: a API devolve um erro
      // de "não encontrado" ou simplesmente não inclui business_discovery —
      // tratamos como skip silencioso (não é falha do motor).
      if (data.error) {
        const code = data.error.code ?? 0;
        // Códigos de "perfil não acessível": 100 (OAuthException), 803 (não
        // encontrado), 10 (permissão negada), 200 (permissão).
        const isExpected = [100, 803, 10, 200].includes(code);
        if (isExpected) {
          console.info(
            `[ig-comment-targets] M-182: @${handle} não é business/creator ou está inacessível (${code}) — pulando`
          );
        } else {
          console.warn(
            `[ig-comment-targets] M-182: @${handle} retornou erro inesperado (${code}: ${data.error.message ?? ""}) — pulando`
          );
        }
        continue;
      }

      const mediaItems = data.business_discovery?.media?.data ?? [];
      if (!mediaItems.length) {
        console.info(
          `[ig-comment-targets] M-182: @${handle} sem posts na janela de ${windowHours}h ou mídia vazia — pulando`
        );
        continue;
      }

      const mapped = mapBizDiscoveryMedia(mediaItems, handle, {
        nowMs,
        minLikes,
        windowHours,
      });

      console.info(
        `[ig-comment-targets] M-182: @${handle} → ${mapped.length} posts acima do piso de ${minLikes} curtidas`
      );
      all.push(...mapped);
    } catch (err) {
      console.warn(
        `[ig-comment-targets] M-182: @${handle} falhou (${
          err instanceof Error ? err.message : String(err)
        }) — pulando`
      );
    }
  }

  // Ordenação final global pelo engajamento (likes + comments).
  return all.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));
}
