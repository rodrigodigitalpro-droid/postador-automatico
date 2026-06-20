import { describe, it, expect } from "vitest";
import {
  parseQualityVerdict,
  buildQualityGatePrompt,
  QUALITY_GATE_THRESHOLD,
} from "./quality-gate.js";
import type { GeneratedContent } from "../schemas/generated-content.js";

describe("parseQualityVerdict", () => {
  it("aceita JSON válido com score numérico", () => {
    const v = parseQualityVerdict('{"score": 82, "notes": "Hook forte."}');
    expect(v).toEqual({ score: 82, notes: "Hook forte." });
  });

  it("tolera fences de markdown", () => {
    const v = parseQualityVerdict('```json\n{"score": 70, "notes": "ok"}\n```');
    expect(v?.score).toBe(70);
  });

  it("coage score em string para número", () => {
    const v = parseQualityVerdict('{"score": "65", "notes": "x"}');
    expect(v?.score).toBe(65);
  });

  it("clampa score fora de 0-100", () => {
    expect(parseQualityVerdict('{"score": 140, "notes": ""}')?.score).toBe(100);
    expect(parseQualityVerdict('{"score": -5, "notes": ""}')?.score).toBe(0);
  });

  it("arredonda score fracionário", () => {
    expect(parseQualityVerdict('{"score": 79.6, "notes": ""}')?.score).toBe(80);
  });

  it("retorna null para JSON inválido", () => {
    expect(parseQualityVerdict("não é json")).toBeNull();
  });

  it("retorna null sem score", () => {
    expect(parseQualityVerdict('{"notes": "sem nota"}')).toBeNull();
  });

  it("retorna null para score não-numérico", () => {
    expect(parseQualityVerdict('{"score": "alto", "notes": ""}')).toBeNull();
  });

  it("notes ausente vira string vazia", () => {
    expect(parseQualityVerdict('{"score": 50}')?.notes).toBe("");
  });
});

describe("buildQualityGatePrompt", () => {
  const carousel: GeneratedContent = {
    format: "carousel",
    slides: ["Hook aqui", "Ponto 1", "CTA final"],
    caption: "Legenda com CTA",
    hashtags: ["#cha", "#emagrecimento"],
  } as GeneratedContent;

  it("inclui slides numerados para carrossel", () => {
    const p = buildQualityGatePrompt(carousel, "emagrecimento");
    expect(p).toContain("1. Hook aqui");
    expect(p).toContain("3. CTA final");
    expect(p).toContain("emagrecimento");
  });

  it("usa script para formatos não-carrossel", () => {
    const image = {
      format: "image",
      script: "Uma linha de impacto",
      caption: "Legenda",
      hashtags: ["#x"],
    } as GeneratedContent;
    const p = buildQualityGatePrompt(image, "fitness");
    expect(p).toContain("Uma linha de impacto");
  });

  it("pede o contrato JSON de saída", () => {
    const p = buildQualityGatePrompt(carousel, "x");
    expect(p).toContain('"score"');
    expect(p).toContain('"notes"');
  });

  it("injeta o CHECKLIST DA DOUTRINA só para reel/video (M-54)", () => {
    const video = {
      format: "video",
      script: "Roteiro do reel aqui",
      caption: "Legenda",
      hashtags: ["#ia"],
    } as GeneratedContent;
    const pVideo = buildQualityGatePrompt(video, "ia");
    expect(pVideo).toContain("CHECKLIST DA DOUTRINA");
    expect(pVideo).toContain("FOLLOW PRECOCE");
    expect(pVideo).toContain("NEWSJACKING");

    // Carrossel NÃO recebe o checklist de reel.
    const pCarousel = buildQualityGatePrompt(carousel, "x");
    expect(pCarousel).not.toContain("CHECKLIST DA DOUTRINA");
  });
});

describe("QUALITY_GATE_THRESHOLD", () => {
  it("default é 75 (sem env override)", () => {
    // Em ambiente de teste a env não é setada — documenta o default.
    expect(QUALITY_GATE_THRESHOLD).toBe(75);
  });
});
