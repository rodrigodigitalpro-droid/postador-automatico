/**
 * tweet-reel-overlay.ts — Fase 14 (3b): a saída do generate_image.py no modo
 * tweet_overlay, lida num lugar só (PURA, testável sem Python).
 *
 * Geometria v1 e o caminho do 3a: a saída é o PNG em base64, como sempre.
 * Título grande da geometria v2 (`overlay_v2: true` no pedido): a saída é um
 * JSON { png, title_bottom } — o PNG e a base REAL do bloco do título no canvas
 * 1080x1920 (a tinta da última linha da frase). A montagem passa essa base ao
 * computeLayoutV2 (geometriaComTituloBase): com o título curto, o vídeo sobe.
 */

/** O overlay renderizado e, no título grande, onde o bloco do título termina. */
export interface OverlayDoTitulo {
  png: Buffer;
  /** Base real do bloco do título (px do canvas); null = a de sempre. */
  tituloBase: number | null;
}

/**
 * PURA — lê a saída do generate_image.py. Saída vazia LANÇA com a mesma
 * mensagem de sempre (o chamador marca o candidato 'failed'). No título
 * grande, uma saída em base64 puro (script antigo) ainda serve: o PNG sem a
 * base, e a geometria fica a calculada antes; JSON ilegível LANÇA.
 */
export function lerOverlayDoTitulo(
  stdout: string,
  stderr: string,
  tituloGrande: boolean
): OverlayDoTitulo {
  const saida = (stdout ?? "").trim();
  if (!saida) {
    throw new Error(`overlay do tweet retornou stdout vazio. stderr: ${stderr}`);
  }
  if (!tituloGrande || !saida.startsWith("{")) {
    return { png: Buffer.from(saida, "base64"), tituloBase: null };
  }
  let lido: { png?: unknown; title_bottom?: unknown } | null = null;
  try {
    lido = JSON.parse(saida) as { png?: unknown; title_bottom?: unknown };
  } catch {
    lido = null;
  }
  if (!lido || typeof lido.png !== "string" || lido.png.length === 0) {
    throw new Error(`overlay do tweet (título grande) com saída ilegível. stderr: ${stderr}`);
  }
  const base = Number(lido.title_bottom);
  return {
    png: Buffer.from(lido.png, "base64"),
    tituloBase: Number.isFinite(base) && base > 0 ? base : null,
  };
}
