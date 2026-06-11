// src/scheduling/schedule-plan.ts
//
// AGENDA DO PILOTO AUTOMÁTICO (v4.3) — funções PURAS que transformam a
// configuração da conta (dias da semana + horários fixos OU picos
// automáticos + posts/dia) nos horários CONCRETOS de publicação de hoje.
//
// Consumidas pelo enqueue-for-active-accounts (1 enqueue por horário).
// Tudo em horário de BRASÍLIA (UTC-3, sem horário de verão desde 2019).

import { windowsForNiche } from "./optimal-time.js";

const BRT_OFFSET_HOURS = -3;
/** Margem mínima entre o enqueue e a publicação (geração + mídia + gate). */
const MIN_LEAD_MINUTES = 45;
/** Jitter ± minutos (não publicar em horários roboticamente exatos). */
const JITTER_MINUTES = 8;
/** Teto de posts por dia (proteção de custo/quota). */
export const MAX_POSTS_PER_DAY = 3;

/** Dia da semana em BRT (0=domingo ... 6=sábado). */
export function brtWeekday(now: Date): number {
  const brt = new Date(now.getTime() + BRT_OFFSET_HOURS * 60 * 60 * 1000);
  return brt.getUTCDay();
}

/**
 * Hoje é dia de publicar? scheduleDays = JSON [0-6]; null/inválido/vazio →
 * TODOS os dias (comportamento original do autopilot).
 */
export function isScheduledDay(
  scheduleDays: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!scheduleDays) return true;
  try {
    const days: unknown = JSON.parse(scheduleDays);
    if (!Array.isArray(days) || days.length === 0) return true;
    const valid = days.filter(
      (d): d is number => typeof d === "number" && d >= 0 && d <= 6
    );
    if (valid.length === 0) return true;
    return valid.includes(brtWeekday(now));
  } catch {
    return true;
  }
}

/** Converte hora BRT decimal do DIA de `now` para Date UTC. */
function brtHourToUtcDate(now: Date, brtHour: number): Date {
  const brtNow = new Date(now.getTime() + BRT_OFFSET_HOURS * 60 * 60 * 1000);
  const d = new Date(
    Date.UTC(
      brtNow.getUTCFullYear(),
      brtNow.getUTCMonth(),
      brtNow.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  d.setUTCMinutes(Math.round((brtHour - BRT_OFFSET_HOURS) * 60));
  return d;
}

/** Parse seguro de scheduleTimes (JSON ["HH:MM",...]) → horas decimais BRT. */
export function parseFixedTimes(
  scheduleTimes: string | null | undefined
): number[] | null {
  if (!scheduleTimes) return null;
  try {
    const raw: unknown = JSON.parse(scheduleTimes);
    if (!Array.isArray(raw)) return null;
    const hours: number[] = [];
    for (const t of raw) {
      if (typeof t !== "string") continue;
      const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t.trim());
      if (!m) continue;
      hours.push(Number(m[1]) + Number(m[2]) / 60);
    }
    if (hours.length === 0) return null;
    // dedup + ordem cronológica + teto
    return Array.from(new Set(hours))
      .sort((a, b) => a - b)
      .slice(0, MAX_POSTS_PER_DAY);
  } catch {
    return null;
  }
}

/**
 * Planeja os horários de publicação DE HOJE para uma conta.
 *
 * - scheduleTimes definido → usa os horários FIXOS do usuário (BRT).
 * - senão → pega os `postsPerDay` primeiros PICOS do nicho (optimal-time).
 * - Em ambos os casos: só horários ainda viáveis hoje (>= now + 45min),
 *   com jitter ±8min. Horários que já passaram são pulados (o cron roda
 *   ~06:00 BRT, então normalmente nada se perde).
 *
 * @returns datas UTC ordenadas (pode ser vazio se nada é viável hoje)
 */
export function planPublishTimes(opts: {
  niche: string;
  scheduleTimes?: string | null;
  postsPerDay?: number;
  now?: Date;
  random?: () => number;
}): Date[] {
  const {
    niche,
    scheduleTimes = null,
    postsPerDay = 1,
    now = new Date(),
    random = Math.random,
  } = opts;

  const fixed = parseFixedTimes(scheduleTimes);
  const earliest = now.getTime() + MIN_LEAD_MINUTES * 60 * 1000;

  // Candidatas VIÁVEIS de hoje (>= now + margem), em ordem cronológica.
  // IMPORTANTE (modo picos): filtrar viabilidade ANTES de cortar em N —
  // senão um nicho com 1ª janela cedo (ex.: fitness 06:30) ficaria sem
  // NENHUM horário no dia quando o cron roda 06:00 BRT.
  const sourceHours = fixed ?? windowsForNiche(niche);
  const viable = sourceHours
    .map((h) => brtHourToUtcDate(now, h))
    .filter((d) => d.getTime() >= earliest)
    .sort((a, b) => a.getTime() - b.getTime());

  // Fixos: o usuário pediu ESTES horários — usa todos os viáveis.
  // Picos: corta em postsPerDay (teto MAX_POSTS_PER_DAY).
  const chosen = fixed
    ? viable
    : viable.slice(0, Math.min(Math.max(1, postsPerDay), MAX_POSTS_PER_DAY));

  return chosen.map((base) => {
    const jitterMs = (random() * 2 - 1) * JITTER_MINUTES * 60 * 1000;
    const jittered = new Date(base.getTime() + jitterMs);
    return jittered.getTime() < earliest ? base : jittered;
  });
}

/**
 * Plataformas-padrão do autopilot (JSON da conta). Null/inválido →
 * ["instagram"]. A validação fina (isPlatform) acontece no consumo.
 */
export function parseDefaultPlatforms(
  raw: string | null | undefined
): string[] {
  if (!raw) return ["instagram"];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ["instagram"];
    const valid = parsed.filter(
      (p): p is string => typeof p === "string" && p.length > 0
    );
    return valid.length > 0 ? Array.from(new Set(valid)) : ["instagram"];
  } catch {
    return ["instagram"];
  }
}
