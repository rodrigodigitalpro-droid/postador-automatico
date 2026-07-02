import { defineConfig } from "@trigger.dev/sdk";
import { ffmpeg, additionalFiles } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";
import { puppeteer } from "@trigger.dev/build/extensions/puppeteer";

export default defineConfig({
  project: "proj_jpkqvjiwjdqcxuclruzn",
  dirs: ["./trigger"],
  runtime: "node",
  maxDuration: 300,
  build: {
    extensions: [
      ffmpeg(),
      pythonExtension({
        requirementsFile: "./requirements.txt",
        scripts: ["./src/python/**/*.py"],
      }),
      // M-95 — instala google-chrome-stable no container e expõe
      // PUPPETEER_EXECUTABLE_PATH=/usr/bin/google-chrome-stable, usado pelo
      // anim-reel-builder (reel ANIMADO). Sem isto, o caminho animado cai
      // gracioso pro slideshow (resolveChromePath() → null).
      puppeteer(),
      // M-98 — EMPACOTA as fontes .ttf (Inter, Archivo Black) no deploy. O
      // pythonExtension só inclui *.py, então em prod o generate_image.py caía em
      // fonte de sistema (DejaVu) → texto "sem as fontes padrão" (queixa do
      // fundador). additionalFiles preserva o caminho src/python/fonts/ que o
      // _font_dir() do script espera.
      additionalFiles({ files: ["./src/python/fonts/*.ttf"] }),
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
