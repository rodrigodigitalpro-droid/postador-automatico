// Lógica PURA e testável do refresh de token de longa duração da Meta.
//
// Não toca em rede, DB, env nem criptografia diretamente: recebe um `fetch`
// injetado e o token atual, e devolve o novo token + a data de expiração.
// Isso permite testar sem rede (fetch mockado).
//
// Endpoint Meta (Facebook Login / Graph API — contas business/creator):
//   GET https://graph.facebook.com/v21.0/oauth/access_token
//       ?grant_type=fb_exchange_token
//       &client_id=${META_APP_ID}
//       &client_secret=${META_APP_SECRET}
//       &fb_exchange_token=${currentToken}
//   -> { access_token, token_type, expires_in }
//
// ALTERNATIVA documentada (NÃO implementada aqui): para Instagram Basic Display,
// o refresh é GET https://graph.instagram.com/refresh_access_token
//   ?grant_type=ig_refresh_token&access_token=${currentToken}
// Contas business/creator (nosso caso) usam o fb_exchange_token acima.

import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

const GRAPH_API_BASE = META_GRAPH_BASE;

/** Resposta esperada do endpoint de exchange da Meta. */
interface FbExchangeResponse {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: { message?: string; code?: number; type?: string };
}

export interface RefreshTokenInput {
  /** Token de longa duração atual (já em texto puro, decifrado). */
  currentToken: string;
  metaAppId: string;
  metaAppSecret: string;
  /** Implementação de fetch (injetada p/ testes). Default: global fetch. */
  fetchFn?: typeof fetch;
  /** "now" injetável p/ testes determinísticos. Default: Date.now(). */
  now?: () => number;
}

export interface RefreshTokenResult {
  /** Novo token de longa duração (texto puro — cifrar antes de gravar). */
  accessToken: string;
  /** Data de expiração calculada (now + expires_in segundos). */
  expiresAt: Date;
}

// AUD-F2 — decisão PURA do tratamento do erro 190 (token morto) no publish.
// Antes de DESATIVAR a conta (que trava toda a geração de conteúdo dela),
// tentamos UMA renovação do token. Esta função só decide a AÇÃO a partir do
// resultado da tentativa — sem tocar DB/rede — para ser testável em isolamento.
export interface On190Outcome {
  /** true se as credenciais do app (META_APP_ID/SECRET) estavam presentes. */
  hasAppCredentials: boolean;
  /** true se o refreshLongLivedToken teve SUCESSO. */
  refreshSucceeded: boolean;
}

export type On190Action =
  // Token renovado: devolve a publicação à fila ('approved' + defer curto),
  // grava o novo token cifrado, NÃO desativa a conta.
  | "defer"
  // Sem credenciais OU refresh falhou: comportamento antigo (desativa + failed).
  | "deactivate";

/**
 * Decide o que fazer após um erro 190, dado o resultado da tentativa de refresh.
 * SUCESSO só quando havia credenciais E o refresh funcionou → 'defer'.
 * Qualquer outro caso (sem credenciais, ou refresh falhou) → 'deactivate'.
 */
export function decideOn190(outcome: On190Outcome): On190Action {
  return outcome.hasAppCredentials && outcome.refreshSucceeded
    ? "defer"
    : "deactivate";
}

/**
 * Troca o token de longa duração atual por um novo via fb_exchange_token.
 * Lança erro em resposta não-ok ou payload inválido. NUNCA loga o token.
 */
export async function refreshLongLivedToken(
  input: RefreshTokenInput
): Promise<RefreshTokenResult> {
  const {
    currentToken,
    metaAppId,
    metaAppSecret,
    fetchFn = fetch,
    now = Date.now,
  } = input;

  const params = new URLSearchParams({
    grant_type: "fb_exchange_token",
    client_id: metaAppId,
    client_secret: metaAppSecret,
    fb_exchange_token: currentToken,
  });
  const url = `${GRAPH_API_BASE}/oauth/access_token?${params.toString()}`;

  // M-65 #7: timeout client-side. fetchFn injetável nos testes ignora o signal;
  // em produção evita um run do refresh diário pendurado numa conexão da Meta.
  const res = await fetchFn(url, {
    method: "GET",
    signal: AbortSignal.timeout(15_000),
  });

  let data: FbExchangeResponse;
  try {
    data = (await res.json()) as FbExchangeResponse;
  } catch {
    throw new Error(
      `refresh-token: resposta inválida da Meta (HTTP ${res.status}, corpo não-JSON).`
    );
  }

  if (!res.ok || data.error || !data.access_token) {
    const msg =
      data.error?.message ?? `HTTP ${res.status} ${res.statusText ?? ""}`.trim();
    // Não logar o token; só o erro da Meta. Anexa metaErrorCode para o chamador
    // distinguir token DEFINITIVAMENTE inválido (190 → desativar conta +
    // exigir reconexão) de falha transitória (rede/throttle → manter ativa).
    const err = new Error(`refresh-token: falha no exchange da Meta: ${msg}`);
    if (typeof data.error?.code === "number") {
      Object.assign(err, { metaErrorCode: data.error.code });
    }
    throw err;
  }

  // expires_in em segundos. Se ausente, assume o padrão de tokens de longa
  // duração da Meta (~60 dias) para ainda popular tokenExpiresAt.
  const expiresInSec = data.expires_in ?? 60 * 24 * 60 * 60;
  const expiresAt = new Date(now() + expiresInSec * 1000);

  return { accessToken: data.access_token, expiresAt };
}
