import { defineConfig } from "@trigger.dev/sdk";
import { ffmpeg } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";

export default defineConfig({
  project: "proj_jpkqvjiwjdqcxuclruzn",
  dirs: ["./trigger"],
  runtime: "node",
  maxDuration: 300,
  build: {
    // playwright é externalizado: o rasterizador de carrossel só o usa quando
    // CAROUSEL_RENDERER === "html" (desligado em prod → usa Pillow). Externalizar
    // evita o esbuild tentar empacotar playwright-core/chromium-bidi no bundle.
    external: ["playwright"],
    extensions: [
      ffmpeg(),
      pythonExtension({
        requirementsFile: "./requirements.txt",
        scripts: ["./src/python/**/*.py"],
      }),
    ],
  },
  retries: {
    enabledInDev: false,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
});
