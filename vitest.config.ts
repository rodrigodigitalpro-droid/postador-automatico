import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Permite importar arquivos .ts usando extensão .js (padrão Node16 moduleResolution)
    extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts"],
    },
  },
});
