import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// ============================================================
// M-114 #link-page — vitest do PAINEL (web/).
// O vitest da raiz só varre src/** (o motor). O painel não tinha suíte; esta
// config cobre a LÓGICA PURA do web (ex.: web/lib/link-page-format.ts) sem
// tocar no banco. Resolve o alias @/ igual ao tsconfig do painel.
// Rodar: (dentro de web/) npx vitest run
// ============================================================

export default defineConfig({
  // Ancora a suíte no diretório do painel (web/), independente do CWD de quem
  // chama — assim o include e o alias @/ resolvem certo.
  root: fileURLToPath(new URL('./', import.meta.url)),
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  // P-0010 — o tsconfig do Next usa jsx "preserve"; na suíte, o JSX de uma
  // página importada por um teste (ex.: a trava do /admin/dono) precisa virar
  // chamada do runtime automático do React.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['lib/**/*.test.ts'],
  },
});
