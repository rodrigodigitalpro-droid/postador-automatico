// src/engagement/comment-dm.ts
//
// M-114 #comment-to-DM — o MECANISMO do funil comentário→direct.
//
// INVERSÃO DE HONESTIDADE: a IA CONTINUA proibida de prometer entrega por DM
// (trava DM_DELIVERY_RE no quality-gate). Quem escreve a promessa é o MOTOR,
// deterministicamente, SÓ quando a entrega é GARANTIDA. Aqui vivem as partes
// PURAS/testáveis (matchesKeyword, buildDmMessage, appendDmFunnelToCaption) e a
// chamada de rede isolada (sendPrivateReply → Instagram Private Replies).
//
// A promessa (linha de convite na legenda) só nasce onde a entrega existe:
//   conta com comment_dm_enabled=true + post com trackedUrl real + keyword.
import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

/** Keyword default do funil (uma palavra, caixa alta) — contrato M-114. */
export const DEFAULT_DM_KEYWORD = "LINK";

/**
 * Linha determinística appendada à legenda quando o funil está garantido.
 * Formato EXATO do contrato M-114 (com a keyword entre aspas):
 *   \n\n💬 Comenta "LINK" que eu te mando o link no direct.
 * É o MOTOR (não a IA) que escreve esta promessa — por isso ela é honesta.
 */
export function buildDmFunnelLine(keyword: string = DEFAULT_DM_KEYWORD): string {
  return `\n\n💬 Comenta "${keyword}" que eu te mando o link no direct.`;
}

/**
 * Appenda a linha de convite do funil DM à legenda. PURA e testável.
 *
 * O append é DETERMINÍSTICO e acontece DEPOIS do quality-gate/trava de CTA
 * (DM_DELIVERY_RE): a IA nunca escreveu a promessa; o motor a escreve porque é
 * VERDADE (a entrega está garantida). Retorna a legenda intacta se ela já
 * contém a linha (idempotente — regeneração in-place não duplica).
 */
export function appendDmFunnelToCaption(
  caption: string | null | undefined,
  keyword: string = DEFAULT_DM_KEYWORD
): string {
  const base = caption ?? "";
  const line = buildDmFunnelLine(keyword);
  // Idempotência: se a linha (por keyword) já está lá, não appenda de novo.
  if (base.includes(line.trim())) return base;
  return `${base}${line}`;
}

/**
 * DECISÃO DETERMINÍSTICA do funil DM no enqueue (M-114). PURA e testável.
 *
 * Dado o opt-in da conta (comment_dm_enabled) e o trackedUrl do post, resolve a
 * legenda FINAL e a keyword a gravar. A promessa (linha na legenda) só nasce
 * onde a entrega existe: precisa de opt-in E link rastreável REAL. Caso
 * contrário devolve a legenda INTACTA e keyword null (post sem funil).
 *
 *   { caption: legenda com/sem append, dmKeyword: 'LINK' | null }
 *
 * O enqueue-content chama isto DEPOIS do quality-gate/trava DM_DELIVERY_RE: a
 * IA nunca escreveu a promessa; o motor a escreve porque é VERDADE.
 */
export function resolveDmFunnel(input: {
  caption: string | null | undefined;
  commentDmEnabled: boolean;
  trackedUrl: string | null | undefined;
  keyword?: string;
}): { caption: string; dmKeyword: string | null } {
  const base = input.caption ?? "";
  const keyword = input.keyword ?? DEFAULT_DM_KEYWORD;
  // Sem opt-in OU sem link rastreável real → NADA muda (nem keyword, nem linha).
  if (!input.commentDmEnabled || !input.trackedUrl) {
    return { caption: base, dmKeyword: null };
  }
  return {
    caption: appendDmFunnelToCaption(base, keyword),
    dmKeyword: keyword,
  };
}

/**
 * Normaliza texto para comparação de keyword: sem acento, caixa baixa,
 * pontuação virando espaço. Assim "Link!", "LINK", "línk" batem todos. PURA.
 */
export function normalizeForMatch(text: string): string {
  return text
    .normalize("NFD")
    // remove diacríticos (acentos) da forma NFD — U+0300..U+036F
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ") // pontuação → espaço
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Decide se um comentário DISPARA o funil: a keyword aparece como PALAVRA
 * ISOLADA no comentário (normalizado). PURA e testável.
 *
 * Palavra isolada (não substring): "linkedin" NÃO casa "link"; "quero o link
 * por favor" casa. Acento/caixa/pontuação são ignorados na comparação.
 */
export function matchesKeyword(
  commentText: string | null | undefined,
  keyword: string = DEFAULT_DM_KEYWORD
): boolean {
  const normComment = normalizeForMatch(commentText ?? "");
  const normKeyword = normalizeForMatch(keyword ?? "");
  if (!normComment || !normKeyword) return false;
  // Palavra isolada: divide em tokens e procura o token exato. Cobre keyword de
  // uma palavra (contrato) sem risco de substring (linkedin ≠ link).
  return normComment.split(" ").includes(normKeyword);
}

/**
 * Mensagem enviada no direct quando o comentário casa a keyword. PURA.
 * Formato do contrato M-114.
 */
export function buildDmMessage(trackedUrl: string): string {
  return `Aqui está o link que você pediu 👉 ${trackedUrl}\n\nQualquer dúvida me chama por aqui!`;
}

/**
 * Envia uma Instagram Private Reply a um comentário (o link vai pro DIRECT do
 * autor do comentário, não pro comentário público).
 *
 * Endpoint: POST {graph}/{ig-user-id}/messages
 *   recipient = { comment_id }  (a Meta resolve o autor do comentário)
 *   message   = { text }
 *
 * Espelha o padrão de fetch/timeout/erro do meta-client (AbortSignal.timeout,
 * classificação por metaErrorCode). Lança em erro da API — o chamador (cron)
 * classifica o código (permissão ausente / rate-limit) e trata. O accessToken
 * NUNCA é logado.
 *
 * P-0008/T-04 (D4) — devolve os DOIS ids que a Meta manda, separados e sem
 * trocar um pelo outro: `messageId` só do campo `message_id` (é ele que prova
 * a entrega, RB83) e `recipientId` do `recipient_id` (o IGSID de quem recebeu).
 * Antes era `message_id ?? id ?? recipient_id`: um id só, que podia ser o do
 * destinatário.
 */
export interface PrivateReplyResult {
  messageId: string | null;
  recipientId: string | null;
}

export async function sendPrivateReply(
  igUserId: string,
  commentId: string,
  message: string,
  accessToken: string
): Promise<PrivateReplyResult> {
  const url = `${META_GRAPH_BASE}/${igUserId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text: message },
      access_token: accessToken,
    }),
    // Espelha o meta-client: timeout duro pra um fetch pendurado não segurar o
    // run inteiro até o kill de maxDuration.
    signal: AbortSignal.timeout(30_000),
  });

  const data = (await res.json()) as {
    message_id?: string;
    recipient_id?: string;
    id?: string;
    error?: { code?: number; error_subcode?: number; message?: string };
  };

  if (!res.ok || data.error) {
    const sub = data.error?.error_subcode;
    const err = new Error(
      `sendPrivateReply falhou [${data.error?.code ?? res.status}${
        typeof sub === "number" ? `/${sub}` : ""
      }]: ${data.error?.message ?? res.statusText}`
    );
    // P-0008/T-04 (D5) — o subcódigo vai junto do código (getMetaErrorSubcode).
    Object.assign(err, {
      metaErrorCode: data.error?.code ?? res.status,
      ...(typeof sub === "number" ? { metaErrorSubcode: sub } : {}),
    });
    throw err;
  }

  return {
    messageId: typeof data.message_id === "string" && data.message_id ? data.message_id : null,
    recipientId:
      typeof data.recipient_id === "string" && data.recipient_id ? data.recipient_id : null,
  };
}
