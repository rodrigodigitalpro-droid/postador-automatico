// ============================================================
// W-54 — sitemap.xml (convenção nativa do Next 15 App Router).
// Só rotas PÚBLICAS e ESTÁTICAS que existem hoje. /privacidade e /termos
// entram quando as páginas forem criadas (listar 404 no sitemap prejudica a
// indexação). Páginas /links/{handle} são de clientes e não entram.
// ============================================================

import type { MetadataRoute } from 'next';
import { siteUrl } from '@/lib/seo';

const PUBLIC_ROUTES: Array<{
  path: string;
  priority: number;
  changeFrequency: 'weekly' | 'monthly' | 'yearly';
}> = [
  { path: '/', priority: 1, changeFrequency: 'weekly' },
  { path: '/register', priority: 0.8, changeFrequency: 'monthly' },
  { path: '/login', priority: 0.5, changeFrequency: 'yearly' },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return PUBLIC_ROUTES.map(({ path, priority, changeFrequency }) => ({
    url: path === '/' ? base : `${base}${path}`,
    changeFrequency,
    priority,
  }));
}
