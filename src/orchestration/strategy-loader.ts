/**
 * strategy-loader — carrega/parseia a estratégia de marca ATIVA de um usuário
 * (Fase 1B). A leitura do banco fica em `loadActiveStrategy` (mockável nos
 * testes); `parseStrategy` é uma função PURA testável isoladamente.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "../db/client.js";
import { brandStrategies } from "../db/schema.js";
import type { Strategy } from "./editorial-planner.js";

/**
 * Parse seguro de uma string JSON para o tipo Strategy. Valida a presença dos
 * campos mínimos exigidos pelo prompt (positioning, objective, pillars não
 * vazio, funnelMix, voice, offer, icp). Retorna null em qualquer falha — o
 * chamador faz fallback para geração sem estratégia.
 */
export function parseStrategy(raw: string | null | undefined): Strategy | null {
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const s = parsed as Record<string, unknown>;

  const isStr = (v: unknown): v is string =>
    typeof v === "string" && v.length > 0;
  const isObj = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null;

  if (!isStr(s.positioning) || !isStr(s.objective)) return null;

  if (!isObj(s.offer) || !isStr(s.offer.what) || !isStr(s.offer.monetization)) {
    return null;
  }

  if (
    !isObj(s.icp) ||
    !isStr(s.icp.who) ||
    !isStr(s.icp.pains) ||
    !isStr(s.icp.desires) ||
    !isStr(s.icp.transformation)
  ) {
    return null;
  }

  if (
    !Array.isArray(s.pillars) ||
    s.pillars.length === 0 ||
    !s.pillars.every(
      (p) => isObj(p) && isStr((p as Record<string, unknown>).name)
    )
  ) {
    return null;
  }

  if (
    !isObj(s.funnelMix) ||
    typeof s.funnelMix.topo !== "number" ||
    typeof s.funnelMix.meio !== "number" ||
    typeof s.funnelMix.fundo !== "number"
  ) {
    return null;
  }

  if (
    !isObj(s.voice) ||
    !isStr(s.voice.tone) ||
    !Array.isArray(s.voice.dos) ||
    !Array.isArray(s.voice.donts)
  ) {
    return null;
  }

  return parsed as Strategy;
}

/**
 * Busca a estratégia de marca ATIVA do usuário no banco e a parseia.
 * Retorna null quando não há linha ativa, `strategy` é nulo, ou o parse falha.
 * Nunca lança — em qualquer erro de banco, devolve null (fallback gracioso).
 */
export async function loadActiveStrategy(
  userId: string
): Promise<Strategy | null> {
  try {
    const rows = await db
      .select({ strategy: brandStrategies.strategy })
      .from(brandStrategies)
      .where(
        and(
          eq(brandStrategies.userId, userId),
          eq(brandStrategies.status, "active"),
          isNotNull(brandStrategies.strategy)
        )
      )
      .limit(1);

    return parseStrategy(rows[0]?.strategy ?? null);
  } catch {
    return null;
  }
}
