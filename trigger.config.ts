import { defineConfig } from "@trigger.dev/sdk";
import type { BuildExtension } from "@trigger.dev/build";
import { ffmpeg, additionalFiles } from "@trigger.dev/build/extensions/core";
import { pythonExtension } from "@trigger.dev/python/extension";
import { puppeteer } from "@trigger.dev/build/extensions/puppeteer";

// M-152d — GERADOR DE PO TOKEN do YouTube (bgutil-ytdlp-pot-provider 1.3.1,
// open source, recomendado pelo wiki oficial do yt-dlp; integração AUTORIZADA
// explicitamente pelo fundador em 19/07/2026). PORQUÊ: em IP de datacenter o
// YouTube exige sessão (cookies YTDLP_COOKIES_B64) + PO token juntos — sem o
// token, clients web só recebem storyboards e clients android levam bot check
// (matriz completa de evidência no docs/MELHORIAS.md, M-152c). O build baixa a
// versão FIXA 1.3.1 do GitHub oficial e compila o server Node; em runtime, o
// download_video.py sobe o server como processo efêmero (porta 4416) e o
// plugin pip bgutil-ytdlp-pot-provider (requirements.txt) entrega os tokens
// ao yt-dlp. Cadeia validada localmente (server gerou poToken real).
function bgutilPotProvider(): BuildExtension {
  return {
    name: "bgutil-pot-provider",
    onBuildComplete(context) {
      if (context.target === "dev") return;
      context.addLayer({
        id: "bgutil-pot-provider",
        image: {
          instructions: [
            "ADD https://github.com/Brainicism/bgutil-ytdlp-pot-provider/archive/refs/tags/1.3.1.tar.gz /tmp/bgutil.tar.gz",
            "RUN mkdir -p /opt && tar xzf /tmp/bgutil.tar.gz -C /opt && mv /opt/bgutil-ytdlp-pot-provider-1.3.1 /opt/bgutil && cd /opt/bgutil/server && npm ci --loglevel=error && npx tsc && rm -f /tmp/bgutil.tar.gz",
            // M-152d(5) — Node 22 DEDICADO pro server bgutil e pro solver EJS:
            // o runtime do container é Node 21 e as deps do bgutil (jsdom
            // novo) são ESM-only → "ERR_REQUIRE_ESM ... Node.js v21.7.3"
            // (7º run, potlog). Versão pinada; NÃO muda o runtime das tasks.
            "ADD https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.gz /tmp/node22.tar.gz",
            "RUN mkdir -p /opt/node22 && tar xzf /tmp/node22.tar.gz -C /opt/node22 --strip-components=1 && rm -f /tmp/node22.tar.gz",
          ],
        },
        deploy: {
          env: {
            BGUTIL_SERVER_HOME: "/opt/bgutil/server",
            BGUTIL_NODE_BIN: "/opt/node22/bin/node",
          },
        },
      });
    },
  };
}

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
      // Fase 14 (2b) — o modelo do detector de fala (Silero VAD, ONNX) viaja do
      // mesmo jeito: o detect_speech.py o procura em src/python/models/, ao
      // lado do script. Sem o arquivo o detector responde {"ok": false} e a
      // legenda segue a regra do M-240 (não quebra a montagem).
      additionalFiles({
        // P-0009/T-04 — as fontes da Identidade (OFL) e o avatar do chip do
        // carrossel da marca (brand-carousel.ts lê pelo cwd).
        files: [
          "./src/python/fonts/*.ttf",
          "./src/python/models/*.onnx",
          "./src/media/fontes-marca/*.woff2",
          "./src/media/marca-assets/*.png",
        ],
      }),
      // M-152d — server de PO token do YouTube no container (ver acima).
      bgutilPotProvider(),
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
