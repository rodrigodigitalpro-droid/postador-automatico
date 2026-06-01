// Lógica PURA e testável da troca de código OAuth da Meta -> conta IG business.
//
// Não toca em DB, env, cookies nem criptografia: recebe um `fetch` injetado
// e devolve o token de longa duração + os dados da conta Instagram business.
// A rota de callback (app/api/auth/instagram/callback) consome este helper,
// cifra o token e faz upsert em social_accounts.
//
// Fluxo Facebook Login (contas Business/Creator):
//   1) code -> token curto:    GET /v21.0/oauth/access_token (code grant)
//   2) curto -> longo:         GET /v21.0/oauth/access_token (fb_exchange_token)
//   3) descobrir conta IG:     GET /v21.0/me/accounts?fields=instagram_business_account{id,username}
//
// SEGURANÇA: nunca logar o token. Erros não vazam o token, só a causa.

const GRAPH_API_BASE = 'https://graph.facebook.com/v21.0';

/** Token padrão de longa duração da Meta (~60 dias) quando expires_in ausente. */
const DEFAULT_LONG_LIVED_EXPIRES_SEC = 60 * 24 * 60 * 60;

interface FbTokenResponse {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: { message?: string; code?: number; type?: string };
}

interface FbAccountsResponse {
  data?: Array<{
    id?: string;
    name?: string;
    access_token?: string;
    instagram_business_account?: {
      id?: string;
      username?: string;
    };
  }>;
  error?: { message?: string; code?: number; type?: string };
}

export interface ExchangeCodeOptions {
  /** Implementação de fetch (injetada p/ testes). Default: global fetch. */
  fetch?: typeof fetch;
  appId: string;
  appSecret: string;
  redirectUri: string;
}

export interface ExchangeCodeResult {
  /** Token de longa duração em texto puro — cifrar antes de gravar. */
  accessToken: string;
  /** expires_in do token longo, em segundos. */
  expiresInSec: number;
  /** ID da conta Instagram business (platformAccountId). */
  platformAccountId: string;
  /** @username da conta Instagram (pode ser undefined se a Meta não retornar). */
  username?: string;
}

async function parseJson<T>(res: Response, context: string): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(
      `instagram-oauth: resposta inválida da Meta (${context}; HTTP ${res.status}, corpo não-JSON).`,
    );
  }
}

/**
 * Troca o `code` do callback por um token de longa duração e descobre a conta
 * Instagram business associada. Lança erro claro em respostas não-ok, payload
 * inválido ou ausência de conta business. NUNCA loga o token.
 */
export async function exchangeCodeForAccount(
  code: string,
  options: ExchangeCodeOptions,
): Promise<ExchangeCodeResult> {
  const { fetch: fetchFn = fetch, appId, appSecret, redirectUri } = options;

  // 1) code -> token curto
  const shortParams = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    client_secret: appSecret,
    code,
  });
  const shortRes = await fetchFn(
    `${GRAPH_API_BASE}/oauth/access_token?${shortParams.toString()}`,
    { method: 'GET' },
  );
  const shortData = await parseJson<FbTokenResponse>(shortRes, 'troca de code');
  if (!shortRes.ok || shortData.error || !shortData.access_token) {
    const msg =
      shortData.error?.message ??
      `HTTP ${shortRes.status} ${shortRes.statusText ?? ''}`.trim();
    throw new Error(`instagram-oauth: falha ao trocar code por token: ${msg}`);
  }
  const shortToken = shortData.access_token;

  // 2) token curto -> token longo
  const longParams = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortToken,
  });
  const longRes = await fetchFn(
    `${GRAPH_API_BASE}/oauth/access_token?${longParams.toString()}`,
    { method: 'GET' },
  );
  const longData = await parseJson<FbTokenResponse>(longRes, 'exchange longo');
  if (!longRes.ok || longData.error || !longData.access_token) {
    const msg =
      longData.error?.message ??
      `HTTP ${longRes.status} ${longRes.statusText ?? ''}`.trim();
    throw new Error(
      `instagram-oauth: falha ao trocar por token de longa duração: ${msg}`,
    );
  }
  const longToken = longData.access_token;
  const expiresInSec = longData.expires_in ?? DEFAULT_LONG_LIVED_EXPIRES_SEC;

  // 3) descobrir conta IG business
  const accountsParams = new URLSearchParams({
    fields: 'instagram_business_account{id,username},name,access_token',
    access_token: longToken,
  });
  const accountsRes = await fetchFn(
    `${GRAPH_API_BASE}/me/accounts?${accountsParams.toString()}`,
    { method: 'GET' },
  );
  const accountsData = await parseJson<FbAccountsResponse>(
    accountsRes,
    'me/accounts',
  );
  if (!accountsRes.ok || accountsData.error) {
    const msg =
      accountsData.error?.message ??
      `HTTP ${accountsRes.status} ${accountsRes.statusText ?? ''}`.trim();
    throw new Error(
      `instagram-oauth: falha ao listar páginas/contas: ${msg}`,
    );
  }

  const pageWithIg = (accountsData.data ?? []).find(
    (page) => page.instagram_business_account?.id,
  );
  const ig = pageWithIg?.instagram_business_account;
  if (!ig?.id) {
    throw new Error(
      'instagram-oauth: nenhuma conta Instagram business/creator vinculada às páginas.',
    );
  }

  return {
    accessToken: longToken,
    expiresInSec,
    platformAccountId: ig.id,
    username: ig.username,
  };
}
