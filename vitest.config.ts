import { defineConfig, configDefaults } from "vitest/config";

export default defineConfig({
  resolve: {
    // Permite importar arquivos .ts usando extensão .js (padrão Node16 moduleResolution)
    extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Harness de REDE/IO real (Gemini grounding, FFmpeg, MP4 de amostra) NÃO entram
    // na suíte padrão: são lentos (~40s) e sujeitos a flake de cota (429/RESOURCE_EXHAUSTED).
    // Rode-os sob demanda com `npm run test:harness` (ver vitest.harness.config.ts).
    exclude: [...configDefaults.exclude, "**/*.harness.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
    },
  },
});
