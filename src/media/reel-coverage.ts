// src/media/reel-coverage.ts
//
// M-127 #cobertura-total — RÉGUA DE COBERTURA VISUAL do reel v5 (mata o
// "carrossel em movimento").
//
// MANDATO DO FUNDADOR (2026-07-15): os reels saíam como "os mesmos slides dos
// carrosséis formando um vídeo". A causa estrutural: a régua M-112 exigia
// visual real em só METADE das cenas de conteúdo, e WORDMARK (o nome da
// ferramenta em texto) contava como prova — então um reel passava com várias
// cenas que eram só manchete sobre o gradiente da marca (um slide estático de
// 4-8s cada). A régua nova exige mídia REAL (vídeo de b-roll OU imagem/
// screenshot específica) em TODAS as cenas de conteúdo; ícone/wordmark/
// gradiente NÃO contam — são tipografia, não prova.
//
// Reprovou → o video-task aborta com PROOF_FAIL e o produce-media (M-86) troca
// o post por IMAGEM com o mesmo roteiro (doutrina: reel fraco não publica;
// imagem boa > reel de slides).
//
// Kill-switch REEL_REQUIRE_FULL_COVERAGE=off volta à régua antiga (metade,
// wordmark contando) pra recuo rápido em prod sem deploy de código.
//
// PURO e determinístico — vive fora do video-task pra ser testável sem rede.

import type { AnimScene } from "./reel-template.js";

/** Veredito da régua de cobertura visual (M-127). */
export interface ReelCoverageVerdict {
  /** true = o reel pode seguir; false = degrada pra imagem (PROOF_FAIL). */
  ok: boolean;
  /** Cenas de conteúdo COM prova válida (segundo a régua ativa). */
  withProof: number;
  /** Total de cenas de conteúdo avaliadas (exclui capa e CTA). */
  total: number;
  /** Índices ORIGINAIS das cenas de conteúdo sem prova (p/ log acionável). */
  missing: number[];
  /** Régua aplicada: "total" (M-127, toda cena) ou "metade" (legado M-112). */
  rule: "total" | "metade";
}

/**
 * M-127 — a cobertura TOTAL está ligada? Default ON (mandato do fundador);
 * REEL_REQUIRE_FULL_COVERAGE=off religa a régua antiga (metade + wordmark).
 * Mesma convenção on/off dos vizinhos (REEL_ANIM_VISUALS, REEL_RED_HOOK). PURA
 * sobre o argumento — o default lê a env no MOMENTO da chamada (testável).
 */
export function requireFullCoverage(
  raw: string | undefined = process.env.REEL_REQUIRE_FULL_COVERAGE
): boolean {
  return (raw ?? "on").trim().toLowerCase() !== "off";
}

/**
 * M-127 #cobertura-total — avalia a prova visual das cenas de CONTEÚDO
 * (excluindo capa = cena 0 e CTA = última; n<=2 → não há claim a provar, régua
 * não se aplica — mesmo contrato explícito do M-112).
 *
 * Régua NOVA (requireFull=true, default): prova = vídeo de b-roll OU imagem
 * (screenshot/Gemini). Wordmark e ícone NÃO contam (texto sobre gradiente é
 * exatamente o "slide" que o mandato veta). QUALQUER cena de conteúdo sem
 * prova → reprovado.
 *
 * Régua LEGADA (requireFull=false, kill-switch): prova = vídeo OU imagem OU
 * wordmark; reprova só quando MENOS DA METADE das cenas de conteúdo tem prova
 * (comportamento M-112 preservado byte a byte pra recuo rápido).
 */
export function assessReelCoverage(
  scenes: ReadonlyArray<Pick<AnimScene, "video" | "image" | "wordmark">>,
  requireFull: boolean
): ReelCoverageVerdict {
  const end = Math.max(1, scenes.length - 1);
  const missing: number[] = [];
  let withProof = 0;
  let total = 0;
  for (let i = 1; i < end; i++) {
    total++;
    const s = scenes[i];
    const realMedia = !!(s.video || s.image); // mídia de verdade (M-127)
    const proved = requireFull ? realMedia : realMedia || !!s.wordmark;
    if (proved) withProof++;
    else missing.push(i);
  }
  const ok = requireFull ? missing.length === 0 : withProof * 2 >= total;
  return {
    ok,
    withProof,
    total,
    missing,
    rule: requireFull ? "total" : "metade",
  };
}
