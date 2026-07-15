// src/intelligence/threads-performance.ts
//
// M-135 — LOOP DE ENGAJAMENTO do texto do Threads (mandato do fundador:
// "a melhoria contínua deve existir também para os textos do Threads, visando
// sempre os melhores resultados de engajamento").
//
// PORQUÊ: o gerador de texto era o único caminho SEM nenhum sinal de
// desempenho — recebia brief do dia + anti-repetição e mais nada. O loop
// fechado (pillarWeights/<performance_pulse>) existe só no pipeline visual e é
// agregado por formato/pilar; pro texto o que ensina é o CONCRETO: quais
// ganchos desta conta pararam o feed e quais morreram. Este módulo seleciona
// os textos publicados de melhor/pior engagement_rate REAL (coletado pelo
// collect-insights, M-110) e monta o bloco <threads_performance> que entra no
// systemPrompt (posição performancePulse do buildSystemPrompt).
//
// Regras de honestidade do sinal:
//   • só posts PUBLICADOS com métrica coletada (engagementRate not null);
//   • amostra mínima (MIN_SAMPLE) — com menos que isso o "melhor" é ruído
//     estatístico e viraria viés de 1 post → bloco NÃO emite (null);
//   • aprender o PADRÃO, nunca copiar: a instrução manda extrair estrutura/
//     tom/especificidade e proíbe reusar texto/tema (o <recent_content>
//     continua valendo por cima).
// Este arquivo é 100% PURO (testável sem DATABASE_URL) — o loader com banco
// vive em src/orchestration/performance-loader.ts (padrão da casa, mesmo split
// do computePerformanceProfile/loadPerformanceProfile).

export interface ThreadsTextPerfPost {
  caption: string;
  /** engagement_rate real da coluna (fração: interações / max(reach,1)). */
  engagementRate: number;
}

/** Últimos N textos publicados COM métrica que entram na análise. */
export const THREADS_PERF_SAMPLE_LIMIT = 30;
/** Abaixo disso o ranking é ruído (1 post "vencedor" por acaso) → sem bloco. */
const MIN_SAMPLE = 5;
const WINNERS_COUNT = 3;
const LOSERS_COUNT = 2;
/** Teto de chars por exemplo no prompt (posts têm HARD max 500 — compactamos). */
const EXAMPLE_MAX_CHARS = 180;

/**
 * PURA — separa vencedores (top por engagement) e perdedores (bottom). Retorna
 * null com amostra insuficiente (< minSample) — sinal fraco não vira instrução.
 * Vencedores e perdedores nunca se sobrepõem (fatias opostas do ranking; com
 * minSample >= WINNERS_COUNT + LOSERS_COUNT a interseção é impossível).
 */
export function pickThreadsWinnersAndLosers(
  posts: readonly ThreadsTextPerfPost[],
  opts?: { minSample?: number }
): { winners: ThreadsTextPerfPost[]; losers: ThreadsTextPerfPost[] } | null {
  // Piso IMPOSTO (review M-135): abaixo de winners+losers a interseção das
  // fatias seria possível e o mesmo post viraria exemplo a imitar E a evitar.
  const minSample = Math.max(
    opts?.minSample ?? MIN_SAMPLE,
    WINNERS_COUNT + LOSERS_COUNT
  );
  const usable = posts.filter(
    (p) => p.caption.trim().length > 0 && Number.isFinite(p.engagementRate)
  );
  if (usable.length < minSample) return null;
  const ranked = [...usable].sort((a, b) => b.engagementRate - a.engagementRate);
  const winners = ranked.slice(0, WINNERS_COUNT);
  // pior primeiro (ordem de leitura: "o que mais afundou").
  const losers = ranked.slice(-LOSERS_COUNT).reverse();
  // GUARDA DE VARIÂNCIA (review M-135, caso real do cold-start): conta nova
  // com 5 textos todos a 0.0% passava na amostra mínima e o ranking virava
  // artefato da ordem de leitura — os 3 mais recentes viravam "TOP PERFORMERS"
  // por sorte. Sem separação REAL entre o pior vencedor e o melhor perdedor,
  // o sinal é ruído → não emite (mesmo princípio do MIN_SAMPLE).
  const worstWinner = winners[winners.length - 1].engagementRate;
  const bestLoser = losers[losers.length - 1].engagementRate;
  if (worstWinner <= bestLoser) return null;
  return { winners, losers };
}

/** Compacta um post pra virar exemplo no prompt (1 linha, teto de chars). */
function compactExample(caption: string): string {
  const oneLine = caption.replace(/\s*\n+\s*/g, " / ").trim();
  return oneLine.length > EXAMPLE_MAX_CHARS
    ? `${oneLine.slice(0, EXAMPLE_MAX_CHARS - 1)}…`
    : oneLine;
}

/** Taxa em % legível (fração 0.042 → "4.2%"). */
function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

/**
 * PURA — monta o bloco <threads_performance> pro systemPrompt. Instrução em
 * inglês (padrão dos blocos do build-prompt), exemplos no idioma real dos
 * posts. Aprender o PADRÃO ≠ copiar: a regra de diversidade segue valendo.
 */
export function formatThreadsPerformanceForPrompt(split: {
  winners: ThreadsTextPerfPost[];
  losers: ThreadsTextPerfPost[];
}): string {
  const lines: string[] = [
    "<threads_performance>",
    "REAL engagement results from THIS account's recent Threads text posts (engagement rate = interactions / views). Use them to CALIBRATE the next post:",
    "TOP PERFORMERS — learn the PATTERN (structure, stance strength, specificity, tone). NEVER copy the text, hook or topic:",
    ...split.winners.map(
      (p, i) => `${i + 1}. (${pct(p.engagementRate)}) "${compactExample(p.caption)}"`
    ),
    "LOW PERFORMERS — the patterns below underperformed for this audience; avoid them:",
    ...split.losers.map(
      (p, i) => `${i + 1}. (${pct(p.engagementRate)}) "${compactExample(p.caption)}"`
    ),
    "The <recent_content> diversity rule still applies on top of this: never reuse a hook, tool, take or structure twice in a row.",
    "</threads_performance>",
  ];
  return lines.join("\n");
}

// ── Anti-clone determinístico (review M-135) ─────────────────────────────
// O <recent_content> cobre só os ~10 últimos posts por recência; um vencedor
// de 40 dias re-injetado EM TODA geração é um alvo permanente de cópia — e o
// prompt sozinho ("NEVER copy") não é garantia. Esta guarda PURA barra o
// quase-clone por sobreposição de vocabulário (Jaccard de palavras
// normalizadas): acima do limiar, o caller segura o post na fila humana.

/** Limiar de sobreposição (Jaccard) acima do qual é quase-clone. */
export const NEAR_CLONE_THRESHOLD = 0.6;

/** Normaliza pra comparação: minúsculas, sem acento/pontuação, palavras > 2. */
function overlapTokens(s: string): Set<string> {
  const words = s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
  return new Set(words);
}

/** PURA — similaridade Jaccard entre os vocabulários de dois textos. */
export function captionOverlap(a: string, b: string): number {
  const ta = overlapTokens(a);
  const tb = overlapTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const w of ta) if (tb.has(w)) inter++;
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

/**
 * PURA — o texto gerado é quase-clone de algum vencedor do bloco? Retorna o
 * vencedor clonado (pro log/nota) ou null.
 */
export function findNearClonedWinner(
  caption: string,
  winnerCaptions: readonly string[],
  threshold: number = NEAR_CLONE_THRESHOLD
): string | null {
  for (const w of winnerCaptions) {
    if (captionOverlap(caption, w) >= threshold) return w;
  }
  return null;
}
