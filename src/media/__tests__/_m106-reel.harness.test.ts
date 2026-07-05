import { describe, it, expect } from "vitest";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { planAnimScenes } from "../../generation/anim-scene-planner.js";
import { generateNarrationSegments } from "../tts-generator.js";
import { buildAnimatedReel, resolveChromePath } from "../anim-reel-builder.js";
import { iconForText } from "../reel-icons.js";

// Throwaway (M-106) — re-render do demo do reel v2 com TODOS os upgrades da fila:
// karaokê aproximado, micro-beats 2,5s, whip, tarja vermelha, fontes Inter/Archivo,
// última cena sem fade-out, ícones sem repetição. Edge TTS (grátis, sem chave).
describe("m106 reel demo", () => {
  it("renderiza o demo com os upgrades", async () => {
    expect(resolveChromePath()).toBeTruthy();
    const slides = [
      "Você está pagando por ferramentas de IA que fazem menos que as grátis.",
      "O problema: todo mundo assina primeiro e pesquisa depois, e o boleto chega.",
      "A virada: três IAs grátis cobrem roteiro, imagem e edição sem cartão de crédito.",
      "Salva esse e me segue que todo dia eu posto uma ferramenta nova de IA.",
    ];
    const scenes = planAnimScenes(slides, {
      hookFrase: "VOCÊ PAGA POR IA QUE É GRÁTIS",
    });
    const used = new Set<string>();
    scenes.forEach((sc, i) => {
      sc.icon = iconForText(slides[i], used);
      if (sc.icon) used.add(sc.icon);
    });
    console.log("[m106] ícones:", scenes.map((s) => s.icon).join(", "));
    const narrationSegments = await generateNarrationSegments(slides, "pt-BR");
    const mp4 = await buildAnimatedReel({
      scenes,
      narrationSegments,
      accent: "#7c5cff",
      handle: "@inteligenciafelix",
      musicBuffer: null,
      jobId: "m106demo",
    });
    expect(mp4.length).toBeGreaterThan(200_000);
    const out = join(process.cwd(), "referencias", "internas", "reel-v3-m106-demo.mp4");
    await writeFile(out, mp4);
    console.log(`[m106] REEL → ${out} (${(mp4.length / 1024 / 1024).toFixed(1)}MB)`);
  }, 600000);
});
