// src/orchestration/x-trends-only.ts
//
// M-239 — CONTA DO DONO PUBLICA SÓ TWEET-REEL DO X DE TENDÊNCIA DE IA.
//
// Pedido do dono (23/11/2026): "fique as postagens somente nos vídeos retirados
// do X sobre as novas tendências virais da IA". O formato vencedor é o
// tweet-reel (vídeo do X + frase de recontextualização); todo o resto que o
// piloto automático gera para a conta do dono (reel animado do zero, carrossel,
// imagem, tweet-print, carrossel do radar, Threads texto, tweet-reel com clipe
// de YouTube/Reddit/Bluesky/Mastodon) sai do ar.
//
// ESCOPO (decisão do orquestrador, não negociável sem o dono):
//   • vale SÓ para a conta do dono do radar (env VIRAL_RADAR_USER_ID — a mesma
//     identificação que discover-viral-clips / ingest-external-candidates /
//     mount-comment-agenda já usam). Contas de clientes do SaaS não mudam;
//   • posts MANUAIS (post-custom, uploads, /radar manual, "Gerar agora") não
//     são bloqueados;
//   • nunca narração/TTS.
//
// Kill-switch: X_TRENDS_ONLY=off volta ao comportamento anterior byte a byte
// (todos os cortes perguntam xTrendsOnlyFor/ xTrendsOnlyEnabled antes de agir).
// Sem VIRAL_RADAR_USER_ID a flag não faz nada (seguro para os clientes).
//
// PURO: sem I/O. Só lê env (injetável nos testes).

import { envFlag } from "../config/env.js";
// P-0009 (OR2) — o regime playbook mantém os cortes do M-239.
import { ownerRegime } from "./owner-regime.js";
import {
  TECHNICAL_DOMAIN_TERMS,
  AI_CORE_WORD_TERMS,
} from "../intelligence/viral-radar.js";
import { DEFAULT_X_WATCHLIST } from "../intelligence/x-watchlist.js";

/** Nome da env da flag (default ON). */
export const X_TRENDS_ONLY_ENV = "X_TRENDS_ONLY";

/**
 * Nome da env com o INSTANTE (ISO 8601) em que a flag passou a valer. Usado
 * só pelo publish-approved para segurar o que JÁ estava na fila do dono antes
 * da virada (ver xTrendsHoldSince). Ausente → X_TRENDS_ONLY_SINCE_DEFAULT;
 * inválida → nada é segurado (com aviso).
 */
export const X_TRENDS_ONLY_SINCE_ENV = "X_TRENDS_ONLY_SINCE";

/**
 * Revisão do M-239 — instante PADRÃO da virada (a flag liga sozinha por
 * padrão, então a fila também tem de ser segurada sem passo extra de deploy).
 * É o instante do commit de ajuste do M-239: tudo que o código antigo deixou
 * aprovado/agendado para o dono antes disso fica segurado. O que o código
 * antigo ainda criar entre este instante e o deploy NÃO é segurado — por isso
 * o runbook recomenda definir X_TRENDS_ONLY_SINCE com o instante do deploy
 * (a env sempre vence este padrão).
 */
export const X_TRENDS_ONLY_SINCE_DEFAULT = "2026-11-23T19:30:00Z";

/** A flag global está ligada? Default ON (pedido do dono). */
export function xTrendsOnlyEnabled(): boolean {
  return envFlag(X_TRENDS_ONLY_ENV, true);
}

/** Id do dono do radar (VIRAL_RADAR_USER_ID aparado) ou null. */
export function radarOwnerId(
  env: Record<string, string | undefined> = process.env
): string | null {
  const id = env.VIRAL_RADAR_USER_ID?.trim();
  return id ? id : null;
}

/**
 * PURA — este userId é o dono do radar? Reaproveita a identificação que o
 * motor já usa (VIRAL_RADAR_USER_ID). Sem a env definida → false para todos.
 */
export function isOwnerAccount(
  userId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  const owner = radarOwnerId(env);
  return !!owner && !!userId && userId.trim() === owner;
}

/** A restrição X-only vale para esta conta? (flag ligada E é o dono). */
export function xTrendsOnlyFor(
  userId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  // P-0009 (Playbook §8.18.2, OR2) — A TRAVA DO RISCO: com OWNER_REGIME=
  // playbook, X_TRENDS_ONLY=off NÃO religa os geradores antigos na conta do
  // dono; os cortes do M-239 continuam de pé sem mexer em quem pergunta.
  return (xTrendsOnlyEnabled() || ownerRegime(env) === "playbook") && isOwnerAccount(userId, env);
}

/**
 * Handles das SEMENTES da watchlist (minúsculos, sem @) — a curadoria em que
 * o tema de IA é dado como certo.
 *
 * Fase 14 (1b) — o BANCO de contas (X_WATCHLIST_BANCO, em x-watchlist.ts) fica
 * DE FORA de propósito: conta do banco é reserva em teste, não autor
 * confiável. Promover uma conta = movê-la para DEFAULT_X_WATCHLIST; nunca
 * somar o banco aqui.
 */
const TRUSTED_SEED_HANDLES = new Set(
  DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase())
);

/**
 * PURA — o autor é uma SEMENTE da watchlist (conta de IA curada)? É a única
 * dispensa da prova de tema: para qualquer outro autor — conta do banco,
 * achado da ponte Agent-Reach, link colado — vale o texto do post.
 */
export function isTrustedXAuthor(author: string | null | undefined): boolean {
  const handle = (author ?? "").trim().replace(/^@/, "").toLowerCase();
  return !!handle && TRUSTED_SEED_HANDLES.has(handle);
}

/**
 * PURA — o candidato é um VÍDEO DO X sobre IA?
 *
 * FONTE ÚNICA da regra para o picker do autopilot E para a contagem de
 * suprimento (lição do M-192/M-198: duas cópias da mesma pergunta divergem).
 *   • fonte 'x' (watchlist, ponte Agent-Reach, link do X colado no painel);
 *   • com vídeo (videoUrl do twimg — 'x' sem vídeo não vira reel);
 *   • tema de IA: autor SEMENTE da watchlist curada de contas de IA (um post
 *     do @OpenAI só com link/emoji ainda é IA) OU hasStrongAiSignal sobre
 *     título + autor (vocabulário M-203 por palavra inteira, sem termos
 *     ambíguos — revisão do M-239: substring aceitava "tragedy", "rapid",
 *     "heavyweight").
 * "Tendência" já vem da descoberta: janela 48h + pisos de views/likes + juiz.
 *
 * Fase 14 (1b) — o post de uma conta do BANCO precisa do sinal forte de IA no
 * texto, como o de qualquer conta de fora (isTrustedXAuthor só conhece as
 * sementes).
 */
export function isXTrendCandidate(c: {
  sourcePlatform?: string | null;
  videoUrl?: string | null;
  title?: string | null;
  author?: string | null;
}): boolean {
  if (c.sourcePlatform !== "x") return false;
  if (!c.videoUrl) return false;
  if (isTrustedXAuthor(c.author)) return true;
  return hasStrongAiSignal(`${c.title ?? ""} ${c.author ?? ""}`);
}

/**
 * Termos do vocabulário M-203 que NÃO servem de prova de tema IA para fonte
 * fora da watchlist: jargão genérico de software/finanças/esporte ou palavra
 * comum com outro sentido. Revisão do M-239: por substring, "tragedy"/"dragon"
 * casavam "rag", "rapid" casava "api", "heavyweight" casava "weight",
 * "report" casava "repo" — quase todo vídeo do X em inglês virava "IA".
 * Mesmo em palavra inteira, "weight loss", "token of", "repo man", "fashion
 * runway", "llama" (o bicho), "mistral" (o vento), "prompt reply", "500 ml"
 * continuam sendo outro assunto.
 */
const AMBIGUOUS_AI_TERMS = new Set<string>([
  "api", "sdk", "rag", "repo", "weight", "token", "vector", "embedding",
  "latency", "throughput", "inference", "parameter", "benchmark", "github",
  "open source", "runway", "llama", "mistral", "luma", "pika", "veo",
  "perplexity", "robotics", "drone tech", "ml", "prompt", "prompts",
]);

/** Prefixos de propósito (o vocabulário guarda a raiz): casam com sufixo. */
const PREFIX_AI_TERMS = new Set<string>(["fine-tun"]);

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Regex de palavra inteira para os termos fortes. Fronteira à esquerda: não
 * letra/dígito. À direita: não letra (dígito pode: "qwen3", "claude4"). Termos
 * técnicos aceitam plural em "s" ("chatbots", "deepfakes"); os curtos do
 * AI_CORE_WORD_TERMS não (a lista já traz os plurais que valem, e
 * "transformers" é o filme).
 */
const STRONG_AI_RES: RegExp[] = [
  ...TECHNICAL_DOMAIN_TERMS.filter((t) => !AMBIGUOUS_AI_TERMS.has(t)).map(
    (t) =>
      PREFIX_AI_TERMS.has(t)
        ? new RegExp(`(?:^|[^a-z0-9])${escapeRe(t)}`)
        : new RegExp(`(?:^|[^a-z0-9])${escapeRe(t)}s?(?![a-z])`)
  ),
  ...AI_CORE_WORD_TERMS.filter((t) => !AMBIGUOUS_AI_TERMS.has(t)).map(
    (t) => new RegExp(`(?:^|[^a-z0-9.])${escapeRe(t)}(?![a-z])`)
  ),
];

/**
 * PURA — o texto traz sinal INEQUÍVOCO de IA? Usa o vocabulário único do
 * M-203 (viral-radar), mas por palavra inteira e sem os termos ambíguos.
 * Diferente de domainSignals().techScore (que segue por substring porque lá
 * o uso é ranking/classificação de massa, onde um falso positivo custa pouco):
 * aqui a régua DECIDE o que a conta do dono publica.
 */
export function hasStrongAiSignal(text: string | null | undefined): boolean {
  const hay = (text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
  if (!hay.trim()) return false;
  return STRONG_AI_RES.some((re) => re.test(hay));
}

/**
 * Loga e devolve true quando a lane deve ser pulada para esta conta. Uma
 * linha padronizada '[x-trends-only] pulado: <lane>' (pedido do orquestrador)
 * para a auditoria achar todos os cortes com um grep só.
 */
export function xTrendsSkipLine(lane: string): string {
  return `[x-trends-only] pulado: ${lane}`;
}

/**
 * PURA — instante de corte para SEGURAR a fila já aprovada do dono.
 *
 * Por que precisa de um instante: `publications` não tem coluna de origem, então
 * um post manual aprovado pelo dono (post-custom, /radar manual) é
 * indistinguível de um post automático de outra lane. Os cortes a montante
 * garantem que, depois da virada, NENHUMA lane automática cria post não-X para
 * o dono — logo, tudo que é não-X e foi criado DEPOIS do instante é manual e
 * publica; o que é não-X e foi criado ANTES é sobra de lane automática e fica
 * segurado (continua 'approved', nada é apagado — volta a sair se a flag for
 * desligada ou o instante removido).
 *
 * Retorna null (não segura nada) quando: flag off, sem dono definido, ou env
 * inválida. Env ausente → usa X_TRENDS_ONLY_SINCE_DEFAULT (revisão do M-239:
 * antes, ausente = nada segurado, e a configuração padrão deixava sair toda a
 * fila não-X já aprovada do dono).
 */
export function xTrendsHoldSince(
  env: Record<string, string | undefined> = process.env
): { ownerId: string; since: Date } | null {
  // P-0009 (OR2) — o mesmo critério do xTrendsOnlyFor.
  if (!xTrendsOnlyEnabled() && ownerRegime(env) !== "playbook") return null;
  const ownerId = radarOwnerId(env);
  if (!ownerId) return null;
  const raw = env[X_TRENDS_ONLY_SINCE_ENV]?.trim() || X_TRENDS_ONLY_SINCE_DEFAULT;
  const since = new Date(raw);
  if (Number.isNaN(since.getTime())) {
    console.warn(
      `[env] valor inesperado em ${X_TRENDS_ONLY_SINCE_ENV}=${raw} (não é data ISO) — fila do dono não será segurada`
    );
    return null;
  }
  return { ownerId, since };
}

/**
 * PURA — esta publicação aprovada deve ser SEGURADA (não publicada agora)?
 * Espelho em memória do filtro SQL do publish-approved (testável sem banco).
 */
export function shouldHoldForXTrendsOnly(
  pub: { userId: string; createdAt: Date; linkedToXCandidate: boolean },
  hold: { ownerId: string; since: Date } | null
): boolean {
  if (!hold) return false;
  if (pub.userId !== hold.ownerId) return false;
  if (pub.linkedToXCandidate) return false;
  return pub.createdAt.getTime() < hold.since.getTime();
}
