// src/media/image-relevance.ts
//
// M-105 — RELEVÂNCIA DE IMAGEM DE STOCK (módulo PURO, sem rede).
//
// Extrai a lógica de defesa contra foto INCOERENTE (denylist + ranking por
// relevância + score) para ser COMPARTILHADA pelas fontes de stock do carrossel
// (Pixabay/Pexels). Espelha o que o broll-fetcher (M-79) já faz com clipes de
// vídeo, mas exposto de forma genérica para reuso.
//
// Por que este módulo existe (M-98): quando o carrossel pega uma foto de stock
// só por keyword, entra a "mesa pra geladeira" — imagem certa na palavra, errada
// no assunto. A defesa é a mesma do b-roll: (1) DENYLIST dura (animal/natureza
// nunca), (2) RANKING por palavras compartilhadas query↔tags e (3) um PISO de
// score que faz a fonte DESISTIR (retornar null) quando o topo não casa — melhor
// o gradiente da marca do que uma foto errada.

// NOTE: a lista abaixo ESPELHA (é uma cópia estática de) BROLL_DENY em
// src/media/broll-fetcher.ts (M-79). Duplicamos de propósito para NÃO importar do
// broll-fetcher e assim NÃO acoplar/arriscar os testes do M-79; a lista é estática
// e raramente muda — se um dia mudar, atualize os dois pontos juntos.
export const STOCK_DENY: string[] = [
  "animal", "animals", "bird", "birds", "wildlife", "cat", "cats", "dog",
  "dogs", "puppy", "kitten", "horse", "insect", "butterfly", "bee", "fish",
  "duck", "deer", "wolf", "lion", "tiger", "elephant", "pet", "pets",
  "nature", "forest", "jungle", "mountain", "mountains", "hill", "hills",
  "river", "lake", "ocean", "sea", "beach", "waterfall", "wave", "waves",
  "sunset", "sunrise", "sky", "clouds", "landscape", "scenery", "camping",
  "hiking", "flower", "flowers", "plant", "plants", "tree", "trees", "leaf",
  "leaves", "grass", "wild", "safari", "garden", "meadow", "field",
  // M-106 #1 — clichês visuais de IA que o PRÓPRIO prompt do Gemini proíbe
  // (buildBackgroundPrompt), mas que entravam pelo stock: chuva de binário
  // estilo Matrix (visto no slide "por que sumiu" do Fable 5), robô humanoide,
  // cérebro. "android" fica FORA de propósito (casaria foto legítima de celular).
  "robot", "robots", "cyborg", "humanoid", "brain", "matrix", "binary",
  "hologram",
  // M-122 — foto de LOGO/MARCA DE TERCEIRO como fundo (caso real: logo gigante
  // do WordPress numa capa sobre ferramentas de IA). Foto de banco cujo assunto
  // é um logo/marca quase nunca é o fundo certo — e estampa marca alheia no
  // post. As tags dessas fotos carregam esses termos.
  "logo", "logos", "trademark", "emblem", "wordpress", "woocommerce",
  "facebook", "twitter", "signage",
  // M-147 — METÁFORA VISUAL/objeto anacrônico (caso real 16/07: MÁQUINA DE
  // ESCREVER num slide sobre prompts e COGUMELO num slide sobre organizar
  // ideias — post de IA não é ilustrado por objeto de 1950 nem por fungo).
  "typewriter", "vintage", "retro", "antique", "classic", "mushroom",
  "mushrooms", "fungus", "fungi", "chess", "gramophone", "compass",
  "lighthouse", "hourglass", "maze", "labyrinth", "puzzle",
];

/**
 * M-106 #1 — palavras GENÉRICAS demais para sustentar o piso sozinhas: foi por
 * "technology" que um screenshot de JOGO DE PUZZLE passou pra um slide sobre
 * rollout de modelo de IA, e um ônibus espacial da NASA passou pra capa de IA.
 * Elas ainda CONTAM no score total (ajudam a rankear), mas o piso exige ao
 * menos 1 palavra FORTE casada (strongScore >= 1).
 */
export const WEAK_TERMS = new Set([
  "technology", "tech", "digital", "computer", "computers", "modern",
  "business", "abstract", "background", "design", "concept", "online",
  "internet", "electronic", "electronics", "device", "devices", "screen",
  "closeup", "close", "dark", "light", "blue", "black", "white", "colorful",
]);

/**
 * M-106 #1 — score FORTE: overlap query↔tags EXCLUINDO os termos genéricos.
 * O piso do stock passa a exigir relevanceScore >= minScore E strongScore >= 1
 * — mata o match de 1 palavra-curinga sem cair na armadilha de ancorar no
 * título em português (tags de stock são EN; título PT nunca casaria). PURA.
 */
export function strongScore(
  tags: string | undefined,
  query: string | undefined
): number {
  const qWords = contentWords(query ?? "").filter((w) => !WEAK_TERMS.has(w));
  if (qWords.length === 0) return 0;
  const tagWords = new Set(contentWords(tags ?? ""));
  return qWords.reduce((n, w) => n + (tagWords.has(w) ? 1 : 0), 0);
}

/** Alguma tag do item bate na denylist? (palavra inteira, minúsculo). */
export function hasDeniedTag(tags: string | undefined): boolean {
  const t = (tags ?? "").toLowerCase();
  return STOCK_DENY.some((bad) => new RegExp(`\\b${bad}\\b`).test(t));
}

/**
 * M-147 — GUARDA DA PRÓPRIA QUERY (a lição do cogumelo/typewriter, 16/07):
 * quando a IA emite uma slideQuery METAFÓRICA ("vintage typewriter" pra um
 * slide sobre prompts), o piso de relevância CONFIRMA o erro — as tags da
 * foto casam perfeitamente com a query errada. O prompt já proíbe metáfora,
 * mas o modelo desobedece (especialmente o fallback do 429). A defesa
 * determinística: query contendo termo da denylist NUNCA chega no stock —
 * o slide cai pro Gemini sob medida ou pro gradiente da marca. PURA.
 */
export function isBadStockQuery(query: string | undefined): boolean {
  const words = new Set(contentWords(query ?? ""));
  if (words.size === 0) return false;
  return STOCK_DENY.some((bad) => words.has(bad));
}

/**
 * Palavras de conteúdo (≥3 letras) de um texto, em minúsculo. PURA. 3 letras
 * (não 4) para casar termos de tech curtos e MUITO relevantes: app, web, bot,
 * gpu, api, iot, dev. O PISO de score + a denylist cuidam do ruído de eventuais
 * stopwords curtas (queries são 2-4 palavras concretas, sem "the/and").
 */
export function contentWords(s: string): string[] {
  return (s.toLowerCase().match(/[a-z]{3,}/g) ?? []) as string[];
}

/**
 * Score de relevância de UM item: nº de palavras de conteúdo (>3 letras)
 * compartilhadas entre a `query` (o que o slide quer mostrar) e as `tags` do
 * item. Query vazia → 0. PURA (mesma métrica do rankByRelevance do broll).
 */
export function relevanceScore(
  tags: string | undefined,
  query: string | undefined
): number {
  const qWords = contentWords(query ?? "");
  if (qWords.length === 0) return 0;
  const tagWords = new Set(contentWords(tags ?? ""));
  return qWords.reduce((n, w) => n + (tagWords.has(w) ? 1 : 0), 0);
}

/**
 * Rankeia o pool por RELEVÂNCIA à query: mais palavras compartilhadas → mais no
 * topo. Estável (não embaralha empates — mantém a ordem original por índice).
 * Query vazia → pool inalterado. Genérico e PURO (espelha broll-fetcher M-79).
 */
export function rankByRelevance<T extends { tags?: string }>(
  pool: T[],
  query: string | undefined
): T[] {
  const qWords = contentWords(query ?? "");
  if (qWords.length === 0) return pool;
  return pool
    .map((h, i) => {
      const tagWords = new Set(contentWords(h.tags ?? ""));
      const score = qWords.reduce((n, w) => n + (tagWords.has(w) ? 1 : 0), 0);
      return { h, score, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((s) => s.h);
}
