import { describe, it } from "vitest";
import { detectCtaViolationsInText } from "../quality-gate.js";
describe("CTA check (M-93)", () => {
  it("mostra detecções", () => {
    const cap = "O link pra pegar seu material grátis tá aqui na legenda. Seu material grátis está em: iadescomplicada.com.br/materiais";
    console.log("CAPTION REAL →", JSON.stringify(detectCtaViolationsInText(cap)));
    console.log("URL só →", JSON.stringify(detectCtaViolationsInText("acesse iadescomplicada.com.br/materiais")));
    console.log("http →", JSON.stringify(detectCtaViolationsInText("veja em https://meusite.io/x")));
    console.log("NORMAL (sem url) →", JSON.stringify(detectCtaViolationsInText("Use o ChatGPT pra criar 5 ideias. Salva e me segue pra mais.")));
    console.log("menção ferramenta →", JSON.stringify(detectCtaViolationsInText("o Canva com Magic Studio é incrível, 80% mais rápido")));
  });
});
