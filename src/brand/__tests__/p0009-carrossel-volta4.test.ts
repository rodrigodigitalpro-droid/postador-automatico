// P-0009/T-04 — volta 4 (decisão do dono, 07/12/2026):
//   (1) a escrita é do gemini-4-hydrogen, com o gemini-2.5-flash de reserva
//       (o teste fica em p0009-vicios-modelo.test.ts);
//   (2) o slide de recurso sem plano confirmado no recorte sai da sequência;
//   (3) o motor põe a moeda do cartão ("custa 79" vira "custa 79 reais") e o
//       título do slide do limite passa a "O limite que a página mostra".
import { describe, it, expect } from "vitest";
import { moedaDoCartao, porMoedaDoCartao, precosSemMoeda, conferirCobranca } from "../cartao-do-plano.js";
import { montarSequencia, planoConfirmado, TITULO_LIMITE, type RedacaoCarrossel } from "../carrossel-demo.js";
import { redacaoComMoeda } from "../produtor-carrossel.js";
import { regraDaFerramenta } from "../ferramentas.js";
import type { CartaoDoPlano, Recorte } from "../../media/page-capture.js";

const opus = regraDaFerramenta("OpusClip");
const submagic = regraDaFerramenta("Submagic");

const PRO_SUB: CartaoDoPlano[] = [
  { plano: "Pro", texto: "Pro · R$ 159 · R$ 79 · /month · save R$ 960 a year · 120 credits / month · 5 min video duration · Yearly billing · Billed R$ 948 a year.", avisos: [] },
];
const CARTOES_OPUS: CartaoDoPlano[] = [
  { plano: "Free", texto: "Free · Free forever · $0 USD/mo · 60 credits · per month · Has watermark", avisos: ["Has watermark"] },
  { plano: "Starter", texto: "Starter · $15 USD · $9 USD/mo · Starter plan only available in monthly · $9 billed monthly · 150 credits", avisos: [] },
];

describe("volta 4, decisão 3: o motor põe a moeda do cartão", () => {
  it("lê a moeda colada ao número no cartão", () => {
    expect(moedaDoCartao(PRO_SUB[0].texto, "79")).toBe("R$");
    expect(moedaDoCartao(CARTOES_OPUS[1].texto, "9")).toBe("$");
    expect(moedaDoCartao("Pro · 12 USD/mo", "12")).toBe("USD");
    expect(moedaDoCartao(PRO_SUB[0].texto, "7")).toBeNull();
  });

  it("'o plano Pro custa 79 por mês' vira '79 reais' (o texto que o robô barrou na volta 3)", () => {
    const r = porMoedaDoCartao("O plano Pro custa 79 por mês, cobrado por ano.", PRO_SUB, submagic);
    expect(r.texto).toBe("O plano Pro custa 79 reais por mês, cobrado por ano.");
    expect(r.trocas).toEqual(['"custa 79" → "custa 79 reais"']);
    // depois do motor, a conferência não acha mais preço sem moeda, e a cobrança confere
    expect(precosSemMoeda(r.texto)).toEqual([]);
    expect(conferirCobranca(r.texto, PRO_SUB, submagic).remonta).toEqual([]);
  });

  it("a moeda é a do cartão do plano citado (dólar no OpusClip, singular no 1)", () => {
    expect(porMoedaDoCartao("O Starter custa 9 por mês.", CARTOES_OPUS, opus).texto).toBe("O Starter custa 9 dólares por mês.");
    expect(porMoedaDoCartao("O Starter custa 1 no 1º mês.", [{ plano: "Starter", texto: "$1 first month", avisos: [] }], opus).texto).toBe("O Starter custa 1 dólar no 1º mês.");
  });

  it("não mexe no que já tem moeda, no zero, em créditos nem quando o cartão não mostra o número", () => {
    for (const t of ["O Pro custa 79 reais por mês.", "O Pro custa R$ 79.", "O uso grátis custa 0.", "O Pro custa 120 créditos.", "O Pro custa 55 por mês."]) {
      expect(porMoedaDoCartao(t, PRO_SUB, submagic)).toEqual({ texto: t, trocas: [] });
    }
    // sem cartão nenhum, o texto fica (e a conferência pede a reescrita, como antes)
    expect(porMoedaDoCartao("O Pro custa 79 por mês.", [], submagic).trocas).toEqual([]);
  });

  it("vale em todos os textos da IA, nunca nos trechos copiados da página", () => {
    const r = {
      gancho: ["Submagic Pro:", "120 créditos"],
      capaTrecho: "120 credits / month",
      oQueE: { titulo: "O que é o Submagic", texto: "Legenda vídeos curtos. O plano Pro custa 79 por mês, cobrado por ano." },
      capacidades: [{ titulo: "No Pro: legendas", trecho: "R$ 79", texto: "x", plano: "Pro" }],
      limite: "No plano Pro, o vídeo vai até 5 minutos.",
      limiteTrecho: "5 min video duration",
      fecho: "Dá para testar antes de assinar.",
      legenda1aLinha: "O Submagic Pro custa 79 por mês, cobrado por ano.",
    } satisfies RedacaoCarrossel;
    const out = redacaoComMoeda(r, PRO_SUB, submagic);
    expect(out.redacao.oQueE.texto).toContain("custa 79 reais por mês");
    expect(out.redacao.legenda1aLinha).toContain("custa 79 reais por mês");
    expect(out.redacao.capacidades[0].trecho).toBe("R$ 79");
    expect(out.redacao.capaTrecho).toBe("120 credits / month");
    expect(out.trocas.length).toBe(2);
  });
});

describe("volta 4, o que a 1ª rodada mostrou", () => {
  it("o motivo da cobrança anual diz a frase do preço", () => {
    const m = conferirCobranca("Submagic Pro: R$ 79 por mês.", PRO_SUB, submagic).remonta;
    expect(m.some((x) => x.includes('a frase "Submagic Pro: R$ 79 por mês."'))).toBe(true);
  });

  it("BP-05: o trecho '10k credits per month' aceita o limite com '10 mil'", async () => {
    const { conferirTextoCarrossel } = await import("../conferencia.js");
    const { CTA_CARROSSEL, montarLegendaCarrossel } = await import("../carrossel-demo.js");
    const legenda = montarLegendaCarrossel({ primeiraLinha: "ElevenLabs: 10 mil créditos por mês no uso grátis.", urls: ["https://elevenlabs.io/pricing"], ferramenta: "ElevenLabs", fecho: "Dá para testar vozes antes de pagar." });
    const lim = (limite: string) =>
      conferirTextoCarrossel({
        textoIA: limite, trechos: [], legenda, urlFonte: "https://elevenlabs.io/pricing", textoDaPagina: "Free $0 10k credits per month No commercial license", ferramenta: "ElevenLabs",
        linha: "demo", noticiaLigada: false, cta: CTA_CARROSSEL, ctaDoSlide: CTA_CARROSSEL, trechoNaPagina: (t: string, p: string) => p.includes(t),
        limite, limiteTrecho: "10k credits per month",
      }).remonta;
    expect(lim("No uso grátis, são 10 mil créditos por mês, sem licença comercial").filter((m) => m.includes("número do limite_trecho"))).toEqual([]);
    expect(lim("No uso grátis, não há licença comercial").some((m) => m.includes("número do limite_trecho"))).toBe(true);
  });

  it("BP-04: a linha do gancho com mais de 22 caracteres pede reescrita já na conferência do texto", async () => {
    const { conferirTextoCarrossel } = await import("../conferencia.js");
    const { CTA_CARROSSEL, montarLegendaCarrossel } = await import("../carrossel-demo.js");
    const legenda = montarLegendaCarrossel({ primeiraLinha: "O OpusClip dá 60 créditos por mês no grátis.", urls: ["https://www.opus.pro/pricing"], ferramenta: "OpusClip", fecho: "Dá para testar cortes antes de pagar." });
    const c = (linhas: string[]) =>
      conferirTextoCarrossel({
        textoIA: linhas.join(" "), trechos: [], legenda, urlFonte: "https://www.opus.pro/pricing", textoDaPagina: "Free 60 credits per month", ferramenta: "OpusClip",
        linha: "demo", noticiaLigada: false, cta: CTA_CARROSSEL, ctaDoSlide: CTA_CARROSSEL, trechoNaPagina: (t: string, p: string) => p.includes(t),
        ganchoLinhas: linhas,
      }).remonta.filter((m) => m.startsWith("gancho: a linha"));
    expect(c(["OpusClip dá 60 créditos", "por mês no grátis"])).toEqual(['gancho: a linha "OpusClip dá 60 créditos" tem 23 caracteres (até 22 por linha); quebre em outra linha ou encurte']);
    expect(c(["OpusClip dá", "60 créditos por mês", "no uso grátis"])).toEqual([]);
  });
});

describe("volta 4, decisão 3: o título do slide do limite", () => {
  it("é 'O limite que a página mostra'", () => {
    expect(TITULO_LIMITE).toBe("O limite que a página mostra");
  });
});

function rec(trecho: string, plano: string | null): Recorte {
  return {
    trecho,
    url: "https://www.opus.pro/pricing",
    urlFinal: "https://www.opus.pro/pricing",
    capturaEm: "2026-12-07T10:00:00.000Z",
    arquivo: "/tmp/r.png",
    larguraPx: 1170,
    alturaPx: 900,
    densidade: 3,
    caixas: [[0.2, 0.4, 0.7, 0.45]],
    menorTextoCssPx: 14,
    contexto: { linha: null, cabecalho: null, plano, bloco: trecho },
  };
}

describe("volta 4, decisão 2: o recurso sem plano confirmado no recorte sai da sequência", () => {
  const r: RedacaoCarrossel = {
    gancho: ["OpusClip tem", "60 créditos", "no uso grátis"],
    capaTrecho: "60 credits",
    oQueE: { titulo: "O que é o OpusClip", texto: "Corta vídeos longos." },
    capacidades: [
      { titulo: "Reenquadramento automático", trecho: "Auto reframe", texto: "x", plano: "Free" },
      { titulo: "Legendas com destaque", trecho: "AI captions with emoji", texto: "x", plano: "Free" },
      // a rodada 2 (Hydrogen): o título diz Starter, mas o recorte não confirmou o plano
      { titulo: "No Starter: edição e YouTube", trecho: "Edit and post to YouTube", texto: "x", plano: "Starter" },
      { titulo: "Envio local de até 10GB", trecho: "Upload up to 10GB", texto: "x", plano: "" },
    ],
    limite: "No uso grátis, o arquivo tem marca d'água.",
    limiteTrecho: "Has watermark",
    fecho: "Dá para testar.",
    legenda1aLinha: "OpusClip tem 60 créditos no uso grátis.",
  };
  const mapa = new Map<string, Recorte>([
    ["60 credits", rec("60 credits", "Free")],
    ["Auto reframe", rec("Auto reframe", "Free")],
    ["AI captions with emoji", rec("AI captions with emoji", "Free")],
    ["Edit and post to YouTube", rec("Edit and post to YouTube", null)],
    ["Upload up to 10GB", rec("Upload up to 10GB", null)],
  ]);

  it("sai da sequência: nem L3, nem L1; o plano que o Gemini disse não basta", () => {
    const seq = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapa });
    expect(seq.semPlano).toEqual(["Edit and post to YouTube", "Upload up to 10GB"]);
    const titulos = seq.slides.map((s) => ("titulo" in s ? s.titulo : "capa"));
    expect(titulos).not.toContain("No Starter: edição e YouTube");
    expect(titulos).not.toContain("Envio local de até 10GB");
    expect(seq.slides.filter((s) => s.layout === "L3").length).toBe(2);
    expect(seq.slides.length).toBe(6);
    expect(seq.slides[seq.slides.length - 2]).toMatchObject({ layout: "L1", titulo: "O limite que a página mostra", papel: "limite" });
  });

  it("página sem planos na regra (não separa por plano) confirma sempre", () => {
    expect(planoConfirmado(rec("x", null), { ...opus, planos: [] })).toBe(true);
    expect(planoConfirmado(rec("x", null), opus)).toBe(false);
    expect(planoConfirmado(rec("x", "Free"), opus)).toBe(true);
    expect(planoConfirmado(rec("x", "  "), opus)).toBe(false);
  });
});
