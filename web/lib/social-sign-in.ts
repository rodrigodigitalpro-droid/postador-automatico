/**
 * W-68 — `authClient.signIn.social` do Better Auth NÃO lança quando o servidor
 * responde erro (ex.: 500 em POST /api/auth/sign-in/social com o banco fora):
 * devolve `{ error }`. Sem tratar o retorno, o botão "Continuar com Google"
 * ficava carregando para sempre. Este helper puro decide se há falha e qual
 * mensagem mostrar — sem expor detalhe técnico ao usuário.
 */

export const SOCIAL_SIGN_IN_ERROR_MESSAGE =
  'Não foi possível entrar com o Google agora. Tente novamente em instantes ou use e-mail e senha.';

type SocialSignInResult =
  | {
      data?: { url?: string | null } | null;
      error?: unknown;
    }
  | null
  | undefined;

/**
 * Devolve a mensagem de erro pt-BR quando o login social falhou (retorno com
 * `error`, ou sem a URL de redirecionamento do provedor); `null` quando o
 * navegador está sendo levado ao Google e o loading deve continuar.
 */
export function socialSignInErrorMessage(result: SocialSignInResult): string | null {
  if (!result || result.error) return SOCIAL_SIGN_IN_ERROR_MESSAGE;
  const url = result.data?.url;
  if (typeof url !== 'string' || url.length === 0) return SOCIAL_SIGN_IN_ERROR_MESSAGE;
  return null;
}
