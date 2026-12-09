// P-0009 (09/12/2026) — Revisor IA no carrossel do Submagic (d759c1d0): o
// slide n−1 nunca transforma um recurso em limite.
import { describe, it, expect } from "vitest";
import { recursoViraLimite, regrasDoSentidoNoPrompt } from "../conferencia-sentido.js";
import { textoDoLimite, tituloDoLimite, TITULO_LIMITE, TITULO_SEM_LIMITE } from "../carrossel-demo.js";

const PAGINA =
  "Pro $41/month billed yearly. All in Starter, plus Export in 2K & 30 FPS Magic B-rolls Remove silences. " +
  "Free plan: Videos up to 1 minute. Watermark on exports.";

describe("recursoViraLimite (slide n−1)", () => {
  it("o caso do Submagic: 'limita a exportação para 2K e 30 FPS' com trecho de recurso remonta", () => {
    const m = recursoViraLimite({
      limite: "O plano Pro limita a exportação para 2K e 30 FPS",
      limiteTrecho: "Export in 2K & 30 FPS",
      textoDaPagina: PAGINA,
    });
    expect(m).toMatch(/recurso da página/);
    expect(m).toMatch(/sem a palavra 'limita'/);
  });

  it("recurso em lista de 'plus' sem a palavra 'limita' também remonta", () => {
    expect(
      recursoViraLimite({ limite: "O Pro exporta em 2K e 30 FPS", limiteTrecho: "Export in 2K & 30 FPS", textoDaPagina: PAGINA })
    ).toMatch(/recurso da página/);
  });

  it("limite de verdade passa (teto e marca d'água)", () => {
    expect(recursoViraLimite({ limite: "No grátis, vídeos de até 1 minuto", limiteTrecho: "Videos up to 1 minute", textoDaPagina: PAGINA })).toBeNull();
    expect(recursoViraLimite({ limite: "O grátis sai com marca d'água", limiteTrecho: "Watermark on exports", textoDaPagina: PAGINA })).toBeNull();
  });

  it("página sem limite: 'não informa o limite' passa; com 'limita', não", () => {
    expect(recursoViraLimite({ limite: "A página oficial não informa o limite de exportação do Pro", limiteTrecho: "", textoDaPagina: PAGINA })).toBeNull();
    expect(
      recursoViraLimite({ limite: "A página não informa se o Pro limita a exportação", limiteTrecho: "", textoDaPagina: PAGINA })
    ).toMatch(/limita/);
  });

  it("o título e o texto do slide seguem o caso", () => {
    expect(tituloDoLimite("A página oficial não informa o limite de exportação do Pro")).toBe(TITULO_SEM_LIMITE);
    expect(tituloDoLimite("No grátis, vídeos de até 1 minuto")).toBe(TITULO_LIMITE);
    expect(textoDoLimite("A página oficial não informa o limite de exportação do Pro", "submagic")).toBe(
      "A página oficial não informa o limite de exportação do Pro. Não testei à mão."
    );
  });

  it("o prompt avisa o Gemini antes da conferência", () => {
    expect(regrasDoSentidoNoPrompt(null).join("\n")).toMatch(/nunca transforma um recurso em limite/);
  });
});
