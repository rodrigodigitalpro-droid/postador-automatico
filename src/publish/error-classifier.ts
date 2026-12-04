import { AbortTaskRunError } from "@trigger.dev/sdk";

// ============================================================
// CLASSIFICAÇÃO DE ERROS DA META API
// Três categorias com tratamentos DIFERENTES:
//   FATAL       → nunca retentar (conteúdo inválido, conta restrita, token morto)
//   RATE-LIMIT  → transiente por natureza: resolve com ESPERA (minutos)
//   DAILY-LIMIT → limite diário de publicação: resolve AMANHÃ (defer longo)
// Qualquer outro código → transitório genérico (retry padrão do Trigger.dev).
//
// IMPORTANTE: códigos 4 e 9 NÃO são fatais (eram classificados errado antes):
//   4 = Application request limit reached → throttling de app, passa em minutos
//   9/2207042 = limite diário de publicações da conta → reseta no dia seguinte
// Marcar essas publicações como 'failed' definitivo descartava conteúdo bom.
// ============================================================

/** Códigos de rate-limit (curto prazo — retentar em minutos). */
const RATE_LIMIT_CODES = new Set([
  4, // Application request limit reached
  17, // User request limit reached
  32, // Page-level throttling
  613, // Calls to this API have exceeded the rate limit
  429, // HTTP 429 sem corpo estruturado
]);

/** Códigos de limite DIÁRIO de publicação (retentar em horas). */
const DAILY_LIMIT_CODES = new Set([
  9, // Application limit reached (publicação)
  2207042, // Limite diário de publicações via API
]);

/** Códigos de erro Meta API que NÃO devem ser retentados */
const FATAL_ERROR_CODES = new Set([
  190, // Token inválido/expirado — requer reconexão OAuth do usuário
  2207004, // Imagem > 8MB
  2207005, // Formato de imagem inválido
  2207010, // Caption > 2200 chars
  2207023, // Media type inválido
  2207028, // Carrossel < 2 ou > 10 itens
  2207050, // Conta restrita
]);

/**
 * M-83 — códigos "mídia ainda processando / não disponível": JANELA DE CORRIDA
 * do publish (o container diz FINISHED, mas o media object ainda não indexou pra
 * publicação). NÃO é falha definitiva — resolve com nova tentativa em segundos/
 * minutos. Marcar como 'failed' descartava reels bons (queixa do fundador).
 */
const MEDIA_NOT_READY_CODES = new Set([
  601, // Media ID is not available
  9007, // (mesma família) Media ID is not available
  2207001, // Media não pronta / ainda processando
  // M-85 — CORRIDA do create→publish do THREADS: a API devolve o container id
  // antes de o container ficar consultável pelo /threads_publish, que então
  // responde 24 "The requested resource does not exist". É a MESMA família de
  // corrida do 601/9007 do IG, só que o Threads emite 24. Resolve com retry em
  // segundos (ver threads-client.publishContainer). Marcar 'failed' descartava
  // posts bons (queixa do fundador: texto sumia do Threads em alguns horários).
  24, // Threads: container ainda não indexado para publicação
]);

/** Container status que indicam falha definitiva */
const FATAL_CONTAINER_STATUSES = new Set(["ERROR", "EXPIRED"]);

export function isMediaNotReadyMetaError(errorCode: number): boolean {
  return MEDIA_NOT_READY_CODES.has(errorCode);
}

export function isFatalMetaError(errorCode: number): boolean {
  return FATAL_ERROR_CODES.has(errorCode);
}

export function isRateLimitMetaError(errorCode: number): boolean {
  return RATE_LIMIT_CODES.has(errorCode);
}

export function isDailyLimitMetaError(errorCode: number): boolean {
  return DAILY_LIMIT_CODES.has(errorCode);
}

export function isFatalContainerStatus(status: string): boolean {
  return FATAL_CONTAINER_STATUSES.has(status);
}

/**
 * Extrai o código de erro Meta de um erro lançado por throwClassifiedError.
 * Retorna undefined para erros de outras origens — permite que chamadores
 * (ex.: publish-approved) tomem decisões específicas (190 → desativar conta;
 * rate-limit → devolver à fila) SEM parsear strings de mensagem.
 */
export function getMetaErrorCode(err: unknown): number | undefined {
  if (err && typeof err === "object" && "metaErrorCode" in err) {
    const code = (err as { metaErrorCode: unknown }).metaErrorCode;
    return typeof code === "number" ? code : undefined;
  }
  return undefined;
}

/**
 * P-0008/T-04 (D5) — subcódigo do erro Meta (`error.error_subcode`), anexado
 * como `metaErrorSubcode` por quem lê a resposta (ex.: sendPrivateReply).
 * Mesmo contrato do getMetaErrorCode: undefined quando não veio.
 * Ex.: 200/2018028 = destinatário sem papel no app (Standard Access).
 */
export function getMetaErrorSubcode(err: unknown): number | undefined {
  if (err && typeof err === "object" && "metaErrorSubcode" in err) {
    const sub = (err as { metaErrorSubcode: unknown }).metaErrorSubcode;
    return typeof sub === "number" ? sub : undefined;
  }
  return undefined;
}

/**
 * Classifica erro da Meta API e lança exceção apropriada.
 * - Fatal → AbortTaskRunError (não retenta)
 * - Rate/daily-limit e transitórios → Error normal (Trigger.dev retenta)
 * Em TODOS os casos o erro carrega `metaErrorCode` (ver getMetaErrorCode).
 */
export function throwClassifiedError(
  errorCode: number,
  message: string,
  context: Record<string, unknown>
): never {
  if (isFatalMetaError(errorCode)) {
    const err = new AbortTaskRunError(
      `Erro fatal Meta API [${errorCode}]: ${message}`
    );
    Object.assign(err, { metaErrorCode: errorCode, cause: context });
    throw err;
  }
  const kind = isRateLimitMetaError(errorCode)
    ? "rate-limit"
    : isDailyLimitMetaError(errorCode)
      ? "limite diário"
      : "transitório";
  const err = new Error(`Erro ${kind} Meta API [${errorCode}]: ${message}`);
  Object.assign(err, { metaErrorCode: errorCode });
  throw err;
}
