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

// 2ª volta do Revisor IA (09/12): o slide n−1 só cita o que as capturas mostram
import { limiteForaDasCapturas, textoDasCapturas } from "../conferencia-sentido.js";

describe("limiteForaDasCapturas (slide n−1)", () => {
  const CARTOES = [
    { texto: "Pro 120 credits / month 40 captioned videos 15 long videos clipped All in Starter, plus 5 min video duration Export in 2K & 30 FPS Pro caption templates" },
    { texto: "Business 300 credits / month All in Pro, plus 30 min video duration Export in 4k & 60 FPS" },
  ];
  // as capturas do carrossel do Submagic: a capa e os 3 L3, todos no cartão do Pro
  const visivel = textoDasCapturas(
    ["120 credits / month", "Pro caption templates", "15 long videos clipped", "5 min video duration"],
    CARTOES
  );
  const PLANOS = ["Starter", "Pro", "Business"];

  it("o caso do Submagic: 4K, 60 e Business sem captura remontam", () => {
    const m = limiteForaDasCapturas({
      limite: "No Pro, a exportação sai em 2K e 30 quadros por segundo. O 4K a 60 quadros por segundo é do plano Business.",
      visivel,
      planos: PLANOS,
    });
    expect(m.join("\n")).toMatch(/número que nenhuma captura.*4.*60/);
    expect(m.join("\n")).toMatch(/plano que nenhuma captura.*Business/);
  });

  it("a versão aprovada para o Revisor (só o que o cartão do Pro mostra) passa", () => {
    expect(
      limiteForaDasCapturas({ limite: "No Pro, a exportação sai em 2K e 30 quadros por segundo", visivel, planos: PLANOS })
    ).toEqual([]);
  });

  it("o cartão que nenhum recorte mostra não entra no visível", () => {
    expect(visivel).toContain("Export in 2K & 30 FPS");
    expect(visivel).not.toContain("4k & 60 FPS");
  });
});
