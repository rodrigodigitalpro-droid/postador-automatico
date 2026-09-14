// src/publish/zernio-client.ts
//
// M-142 — ZERNIO como camada de distribuição (Fase 1 do M-120): TikTok (e
// LinkedIn) publicam via API do Zernio (parceiro auditado das plataformas —
// "Zernio handles all platform approvals"), sem app próprio nem auditoria.
//
// REGRAS INVIOLÁVEIS da Fase 0 (fundador):
//   • ADORMECIDO por padrão: TUDO gated por ZERNIO_API_KEY no env — sem a
//     chave, as redes seguem "indisponíveis" como sempre;
//   • uso interno/lean: a conta do Zernio é mapeada por env
//     (ZERNIO_ACCOUNT_TIKTOK / ZERNIO_ACCOUNT_LINKEDIN) — zero coluna nova;
//   • semi-auto: o TikTok NUNCA entra sozinho nas redes-padrão — o dono o
//     seleciona POR POST na aprovação (wiring no web);
//   • segredos só em .env, token NUNCA logado.
//
// CONTRATO (docs.zernio.com, levantado em 2026-07-16 — ver M-142 no
// MELHORIAS): Bearer sk_..., base https://zernio.com/api/v1; mediaItems
// aceitam URL PÚBLICA direto (nosso MP4 no R2 entra sem presign);
// publishNow:true responde SÍNCRONO com resultado terminal por plataforma;
// idempotência por header x-request-id (janela ~5min) + dedup de conteúdo
// 24h (409 com existingPostId — tratado como sucesso idempotente);
// permalink do TikTok chega ASSÍNCRONO via webhook post.tiktok.url_resolved
// (receptor em web/app/api/zernio/webhook).
import { createHash } from "node:crypto";

const ZERNIO_API_BASE = "https://zernio.com/api/v1";

/** Redes que o Zernio publica no nosso pipeline (allowlist ESTRUTURAL —
 *  review M-142: sem ela, um env ZERNIO_ACCOUNT_INSTAGRAM sequestraria o
 *  fluxo Meta com token vazio). NUNCA incluir instagram/threads/youtube. */
const ZERNIO_PLATFORMS_ALLOW = new Set(["tiktok", "linkedin"]);

/** A integração existe? (chave no env — sem ela, nada muda no produto.) */
export function zernioEnabled(): boolean {
  return Boolean((process.env.ZERNIO_API_KEY ?? "").trim());
}

/**
 * Dono do Zernio (uso interno, fase 1): ZERNIO_USER_ID = id do usuário cuja
 * conta do Zernio está conectada. O Postador é multi-tenant e a conta do
 * Zernio (chave + contas) é ÚNICA — sem este escopo, QUALQUER usuário do SaaS
 * publicaria na conta TikTok/LinkedIn do dono (review M-142, cross-tenant).
 * Ausente → ninguém (fail-closed).
 */
export function isZernioOwner(userId: string | null | undefined): boolean {
  const owner = (process.env.ZERNIO_USER_ID ?? "").trim();
  return owner.length > 0 && userId === owner;
}

/**
 * Conta do Zernio pra rede (env ZERNIO_ACCOUNT_<REDE> = _id da conta no
 * Zernio, via GET /v1/accounts). null = rede não habilitada. Exige a chave,
 * a rede na allowlist E o usuário ser o dono do Zernio (scoping cross-tenant).
 */
export function zernioAccountIdFor(
  platform: string,
  userId: string | null | undefined
): string | null {
  if (!zernioEnabled()) return null;
  if (!ZERNIO_PLATFORMS_ALLOW.has(platform)) return null;
  if (!isZernioOwner(userId)) return null;
  const v = (
    process.env[`ZERNIO_ACCOUNT_${platform.toUpperCase()}`] ?? ""
  ).trim();
  return v.length > 0 ? v : null;
}

// Tetos defensivos de legenda (oficiais: TikTok 2200; LinkedIn 3000).
const TIKTOK_CAPTION_MAX = 2200;
const LINKEDIN_CAPTION_MAX = 2900;

/**
 * review M-142 — erro TRANSITÓRIO do Zernio (429/5xx/timeout): sinaliza pro
 * publish-approved DEFERIR (como o rate-limit da Meta) em vez de marcar falha
 * PERMANENTE — sem isso, um post só-TikTok que tomou 429 ficava irrecuperável.
 */
export class ZernioTransientError extends Error {}

/**
 * M-212 — falha de CAPACIDADE do provedor na rede. Caso real: TikTok "direct
 * posting is at capacity right now. Use tiktokSettings.draft: true to deliver
 * via Creator Inbox, or try again in a few hours" — 32/32 alvos de 03 a
 * 13/09/2026, 11 dias, gravados como falha muda.
 *
 * NÃO é transitória para fins de retry: o Zernio deduplica por CONTEÚDO em
 * 24h (409 → resolveExistingPost → "post idêntico FALHOU"), então retentar o
 * MESMO post hoje é inútil por construção — o plano original previa retry
 * com request-id por tentativa e caiu na leitura deste client. O que
 * funciona: (a) o fallback de RASCUNHO (ZERNIO_TIKTOK_DRAFT_FALLBACK=on —
 * entrega via Creator Inbox; o dono publica à mão no app, ou seja, NÃO é
 * automático, por isso é opt-in) e (b) a auto-pausa da guarda (M-211), que
 * para de acumular falha muda depois de 3 dias. O erro leva o prefixo
 * [capacidade] para o aviso da guarda dizer a causa sem adivinhar.
 */
export class ZernioCapacityError extends Error {}

/** M-212 — env do fallback de rascunho do TikTok (on|1|true). Default: off. */
export const ZERNIO_TIKTOK_DRAFT_ENV = "ZERNIO_TIKTOK_DRAFT_FALLBACK";

/** M-212 — PURA: a mensagem da rede é o caso "sem capacidade / tente em algumas horas"? */
export function isZernioCapacityError(msg: string | null | undefined): boolean {
  if (!msg) return false;
  return /at capacity/i.test(msg) || /try again in a few hours/i.test(msg);
}

/** M-212 — PURA: ZERNIO_TIKTOK_DRAFT_FALLBACK ligado? */
export function tiktokDraftFallbackEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  return /^(on|1|true)$/i.test((env[ZERNIO_TIKTOK_DRAFT_ENV] ?? "").trim());
}

/**
 * M-212 — PURA: failure_reason de uma falha de capacidade. O MESMO prefixo
 * é usado pelo webhook (web/lib/zernio-webhook.ts) — quem lê o alvo (guarda,
 * painel) reconhece a causa sem parsear a frase do provedor.
 */
export function capacityFailureReason(
  platform: string,
  error: string | null | undefined
): string {
  return (
    `Zernio/${platform}: [capacidade] ${error ?? "provedor sem capacidade na rede"}` +
    ` — retentar hoje é inútil (dedup de conteúdo 24h); ${ZERNIO_TIKTOK_DRAFT_ENV}=on entrega via Creator Inbox.`
  );
}

/** Corte defensivo por palavra + limpeza de surrogate órfão. PURA. */
export function clampZernioCaption(caption: string, max: number): string {
  if (caption.length <= max) return caption;
  let cut = caption.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > max - 60) cut = cut.slice(0, lastSpace);
  cut = cut.replace(/[\uD800-\uDBFF]$/, "");
  return `${cut.trimEnd()}…`;
}

export interface ZernioMediaItem {
  type: "video" | "image";
  url: string;
}

export type ZernioPlatform = "tiktok" | "linkedin";

/**
 * Payload do POST /v1/posts. PURA (exportada p/ teste). TikTok leva os flags
 * legais obrigatórios (content_preview_confirmed + express_consent_given) e o
 * privacy_level — override por env ZERNIO_TIKTOK_PRIVACY (o post de TESTE da
 * Fase 0 deve rodar com SELF_ONLY antes do primeiro público). `metadata` é
 * ecoado nos webhooks — é o mapa de volta pra nossa publication.
 */
/** M-156 — TÍTULO do photo post do TikTok: o `content` de um post de FOTO
 *  vira o título (90 chars, sem hashtags). Deriva da 1ª linha da legenda. PURA. */
export function tiktokPhotoTitle(caption: string): string {
  const firstLine =
    caption
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";
  const noTags = firstLine
    .replace(/#[\p{L}\p{N}_]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (noTags.length <= 90) return noTags;
  let cut = noTags.slice(0, 89);
  const sp = cut.lastIndexOf(" ");
  if (sp > 60) cut = cut.slice(0, sp);
  return `${cut.trimEnd()}…`;
}

export function buildZernioPostPayload(input: {
  platform: ZernioPlatform;
  accountId: string;
  caption: string;
  media: ZernioMediaItem[];
  publicationId: string;
  tiktokPrivacy?: string;
  /** M-212 — rascunho (Creator Inbox) em vez de publicação direta. Só TikTok. */
  tiktokDraft?: boolean;
}): Record<string, unknown> {
  const caption = clampZernioCaption(
    input.caption,
    input.platform === "tiktok" ? TIKTOK_CAPTION_MAX : LINKEDIN_CAPTION_MAX
  );
  // M-156 — PHOTO POST do TikTok (imagem/carrossel — Photo Mode, até 35
  // imagens): contrato diferente do vídeo: content = TÍTULO (90 chars, sem
  // hashtags) e a legenda completa vai em tiktokSettings.description (teto
  // 4000 — nosso clamp de 2200 cabe folgado). auto_add_music deixa o TikTok
  // pôr trilha em alta (padrão da rede pra carrossel).
  const isTikTokPhoto =
    input.platform === "tiktok" &&
    input.media.length > 0 &&
    input.media.every((m) => m.type === "image");
  const payload: Record<string, unknown> = {
    content: isTikTokPhoto ? tiktokPhotoTitle(caption) : caption,
    mediaItems: input.media,
    platforms: [{ platform: input.platform, accountId: input.accountId }],
    publishNow: true,
    metadata: { publicationId: input.publicationId },
  };
  if (input.platform === "tiktok") {
    payload.tiktokSettings = {
      privacy_level:
        input.tiktokPrivacy ??
        process.env.ZERNIO_TIKTOK_PRIVACY ??
        "PUBLIC_TO_EVERYONE",
      allow_comment: true,
      // Exigência legal do TikTok via API de terceiro (contrato do Zernio).
      content_preview_confirmed: true,
      express_consent_given: true,
      // M-212 — opt-in: o post cai na Creator Inbox e o dono publica no app.
      ...(input.tiktokDraft ? { draft: true } : {}),
      ...(isTikTokPhoto
        ? {
            media_type: "photo",
            description: caption,
            photo_cover_index: 0,
            auto_add_music: true,
          }
        : {
            allow_duet: true,
            allow_stitch: true,
          }),
    };
  }
  return payload;
}

/**
 * x-request-id DETERMINÍSTICO por (publicação, rede): o retry do
 * publish-approved re-chama com o MESMO id → o Zernio devolve o post original
 * (200 com existingPost) em vez de duplicar — mesmo princípio do
 * stableUuidFromRunId do M-137. PURA.
 */
export function zernioRequestId(
  publicationId: string,
  platform: string
): string {
  const h = createHash("sha1")
    .update(`zernio:${publicationId}:${platform}`)
    .digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface ZernioPublishOutcome {
  zernioPostId: string;
  platformStatus: string;
  platformPostId: string | null;
  publishedUrl: string | null;
  platformError: string | null;
}

interface ZernioPostResponse {
  post?: ZernioPostShape;
  existingPost?: ZernioPostShape;
  error?: string;
  type?: string;
  code?: string;
  platform?: string;
  platformError?: unknown;
  details?: { existingPostId?: string };
}

interface ZernioPostShape {
  _id?: string;
  status?: string;
  platforms?: Array<{
    platform?: string;
    status?: string;
    platformPostId?: string;
    publishedUrl?: string;
    error?: string;
  }>;
}

/**
 * Parse PURO da resposta do create (201 normal OU 200 idempotente com
 * existingPost). null = fora do contrato (o caller lança com o corpo cru).
 */
export function parseZernioCreateResponse(
  raw: ZernioPostResponse,
  platform: string
): ZernioPublishOutcome | null {
  const post = raw.post ?? raw.existingPost;
  if (!post?._id) return null;
  const entry = (post.platforms ?? []).find((p) => p.platform === platform);
  return {
    zernioPostId: post._id,
    platformStatus: entry?.status ?? post.status ?? "unknown",
    platformPostId: entry?.platformPostId ?? null,
    publishedUrl: entry?.publishedUrl ?? null,
    platformError: entry?.error ?? null,
  };
}

/**
 * Publica um post via Zernio (publishNow — resposta síncrona com o resultado
 * terminal). Retorna o id pra platformMediaId do alvo: o platformPostId
 * quando a rede já o expôs, senão "zernio:<postId>" (o TikTok resolve o id
 * público minutos depois — o webhook post.tiktok.url_resolved atualiza).
 * LANÇA com mensagem clara em falha (o fan-out marca o alvo como failed).
 * 409 (dedup de conteúdo 24h) = o post JÁ existe → sucesso idempotente.
 * A chave NUNCA é logada.
 */
export async function publishViaZernio(input: {
  platform: ZernioPlatform;
  accountId: string;
  caption: string;
  media: ZernioMediaItem[];
  publicationId: string;
}): Promise<string> {
  const apiKey = (process.env.ZERNIO_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error("Zernio: ZERNIO_API_KEY ausente no ambiente do motor.");
  }

  let res: Response;
  try {
    res = await fetch(`${ZERNIO_API_BASE}/posts`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "x-request-id": zernioRequestId(input.publicationId, input.platform),
      },
      body: JSON.stringify(
        buildZernioPostPayload({
          ...input,
          // M-212 — fallback de rascunho é decisão do dono (env), não do código.
          tiktokDraft: input.platform === "tiktok" && tiktokDraftFallbackEnabled(),
        })
      ),
      // publishNow espera a publicação terminar (síncrono) — folga generosa.
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    // Timeout/rede caída = TRANSITÓRIO → defer (não marcar falha permanente).
    throw new ZernioTransientError(
      `Zernio: falha de rede/timeout — ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const data = (await res.json().catch(() => ({}))) as ZernioPostResponse;

  // Dedup de conteúdo (24h): o post idêntico JÁ está lá. review M-142 — NÃO
  // tratar cegamente como sucesso: o post existente pode ter FALHADO na rede
  // (o retry após timeout cairia aqui e mascararia a falha). Confere o status
  // real via GET; failed → lança (não vira 'published' com motivo apagado).
  if (res.status === 409 && data.details?.existingPostId) {
    return await resolveExistingPost(
      data.details.existingPostId,
      input.platform,
      apiKey
    );
  }

  // 429/5xx = TRANSITÓRIO → defer.
  if (res.status === 429 || res.status >= 500) {
    throw new ZernioTransientError(
      `Zernio: [${res.status}] transitório — ${data.error ?? "retentar depois"}`
    );
  }

  if (!res.ok) {
    const platformDetail = data.platformError
      ? ` — ${JSON.stringify(data.platformError).slice(0, 200)}`
      : "";
    throw new Error(
      `Zernio: [${data.code ?? res.status}] ${data.error ?? "erro desconhecido"}${platformDetail}`
    );
  }

  const outcome = parseZernioCreateResponse(data, input.platform);
  if (!outcome) {
    throw new Error(
      `Zernio: resposta fora do contrato (${JSON.stringify(data).slice(0, 200)})`
    );
  }
  if (outcome.platformStatus === "failed") {
    // M-212 — capacidade do provedor: erro NOMEADO (não transitório: retry
    // hoje cai no dedup de 24h). A guarda (M-211) lê o prefixo e pausa a rede
    // após 3 dias; o dono decide o fallback de rascunho.
    if (isZernioCapacityError(outcome.platformError)) {
      throw new ZernioCapacityError(
        capacityFailureReason(input.platform, outcome.platformError)
      );
    }
    throw new Error(
      `Zernio/${input.platform}: publicação falhou — ${outcome.platformError ?? "sem detalhe da rede"}`
    );
  }
  return outcome.platformPostId ?? `zernio:${outcome.zernioPostId}`;
}

/**
 * review M-142 — resolve o status REAL de um post que caiu no dedup 24h (409):
 * GET /v1/posts/{id}. failed → lança (nunca mascara falha como published);
 * ainda publicando → placeholder (o webhook consolida); erro na consulta →
 * transitório (defer, não decide às cegas). PURA no parse, I/O isolado aqui.
 */
async function resolveExistingPost(
  postId: string,
  platform: string,
  apiKey: string
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${ZERNIO_API_BASE}/posts/${postId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new ZernioTransientError(
      `Zernio: dedup 409 mas GET do post falhou — ${err instanceof Error ? err.message : String(err)}`
    );
  }
  if (!res.ok) {
    throw new ZernioTransientError(
      `Zernio: dedup 409 mas GET do post retornou ${res.status} — retentar`
    );
  }
  const data = (await res.json().catch(() => ({}))) as {
    post?: ZernioPostShape;
  } & ZernioPostShape;
  const outcome = parseZernioCreateResponse(
    data.post ? data : { post: data },
    platform
  );
  if (outcome?.platformStatus === "failed") {
    // M-212 — o post idêntico falhou por CAPACIDADE: mesmo erro nomeado.
    if (isZernioCapacityError(outcome.platformError)) {
      throw new ZernioCapacityError(
        capacityFailureReason(platform, outcome.platformError)
      );
    }
    throw new Error(
      `Zernio/${platform}: post idêntico das últimas 24h FALHOU na rede — ${outcome.platformError ?? "sem detalhe"} (mude a legenda pra republicar)`
    );
  }
  return outcome?.platformPostId ?? `zernio:${postId}`;
}
