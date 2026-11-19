import * as Sentry from '@sentry/nextjs';

// ============================================================
// W-50 — erros saneados nas server actions.
//
// PORQUÊ: os catch das server actions devolviam `err.message` cru ao usuário —
// mensagem do driver do Postgres (com SQL/nome de coluna), do Stripe, do SDK do
// Gemini ou o corpo da API do Trigger. Isso vaza detalhe interno e ainda mostra
// texto em inglês sem sentido para o cliente.
//
// Regra: só chega ao usuário a mensagem de um `UserFacingError` (texto escrito
// de propósito para ele, em pt-BR). Qualquer outro erro vira o fallback em
// pt-BR do ponto de chamada; o detalhe real fica no log do servidor (com tag)
// e no Sentry (no-op quando o SDK não foi inicializado — sem DSN).
// ============================================================

/**
 * Erro cuja mensagem foi escrita PARA o usuário final (pt-BR, sem detalhe
 * interno). É o único tipo que `toUserMessage` repassa como está.
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

export function isUserFacingError(err: unknown): err is UserFacingError {
  // `name` cobre o caso raro de a classe vir duplicada entre bundles
  // (instanceof falharia com duas cópias do módulo).
  return (
    err instanceof UserFacingError ||
    (err instanceof Error && err.name === 'UserFacingError')
  );
}

/**
 * Converte um erro capturado numa mensagem segura para o usuário.
 * - Sempre loga (console.error com `tag`) e reporta ao Sentry.
 * - Devolve a mensagem só se for `UserFacingError`; senão, o `fallback`.
 */
export function toUserMessage(err: unknown, fallback: string, tag: string): string {
  if (isUserFacingError(err)) {
    // Erro esperado (validação/posse/config) — log simples, sem ruído no Sentry.
    console.error(`[${tag}] ${err.message}`);
    return err.message;
  }
  console.error(`[${tag}]`, err);
  try {
    Sentry.captureException(err, { tags: { action: tag } });
  } catch {
    // Observabilidade nunca derruba a resposta da action.
  }
  return fallback;
}
