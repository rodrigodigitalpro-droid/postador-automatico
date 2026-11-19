// src/scheduling/adaptive-windows.ts
//
// M-174 — JANELAS DE PICO ADAPTATIVAS POR CONTA.
//
// Visão do fundador (22/07, verbatim): "esse pico do nicho não era pra ser um
// horário engessado mas um horário adaptativo conforme o engajamento de cada
// conta, personalizado". As janelas do perfil de nicho (M-173) viram o
// FALLBACK FRIO (conta nova, sem histórico); com dados reais do
// collect-insights, cada conta aprende os PRÓPRIOS horários.
//
// Como aprende (tudo determinístico, sem IA):
//   • posts PUBLICADOS dos últimos 90 dias com métricas coletadas;
//   • bucket por HORA BRT de publicação; score do post alinhado ao cérebro
//     viral M-141 (share/save valem MUITO mais que like; like não separa
//     viral de flop): likes + 2*comments + 3*(saves + shares);
//   • MEDIANA por bucket (robusta a um outlier único);
//   • top janelas por mediana com DISTÂNCIA mínima de 2h entre elas;
//   • completa com janelas do nicho quando os dados cobrem poucos horários
//     (VIÉS DE EXPOSIÇÃO documentado: a conta só tem dados dos horários em
//     que JÁ postou — completar com o nicho mantém alguma exploração).
//
// Precedência final (schedule-plan): horários FIXOS do usuário > janelas
// APRENDIDAS > picos do NICHO. Qualquer falha/dado insuficiente → null e o
// caller cai no nicho (nunca trava o agendamento).
import { and, eq, gte, isNotNull } from "drizzle-orm";
import { isNightFloorHour } from "./schedule-plan.js";

/** Amostra mínima de posts com métricas pra confiar no aprendizado. */
export const LEARN_MIN_TOTAL_POSTS = 12;
/** Posts mínimos num bucket de hora pra ele ser elegível. */
export const LEARN_MIN_PER_BUCKET = 3;
/**
 * M-174b — piso de SINAL: mediana mínima de score pra um bucket ser elegível.
 * Simulação com dados REAIS (22/07): conta com 142 posts mas engajamento
 * raso (medianas 0-2,5) elegeria "5h da manhã" por 2 posts com 2 likes —
 * aprendizado de RUÍDO. Sem bucket com sinal de vida (≥ ~5 = alguns likes
 * medianos ou 1 share) → null → picos do nicho, até o engajamento crescer.
 */
export const LEARN_MIN_MEDIAN_SCORE = 5;
/** Distância mínima entre janelas escolhidas (horas). */
export const LEARN_MIN_GAP_HOURS = 2;
/** Janela de histórico considerada (dias). */
export const LEARN_LOOKBACK_DAYS = 90;

const BRT_OFFSET_HOURS = -3;

/** Subconjunto de publication que o aprendizado olha. */
export interface EngagementRow {
  publishedAt: Date;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
}

/** Score de engajamento do post (régua M-141: share/save >> comment > like). */
export function engagementScore(row: {
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
}): number {
  return (
    (row.likes ?? 0) +
    2 * (row.comments ?? 0) +
    3 * ((row.saves ?? 0) + (row.shares ?? 0))
  );
}

/** Hora BRT (0-23) de um instante. */
export function brtHourOf(d: Date): number {
  const brt = new Date(d.getTime() + BRT_OFFSET_HOURS * 3_600_000);
  return brt.getUTCHours();
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * PURA — aprende as janelas da conta a partir do histórico. Retorna as horas
 * BRT decimais ORDENADAS cronologicamente, ou null quando os dados não
 * sustentam aprendizado (o caller usa as janelas do nicho).
 *
 * `nicheWindows` completa quando os dados reais cobrem menos horários que
 * `targetCount` — as janelas do nicho que respeitam o gap entram no fim da
 * fila (exploração além do viés de exposição).
 */
export function pickLearnedWindows(
  rows: readonly EngagementRow[],
  opts: {
    nicheWindows: readonly number[];
    targetCount?: number;
    minTotal?: number;
    minPerBucket?: number;
    minGapHours?: number;
    minMedianScore?: number;
  }
): number[] | null {
  const {
    nicheWindows,
    targetCount = 3,
    minTotal = LEARN_MIN_TOTAL_POSTS,
    minPerBucket = LEARN_MIN_PER_BUCKET,
    minGapHours = LEARN_MIN_GAP_HOURS,
    minMedianScore = LEARN_MIN_MEDIAN_SCORE,
  } = opts;

  // Só posts com ALGUMA métrica coletada (linha zerada pode ser post recém-
  // publicado que o collect-insights ainda não visitou — score 0 enviesaria).
  const usable = rows.filter(
    (r) =>
      r.publishedAt instanceof Date &&
      (r.likes ?? r.comments ?? r.saves ?? r.shares) !== null
  );
  if (usable.length < minTotal) return null;

  const buckets = new Map<number, number[]>();
  for (const r of usable) {
    const h = brtHourOf(r.publishedAt);
    const arr = buckets.get(h) ?? [];
    arr.push(engagementScore(r));
    buckets.set(h, arr);
  }

  const ranked = [...buckets.entries()]
    .filter(([, scores]) => scores.length >= minPerBucket)
    .map(([hour, scores]) => ({
      hour,
      median: median(scores.sort((a, b) => a - b)),
      n: scores.length,
    }))
    // M-174b — piso de SINAL: bucket sem engajamento de verdade não elege
    // horário (conta com métricas rasas cai no nicho, nunca no ruído).
    .filter((b) => b.median >= minMedianScore)
    // Mediana desc; empate → mais amostra vence; empate de novo → hora menor
    // (determinístico).
    .sort((a, b) => b.median - a.median || b.n - a.n || a.hour - b.hour);

  if (ranked.length === 0) return null;

  const chosen: number[] = [];
  const fits = (h: number) =>
    chosen.every((c) => Math.abs(c - h) >= minGapHours);
  for (const b of ranked) {
    if (chosen.length >= targetCount) break;
    if (fits(b.hour)) chosen.push(b.hour);
  }
  // Completa com o nicho (exploração): só janelas que respeitam o gap.
  for (const w of nicheWindows) {
    if (chosen.length >= targetCount) break;
    if (fits(w)) chosen.push(w);
  }

  return chosen.sort((a, b) => a - b);
}

// ── M-230 — JANELAS V2: NORMALIZADAS POR FORMATO + EXPLORAÇÃO ──────────
// Problema do V1: o score de um horário é a mediana do engajamento ABSOLUTO,
// misturando formatos. Imagens com alcance 5 e um reel com alcance 145 no
// mesmo bucket dão mediana de imagem — o horário bom de reel "afunda" só
// porque imagens também saíram ali. E a exploração só acontece quando faltam
// dados (completa com o nicho), então o viés de exposição nunca é corrigido.
//
// V2 (determinístico, sem IA):
//   • métrica do post = alcance (reach) quando coletado, senão o
//     engagementScore; normalizada pela MEDIANA do MESMO formato (e da mesma
//     métrica) → 1,0 = "típico do formato"; 2,0 = o dobro do típico;
//   • formato cuja mediana fica abaixo do piso de sinal (M-174b) não entra —
//     dividir por quase-zero só amplifica ruído;
//   • buckets de 2h (0-2, 2-4, ...) acumulam amostra mais rápido que 1h; a
//     hora da janela é a mais frequente do bucket (empate → a menor);
//   • reserva UMA janela por dia para uma hora do nicho cujo bucket ainda não
//     tem amostra, escolhida pelo dia do ano (BRT) — rodízio determinístico
//     que expõe a conta a horários nunca testados;
//   • gap mínimo e piso anti-madrugada (M-190) respeitados na escolha.
// Rollout pela flag ADAPTIVE_WINDOWS_V2 (off | shadow | on) no enqueue.

/** M-230 — largura do bucket de horário no V2 (horas). */
export const LEARN_V2_BUCKET_HOURS = 2;

/** M-230 — linha do histórico com formato e alcance (para normalizar). */
export interface FormatEngagementRow extends EngagementRow {
  format: string;
  reach: number | null;
}

/** Dia do ano (1-366) no calendário BRT — semente da exploração M-230. */
export function brtDayOfYear(d: Date): number {
  const brt = new Date(d.getTime() + BRT_OFFSET_HOURS * 3_600_000);
  const start = Date.UTC(brt.getUTCFullYear(), 0, 1);
  return Math.floor((brt.getTime() - start) / 86_400_000) + 1;
}

/**
 * PURA — M-230: aprende janelas com score NORMALIZADO por formato e reserva
 * uma janela de exploração por dia. Mesmo contrato do V1: horas BRT
 * ordenadas cronologicamente, ou null quando os dados não sustentam
 * aprendizado (o caller usa o nicho).
 */
export function pickLearnedWindowsV2(
  rows: readonly FormatEngagementRow[],
  opts: {
    nicheWindows: readonly number[];
    now?: Date;
    targetCount?: number;
    minTotal?: number;
    minPerBucket?: number;
    minGapHours?: number;
    minMedianScore?: number;
    bucketHours?: number;
    /** Injetável nos testes (o default lê o piso M-190 do env). */
    isNightHour?: (h: number) => boolean;
  }
): number[] | null {
  const {
    nicheWindows,
    now = new Date(),
    targetCount = 3,
    minTotal = LEARN_MIN_TOTAL_POSTS,
    minPerBucket = LEARN_MIN_PER_BUCKET,
    minGapHours = LEARN_MIN_GAP_HOURS,
    minMedianScore = LEARN_MIN_MEDIAN_SCORE,
    bucketHours = LEARN_V2_BUCKET_HOURS,
    isNightHour = isNightFloorHour,
  } = opts;

  // Mesmo filtro do V1: só posts com ALGUMA métrica coletada.
  const usable = rows.filter(
    (r) =>
      r.publishedAt instanceof Date &&
      (r.reach ?? r.likes ?? r.comments ?? r.saves ?? r.shares) !== null
  );
  if (usable.length < minTotal) return null;

  // Métrica por post: alcance quando coletado, senão engajamento. A chave de
  // normalização inclui a métrica — alcance e engajamento não se comparam.
  const points = usable.map((r) => {
    const useReach = r.reach !== null && r.reach !== undefined;
    return {
      hour: brtHourOf(r.publishedAt),
      key: `${r.format}|${useReach ? "reach" : "eng"}`,
      value: useReach ? (r.reach as number) : engagementScore(r),
    };
  });

  const byKey = new Map<string, number[]>();
  for (const p of points) {
    const arr = byKey.get(p.key) ?? [];
    arr.push(p.value);
    byKey.set(p.key, arr);
  }
  const keyMedian = new Map<string, number>();
  for (const [k, vals] of byKey) {
    keyMedian.set(k, median([...vals].sort((a, b) => a - b)));
  }

  const bucketOf = (h: number) => Math.floor(h / bucketHours);
  // Buckets que JÁ têm qualquer amostra (a exploração mira o que falta).
  const sampledBuckets = new Set(points.map((p) => bucketOf(p.hour)));

  const buckets = new Map<number, { ratios: number[]; hours: number[] }>();
  for (const p of points) {
    const base = keyMedian.get(p.key) ?? 0;
    // M-174b no V2 — formato sem sinal de vida não é normalizável.
    if (base <= 0 || base < minMedianScore) continue;
    const b = bucketOf(p.hour);
    const entry = buckets.get(b) ?? { ratios: [], hours: [] };
    entry.ratios.push(p.value / base);
    entry.hours.push(p.hour);
    buckets.set(b, entry);
  }

  const modeHour = (hours: number[]): number => {
    const count = new Map<number, number>();
    for (const h of hours) count.set(h, (count.get(h) ?? 0) + 1);
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
  };

  const ranked = [...buckets.values()]
    .filter((e) => e.ratios.length >= minPerBucket)
    .map((e) => ({
      hour: modeHour(e.hours),
      score: median([...e.ratios].sort((a, b) => a - b)),
      n: e.ratios.length,
    }))
    // M-190 — hora de madrugada seria descartada no planPublishTimes; não
    // gasta vaga com ela.
    .filter((b) => !isNightHour(b.hour))
    // Score desc; empate → mais amostra; empate → hora menor (determinístico).
    .sort((a, b) => b.score - a.score || b.n - a.n || a.hour - b.hour);

  if (ranked.length === 0) return null;

  const chosen: number[] = [];
  const fits = (h: number) =>
    chosen.every((c) => Math.abs(c - h) >= minGapHours);

  // Reserva 1 vaga para exploração quando há mais de uma janela por dia.
  const explore = targetCount >= 2;
  const exploitSlots = explore ? targetCount - 1 : targetCount;
  for (const b of ranked) {
    if (chosen.length >= exploitSlots) break;
    if (fits(b.hour)) chosen.push(b.hour);
  }

  // Exploração: hora do nicho cujo bucket nunca foi amostrado, fora da
  // madrugada e respeitando o gap. Rodízio pelo dia do ano (BRT).
  if (explore && chosen.length < targetCount) {
    const candidates = [...new Set(nicheWindows)]
      .filter(
        (w) => !sampledBuckets.has(bucketOf(w)) && !isNightHour(w) && fits(w)
      )
      .sort((a, b) => a - b);
    if (candidates.length > 0) {
      chosen.push(candidates[brtDayOfYear(now) % candidates.length]);
    }
  }

  // Sem candidata de exploração, a vaga volta para o aprendizado e, por fim,
  // para o nicho (mesma completação do V1).
  for (const b of ranked) {
    if (chosen.length >= targetCount) break;
    if (fits(b.hour)) chosen.push(b.hour);
  }
  for (const w of nicheWindows) {
    if (chosen.length >= targetCount) break;
    if (!isNightHour(w) && fits(w)) chosen.push(w);
  }

  return chosen.sort((a, b) => a - b);
}

/** M-230 — modo de rollout das janelas V2 (env ADAPTIVE_WINDOWS_V2). */
export type AdaptiveWindowsMode = "off" | "shadow" | "on";
export const ADAPTIVE_WINDOWS_MODES: readonly AdaptiveWindowsMode[] = [
  "off",
  "shadow",
  "on",
];

/**
 * Carrega o histórico da conta e aprende as janelas. NUNCA lança: qualquer
 * falha → null (o caller usa as janelas do nicho). O client do banco é
 * importado dinamicamente (padrão market-intel) pra manter as funções puras
 * deste módulo testáveis sem DATABASE_URL.
 */
export async function loadLearnedWindows(
  socialAccountId: string,
  nicheWindows: readonly number[],
  // M-230 — "off" (default) mantém o V1 puro; "shadow" calcula e loga V1 e
  // V2 lado a lado e usa o V1; "on" usa o V2.
  opts: { mode?: AdaptiveWindowsMode; now?: Date } = {}
): Promise<number[] | null> {
  const { mode = "off", now = new Date() } = opts;
  try {
    const { db } = await import("../db/client.js");
    const { publications } = await import("../db/schema.js");
    const since = new Date(Date.now() - LEARN_LOOKBACK_DAYS * 86_400_000);
    const rows = await db
      .select({
        publishedAt: publications.publishedAt,
        likes: publications.likes,
        comments: publications.comments,
        saves: publications.saves,
        shares: publications.shares,
        format: publications.format,
        reach: publications.reach,
      })
      .from(publications)
      .where(
        and(
          eq(publications.socialAccountId, socialAccountId),
          eq(publications.status, "published"),
          isNotNull(publications.publishedAt),
          gte(publications.publishedAt, since)
        )
      );
    const history = rows.filter(
      (r): r is FormatEngagementRow & typeof r => r.publishedAt !== null
    );
    const v1 = pickLearnedWindows(history, { nicheWindows });
    let learned = v1;
    if (mode !== "off") {
      const v2 = pickLearnedWindowsV2(history, { nicheWindows, now });
      console.log(
        `[adaptive-windows] M-230 (${mode}): conta ${socialAccountId.slice(0, 8)} V1=[${v1?.join(", ") ?? "nicho"}] V2=[${v2?.join(", ") ?? "nicho"}] → usa ${mode === "on" ? "V2" : "V1"}`
      );
      if (mode === "on") learned = v2;
    }
    if (learned) {
      console.log(
        `[adaptive-windows] M-174: conta ${socialAccountId.slice(0, 8)} usa janelas APRENDIDAS [${learned.join(", ")}] (base: engajamento real)`
      );
    }
    return learned;
  } catch (err) {
    console.warn(
      `[adaptive-windows] aprendizado falhou (caindo nos picos do nicho): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}
