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

// ── M-190 — PISO ANTI-MADRUGADA ────────────────────────────────────────
// Dado real (23-30/07/2026): alcance médio do reel em BRT: 21h=538, 18h=195,
// 1h da manhã=80. Quatro reels saíram entre 01:32 e 01:42 — 20% da produção
// no pior horário possível.
//
// CAUSA RAIZ: nextFreeSlot (M-138) para dias futuros chama planPublishTimes
// com dayNow = meia-noite BRT, tornando QUALQUER janela >= 0h45 BRT "viável"
// naquele dia. Se as janelas aprendidas (M-174) incluírem 1h BRT (histórico de
// posts manuais de madrugada), o slot de amanhã é agendado para 1h BRT.
// O mesmo vale para scheduleTimes fixos com horário de madrugada.
//
// PISO: todo slot gerado entre 0h00 e 8h00 BRT é BLOQUEADO — o post espera
// a próxima janela boa em vez de sair na madrugada (para qualquer origem:
// janela aprendida, pico do nicho ou scheduleTimes fixo).
// Kill-switch: NO_NIGHT_FLOOR=1 desliga o piso (testes de staging, etc.).
//
// Por que 8h e não menos? A janela útil mais cedo dos perfis de nicho é 6h30
// (fitness). O piso em 8h cobre com folga o intervalo de baixo alcance sem
// cortar o fitness. Pode ser ajustado pelo env NIGHT_FLOOR_START_BRT (inteiro
// 0-23, default 0) e NIGHT_FLOOR_END_BRT (inteiro 1-23, default 8).
const NIGHT_FLOOR_ENABLED =
  process.env.NO_NIGHT_FLOOR !== "1" &&
  process.env.NO_NIGHT_FLOOR !== "true";
const NIGHT_FLOOR_START_BRT = Math.max(
  0,
  Math.min(23, Number(process.env.NIGHT_FLOOR_START_BRT ?? 0))
);
const NIGHT_FLOOR_END_BRT = Math.max(
  1,
  Math.min(23, Number(process.env.NIGHT_FLOOR_END_BRT ?? 8))
);

/**
 * PURA (lógica interna extraída para testabilidade sem deps de env).
 * Retorna true se `brtHour` cai dentro do intervalo proibido [start, end).
 *
 * Guard START == END: significa "piso nulo" (env mal configurado). Sem o guard,
 * o branch circular `h >= X || h < X` seria always-true e vaziaria a agenda.
 * Intervalo circular (START > END): e.g. 22h-6h — cobre cruzamento de meia-noite.
 * Exportada para testes.
 */
export function isNightInterval(
  brtHour: number,
  start: number,
  end: number
): boolean {
  if (start === end) return false;
  const h = ((brtHour % 24) + 24) % 24;
  if (start < end) return h >= start && h < end;
  return h >= start || h < end;
}

/**
 * PURA — retorna true se a hora BRT cai dentro do intervalo proibido (noite).
 * O intervalo é [START, END) em horas BRT decimais (e.g. 0h até 8h exclusive).
 * Exportada para testes.
 */
export function isNightFloorHour(brtHour: number): boolean {
  if (!NIGHT_FLOOR_ENABLED) return false;
  return isNightInterval(brtHour, NIGHT_FLOOR_START_BRT, NIGHT_FLOOR_END_BRT);
}

/**
 * PURA — retorna a hora BRT decimal de um instante UTC.
 * Exportada para testes (evita duplicação com brtHourOf de adaptive-windows).
 */
export function brtHourOfDate(d: Date): number {
  return (((d.getUTCHours() * 60 + d.getUTCMinutes()) / 60 + BRT_OFFSET_HOURS) % 24 + 24) % 24;
}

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
  /**
   * M-174 — janelas APRENDIDAS do engajamento da conta (adaptive-windows).
   * Precedência: fixos do usuário > estas > picos do nicho. null/vazio →
   * comportamento anterior (picos do nicho).
   */
  windowsOverride?: readonly number[] | null;
}): Date[] {
  const {
    niche,
    scheduleTimes = null,
    postsPerDay = 1,
    now = new Date(),
    random = Math.random,
    windowsOverride = null,
  } = opts;

  const fixed = parseFixedTimes(scheduleTimes);
  const earliest = now.getTime() + MIN_LEAD_MINUTES * 60 * 1000;

  // Candidatas VIÁVEIS de hoje (>= now + margem), em ordem cronológica.
  // IMPORTANTE (modo picos): filtrar viabilidade ANTES de cortar em N —
  // senão um nicho com 1ª janela cedo (ex.: fitness 06:30) ficaria sem
  // NENHUM horário no dia quando o cron roda 06:00 BRT.
  const sourceHours =
    fixed ??
    (windowsOverride && windowsOverride.length > 0
      ? [...windowsOverride]
      : windowsForNiche(niche));
  const viable = sourceHours
    .map((h) => brtHourToUtcDate(now, h))
    .filter((d) => d.getTime() >= earliest)
    // M-190 — PISO ANTI-MADRUGADA: descarta slots no intervalo proibido
    // (default 0h-8h BRT). Isso bloqueia janelas aprendidas ou scheduleTimes
    // fixos com horário de madrugada, tanto para hoje quanto para dias futuros
    // (nextFreeSlot chama planPublishTimes com meia-noite BRT de cada dia).
    .filter((d) => !isNightFloorHour(brtHourOfDate(d)))
    .sort((a, b) => a.getTime() - b.getTime());

  // Fixos: o usuário pediu ESTES horários — usa todos os viáveis.
  // Picos: corta em postsPerDay (teto MAX_POSTS_PER_DAY).
  const chosen = fixed
    ? viable
    : viable.slice(0, Math.min(Math.max(1, postsPerDay), MAX_POSTS_PER_DAY));

  return chosen.map((base) => {
    const jitterMs = (random() * 2 - 1) * JITTER_MINUTES * 60 * 1000;
    const jittered = new Date(base.getTime() + jitterMs);
    // M-190 — verifica também o jitter: se o jitter negativo empurrar o
    // horário para dentro da madrugada (raro, mas possível em janelas perto de
    // 8h), retorna a base sem jitter (o piso mantém).
    if (isNightFloorHour(brtHourOfDate(jittered))) return base;
    return jittered.getTime() < earliest ? base : jittered;
  });
}

// ── M-138 — PRÓXIMO SLOT LIVRE da agenda ────────────────────────────────
// Regra do fundador: post do radar aprovado NÃO publica imediatamente — entra
// na agenda da conta, na próxima janela de maior engajamento LIVRE,
// respeitando dias (scheduleDays), horários (fixos ou picos do nicho) e
// QUANTIDADE (postsPerDay: se as janelas de hoje já têm post, vai pra amanhã).

/** Slot considerado OCUPADO se há post agendado a menos de N minutos dele. */
const NEXT_SLOT_MIN_GAP_MINUTES = 30;
/** Horizonte de busca — além disso devolve null (caller degrada gracioso). */
const NEXT_SLOT_MAX_DAYS_AHEAD = 7;

/** Instante UTC da meia-noite BRT do dia de `now` + dayOffset. Exportada
 *  (review M-138): a query de slots OCUPADOS do dia precisa do mesmo marco. */
export function startOfBrtDayUtc(now: Date, dayOffset: number): Date {
  const brt = new Date(now.getTime() + BRT_OFFSET_HOURS * 3_600_000);
  const dayStartAsUtcCalendar = Date.UTC(
    brt.getUTCFullYear(),
    brt.getUTCMonth(),
    brt.getUTCDate() + dayOffset,
    0,
    0,
    0,
    0
  );
  // A meia-noite BRT acontece 3h DEPOIS da meia-noite UTC do mesmo rótulo.
  return new Date(dayStartAsUtcCalendar - BRT_OFFSET_HOURS * 3_600_000);
}

/**
 * PURA — o horário cai na janela de um post já agendado (a menos de
 * NEXT_SLOT_MIN_GAP_MINUTES dele)? É a régua com que o nextFreeSlot pula uma
 * janela ocupada. Fase 14 (1g): a montagem do tweet-reel do dono usa a mesma
 * régua para conferir, na hora do INSERT, o horário que já veio pronto.
 */
export function slotOcupado(slot: Date, taken: readonly Date[]): boolean {
  const gapMs = NEXT_SLOT_MIN_GAP_MINUTES * 60 * 1000;
  return taken.some((t) => Math.abs(t.getTime() - slot.getTime()) < gapMs);
}

/**
 * PURA — encontra o próximo horário de publicação LIVRE da conta, varrendo
 * dia a dia (hoje respeita a margem de 45min; dias futuros abrem todas as
 * janelas). `taken` = scheduledFor dos posts pending/approved futuros da
 * conta. Retorna null se nada livre no horizonte (caller decide o fallback).
 */
export function nextFreeSlot(opts: {
  niche: string;
  scheduleTimes?: string | null;
  scheduleDays?: string | null;
  postsPerDay?: number;
  taken: readonly Date[];
  now?: Date;
  random?: () => number;
  /** M-174 — janelas aprendidas da conta (repassadas ao planPublishTimes). */
  windowsOverride?: readonly number[] | null;
}): Date | null {
  const {
    niche,
    scheduleTimes = null,
    scheduleDays = null,
    postsPerDay = 1,
    taken,
    now = new Date(),
    random = Math.random,
    windowsOverride = null,
  } = opts;

  for (let dayOffset = 0; dayOffset <= NEXT_SLOT_MAX_DAYS_AHEAD; dayOffset++) {
    // Hoje = agora (planPublishTimes já corta o que passou); futuro = início
    // do dia BRT, deixando todas as janelas daquele dia viáveis.
    const dayNow = dayOffset === 0 ? now : startOfBrtDayUtc(now, dayOffset);
    if (!isScheduledDay(scheduleDays, dayNow)) continue;
    const slots = planPublishTimes({
      niche,
      scheduleTimes,
      postsPerDay,
      now: dayNow,
      random,
      windowsOverride,
    });
    for (const slot of slots) {
      if (!slotOcupado(slot, taken)) return slot;
    }
  }
  return null;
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
