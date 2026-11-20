import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// ============================================================
// W-67 — contrato do inventário de env vars do painel.
// Toda `process.env.X` lida pelo código do app (app/, lib/, components/ e
// configs da raiz do web) precisa constar (como NOME) no web/.env.example, e
// o .env.example não pode listar variável que nenhum código lê (lixo como a
// antiga NEXT_PUBLIC_LANDING_VIDEO_URL).
// ============================================================

const WEB = fileURLToPath(new URL('../', import.meta.url));

// Definidas pela própria plataforma (Node/Next.js/Vercel) — não vão no inventário.
const PLATFORM = new Set(['NODE_ENV', 'NEXT_RUNTIME', 'VERCEL_PROJECT_PRODUCTION_URL']);

// Lidas internamente por libs (não aparecem como process.env.X no código).
const LIB_INTERNAL = new Set(['BETTER_AUTH_URL']);

const ROOT_FILES = [
  'middleware.ts',
  'next.config.ts',
  'instrumentation.ts',
  'instrumentation-client.ts',
  'sentry.server.config.ts',
  'sentry.edge.config.ts',
];

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
}

function envUsadas(): Set<string> {
  const files: string[] = [];
  for (const d of ['app', 'lib', 'components']) walk(join(WEB, d), files);
  for (const f of ROOT_FILES) files.push(join(WEB, f));
  const usadas = new Set<string>();
  for (const f of files) {
    let src: string;
    try {
      src = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    for (const m of src.matchAll(/process\.env\.([A-Z0-9_]+)/g)) usadas.add(m[1]);
  }
  for (const p of PLATFORM) usadas.delete(p);
  return usadas;
}

function envDocumentadas(): Set<string> {
  const txt = readFileSync(join(WEB, '.env.example'), 'utf8');
  const nomes = new Set<string>();
  // Linha ativa (`X=`) ou comentada (`# X=`) — ambas contam como documentada.
  for (const m of txt.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)) nomes.add(m[1]);
  // Nomes citados em texto corrido (ex.: bloco do R2 que só lista os nomes).
  for (const m of txt.matchAll(/\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b/g)) nomes.add(m[1]);
  return nomes;
}

describe('W-67 — web/.env.example cobre as env vars do painel', () => {
  it('toda process.env lida pelo app está documentada', () => {
    const doc = envDocumentadas();
    const faltando = [...envUsadas()].filter((n) => !doc.has(n)).sort();
    expect(faltando).toEqual([]);
  });

  it('nenhuma variável atribuída no .env.example está sem uso no código', () => {
    const usadas = envUsadas();
    const txt = readFileSync(join(WEB, '.env.example'), 'utf8');
    const atribuidas = [...txt.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
    const sobrando = atribuidas.filter((n) => !usadas.has(n) && !LIB_INTERNAL.has(n)).sort();
    expect(sobrando).toEqual([]);
  });
});
