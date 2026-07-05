import { describe, it, expect } from "vitest";
import {
  allowedFormatsForPlan,
  canUseFormat,
} from "../plan-formats.js";

// M-109 #escada-de-formatos — o espelho do motor DEVE bater 1:1 com a matriz
// canônica de web/lib/plans.ts. Estes testes travam a escada: se alguém mexer só
// de um lado, um teste quebra e o drift aparece na revisão.
describe("plan-formats (M-109 — espelho da escada de formatos por plano)", () => {
  it("trial libera TUDO (prova o produto inteiro nos 7 dias)", () => {
    expect(allowedFormatsForPlan("trial")).toEqual(["image", "carousel", "reel"]);
  });

  it("starter → só image", () => {
    expect(allowedFormatsForPlan("starter")).toEqual(["image"]);
  });

  it("pro → image + carousel (sem reel)", () => {
    expect(allowedFormatsForPlan("pro")).toEqual(["image", "carousel"]);
  });

  it("agency → image + carousel + reel (a exclusiva prometida)", () => {
    expect(allowedFormatsForPlan("agency")).toEqual(["image", "carousel", "reel"]);
  });

  it("plano DESCONHECIDO → fail-closed no piso ['image'], nunca vazio", () => {
    expect(allowedFormatsForPlan("enterprise-2099")).toEqual(["image"]);
    expect(allowedFormatsForPlan("")).toEqual(["image"]);
  });

  it("canUseFormat: starter NÃO libera reel", () => {
    expect(canUseFormat("starter", "reel")).toBe(false);
    expect(canUseFormat("starter", "image")).toBe(true);
  });

  it("canUseFormat: agency libera reel; pro não", () => {
    expect(canUseFormat("agency", "reel")).toBe(true);
    expect(canUseFormat("pro", "reel")).toBe(false);
    expect(canUseFormat("pro", "carousel")).toBe(true);
  });

  it("canUseFormat: trial libera qualquer formato", () => {
    expect(canUseFormat("trial", "image")).toBe(true);
    expect(canUseFormat("trial", "carousel")).toBe(true);
    expect(canUseFormat("trial", "reel")).toBe(true);
  });

  it("retorna cópia mutável (não vaza a matriz interna)", () => {
    const a = allowedFormatsForPlan("agency");
    a.pop();
    expect(allowedFormatsForPlan("agency")).toEqual(["image", "carousel", "reel"]);
  });
});
