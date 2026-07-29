// src/generation/source-list.ts
//
// M-188 — DETECTOR DE FONTE-LISTA (puro, testável, sem rede).
//
// PROBLEMA (queixa do fundador, 29/07): "essa notícia deveria listar os 11
// git e seus links como descreve a notícia mas não veio". O motor recebia um
// tweet que ERA uma lista enumerada (11 GitHub repos) e gerava uma legenda
// que prometia "uma lista de 11" mas entregava apenas 3 destaques — tease-sem-
// entrega. Quando a FONTE É UMA LISTA, o VALOR É A LISTA.
//
// ESTA FUNÇÃO:
//   detectSourceList(text) → SourceListResult | null
//
// Detecta se o texto da fonte é uma lista enumerada e extrai os itens.
// Nunca lança. Sem lista detectada → null.
//
// FILOSOFIA DE DESIGN:
//   • PURA: sem efeitos colaterais, sem rede. Testável em unidade.
//   • CONSERVADORA: só afirma "é lista" quando tem indício claro (anúncio de
//     quantidade + itens numerados). Falso negativo → fallback ao comportamento
//     atual (seguro). Falso positivo → pior cenário.
//   • NUNCA lança: qualquer parse ruim → null.

// ─── Tipos ────────────────────────────────────────────────────────────────────

/** Um item extraído de uma lista enumerada na fonte. */
export interface SourceListItem {
  /** Nome/identificador principal do item (ex.: "free-for-dev"). */
  name: string;
  /** Dado numérico de destaque, quando presente (ex.: "131k⭐", "453k⭐"). */
  highlight?: string;
  /** URL extraída da fonte, se presente na linha (ex.: "https://github.com/..."). */
  url?: string;
  /** Texto descritivo do item, se presente após o nome. */
  description?: string;
}

/** Resultado do detector. */
export interface SourceListResult {
  /** Quantidade anunciada no texto da fonte (ex.: 11 de "11 GitHub repos"). */
  announcedCount: number;
  /** Itens extraídos (podem ser menos que announcedCount se o texto foi truncado). */
  items: SourceListItem[];
}

// ─── Constantes ───────────────────────────────────────────────────────────────

/**
 * Número mínimo de itens numerados para confirmar que é de fato uma lista.
 * Evita que "1. Resposta: ..." de tweets de pergunta/resposta sejam confundidos
 * com listas de ferramentas.
 */
const MIN_ITEMS_TO_CONFIRM = 2;

/**
 * Padrões de ANÚNCIO de quantidade na abertura do texto:
 *   "11 GitHub repos", "7 ferramentas", "5 formas de", "Top 10 IA", etc.
 * O grupo de captura (1) contém o número anunciado.
 */
const QUANTITY_ANNOUNCEMENT_RE =
  /\b(\d{1,3})\s+(?:github\s+repos?|ferramentas?|aplicativos?|apps?|ias?|formas?\s+de|dicas?|passos?|erros?|truques?|sites?|recursos?|tools?|ways?\s+to|tips?|things?|reasons?|repos?|projetos?|projec?ts?|extensões?|plugins?|sites?|plataformas?|opcões?|opções?)\b/i;

/**
 * Linha de item enumerado: "N." / "N)" / "N -" / "N:" no início da linha.
 * Captura: grupo (1) = número, grupo (2) = resto da linha.
 */
const ENUM_ITEM_RE = /^(\d{1,3})[.):\-]\s+(.+)$/;

/**
 * Dado numérico de destaque numa linha de item:
 * "131k⭐", "453k stars", "(309k ⭐)", "1.5M+".
 * Captura o bloco número+unidade completo.
 */
const HIGHLIGHT_RE =
  /\b(\d[\d.,]+[kKmM]?\+?\s*(?:⭐|star|estrela|combined\s+stars?)?[\s*⭐]*)\b/i;

/**
 * URL na linha de item. Extrai a PRIMEIRA URL completa (http(s)://...).
 * A URL vem da FONTE, nunca da IA — segura para exibir como referência.
 */
const URL_IN_LINE_RE = /https?:\/\/\S+/;

/**
 * Separadores entre nome e descrição: "-", "/", "—", ":".
 * Usado para partir "free-for-dev (131k⭐) - hundreds of services..."
 * no nome vs. descrição.
 */
const NAME_DESC_SEP_RE = /\s*[-\/—–]\s+/;

// ─── Funções auxiliares ────────────────────────────────────────────────────────

/**
 * Remove parênteses de highlight da porção de nome:
 * "free-for-dev (131k⭐)" → "free-for-dev".
 * Preserva hifens internos (ex.: "free-for-dev", "awesome-selfhosted").
 */
function stripHighlightFromName(s: string): string {
  return s.replace(/\s*\([^)]*\)/g, "").trim();
}

/**
 * Remove a URL da string de descrição (ela fica em item.url, não na desc).
 */
function stripUrlFromDesc(s: string): string {
  return s.replace(URL_IN_LINE_RE, "").replace(/\s{2,}/g, " ").trim();
}

/**
 * Extrai o NOME e a DESCRIÇÃO de uma linha de item após o prefixo numérico.
 * Exemplos de entrada:
 *   "free-for-dev (131k⭐) - hundreds of services with permanent free tiers"
 *   "public-apis (453k⭐) - 1,500+ free APIs..."
 *   "awesome (490k⭐)..."
 *
 * Estratégia:
 *   1. Extrai highlight (ex.: "131k⭐") se presente.
 *   2. Parte no primeiro separador nome–descrição (-, —, /).
 *   3. O lado esquerdo é o nome (sem o highlight em parênteses).
 *   4. O lado direito é a descrição (sem URL).
 */
function extractNameAndDesc(lineBody: string): {
  name: string;
  description?: string;
  highlight?: string;
} {
  // Extrai highlight antes de partir (para não confundir "-" dentro de "131k-")
  const highlightMatch = HIGHLIGHT_RE.exec(lineBody);
  const highlight = highlightMatch ? highlightMatch[1].trim() : undefined;

  // Parte no primeiro separador que NÃO está dentro de parênteses
  // (partição simples — suficiente pra os formatos reais do tweet)
  const sepMatch = NAME_DESC_SEP_RE.exec(lineBody);
  let rawName: string;
  let rawDesc: string | undefined;
  if (sepMatch) {
    rawName = lineBody.slice(0, sepMatch.index).trim();
    rawDesc = lineBody.slice(sepMatch.index + sepMatch[0].length).trim();
  } else {
    rawName = lineBody.trim();
    rawDesc = undefined;
  }

  const name = stripHighlightFromName(rawName);
  const description = rawDesc ? stripUrlFromDesc(rawDesc) || undefined : undefined;

  return { name, description, highlight };
}

// ─── API pública ───────────────────────────────────────────────────────────────

/**
 * M-188 — detecta se `text` é uma lista enumerada e extrai os itens.
 *
 * Condições para retornar resultado (não null):
 *   a) O texto anuncia uma quantidade ("11 GitHub repos") OU
 *   b) Há ≥ MIN_ITEMS_TO_CONFIRM linhas numeradas consecutivas.
 *   c) Ao menos MIN_ITEMS_TO_CONFIRM itens foram extraídos com sucesso.
 *
 * PURA. NUNCA lança.
 *
 * @param text Texto da fonte (tweet, post, etc.)
 * @returns SourceListResult ou null se não for lista detectável.
 */
export function detectSourceList(text: string): SourceListResult | null {
  if (!text || typeof text !== "string") return null;

  try {
    // 1. Detecta anúncio de quantidade (ex.: "11 GitHub repos")
    const quantityMatch = QUANTITY_ANNOUNCEMENT_RE.exec(text);
    const announcedCount = quantityMatch ? parseInt(quantityMatch[1], 10) : 0;

    // 2. Extrai linhas de item enumerado
    const lines = text.split(/\r?\n/);
    const items: SourceListItem[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      const m = ENUM_ITEM_RE.exec(trimmed);
      if (!m) continue;

      // m[1] = número, m[2] = corpo da linha
      const lineBody = m[2].trim();
      if (!lineBody) continue;

      // Extrai URL se houver (vem da fonte — não da IA)
      const urlMatch = URL_IN_LINE_RE.exec(lineBody);
      const url = urlMatch ? urlMatch[0] : undefined;

      const { name, description, highlight } = extractNameAndDesc(lineBody);

      // Descarta item sem nome útil (ex.: linha em branco após o número)
      if (!name || name.length < 2) continue;

      items.push({
        name,
        ...(highlight !== undefined && { highlight }),
        ...(url !== undefined && { url }),
        ...(description !== undefined && { description }),
      });
    }

    // 3. Confirma: precisamos de anúncio OU itens suficientes E de ao menos
    //    MIN_ITEMS_TO_CONFIRM itens extraídos para não tratar "1. Claro." como lista.
    if (items.length < MIN_ITEMS_TO_CONFIRM) return null;
    if (announcedCount === 0 && items.length < MIN_ITEMS_TO_CONFIRM) return null;

    return {
      announcedCount: announcedCount > 0 ? announcedCount : items.length,
      items,
    };
  } catch {
    // NUNCA lança — qualquer falha de parse → null (seguro)
    return null;
  }
}

// ─── Formatação ───────────────────────────────────────────────────────────────

/**
 * M-188 — formata os itens extraídos para o prompt de copy (instrução de lista).
 * Formato: "N. nome — descrição (highlight)" ou "N. nome (highlight)".
 *
 * PURA. Usada pelo buildTweetReelCopyPrompt quando detectSourceList retorna dados.
 */
export function formatSourceListForPrompt(result: SourceListResult): string {
  const lines = result.items.map((item, i) => {
    const parts: string[] = [`${i + 1}. ${item.name}`];
    if (item.highlight) parts.push(`(${item.highlight})`);
    if (item.description) parts.push(`— ${item.description}`);
    return parts.join(" ");
  });
  return lines.join("\n");
}
