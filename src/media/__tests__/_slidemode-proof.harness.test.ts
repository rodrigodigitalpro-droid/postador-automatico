/**
 * PROOF do "modo slide limpo" — renderiza o buildVideo REAL (slideshow de slides
 * gradiente + narração Edge TTS + legenda karaokê + hook vermelho), SEM a camada
 * de b-roll que estava deixando o reel preto. Objetivo: provar que o slide-mode
 * fica limpo e assistível antes de ligar VIDEO_STYLE=slideshow em prod.
 *
 * Uso:
 *   npx vitest run --config vitest.harness.config.ts src/media/__tests__/_slidemode-proof.harness.test.ts
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
import { buildVideo, toRedHook } from "../video-builder.js";
import { generateNarrationSegments } from "../tts-generator.js";

const OUT_DIR = "C:/Users/RODRIG~1/AppData/Local/Temp/reel-qa";
const OUT = path.join(OUT_DIR, "slidemode_proof.mp4");

/** Gera UM slide chamando o generate_image.py direto (sem o wrapper Trigger). */
function genSlide(text: string, i: number, n: number): Buffer {
  const args = {
    text,
    width: 1080,
    height: 1920,
    niche: "inteligência artificial",
    instagram_handle: "inteligenciafelix",
    slide_number: i + 1,
    total_slides: n,
  };
  const out = execFileSync(
    "python",
    ["src/python/generate_image.py", JSON.stringify(args)],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  return Buffer.from(out.trim(), "base64");
}

// Roteiro REAL do reel 1 publicado (o que ficou preto) — mesmas falas, agora
// renderizadas em slide-mode pra comparar a qualidade.
const TEXTS = [
  "Cansado de perder horas criando conteúdo? Com três ferramentas de IA você economiza até 80% do seu tempo.",
  "Pra ideias e roteiros em segundos, eu uso o ChatGPT. Cinco ideias de post em menos de um minuto.",
  "Visuais que prendem sem ser designer? O Canva com Magic Studio transforma texto em imagem na hora.",
  "E os vídeos, que eram um martírio? O CapCut faz legendas e cortes automáticos e acelera tudo.",
  "Chega de perder tempo. Testa essas três agora e vê sua produtividade disparar.",
];

describe("PROOF slide-mode (buildVideo real, sem b-roll)", () => {
  it("renderiza um reel slide-mode limpo e salva o MP4", async () => {
    fs.mkdirSync(OUT_DIR, { recursive: true });

    const slideBuffers: Buffer[] = [];
    for (let i = 0; i < TEXTS.length; i++) {
      slideBuffers.push(genSlide(TEXTS[i], i, TEXTS.length));
    }
    console.log(`[proof] ${slideBuffers.length} slides gerados`);

    const narrationSegments = await generateNarrationSegments(TEXTS, "pt-BR");
    const totalMs = narrationSegments.reduce((s, n) => s + n.durationMs, 0);
    console.log(`[proof] narração ${Math.round(totalMs / 1000)}s`);

    const buf = await buildVideo({
      slideBuffers,
      narrationSegments,
      musicBuffer: null,
      jobId: randomUUID().replace(/-/g, ""),
      hookFrase: toRedHook(TEXTS[0]),
    });

    fs.writeFileSync(OUT, buf);
    console.log(`[proof] MP4 salvo: ${OUT} (${(buf.length / 1024 / 1024).toFixed(1)}MB)`);
    expect(buf.length).toBeGreaterThan(50_000);
  }, 300_000);
});
