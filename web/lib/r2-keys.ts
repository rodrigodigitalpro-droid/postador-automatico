// ============================================================
// W-53 — chaves R2 a partir das URLs públicas das publicações (exclusão de
// conta LGPD). Função PURA (sem SDK, sem env) para ser testável.
//
// Regras (mesmo endurecimento do createVideoPost/updateProfile):
//   - só https e host EXATO == R2_PUBLIC_DOMAIN (outros hosts — Pixabay,
//     CDN da Meta, etc. — não são nossos e são descartados);
//   - sem query/fragment, sem path traversal ('..', '\', '//' ou segmento
//     vazio), sem chave vazia;
//   - nunca prefixos COMPARTILHADOS entre usuários (biblioteca de música
//     `music/`), mesmo que alguma publicação aponte pra lá.
// Entradas null/undefined/vazias e strings inválidas são ignoradas.
// Saída: chaves únicas, na ordem da primeira ocorrência.
// ============================================================

/** Prefixos do bucket compartilhados entre todos os usuários — nunca apagar. */
const SHARED_PREFIXES = ['music/'];

export function r2KeysFromUrls(
  urls: ReadonlyArray<string | null | undefined>,
  publicDomain: string | null | undefined,
): string[] {
  const domain = (publicDomain ?? '').trim().toLowerCase();
  if (!domain) return [];

  const keys = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const trimmed = raw.trim();
    // O parser WHATWG RESOLVE '..' e '%2e%2e' antes de expor o pathname
    // (uploads/u1/%2e%2e/u2/x → uploads/u2/x): a checagem tem que ser na
    // string crua, senão traversal viraria chave de outro usuário.
    if (trimmed.includes('..') || /%2e/i.test(trimmed) || trimmed.includes('\\')) continue;
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== domain) continue;
    if (parsed.port || parsed.username || parsed.password) continue;
    if (parsed.search || parsed.hash) continue;

    let key: string;
    try {
      key = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    } catch {
      continue;
    }
    if (!key || key.includes('\\') || key.startsWith('/')) continue;
    const segments = key.split('/');
    if (segments.some((s) => s === '' || s === '.' || s === '..')) continue;
    if (SHARED_PREFIXES.some((p) => key.startsWith(p))) continue;
    keys.add(key);
  }
  return [...keys];
}

/**
 * Lista de URLs de mídia de uma publicação: mediaUrl, mediaUrlNoMusic, coverUrl
 * e mediaUrls (JSON array de strings — malformado é ignorado).
 */
export function publicationMediaUrls(pub: {
  mediaUrl?: string | null;
  mediaUrls?: string | null;
  coverUrl?: string | null;
  mediaUrlNoMusic?: string | null;
}): string[] {
  const out: string[] = [];
  for (const u of [pub.mediaUrl, pub.mediaUrlNoMusic, pub.coverUrl]) {
    if (typeof u === 'string' && u) out.push(u);
  }
  if (pub.mediaUrls) {
    try {
      const arr: unknown = JSON.parse(pub.mediaUrls);
      if (Array.isArray(arr)) {
        for (const u of arr) if (typeof u === 'string' && u) out.push(u);
      }
    } catch {
      // JSON malformado — ignora (best-effort).
    }
  }
  return out;
}
