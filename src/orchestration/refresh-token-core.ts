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
//
// M-210 — THREADS. O token de longa duração do Threads (60 dias) tem refresh
// PRÓPRIO, sem app secret (doc oficial "Refreshing Long-Lived Threads Access
// Tokens", lida em 14/09/2026):
//   GET https://graph.threads.net/refresh_access_token
//       ?grant_type=th_refresh_token&access_token=${currentToken}
//   -> { access_token, token_type, expires_in }
// Condições: token válido, não vencido e com pelo menos 24h de idade; renova
// por mais 60 dias. Sem refresh por 60 dias, expira PERMANENTEMENTE.
// Por que isto importa: medido em produção, o refresh-tokens só cobria
// platform='instagram'; o token do Threads (23/07 + 60d = 21/09/2026) ia
// vencer em 7 dias, e o Threads é a rede com MAIS entregas do motor (72
// posts em 30 dias, 0 falhas). O 190 é FATAL no classificador → o alvo
// viraria 'failed' mudo, sem desativar a conta nem avisar.

import { META_GRAPH_BASE } from "../publish/meta-api-version.js";

const GRAPH_API_BASE = META_GRAPH_BASE;

/** M-210 — host da Threads Graph API (o refresh vive na raiz, sem /v1.0). */
export const THREADS_GRAPH_BASE = "https://graph.threads.net";

/**
 * M-210 — redes cujo token de longa duração o motor sabe renovar. O lote do
 * refresh-tokens seleciona por ESTA lista (antes: só 'instagram', literal).
 */
export const REFRESHABLE_PLATFORMS = ["instagram", "threads"] as const;
export type RefreshablePlatform = (typeof REFRESHABLE_PLATFORMS)[number];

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
 * M-210 — PURA: um 190 numa rede SECUNDÁRIA deve desativar a conta daquela
 * rede? Só quando a rede tem conta PRÓPRIA em social_accounts (Threads,
 * YouTube…). 'facebook' e 'instagram_story' publicam com a conta do
 * Instagram — o 190 delas é o mesmo token morto do alvo primário, que já é
 * tratado (AUD-F2) — desativar ali seria desativar a conta certa pelo motivo
 * errado, duas vezes.
 */
export function deveDesativarContaSecundaria(input: {
  platform: string;
  accountPlatform: string;
  metaCode: number | undefined;
}): boolean {
  return (
    input.metaCode === 190 &&
    input.platform !== "instagram" &&
    input.accountPlatform === input.platform
  );
}

/** Lê a resposta JSON de um endpoint de token; lança com metaErrorCode quando a rede devolve erro. */
async function parseTokenResponse(
  res: Response,
  rotulo: string
): Promise<{ accessToken: string; expiresInSec: number }> {
  let data: FbExchangeResponse;
  try {
    data = (await res.json()) as FbExchangeResponse;
  } catch {
    throw new Error(
      `${rotulo}: resposta inválida (HTTP ${res.status}, corpo não-JSON).`
    );
  }

  if (!res.ok || data.error || !data.access_token) {
    const msg =
      data.error?.message ?? `HTTP ${res.status} ${res.statusText ?? ""}`.trim();
    // Não logar o token; só o erro. Anexa metaErrorCode para o chamador
    // distinguir token DEFINITIVAMENTE inválido (190 → desativar conta +
    // exigir reconexão) de falha transitória (rede/throttle → manter ativa).
    const err = new Error(`${rotulo}: falha no exchange: ${msg}`);
    if (typeof data.error?.code === "number") {
      Object.assign(err, { metaErrorCode: data.error.code });
    }
    throw err;
  }

  // expires_in em segundos. Se ausente, assume o padrão de tokens de longa
  // duração da Meta (~60 dias) para ainda popular tokenExpiresAt.
  return {
    accessToken: data.access_token,
    expiresInSec: data.expires_in ?? 60 * 24 * 60 * 60,
  };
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

  const { accessToken, expiresInSec } = await parseTokenResponse(
    res,
    "refresh-token"
  );
  return { accessToken, expiresAt: new Date(now() + expiresInSec * 1000) };
}

export interface RefreshThreadsInput {
  /** Token de longa duração atual do Threads (texto puro, decifrado). */
  currentToken: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

/**
 * M-210 — Renova o token de longa duração do THREADS (th_refresh_token).
 * Sem app secret (a doc não pede). Lança em falha; NUNCA loga o token.
 */
export async function refreshThreadsToken(
  input: RefreshThreadsInput
): Promise<RefreshTokenResult> {
  const { currentToken, fetchFn = fetch, now = Date.now } = input;
  const params = new URLSearchParams({
    grant_type: "th_refresh_token",
    access_token: currentToken,
  });
  const url = `${THREADS_GRAPH_BASE}/refresh_access_token?${params.toString()}`;
  const res = await fetchFn(url, {
    method: "GET",
    signal: AbortSignal.timeout(15_000),
  });
  const { accessToken, expiresInSec } = await parseTokenResponse(
    res,
    "refresh-token(threads)"
  );
  return { accessToken, expiresAt: new Date(now() + expiresInSec * 1000) };
}
