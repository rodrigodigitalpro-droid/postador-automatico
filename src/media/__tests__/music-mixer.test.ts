// M-140 — mixer de trilha em pós-processo: valida o CONTRATO dos args do
// ffmpeg sem rodar o binário (padrão da casa pros builders).
import { describe, it, expect } from "vitest";
import { buildMusicMixArgs, buildMusicMixFilter } from "../music-mixer.js";

describe("buildMusicMixFilter", () => {
  const filter = buildMusicMixFilter();

  it("replica o ducking do anim-reel-builder (M-100): voz é o gatilho", () => {
    expect(filter).toContain("[0:a]asplit=2[voz][voz_key]");
    expect(filter).toContain(
      "sidechaincompress=threshold=0.05:ratio=8:attack=20:release=350:makeup=1"
    );
  });

  it("música entra a 0.42 e o mix normaliza a -14 LUFS", () => {
    expect(filter).toContain("[1:a]volume=0.42[bg]");
    expect(filter).toContain("loudnorm=I=-14:TP=-1:LRA=11");
  });

  it("amix sem normalize (a narração não perde volume)", () => {
    expect(filter).toContain(
      "amix=inputs=2:duration=first:dropout_transition=2:normalize=0"
    );
  });
});

describe("buildMusicMixArgs", () => {
  const args = buildMusicMixArgs("master.mp4", "music.mp3", "out.mp4");

  it("NÃO re-encoda o vídeo (-c:v copy) — o mix é barato", () => {
    const i = args.indexOf("-c:v");
    expect(i).toBeGreaterThan(-1);
    expect(args[i + 1]).toBe("copy");
  });

  it("música em loop infinito cortada na duração do master (-shortest)", () => {
    const i = args.indexOf("-stream_loop");
    expect(i).toBeGreaterThan(-1);
    expect(args[i + 1]).toBe("-1");
    expect(args).toContain("-shortest");
  });

  it("mapeia o vídeo do master e o áudio mixado", () => {
    expect(args).toContain("0:v");
    expect(args).toContain("[aout]");
    expect(args[args.length - 1]).toBe("out.mp4");
  });
});
