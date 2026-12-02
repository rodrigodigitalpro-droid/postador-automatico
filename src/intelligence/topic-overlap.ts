// src/intelligence/topic-overlap.ts
//
// M-185 — ANTI-REPETIÇÃO DE ASSUNTO NO RADAR.
//
// PROBLEMA REAL (queixa do fundador 26/07/2026):
//   25/07 PUBLICADO (carousel): "NVIDIA e Jensen Huang fazem um apelo crucial
//     pela IA aberta! A empresa assinou u..."
//   26/07 APROVADO   (carousel): "A primeira postagem de Jensen Huang no X é
//     um marco pela IA aberta! NVIDIA, Meta..."
// MESMO TEMA em 24h. Os dois nasceram do RADAR: candidatos diferentes da
// watchlist do X sobre o MESMO evento — a coalizão de IA aberta — entraram
// porque a dedup era SÓ por sourceUrl.
//
// SOLUÇÃO: antes de escolher um candidato do radar pro slot, comparar o
// ASSUNTO dele com os posts recentes (publicados + agendados) via sobreposição
// de ENTIDADES/termos fortes (nomes próprios, marcas, siglas). Sobreposição
// alta = mesmo assunto = pula o candidato.
//
// ALGORITMO: DETERMINÍSTICO (zero chamada de IA — é decisão de fila, roda a
// cada slot). Normaliza texto → extrai tokens fortes (sem stopwords PT-BR/EN)
// → mede interseção Jaccard sobre os tokens. Limiar: 0.25 (1 em 4 tokens
// fortes em comum = mesmo assunto). Documentado abaixo; ajuste com log.
//
// JANELA: últimos 5 dias (publicados + agendados). Justificativa: 5 dias
// cobre o ciclo de vida de um trending (2-3 dias de pico + 1-2 dias de
// cauda); além de 5 dias, o mesmo assunto com ângulo novo É diversidade.
//
// Este módulo é PURO: sem I/O, sem db, sem IA. Testável em isolamento.

/** Janela de proteção contra repetição de assunto (dias). */
export const TOPIC_OVERLAP_WINDOW_DAYS = 5;

/**
 * Limiar de Jaccard para considerar "mesmo assunto".
 *
 * Jaccard = |A ∩ B| / |A ∪ B|, onde A e B são sets de tokens fortes.
 * 0.25 significa que 25% dos tokens únicos combinados são comuns — na
 * prática, 1-2 entidades compartilhadas (ex.: "jensen huang" + "nvidia"
 * colidindo com "ia aberta" em ambos) num texto curto de 10-15 tokens.
 * Calibrado com o caso real: os dois posts do fundador têm Jaccard ≈ 0.45
 * (bem acima do limiar). Posts claramente diferentes têm Jaccard < 0.10.
 */
export const TOPIC_OVERLAP_THRESHOLD = 0.25;

// ────────────────────────────────────────────────────────────────
// STOPWORDS PT-BR e EN (os tokens mais comuns que NÃO carregam
// assunto). Pequenos de propósito: só as palavras com risco REAL de
// criar falso positivo num texto de 10-25 palavras.
// ────────────────────────────────────────────────────────────────
const STOPWORDS = new Set([
  // PT-BR — funcionais
  "a", "o", "as", "os", "e", "de", "da", "do", "das", "dos",
  "em", "na", "no", "nas", "nos", "um", "uma", "uns", "umas",
  "por", "para", "com", "ao", "aos", "se", "que", "mas", "ou",
  "pelo", "pela", "pelos", "pelas", "como", "mais", "ja", "so",
  "pode", "vai", "vem", "foi", "sao", "tem", "ter", "ser", "esta",
  "esse", "essa", "este", "nao", "sim", "seu", "sua", "seus", "suas",
  "novo", "nova", "novos", "novas", "ate", "agora", "aqui",
  "isso", "isto", "eles", "elas", "ele", "ela", "voce", "nos",
  "muito", "bem", "vez", "todo", "toda", "todos", "todas",
  // EN — funcionais
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to",
  "for", "of", "with", "by", "from", "is", "are", "was", "were",
  "has", "have", "had", "be", "been", "it", "its", "this", "that",
  "these", "those", "as", "not", "no", "so", "if", "can", "will",
  "do", "does", "did", "new", "now", "all", "how", "what", "why",
  "when", "who", "we", "he", "she", "they", "you", "i", "my",
  "your", "his", "her", "our", "their", "here", "there", "more",
  "just", "also", "about", "into", "than", "then", "first", "last",
  // Palavras de nicho que aparecem em quase todo post de IA (não diferenciam)
  "ia", "ai", "inteligencia", "intelligence", "artificial", "tecnologia",
  "technology", "modelo", "model", "post", "publicacao", "lancamento",
]);

/**
 * Normaliza um texto pra comparação de assunto. PURA.
 *
 * Etapas:
 * 1. Lowercase.
 * 2. Remove acentos (NFD + remoção de combiners).
 * 3. Troca pontuação e símbolos por espaço (exceto traço interno de nomes).
 * 4. Tokeniza por espaço.
 * 5. Remove stopwords e tokens muito curtos (≤ 2 chars).
 * 6. Desduplicação mantendo ordem de aparição.
 *
 * Retorna array de tokens "fortes" (nomes, marcas, termos específicos).
 */
export function extractStrongTokens(text: string): string[] {
  const normalized = text
    .toLowerCase()
    // Remove acentos: decompõe em NFD e joga fora os marcadores de combinação.
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    // Troca qualquer char que não seja letra, número ou traço por espaço.
    .replace(/[^a-z0-9-]+/g, " ")
    .trim();

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of tokens) {
    // Descarta tokens curtos (artigos, preposições escapados) e stopwords.
    if (tok.length <= 2) continue;
    if (STOPWORDS.has(tok)) continue;
    if (seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

/**
 * Similaridade de Jaccard entre dois sets de tokens. PURA.
 * Retorna 0.0 quando ambos estão vazios (sem tokens fortes = sem assunto
 * identificável = não colidem — comportamento conservador: não bloqueia).
 */
export function jaccardSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let intersection = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Verifica se o TEXTO DE UM CANDIDATO DO RADAR colide com o assunto de
 * QUALQUER post recente da conta. PURA: recebe os textos prontos (sem I/O).
 *
 * Retorna:
 *   - `collides: true` + `collidingPost` com o texto do post que colidiu.
 *   - `collides: false` quando não há sobreposição alta.
 *
 * Uso:
 *   - `candidateText`: título/sugerida do candidato do radar.
 *   - `recentCaptions`: legendas dos posts publicados/agendados dos últimos
 *     TOPIC_OVERLAP_WINDOW_DAYS dias.
 */
export function detectTopicOverlap(
  candidateText: string,
  recentCaptions: string[]
): { collides: boolean; collidingCaption?: string; score?: number } {
  const candTokens = extractStrongTokens(candidateText);
  // Sem tokens fortes no candidato = não conseguimos identificar assunto =
  // não bloqueamos (conservador: melhor publicar repetido que ficar vazio).
  if (candTokens.length === 0) return { collides: false };

  for (const caption of recentCaptions) {
    const recTokens = extractStrongTokens(caption);
    if (recTokens.length === 0) continue;
    const sim = jaccardSimilarity(candTokens, recTokens);
    if (sim >= TOPIC_OVERLAP_THRESHOLD) {
      return { collides: true, collidingCaption: caption, score: sim };
    }
  }
  return { collides: false };
}

/**
 * Agrupa candidatos do radar por ASSUNTO e retorna só o MELHOR de cada grupo
 * (maior score). Os demais são "duplicatas de assunto" dentro do lote.
 *
 * M-185 — DIVERSIDADE DENTRO DA VARREDURA: quando a watchlist traz N posts
 * sobre o MESMO evento (caso real: vários sobre a coalizão de IA aberta),
 * todos entrariam como candidatos distintos (URLs distintas). Este groupBy
 * mantém só o de maior score por assunto; os demais recebem uma razão de
 * dismissal legível no log.
 *
 * Fase 14 (1d) — COMPARADOR OPCIONAL. "Melhor" era sempre o maior `score`
 * cru (as views): entre dois posts sobre o mesmo evento ganhava o que juntou
 * mais views, mesmo que tivesse dois dias e o outro, três horas. Quem chama
 * pode dizer o que é melhor — a varredura do dono passa a pré-nota
 * (compararPorPreScore, em radar-prescore.ts). Sem o comparador vale o maior
 * score, como antes.
 *
 * @param candidates - Lista com `title` e `score` (shape mínimo do candidato).
 * @param compare - Opcional: POSITIVO quando `a` é melhor que `b`. No empate
 *   (0) fica o que já estava no grupo.
 * @returns `{ winners, dismissed }` onde `winners` tem ≤ 1 por grupo de
 *   assunto e `dismissed` lista os descartados com motivo.
 */
export function groupByTopic<
  T extends { title: string | null; score: number; sourceUrl: string },
>(
  candidates: T[],
  compare: (a: T, b: T) => number = (a, b) => a.score - b.score
): {
  winners: T[];
  dismissed: Array<{ candidate: T; reason: string; winnerUrl: string }>;
} {
  const winners: T[] = [];
  const dismissed: Array<{
    candidate: T;
    reason: string;
    winnerUrl: string;
  }> = [];

  for (const candidate of candidates) {
    const candTokens = extractStrongTokens(candidate.title ?? "");
    // Sem tokens identificáveis: entra sempre (conservador — não descarta o
    // que não conseguimos classificar).
    if (candTokens.length === 0) {
      winners.push(candidate);
      continue;
    }

    // Procura se algum winner já representa este assunto.
    let grouped = false;
    for (let i = 0; i < winners.length; i++) {
      const winnerTokens = extractStrongTokens(winners[i].title ?? "");
      const sim = jaccardSimilarity(candTokens, winnerTokens);
      if (sim >= TOPIC_OVERLAP_THRESHOLD) {
        // Mesmo assunto: mantém o MELHOR (maior score, ou o que o comparador
        // de quem chamou disser).
        if (compare(candidate, winners[i]) > 0) {
          // O winner atual sai pra dismissed e o candidato entra.
          dismissed.push({
            candidate: winners[i],
            reason: `assunto duplicado: candidato de maior score encontrado (${candidate.sourceUrl}) — Jaccard ${sim.toFixed(2)}`,
            winnerUrl: candidate.sourceUrl,
          });
          winners[i] = candidate;
        } else {
          // O candidato atual perde para o winner existente.
          dismissed.push({
            candidate,
            reason: `assunto duplicado: ja existe candidato melhor sobre isto (${winners[i].sourceUrl}) — Jaccard ${sim.toFixed(2)}`,
            winnerUrl: winners[i].sourceUrl,
          });
        }
        grouped = true;
        break;
      }
    }

    if (!grouped) {
      winners.push(candidate);
    }
  }

  return { winners, dismissed };
}
