// P-0009/T-05 — os 5 ajustes da volta 4 do Revisor (07/12/2026), antes de ligar
// o carrossel Demo, como regra (e não remendo no texto de uma pauta):
//   1. BP-05: o slide do limite traz a restrição do plano (sem uso comercial);
//   2. BP-04: "Auto reframe" é "Reenquadra o vídeo sozinho" (glossário);
//   3. "custa zero dólares" sai (o uso grátis não tem preço);
//   4. o fecho genérico do BP-04 sai;
//   5. BP-03: a faixa rosa no alto do recorte (a borda anda para fora dela).
// E o modelo da escrita: com a cota diária do gemini-4-hydrogen esgotada, a
// reserva (gemini-2.5-flash) escreve, e a peça diz quem escreveu.
import { describe, it, expect, beforeEach } from "vitest";
import {
  conferirGlossario,
  conferirRestricaoDoLimite,
  fechoGenerico,
  limiteRepeteACapa,
  precoZero,
  RESTRICAO_DA_PAUTA,
} from "../conferencia-sentido.js";
import { conferirTextoCarrossel } from "../conferencia.js";
import { CTA_CARROSSEL, montarLegendaCarrossel, promptCarrosselDemo } from "../carrossel-demo.js";
import { PAUTAS_CARROSSEL_ETAPA_2 } from "../pautas.js";
import { geradorGemini, MODELO_ESCRITA_PADRAO, MODELO_RESERVA_PADRAO } from "../redacao.js";
import { bordasSemFaixa, JS_FAIXA_FN } from "../../media/page-capture.js";
import { resetQuotaCircuit } from "../../generation/model-fallback.js";
import { conferirCobranca, precosDoTexto } from "../cartao-do-plano.js";
import { regraDaFerramenta } from "../ferramentas.js";
import type { CartaoDoPlano } from "../../media/page-capture.js";

const bp05 = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-05")!;
const bp04 = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-04")!;
const PAGINA_ELEVEN = "Free $0 /mo 10k credits per month Text to Speech Sound Effects No commercial license Starter $6 /mo $1 first month Commercial license";

function conferir(extra: Partial<Parameters<typeof conferirTextoCarrossel>[0]>) {
  const legenda = montarLegendaCarrossel({ primeiraLinha: "A ElevenLabs dá 10 mil créditos no uso grátis.", urls: ["https://elevenlabs.io/pricing"], ferramenta: "ElevenLabs", fecho: "Dá para testar vozes antes de pagar." });
  return conferirTextoCarrossel({
    textoIA: extra.textoIA ?? "x",
    trechos: [],
    legenda,
    urlFonte: "https://elevenlabs.io/pricing",
    textoDaPagina: PAGINA_ELEVEN,
    ferramenta: "ElevenLabs",
    linha: "demo",
    noticiaLigada: false,
    cta: CTA_CARROSSEL,
    ctaDoSlide: CTA_CARROSSEL,
    trechoNaPagina: (t: string, p: string) => p.includes(t),
    ...extra,
  });
}

describe("T-05, 1: o slide do limite do BP-05 traz a restrição do plano", () => {
  const r = RESTRICAO_DA_PAUTA["BP-05"];

  it("o limite da volta 4 (repete os 10 mil créditos) faz reescrever pelas duas regras", () => {
    const lim = "O uso grátis oferece 10 mil créditos por mês para gerar áudios e conteúdos na plataforma.";
    expect(limiteRepeteACapa("10k credits per month", "10k credits per month")).toBe(true);
    expect(conferirRestricaoDoLimite({ restricao: r, limite: lim, limiteTrecho: "10k credits per month", textoDaPagina: PAGINA_ELEVEN }).remonta).toHaveLength(1);
    const m = conferir({ textoIA: lim, limite: lim, limiteTrecho: "10k credits per month", capaTrecho: "10k credits per month", restricao: r }).remonta;
    expect(m.some((x) => x.startsWith("o limite repete o trecho da capa"))).toBe(true);
    expect(m.some((x) => x.includes("uso comercial"))).toBe(true);
  });

  it("o limite com a restrição e o trecho da página passa", () => {
    const lim = "O uso grátis não tem licença comercial: ela só entra a partir do Starter.";
    expect(conferirRestricaoDoLimite({ restricao: r, limite: lim, limiteTrecho: "No commercial license", textoDaPagina: PAGINA_ELEVEN }).remonta).toEqual([]);
    const m = conferir({ textoIA: lim, limite: lim, limiteTrecho: "No commercial license", capaTrecho: "10k credits per month", restricao: r }).remonta;
    expect(m.filter((x) => x.includes("uso comercial") || x.startsWith("o limite repete"))).toEqual([]);
  });

  it("dizer a restrição sem o trecho que prova também reescreve", () => {
    expect(conferirRestricaoDoLimite({ restricao: r, limite: "Sem uso comercial no grátis.", limiteTrecho: "Free $0", textoDaPagina: PAGINA_ELEVEN }).remonta).toHaveLength(1);
  });

  it("a página que não fala mais da restrição só marca (não se inventa o limite)", () => {
    const out = conferirRestricaoDoLimite({ restricao: r, limite: "x", limiteTrecho: "y", textoDaPagina: "Free 10k credits per month" });
    expect(out.remonta).toEqual([]);
    expect(out.marca).toHaveLength(1);
  });

  it("pauta sem restrição prometida não muda nada; o prompt do BP-05 pede a restrição", () => {
    expect(RESTRICAO_DA_PAUTA["BP-04"]).toBeUndefined();
    const p = promptCarrosselDemo({ pauta: bp05, textoDaPagina: PAGINA_ELEVEN, urlFonte: "https://elevenlabs.io/pricing" });
    expect(p).toContain("esta pauta promete uma restrição");
    expect(promptCarrosselDemo({ pauta: bp04, textoDaPagina: "Free 60 credits", urlFonte: "https://www.opus.pro/pricing" })).not.toContain("esta pauta promete uma restrição");
  });
});

describe("T-05, 2: glossário ('Auto reframe' é reenquadrar)", () => {
  it("'Recorta o vídeo sozinho' para 'Auto reframe' faz reescrever; 'Reenquadra o vídeo sozinho' passa", () => {
    expect(conferirGlossario([{ titulo: "Recorta o vídeo sozinho", trecho: "Auto reframe", texto: "" }], "Recorta o vídeo sozinho")).toHaveLength(1);
    expect(conferirGlossario([{ titulo: "Reenquadra o vídeo sozinho", trecho: "Auto reframe", texto: "" }], "Reenquadra o vídeo sozinho")).toEqual([]);
  });

  it("'Requadramento automático' (a volta 3) é grafia errada", () => {
    expect(conferirGlossario([], "Requadramento automático")[0]).toContain("reenquadramento");
  });

  it("entra na conferência do texto, pelo título do L3", () => {
    const m = conferir({ textoIA: "Recorta o vídeo sozinho", titulosETrechos: [["Recorta o vídeo sozinho", "Auto reframe"]] }).remonta;
    expect(m.some((x) => x.includes("reenquadrar"))).toBe(true);
  });
});

describe("T-05, 3: o uso grátis não 'custa zero'", () => {
  it("acha as formas que os modelos escreveram", () => {
    expect(precoZero("O uso grátis custa zero dólares por mês e o plano Starter custa 1 dólar.")).toEqual(["custa zero dólares"]);
    expect(precoZero("O uso grátis custa 0 dólares.")).toEqual(["custa 0 dólares"]);
    expect(precoZero("O uso grátis sai por 0 dólares.")).toEqual(["sai por 0 dólares"]);
    expect(precoZero("O uso grátis custa zero e o Starter 6.")).toEqual(["custa zero"]);
  });

  it("não pega preço de verdade nem créditos", () => {
    expect(precoZero("O Pro sai por 9,5 dólares por mês. O Starter custa 0,5 dólar. 60 créditos por mês.")).toEqual([]);
    expect(precoZero("O uso grátis dá 10 mil créditos por mês.")).toEqual([]);
  });

  it("faz reescrever na conferência; o prompt não pede mais 'o custo real do uso grátis'", () => {
    expect(conferir({ textoIA: "O uso grátis custa zero dólares por mês." }).remonta.some((x) => x.startsWith("preço zero do uso grátis"))).toBe(true);
    const p = promptCarrosselDemo({ pauta: bp05, textoDaPagina: PAGINA_ELEVEN, urlFonte: "https://elevenlabs.io/pricing" });
    expect(p).not.toContain("o custo real do uso grátis");
    expect(p).toContain("nunca 'custa zero'");
  });
});

describe("T-05, 4: o fecho genérico sai", () => {
  it("o fecho do BP-04 da volta 4 é genérico", () => {
    const f = "O OpusClip ajuda quem cria conteúdo a aproveitar vídeos longos em plataformas verticais, respeitando os limites de cada plano na edição.";
    expect(fechoGenerico(f)).toEqual(["respeitando os limites", "os limites de cada plano"]);
    expect(conferir({ textoIA: f, fecho: f }).remonta.some((x) => x.startsWith("fecho genérico"))).toBe(true);
  });

  it("os fechos concretos da volta 4 (BP-03 e BP-05) passam", () => {
    expect(fechoGenerico("Submagic ajuda criadores que postam toda semana a produzir vídeos curtos com legendas e cortes automáticos.")).toEqual([]);
    expect(fechoGenerico("Ter créditos gratuitos ajuda a testar vozes e criar conteúdos iniciais antes de assinar um plano pago.")).toEqual([]);
    expect(fechoGenerico("Dá para testar os cortes com legenda sem pagar, mas publicar com frequência exige baixar antes de expirar.")).toEqual([]);
  });
});

describe("T-05, 5: a faixa colorida na borda do recorte (BP-03)", () => {
  // o trecho em 300 a 320; o recorte começa 120 acima (180); o bloco rosa de
  // cima do cartão vai de 100 a 200 (o texto dele acaba em 170, fora do recorte)
  it("a borda de cima desce até o fim do bloco rosa", () => {
    expect(bordasSemFaixa(180, 410, 300, 320, [[100, 200]])).toEqual([200, 410]);
  });

  it("a borda de baixo sobe até o começo do bloco pintado que cruza por baixo", () => {
    expect(bordasSemFaixa(180, 410, 300, 320, [[380, 500]])).toEqual([180, 380]);
  });

  it("nunca corta o trecho: bloco que termina dentro do trecho não move a borda", () => {
    expect(bordasSemFaixa(180, 410, 300, 320, [[100, 310]])).toEqual([180, 410]);
    expect(bordasSemFaixa(180, 410, 300, 320, [[315, 500]])).toEqual([180, 410]);
  });

  it("bloco inteiro dentro do recorte (com o texto dele) fica; borda que já não corta nada também", () => {
    expect(bordasSemFaixa(180, 410, 300, 320, [[190, 250]])).toEqual([180, 410]);
    expect(bordasSemFaixa(180, 410, 300, 320, [])).toEqual([180, 410]);
  });

  it("blocos encaixados: anda até sair de todos", () => {
    expect(bordasSemFaixa(180, 410, 300, 320, [[100, 200], [150, 230]])).toEqual([230, 410]);
  });

  it("a string que roda no navegador define a mesma função", () => {
    expect(JS_FAIXA_FN.startsWith("function bordasSemFaixa(")).toBe(true);
  });
});

describe("T-05, o ensaio: 'cobrado no valor de R$ 948 por ano' diz a cobrança anual do preço mensal", () => {
  const PRO_SUB: CartaoDoPlano[] = [
    { plano: "Pro", texto: "Pro · R$ 159 · R$ 79 · /month · 120 credits / month · Yearly billing · Billed R$ 948 a year.", avisos: [] },
  ];
  const sub = regraDaFerramenta("Submagic");

  it("a frase do BP-03 do ensaio passa (o 79 herda o 'cobrado ... por ano' do 948)", () => {
    const t = "O plano Pro custa 79 reais por mês, cobrado no valor de R$ 948 por ano.";
    expect(precosDoTexto(t, sub).map((p) => p.condicoes)).toEqual([["anual"], ["anual"]]);
    expect(conferirCobranca(t, PRO_SUB, sub).remonta).toEqual([]);
  });

  it("sem a cobrança anual dita, a regra antiga continua", () => {
    expect(conferirCobranca("O plano Pro custa 79 reais por mês.", PRO_SUB, sub).remonta).toHaveLength(1);
    // "cobrado" sem "por ano" depois do total não herda nada
    expect(precosDoTexto("O plano Pro custa 79 reais por mês, cobrado junto com R$ 948, à vista.", sub)[0].condicoes).toEqual([]);
  });
});

describe("T-05: a cota do gemini-4-hydrogen esgotada (simulada, sem rede)", () => {
  beforeEach(() => resetQuotaCircuit());

  /** O erro que o Gemini devolve com a cota DIÁRIA esgotada (429 + QuotaFailure PerDay). */
  function cotaDiaria(modelo: string): Error {
    const e = new Error(`[429 Too Many Requests] You exceeded your current quota (${modelo})`) as Error & { status: number; errorDetails: unknown[] };
    e.status = 429;
    e.errorDetails = [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }];
    return e;
  }

  it("o padrão é Hydrogen com flash de reserva; sem cota no Hydrogen, o flash escreve na hora e diz quem foi", async () => {
    expect(MODELO_ESCRITA_PADRAO).toBe("gemini-4-hydrogen");
    expect(MODELO_RESERVA_PADRAO).toBe("gemini-2.5-flash");
    const chamados: string[] = [];
    const gerar = geradorGemini("chave-de-teste", {
      antesDaChamada: (m) => {
        chamados.push(m);
        if (m === "gemini-4-hydrogen") throw cotaDiaria(m);
      },
      chamar: async (m) => `{"modelo":"${m}"}`,
    });
    const t0 = Date.now();
    expect(await gerar("p1")).toBe('{"modelo":"gemini-2.5-flash"}');
    expect(gerar.ultimoModelo).toBe("gemini-2.5-flash");
    // a 2ª chamada (a reescrita) já vai direto para a reserva: o disjuntor da cota diária
    expect(await gerar("p2")).toBe('{"modelo":"gemini-2.5-flash"}');
    expect(chamados).toEqual(["gemini-4-hydrogen", "gemini-2.5-flash", "gemini-2.5-flash"]);
    // cota diária não espera (45 s não reseta a cota do dia)
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("com cota, o Hydrogen escreve", async () => {
    const gerar = geradorGemini("chave-de-teste", { chamar: async (m) => m });
    expect(await gerar("p")).toBe("gemini-4-hydrogen");
    expect(gerar.ultimoModelo).toBe("gemini-4-hydrogen");
  });
});
