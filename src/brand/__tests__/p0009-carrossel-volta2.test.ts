// P-0009/T-04, volta 2 do Revisor: o fato na linha da tabela, o plano de cada
// recorte, os ganchos, o texto partido e o sublinhado medido pela imagem.
import { describe, it, expect } from "vitest";
import { numerosEmAlgarismo, tituloComPlano, montarSequencia, type RedacaoCarrossel } from "../carrossel-demo.js";
import { conferirRecortesCarrossel, conferirTextoCarrossel, palavrasRepetidas, milharForaDaRegra } from "../conferencia.js";
import { conferirSlide } from "../conferir-imagem.js";
import { linhaDaFerramenta, linhasComONome, mesmoPlano, planoEhGratis, regraDaFerramenta } from "../ferramentas.js";
import { montarCarrosselDemo } from "../produtor-carrossel.js";
import { PAUTAS_CARROSSEL_ETAPA_2 } from "../pautas.js";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { tabelasEmTexto, trechoNaPagina, type Recorte } from "../../media/page-capture.js";
import type { ElementoRelatorio, RelatorioSlide } from "../../media/brand-carousel.js";

/** A tabela "Disponibilidade do recurso" da ajuda do app Gemini, como o robô lê (✓/✗). */
const TABELA_GEMINI: string[][][] = [
  [
    ["Recurso", "Sem um plano com IA do Google", "Google AI Plus", "Google AI Pro", "Google AI Ultra"],
    ["Geração de imagens com o Nano Banana 2", "✓", "✓", "✓", "✓"],
    ["Recriação de imagens com o Nano Banana Pro", "✗", "✓", "✓", "✓"],
  ],
];

function rec(trecho: string, contexto: Recorte["contexto"]): Recorte {
  return {
    trecho, url: "https://x", urlFinal: "https://x", capturaEm: "2026-12-06T23:00:00Z", arquivo: `/tmp/${trecho}.png`,
    larguraPx: 900, alturaPx: 600, densidade: 3, caixas: [[0.1, 0.4, 0.6, 0.45]], menorTextoCssPx: 14, textoPartido: 0, contexto,
  };
}

describe("ferramentas: a linha da ferramenta na tabela e os planos", () => {
  const nano = regraDaFerramenta("Nano Banana Pro");
  it("lê a linha do Nano Banana Pro e a coluna do uso grátis (✗)", () => {
    const l = linhaDaFerramenta(TABELA_GEMINI, nano)!;
    expect(l.linha[0]).toBe("Recriação de imagens com o Nano Banana Pro");
    expect(l.gratis).toBe("✗");
  });
  it("a página do app Gemini tem 1 linha com o nome: não rende os L3", () => {
    expect(linhasComONome("Canvas\nRecriação de imagens com o Nano Banana Pro\nGeração de vídeo", ["Nano Banana Pro"])).toBe(1);
  });
  it("planos: Free = Free forever = grátis; Starter é pago", () => {
    const opus = regraDaFerramenta("OpusClip");
    expect(mesmoPlano("Free", "Free forever", opus)).toBe(true);
    expect(planoEhGratis("Starter", opus)).toBe(false);
    expect(planoEhGratis("Sem um plano com IA do Google", nano)).toBe(true);
  });
  it("as tabelas vão ao prompt com ✓ e ✗", () => {
    expect(tabelasEmTexto(TABELA_GEMINI)).toContain("| Recriação de imagens com o Nano Banana Pro | ✗ | ✓ | ✓ | ✓ |");
  });
});

describe("conferirRecortesCarrossel: o contexto de cada recorte", () => {
  const nano = regraDaFerramenta("Nano Banana Pro");
  it("BP-07: L3 fora da linha do Nano Banana Pro é recusado; o grátis com ✗ exige a negação e a capa na linha", () => {
    const mapa = new Map<string, Recorte>([
      ["Sem um plano de IA", rec("Sem um plano de IA", { linha: ["Sem um plano de IA", "Limites padrão"], cabecalho: ["Plano", "Limite"], plano: null, bloco: "Sem um plano de IA" })],
      ["32 mil tokens", rec("32 mil tokens", { linha: ["Sem um plano de IA", "32 mil tokens"], cabecalho: ["Plano", "Janela de contexto"], plano: "Janela de contexto", bloco: "32 mil tokens" })],
    ]);
    const r = conferirRecortesCarrossel({
      gancho: "Nano Banana Pro tem limite na versão grátis?",
      textoIA: "O uso grátis segue limites padrão.",
      capaTrecho: "Sem um plano de IA",
      capacidades: [{ trecho: "32 mil tokens", plano: "", titulo: "Janela de contexto" }],
      recortes: mapa,
      tabelas: TABELA_GEMINI,
      regra: nano,
    });
    expect(r.recusados).toEqual(["32 mil tokens"]);
    expect(r.remonta.some((m) => m.startsWith("a capa não está na linha"))).toBe(true);
    expect(r.remonta.some((m) => m.startsWith("a tabela mostra ✗"))).toBe(true);
  });

  it("BP-07 certo: a capa na linha do Pro e o texto dizendo que o grátis não tem", () => {
    const linha = TABELA_GEMINI[0][2];
    const mapa = new Map<string, Recorte>([
      ["Recriação de imagens com o Nano Banana Pro", rec("Recriação de imagens com o Nano Banana Pro", { linha, cabecalho: TABELA_GEMINI[0][0], plano: null, bloco: linha[0] })],
    ]);
    const r = conferirRecortesCarrossel({
      gancho: "Nano Banana Pro não vem no grátis",
      textoIA: "Sem um plano de IA, o app não tem o Nano Banana Pro.",
      capaTrecho: "Recriação de imagens com o Nano Banana Pro",
      capacidades: [],
      recortes: mapa,
      tabelas: TABELA_GEMINI,
      regra: nano,
    });
    expect(r.remonta).toEqual([]);
  });

  it("BP-04: o recorte é do Starter e o texto diz Free: remonta; a capa do Starter sem o plano no gancho: remonta", () => {
    const opus = regraDaFerramenta("OpusClip");
    const mapa = new Map<string, Recorte>([
      ["60 credits per month", rec("60 credits per month", { linha: null, cabecalho: null, plano: "Free", bloco: "" })],
      ["AI animated captions", rec("AI animated captions", { linha: null, cabecalho: null, plano: "Starter", bloco: "" })],
    ]);
    const base = {
      textoIA: "x", tabelas: [], regra: opus, recortes: mapa,
      capacidades: [{ trecho: "AI animated captions", plano: "Free", titulo: "Legendas animadas" }],
    };
    const r = conferirRecortesCarrossel({ ...base, gancho: "OpusClip: 60 créditos no grátis", capaTrecho: "60 credits per month" });
    expect(r.remonta.some((m) => m.includes("é do plano Starter, não do Free"))).toBe(true);
    const c = conferirRecortesCarrossel({ ...base, gancho: "OpusClip legenda sozinho", capaTrecho: "AI animated captions", capacidades: [] });
    expect(c.remonta.some((m) => m.startsWith("a capa mostra o plano Starter"))).toBe(true);
  });
});

describe("tituloComPlano e montarSequencia: cada L3 diz de que plano é", () => {
  const opus = regraDaFerramenta("OpusClip");
  it("item do Starter ganha 'No Starter:'; item do grátis não muda", () => {
    expect(tituloComPlano("Legendas animadas", "Starter", opus)).toBe("No Starter: legendas animadas");
    expect(tituloComPlano("No Starter: legendas", "Starter", opus)).toBe("No Starter: legendas");
    expect(tituloComPlano("Cortes em 1080p", "Free", opus)).toBe("Cortes em 1080p");
  });
  it("o plano do recorte manda no título; o recusado vira L1", () => {
    const r: RedacaoCarrossel = {
      gancho: ["OpusClip: 60 créditos", "por mês no grátis"], capaTrecho: "60 credits per month",
      oQueE: { titulo: "O que é", texto: "x" },
      capacidades: [
        { titulo: "Legendas animadas", trecho: "AI animated captions", texto: "x", plano: "" },
        { titulo: "Cortes em 1080p", trecho: "Up to 1080p", texto: "x", plano: "Free" },
      ],
      limite: "x", fecho: "Dá para testar.", legenda1aLinha: "x",
    };
    const mapa = new Map<string, Recorte>([
      ["60 credits per month", rec("60 credits per month", { linha: null, cabecalho: null, plano: "Free", bloco: "" })],
      ["AI animated captions", rec("AI animated captions", { linha: null, cabecalho: null, plano: "Starter", bloco: "" })],
      ["Up to 1080p", rec("Up to 1080p", { linha: null, cabecalho: null, plano: "Free", bloco: "" })],
    ]);
    const seq = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapa, recusados: ["Up to 1080p"] });
    expect(seq.slides[2].layout === "L3" && seq.slides[2].titulo).toBe("No Starter: legendas animadas");
    expect(seq.slides[3].layout).toBe("L1");
    expect(seq.titulosComPlano).toEqual(["No Starter: legendas animadas"]);
  });
});

describe("ganchos, números e palavras (volta 2)", () => {
  const base = (over: Partial<Parameters<typeof conferirTextoCarrossel>[0]>) =>
    conferirTextoCarrossel({
      textoIA: "x", trechos: [], legenda: "", urlFonte: "https://www.opus.pro/pricing", textoDaPagina: "60 credits per month 9",
      ferramenta: "OpusClip", linha: "demo", noticiaLigada: false, cta: "a", ctaDoSlide: "a", trechoNaPagina, ...over,
    }).remonta;
  it("'transforme um vídeo em 60 créditos' e 'sem comercial' remontam", () => {
    expect(base({ gancho: "Transforme um vídeo longo em 60 créditos no OpusClip" }).some((m) => m.startsWith("gancho:"))).toBe(true);
    expect(base({ textoIA: "10 mil créditos mas sem comercial" }).some((m) => m.includes("uso comercial"))).toBe(true);
  });
  it("a mesma raiz repetida ('exatamente quantas palavras exatas') remonta; a mesma palavra não", () => {
    expect(palavrasRepetidas("não detalha exatamente quantas palavras exatas")).toEqual(["exatamente ... exatas"]);
    expect(palavrasRepetidas("1 dólar no primeiro mês, primeiro plano")).toEqual([]);
  });
  it("título vazio depois do plano remonta", () => {
    expect(base({ titulos: ["No Starter:"] }).some((m) => m.startsWith("título sem conteúdo"))).toBe(true);
  });
  it("o motor troca o número por extenso pelo algarismo", () => {
    expect(numerosEmAlgarismo("custa nove dólares e dez mil créditos, vinte e cinco vozes, cem itens, três dias")).toBe(
      "custa 9 dólares e 10 mil créditos, 25 vozes, 100 itens, 3 dias"
    );
    expect(numerosEmAlgarismo("Dezembro e doze")).toBe("Dezembro e 12");
  });
  it("4K e 2K são resolução, não milhar; 10k continua errado", () => {
    expect(milharForaDaRegra("Export in 4K e 2K")).toEqual([]);
    expect(milharForaDaRegra("10k créditos")).toEqual(["10k"]);
  });
});

describe("conferirSlide: texto partido, sublinhado medido pela imagem, gancho de 4 linhas", () => {
  function el(k: string, x0: number, y0: number, x1: number, y1: number, over: Partial<ElementoRelatorio> = {}): ElementoRelatorio {
    return {
      k, x0, y0, x1, y1, fonte: "IBM Plex Sans", peso: "400", estilo: "normal", tamanhoPx: 38, cor: "", fundo: "", palavras: 3, linhas: 1,
      transborda: false, texto: "Texto", capturaUrl: null, capturaEm: null, escala: null, densidade: null, menorCss: null, alvo: null, ...over,
    };
  }
  const chip = [el("chip", 80, 72, 474, 176), el("tag-ia", 395, 95, 436, 121, { tamanhoPx: 18, fonte: "IBM Plex Mono", texto: "IA" })];
  const fontes = ["Bricolage Grotesque 200 800 normal", "IBM Plex Sans 400 normal", "IBM Plex Mono 500 normal"];
  function l3(extra: ElementoRelatorio[], cartao: Partial<ElementoRelatorio> = {}): RelatorioSlide {
    return {
      indice: 3, layout: "L3", arquivo: null, fontesCarregadas: fontes, corForaDoLugar: { claro: 0, ambar: 0 },
      elementos: [
        ...chip,
        el("titulo", 80, 216, 1000, 328, { fonte: "Bricolage Grotesque", tamanhoPx: 56 }),
        el("cartao", 80, 368, 1000, 1190, { capturaUrl: "https://x", capturaEm: "2026", textoPartido: 0, ...cartao }),
        el("captura", 114, 402, 966, 1040),
        el("pe", 112, 1108, 400, 1133, { fonte: "IBM Plex Mono", tamanhoPx: 20, texto: "https://x" }),
        el("pe", 112, 1133, 400, 1158, { fonte: "IBM Plex Mono", tamanhoPx: 20, texto: "lido em 06/12/2026" }),
        el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24 }),
        ...extra,
      ],
    };
  }
  it("o recorte que corta uma linha de texto na borda bloqueia", () => {
    expect(conferirSlide(l3([], { textoPartido: 2 }), 7).bloqueia.some((b) => b.includes("corta 2 linha"))).toBe(true);
  });
  it("sublinhado: dentro de ±2 px da caixa medida passa; 3 px fora, ou fora da captura, bloqueia", () => {
    const ok = el("sublinhado", 300, 700, 600, 706, { alvo: [301, 699, 601] });
    expect(conferirSlide(l3([ok]), 7).bloqueia).toEqual([]);
    const fora = el("sublinhado", 300, 700, 600, 706, { alvo: [303.2, 700, 600] });
    expect(conferirSlide(l3([fora]), 7).bloqueia.some((b) => b.startsWith("F03"))).toBe(true);
    const longe = el("sublinhado", 300, 1100, 600, 1106, { alvo: [300, 1100, 600] });
    expect(conferirSlide(l3([longe]), 7).bloqueia.some((b) => b.includes("fora da captura"))).toBe(true);
  });
  it("gancho de 4 linhas é [HIPÓTESE]: o motor reescreve 1 vez e marca", () => {
    const capa: RelatorioSlide = {
      indice: 1, layout: "capa", arquivo: null, fontesCarregadas: fontes, corForaDoLugar: { claro: 0, ambar: 0 },
      elementos: [
        ...chip,
        el("selo-deslize", 837, 102, 1000, 146, { tamanhoPx: 22, fonte: "IBM Plex Mono", texto: "DESLIZE →" }),
        el("cartao", 80, 216, 1000, 806, { capturaUrl: "https://x", capturaEm: "2026", textoPartido: 0 }),
        el("captura", 114, 250, 966, 700),
        el("pe", 112, 724, 400, 749, { fonte: "IBM Plex Mono", tamanhoPx: 20, texto: "https://x" }),
        el("pe", 112, 749, 400, 774, { fonte: "IBM Plex Mono", tamanhoPx: 20, texto: "lido em 06/12/2026" }),
        el("gancho", 80, 822, 1000, 1190, { fonte: "Bricolage Grotesque", tamanhoPx: 92, linhas: 4, palavras: 9, texto: "a\nb\nc\nd" }),
        el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24 }),
      ],
    };
    const r = conferirSlide(capa, 7);
    expect(r.bloqueia).toEqual([]);
    expect(r.hipotese.some((h) => h.includes("4 linhas"))).toBe(true);
  });
});

describe("montarCarrosselDemo: página que não rende os L3 troca de pauta sem chamar o Gemini", () => {
  it("BP-07 (1 linha com o nome) cai para a próxima pauta; a troca fica registrada", async () => {
    const b = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    b.produtor.carrossel.demo = "ensaio";
    const params = lerParametrosMarca(b).params!;
    const bp07 = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-07")!;
    let chamadas = 0;
    const peca = await montarCarrosselDemo({
      params,
      pautas: [bp07],
      deps: {
        capturar: async (url) => ({ ok: true, captura: { url, urlFinal: url, capturaEm: "x", texto: "Canvas\nRecriação de imagens com o Nano Banana Pro\n" + "x ".repeat(200), tabelas: TABELA_GEMINI, arquivo: null } }),
        recortar: async () => ({ ok: false, motivo: "não chega aqui" }),
        renderizar: async () => [],
        gerar: async () => {
          chamadas++;
          return "{}";
        },
      },
    });
    expect(chamadas).toBe(0);
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toContain("não rende a capa e os L3");
  });
});

describe("volta 2, depois da 1ª rodada: centenas, acento, título em português, fecho", () => {
  it("cento e vinte vira 120 (e não 'cento e 20')", async () => {
    const { numerosEmAlgarismo } = await import("../carrossel-demo.js");
    expect(numerosEmAlgarismo("cento e vinte créditos e duzentos e cinco")).toBe("120 créditos e 205");
  });
  it("texto sem acento e título igual ao trecho remontam", async () => {
    const { palavrasSemAcento } = await import("../conferencia.js");
    expect(palavrasSemAcento("A pagina mostra 120 creditos por mes")).toEqual(["pagina", "creditos", "mes"]);
    expect(palavrasSemAcento("A página mostra 120 créditos por mês")).toEqual([]);
    const r = conferirTextoCarrossel({
      textoIA: "x", trechos: [], legenda: "", urlFonte: "https://elevenlabs.io/pricing", textoDaPagina: "x",
      ferramenta: "ElevenLabs", linha: "demo", noticiaLigada: false, cta: "a", ctaDoSlide: "a", trechoNaPagina,
      titulosETrechos: [["Text to Speech", "Text to Speech"]],
    });
    expect(r.remonta.some((m) => m.startsWith("título igual ao trecho"))).toBe(true);
  });
  it("o fecho depois dos dois pontos vai em minúscula, mas a marca fica", async () => {
    const { fechoSemPrefixo } = await import("../carrossel-demo.js");
    expect(fechoSemPrefixo("O plano grátis ajuda a testar")).toBe("o plano grátis ajuda a testar");
    expect(fechoSemPrefixo("Runway ajuda a testar")).toBe("Runway ajuda a testar");
    expect(fechoSemPrefixo("ElevenLabs ajuda")).toBe("ElevenLabs ajuda");
  });
});

describe("volta 2: raiz de 4 letras e trecho repetido", () => {
  it("'exatamente quantos segundos exatos' remonta; trecho da capa repetido num L3 remonta", () => {
    expect(palavrasRepetidas("não detalha exatamente quantos segundos exatos")).toEqual(["exatamente ... exatos"]);
    const r = conferirTextoCarrossel({
      textoIA: "x", trechos: ["60 credits per month", "60 credits per month"], legenda: "", urlFonte: "https://www.opus.pro/pricing",
      textoDaPagina: "60 credits per month", ferramenta: "OpusClip", linha: "demo", noticiaLigada: false, cta: "a", ctaDoSlide: "a", trechoNaPagina,
    });
    expect(r.remonta.some((m) => m.includes("se repete"))).toBe(true);
  });
});

describe("rodada 2 (07/12): o motor escreve o milhar", () => {
  it("'10k créditos' vira '10 mil créditos'; 4K de resolução fica", async () => {
    const { numerosEmAlgarismo } = await import("../carrossel-demo.js");
    expect(numerosEmAlgarismo("10k créditos e 30K por mês, exporta em 4K")).toBe("10 mil créditos e 30 mil por mês, exporta em 4K");
  });
});
