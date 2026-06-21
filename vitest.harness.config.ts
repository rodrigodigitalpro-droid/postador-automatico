import { defineConfig } from "vitest/config";

/**
 * Config dedicada aos HARNESS de rede/IO real (Gemini, FFmpeg, MP4 de amostra).
 *
 * Estes arquivos (`*.harness.test.ts`) ficam FORA do `npm test` — são excluídos
 * em vitest.config.ts porque fazem chamadas reais (~40s) e flakeiam com cota
 * esgotada (429/RESOURCE_EXHAUSTED). Rode-os manualmente quando precisar:
 *
 *   npm run test:harness                 # todos os harness
 *   npx vitest run --config vitest.harness.config.ts \
 *     src/generation/__tests__/_roteirista-run.harness.test.ts   # um específico
 */
export default defineConfig({
  resolve: {
    // Permite importar arquivos .ts usando extensão .js (padrão Node16 moduleResolution)
    extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
  },
  test: {
    environment: "node",
    include: ["src/**/*.harness.test.ts"],
  },
});
