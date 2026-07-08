// ============================================================
// M-114 #link-page — HELPERS PUROS da página de links (sem I/O).
//
// Separados de link-page.ts (que importa o cliente Neon) para poderem ser
// testados isoladamente, sem tocar no banco. Só lógica de formatação/
// comparação: truncar título e normalizar URL da oferta.
// ============================================================

/** Título do post truncado para caber no botão sem quebrar o layout. */
const TITLE_MAX_CHARS = 60;

/**
 * Extrai um título curto e limpo a partir do caption de um post.
 *
 * Pega a 1ª frase (até o primeiro `.`, `!`, `?` ou quebra de linha), remove
 * hashtags de borda e trunca em ~TITLE_MAX_CHARS com reticências. Caption
 * vazio/nulo → fallback genérico e honesto ("Ver publicação").
 */
export function captionToTitle(caption: string | null | undefined): string {
  const raw = (caption ?? '').trim();
  if (!raw) return 'Ver publicação';

  // 1ª frase: corta no primeiro terminador de sentença OU quebra de linha.
  // Inclui o caso do terminador NO FIM do caption (sem espaço depois): o
  // .replace tira o `.`/`!`/`?` final para o título não terminar em pontuação.
  const firstChunk = (raw.split(/[\n\r]|(?<=[.!?])\s/)[0] ?? '')
    .replace(/[.!?]+$/, '')
    .trim();
  // Remove hashtags soltas no começo/fim (ex.: caption que abre com "#ia ...").
  const cleaned = firstChunk
    .replace(/(^|\s)#[^\s#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const base = cleaned || raw;
  if (base.length <= TITLE_MAX_CHARS) return base;
  // Trunca sem cortar palavra no meio quando dá, e fecha com reticências.
  const slice = base.slice(0, TITLE_MAX_CHARS);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed =
    lastSpace > TITLE_MAX_CHARS * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${trimmed.replace(/[\s.,;:!?-]+$/, '')}…`;
}

/**
 * Normaliza uma URL para comparar SÓ o destino da oferta, ignorando os UTMs que
 * o trackedUrl carrega. Origin + pathname (sem barra final), lowercase.
 */
export function normalizeUrlForMatch(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, '');
    return `${u.origin}${path}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * M-114 #controle-de-marca — monta a URL PÚBLICA da página de links do usuário
 * (/links/{handle}) para exibir no card de social selling com botão de copiar.
 *
 * Usa NEXT_PUBLIC_APP_URL como base (o cliente pode ler essa var), tira a barra
 * final da base e o "@" do handle (a rota casa pelo platform_username cru). Sem
 * handle → null (nada a mostrar; a conta ainda não tem username salvo).
 */
export function publicLinkPageUrl(
  handle: string | null | undefined,
  appUrl: string | null | undefined,
): string | null {
  const normalizedHandle = (handle ?? '').trim().replace(/^@+/, '');
  if (!normalizedHandle) return null;
  const base = (appUrl ?? '').trim().replace(/\/+$/, '') || 'http://localhost:3000';
  return `${base}/links/${normalizedHandle}`;
}
