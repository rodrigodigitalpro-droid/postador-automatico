/**
 * owner-regime — P-0009/T-02 (Playbook §8.18.2, OR1): o regime de publicação
 * da conta do dono.
 *
 *   OWNER_REGIME = x_trends (padrão, o de hoje) | playbook
 *
 * `playbookRegimeFor(userId, parametros)` = regime `playbook` E conta do dono
 * (VIRAL_RADAR_USER_ID, a mesma régua de isOwnerAccount) E `parametros_marca`
 * válido na conta. Cliente do SaaS: false sempre.
 *
 * Desfazer: OWNER_REGIME=x_trends (ou apagar a variável), sem deploy.
 * PURO (lê env, injetável nos testes).
 */
import { isOwnerAccount } from "./x-trends-only.js";
import { lerParametrosMarca, type ParametrosMarca } from "../brand/parametros-marca.js";
import { envFlag } from "../config/env.js";

export const OWNER_REGIME_ENV = "OWNER_REGIME";
export type OwnerRegime = "x_trends" | "playbook";

/** OR1 — o regime; valor fora da lista vira x_trends, com aviso no log. */
export function ownerRegime(env: Record<string, string | undefined> = process.env): OwnerRegime {
  const raw = (env[OWNER_REGIME_ENV] ?? "").trim().toLowerCase();
  if (!raw || raw === "x_trends") return "x_trends";
  if (raw === "playbook") return "playbook";
  console.warn(`[env] valor inesperado em ${OWNER_REGIME_ENV}=${raw}, usando x_trends`);
  return "x_trends";
}

/**
 * OR1 — o produtor vale para esta conta? Devolve os parâmetros lidos (ou null).
 * `parametrosRaw` é a coluna `social_accounts.parametros_marca` da conta.
 */
export function playbookRegimeFor(
  userId: string | null | undefined,
  parametrosRaw: unknown,
  env: Record<string, string | undefined> = process.env
): ParametrosMarca | null {
  if (ownerRegime(env) !== "playbook") return null;
  if (!isOwnerAccount(userId, env)) return null;
  return lerParametrosMarca(parametrosRaw).params;
}

/** §8.18.5 — a chave do ensaio: padrão LIGADO (ligada, o produtor nunca publica). */
export function produtorEnsaioLigado(): boolean {
  return envFlag("PRODUTOR_ENSAIO", true);
}

export type ModoProdutor = "off" | "ensaio" | "publica";

/**
 * §8.18.5 — as duas travas: publica só com PRODUTOR_ENSAIO=off E
 * `produtor.<formato>.<linha> = publica`. Com a chave ligada, o que estava em
 * `publica` cai para `ensaio`; `off` continua `off`.
 */
export function modoEfetivo(
  params: ParametrosMarca,
  formato: "threads_texto" | "carrossel" | "reel_short",
  linha: string
): ModoProdutor {
  const declarado = (params.produtor[formato] as Record<string, ModoProdutor | undefined>)[linha] ?? "off";
  if (declarado === "off") return "off";
  if (declarado === "publica" && !produtorEnsaioLigado()) return "publica";
  return "ensaio";
}
