// src/intelligence/outlier-series.ts
//
// M-141 (CÉREBRO VIRAL) — MECÂNICA DE SÉRIE: quando um post da conta atinge
// ≥3x a baseline de alcance, a ESTRUTURA dele vira template e o motor gera o
// próximo episódio (mesmo formato/pilar/estrutura, tema NOVO).
//
// EVIDÊNCIA (referencias/internas/cerebro-viral-2026.md): é a única mecânica
// 0→100k documentada em todos os casos estudados — Deschamps: episódio "#1"
// fez 34x a mediana do canal e o "#2" ainda fez 10,5x; caso sistematizado de
// mineração de outlier: +280% de média de views. Série numerada > variação
// aleatória: o algoritmo e a audiência reconhecem o padrão.
//
// Este arquivo é 100% PURO (testável sem DATABASE_URL) — o loader com banco
// vive em src/orchestration/performance-loader.ts (padrão da casa).

export interface OutlierCandidatePost {
  caption: string | null;
  format: string;
  pillar: string | null;
  reach: number | null;
}

/** Post vira outlier quando o alcance é ≥ este múltiplo da mediana da conta. */
export const OUTLIER_RATIO_THRESHOLD = 3;
/** Amostra mínima com alcance medido — abaixo disso a mediana é ruído. */
const MIN_SAMPLE = 5;
/** review M-141 — piso ABSOLUTO: em conta recém-criada, 90 views vs mediana de
 *  20 daria "4,5x" sem nenhum sinal real. Sem alcance de verdade, sem série. */
export const OUTLIER_MIN_REACH = 300;
export const OUTLIER_MIN_MEDIAN = 50;

export interface OutlierTemplate {
  /** 1ª linha do post outlier (o gancho — a "cara" da série). */
  hook: string;
  format: string;
  pillar: string | null;
  /** reach do outlier / mediana da conta (arredondado, pro log/prompt). */
  ratio: number;
}

/**
 * PURA — detecta o post outlier mais forte da amostra: alcance ≥3x a MEDIANA
 * DO PRÓPRIO FORMATO (review M-141: reel alcança +36% que carrossel por
 * estrutura — mediana mista fabricava falso outlier na transição de mix).
 * Cada formato compara consigo mesmo e exige amostra própria (≥5), mediana
 * mínima e piso absoluto de alcance. Retorna o outlier de maior ratio entre
 * os formatos, ou null (sinal fraco não vira diretiva).
 */
export function detectOutlierTemplate(
  posts: readonly OutlierCandidatePost[]
): OutlierTemplate | null {
  const usable = posts.filter(
    (p): p is OutlierCandidatePost & { reach: number } =>
      typeof p.reach === "number" && p.reach > 0 && !!(p.caption ?? "").trim()
  );

  const byFormat = new Map<string, (OutlierCandidatePost & { reach: number })[]>();
  for (const p of usable) {
    const list = byFormat.get(p.format) ?? [];
    list.push(p);
    byFormat.set(p.format, list);
  }

  let best: OutlierTemplate | null = null;
  for (const group of byFormat.values()) {
    if (group.length < MIN_SAMPLE) continue;
    const sorted = [...group].sort((a, b) => a.reach - b.reach);
    const median = sorted[Math.floor(sorted.length / 2)].reach;
    if (median < OUTLIER_MIN_MEDIAN) continue;
    const top = sorted[sorted.length - 1];
    if (top.reach < OUTLIER_MIN_REACH) continue;
    const ratio = top.reach / median;
    if (ratio < OUTLIER_RATIO_THRESHOLD) continue;

    const hook =
      (top.caption ?? "")
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean) ?? "";
    if (!hook) continue;

    if (!best || ratio > best.ratio) {
      best = {
        hook: hook.slice(0, 160),
        format: top.format,
        pillar: top.pillar,
        ratio: Math.round(ratio * 10) / 10,
      };
    }
  }
  return best;
}

/**
 * PURA (review M-141) — o gancho já é um EPISÓDIO de série ("#2", "parte 3",
 * "episódio 4")? Usado pelo loader como COOLDOWN: se o post visual mais
 * recente da conta já é episódio, a diretiva pausa um ciclo — série alternada
 * com conteúdo livre, nunca feed 100% série nem "#2" duplicado colado.
 */
export function hasEpisodeMarker(text: string): boolean {
  return /(?:#|n[º°]\s*|ep\.?\s*|epis[oó]dio\s+)\d+|parte\s+\d+/i.test(text);
}

/**
 * PURA — monta a diretiva <series_directive> pro systemPrompt. Instrução em
 * inglês (padrão dos blocos), gancho no idioma real do post. NUNCA copiar o
 * texto: replicar a ESTRUTURA com tema novo (a regra de diversidade continua
 * valendo por cima).
 */
export function formatSeriesDirective(t: OutlierTemplate): string {
  // review M-141 — PONTE DE VOCABULÁRIO: publications.format guarda o
  // PRODUZIDO ("reel"), mas o gerador é forçado a emitir "video" (rodízio).
  // Sem o mapeamento, a instrução "same format reel... else ignore" fazia o
  // modelo IGNORAR a diretiva exatamente no formato dominante do mix.
  const genFormat = t.format === "reel" ? "video" : t.format;
  return [
    "<series_directive>",
    `PROVEN OUTLIER ON THIS ACCOUNT (M-141 series mechanic): a "${genFormat}" post${t.format === "reel" ? " (a narrated reel)" : ""} opening with "${t.hook}" reached ${t.ratio}x this account's median reach for that format. When a structure beats the baseline by 3x+, the winning move (measured: episode #1 34x → episode #2 still 10.5x) is to turn it into a NUMBERED SERIES.`,
    `If today's assignment is compatible (same format "${genFormat}"${t.pillar ? `, pillar "${t.pillar}"` : ""}), create the NEXT EPISODE: REPLICATE the structure, rhythm and hook SHAPE of that post with a COMPLETELY NEW topic — and make the series visible with an episode marker. CHECK <recent_content> for the latest episode number and CONTINUE the numbering (if "#2" already exists, this is "#3" — never restart). NEVER copy the text or the topic itself (the <recent_content> diversity rule still applies). If the assignment is a different format, ignore this directive.`,
    "</series_directive>",
  ].join("\n");
}
