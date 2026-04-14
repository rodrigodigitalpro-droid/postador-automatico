import { AbortTaskRunError } from "@trigger.dev/sdk";

/** Códigos de erro Meta API que NÃO devem ser retentados */
const FATAL_ERROR_CODES = new Set([
  190, // Token inválido/expirado
  4, // Spam/abuse
  9, // Limite diário
  2207004, // Imagem > 8MB
  2207005, // Formato de imagem inválido
  2207010, // Caption > 2200 chars
  2207023, // Media type inválido
  2207028, // Carrossel < 2 ou > 10 itens
  2207042, // Limite diário de publicações
  2207050, // Conta restrita
]);

/** Container status que indicam falha definitiva */
const FATAL_CONTAINER_STATUSES = new Set(["ERROR", "EXPIRED"]);

export function isFatalMetaError(errorCode: number): boolean {
  return FATAL_ERROR_CODES.has(errorCode);
}

export function isFatalContainerStatus(status: string): boolean {
  return FATAL_CONTAINER_STATUSES.has(status);
}

/**
 * Classifica erro da Meta API e lança exceção apropriada.
 * - Fatal → AbortTaskRunError (não retenta)
 * - Transitório → Error normal (Trigger.dev retenta)
 */
export function throwClassifiedError(
  errorCode: number,
  message: string,
  context: Record<string, unknown>
): never {
  if (isFatalMetaError(errorCode)) {
    throw new AbortTaskRunError(
      `Erro fatal Meta API [${errorCode}]: ${message}`,
      undefined,
      { cause: context }
    );
  }
  throw new Error(`Erro transitório Meta API [${errorCode}]: ${message}`);
}
