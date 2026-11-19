// ============================================================
// W-54 — robots.txt (convenção nativa do Next 15 App Router).
// Indexa só as páginas públicas; painel, API, onboarding e o redirecionador
// de links curtos (/r/) ficam fora. Os prefixos do painel vêm do MESMO espelho
// do matcher do middleware (lib/protected-routes.ts) — rota nova protegida
// entra aqui sem edição manual.
// ============================================================

import type { MetadataRoute } from 'next';
import { PROTECTED_ROUTE_PREFIXES } from '@/lib/protected-routes';
import { siteUrl } from '@/lib/seo';

export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  const disallow = Array.from(
    new Set([...PROTECTED_ROUTE_PREFIXES.map((p) => `${p}/`), '/onboarding/', '/api/', '/r/']),
  );
  return {
    rules: [{ userAgent: '*', allow: '/', disallow }],
    sitemap: `${base}/sitemap.xml`,
  };
}
