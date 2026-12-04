/**
 * post-marks — Fase 15 (M-272): MARCAS DA MARCA POR POST (Playbook §8.11).
 *
 * Valores aceitos e normalização das colunas novas de `publications`
 * (migração 0026). Espelho no painel: web/lib/post-marks.ts — manter em
 * sincronia, como o schema.
 *
 * Regra da casa: marca inválida NUNCA derruba a criação do post; vira null
 * (e o relatório diz "sem linha"). O robô não chuta a linha editorial.
 *
 * PURO e testável.
 */

/**
 * As linhas editoriais da marca (RB09). M-276 — Playbook v1.1 (fase sem
 * avatar): `por_tras_robo` ("Por trás do robô") ocupa as vagas de `por_tras`
 * ("Por trás do avatar"), que fica dormente mas segue aceita (volta com o
 * degrau 2).
 */
export const BRAND_LINES = ["demo", "noticia", "do_zero", "por_tras", "por_tras_robo"] as const;
export type BrandLine = (typeof BRAND_LINES)[number];

/**
 * Moldes de abertura (Playbook §4.2): os 8 aprovados (decisão 12 do dono) e,
 * M-276, os da fase sem avatar (v1.1): D2s e Z2s (versões sem avatar do D2 e
 * do Z2) e PR1/PR2 (Por trás do robô). P1 e P2 dormem, mas seguem aceitos.
 */
export const OPENING_MOLDS = [
  "D1",
  "D2",
  "D2s",
  "N1",
  "N2",
  "Z1",
  "Z2",
  "Z2s",
  "P1",
  "P2",
  "PR1",
  "PR2",
] as const;
export type OpeningMold = (typeof OPENING_MOLDS)[number];

/** A linha de cada molde (a 1ª letra do ID). */
export const MOLD_LINE: Record<OpeningMold, BrandLine> = {
  D1: "demo",
  D2: "demo",
  D2s: "demo",
  N1: "noticia",
  N2: "noticia",
  Z1: "do_zero",
  Z2: "do_zero",
  Z2s: "do_zero",
  P1: "por_tras",
  P2: "por_tras",
  PR1: "por_tras_robo",
  PR2: "por_tras_robo",
};

/** Tipos de semente real (RB01). */
export const SEED_TYPES = ["noticia", "lancamento", "outlier_terceiro", "bastidor"] as const;
export type SeedType = (typeof SEED_TYPES)[number];

/** Relação comercial do post (RB13, RB32–RB37). */
export const COMMERCIAL_KINDS = ["nenhum", "afiliado", "publi", "recebido"] as const;
export type CommercialKind = (typeof COMMERCIAL_KINDS)[number];

export interface PostMarksInput {
  brandLine?: unknown;
  openingMold?: unknown;
  seedType?: unknown;
  seedUrl?: unknown;
  sourceUrl?: unknown;
  seriesName?: unknown;
  episodeNumber?: unknown;
  hasAiAvatar?: unknown;
  commercial?: unknown;
  affiliateProgram?: unknown;
}

export interface PostMarks {
  brandLine: BrandLine | null;
  openingMold: OpeningMold | null;
  seedType: SeedType | null;
  seedUrl: string | null;
  sourceUrl: string | null;
  seriesName: string | null;
  episodeNumber: number | null;
  hasAiAvatar: boolean;
  commercial: CommercialKind;
  affiliateProgram: string | null;
}

const pick = <T extends string>(allowed: readonly T[], v: unknown): T | null => {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return (allowed as readonly string[]).includes(t) ? (t as T) : null;
};

const shortText = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.trim().replace(/\s+/g, " ");
  return t ? t.slice(0, max) : null;
};

/** Só http(s); qualquer outra coisa vira null. */
export function normalizeUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Normaliza as marcas. Regras de coerência:
 *   - molde de uma linha e linha diferente informada → o molde cai (a linha
 *     dita pelo dono vale); sem linha, o molde define a linha;
 *   - episódio só com série, inteiro de 1 a 999;
 *   - programa de afiliado só com `commercial` = afiliado.
 */
export function normalizePostMarks(input: PostMarksInput): PostMarks {
  let brandLine = pick(BRAND_LINES, input.brandLine);
  let openingMold = pick(OPENING_MOLDS, input.openingMold);
  if (openingMold) {
    const moldLine = MOLD_LINE[openingMold];
    if (brandLine && brandLine !== moldLine) openingMold = null;
    else brandLine = moldLine;
  }

  const seriesName = shortText(input.seriesName, 80);
  let episodeNumber: number | null = null;
  if (seriesName) {
    const n =
      typeof input.episodeNumber === "number"
        ? input.episodeNumber
        : typeof input.episodeNumber === "string" && input.episodeNumber.trim() !== ""
          ? Number(input.episodeNumber)
          : NaN;
    if (Number.isInteger(n) && n >= 1 && n <= 999) episodeNumber = n;
  }

  const commercial = pick(COMMERCIAL_KINDS, input.commercial) ?? "nenhum";
  const affiliateProgram =
    commercial === "afiliado" ? shortText(input.affiliateProgram, 40) : null;

  return {
    brandLine,
    openingMold,
    seedType: pick(SEED_TYPES, input.seedType),
    seedUrl: normalizeUrl(input.seedUrl) ?? shortText(input.seedUrl, 200),
    sourceUrl: normalizeUrl(input.sourceUrl),
    seriesName,
    episodeNumber,
    hasAiAvatar: input.hasAiAvatar === true || input.hasAiAvatar === "true" || input.hasAiAvatar === "on",
    commercial,
    affiliateProgram,
  };
}

/**
 * Marcas que o robô SABE dos posts montados a partir do radar (tweet-reel e
 * tweet-print): a semente é o post viral de terceiro (RB03: semente, nunca
 * fonte). A linha fica vazia de propósito (decisão do dono, 04/12/2026).
 */
export function radarSeedMarks(sourceUrl: string | null | undefined): {
  seedType: SeedType;
  seedUrl: string | null;
} {
  return { seedType: "outlier_terceiro", seedUrl: normalizeUrl(sourceUrl) };
}
