// P-0009/T-04 — etapa 2 do produtor: carrossel Demo no Instagram (Playbook §8.18.8).
import { describe, it, expect } from "vitest";
import {
  CTA_CARROSSEL,
  fraseNormal,
  redacaoEmFraseNormal,
  TITULO_L6,
  TITULO_LIMITE,
  lerRedacaoCarrossel,
  montarLegendaCarrossel,
  montarSequencia,
  promptCarrosselDemo,
  textoDoLimite,
  type RedacaoCarrossel,
} from "../carrossel-demo.js";
import { conferirTextoCarrossel, numerosPorExtenso } from "../conferencia.js";
import { conferirImagem } from "../conferir-imagem.js";
import { montarCarrosselDemo, type DepsCarrossel } from "../produtor-carrossel.js";
import { PAUTAS_CARROSSEL_ETAPA_2, PAUTAS_ETAPA_1, type Pauta } from "../pautas.js";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { trechoNaPagina, type Recorte } from "../../media/page-capture.js";
import { htmlCartao, htmlDoSlide, lidoEm, topoDoGancho, urlDoPe, type ElementoRelatorio, type RelatorioSlide } from "../../media/brand-carousel.js";
import { rotuloPorFerramenta, wantsAiLabel } from "../../publish/ai-label.js";
import { LINHA_FINAL_DA_MARCA } from "../../media/tweet-reel-caption.js";

const PAGINA =
  "OpusClip pricing. Free forever $0 USD/mo. 60 credits per month. Up to 1080p rendered clips. Expires after 3 days. " +
  "Starter $15 USD/mo. 150 credits per month. AI animated captions in 20+ languages. Remove watermark.";

function redacao(over: Partial<RedacaoCarrossel> = {}): RedacaoCarrossel {
  return {
    gancho: ["OpusClip: 60 créditos", "por mês no uso grátis"],
    capaTrecho: "60 credits per month",
    oQueE: { titulo: "O que é o OpusClip", texto: "O OpusClip transforma um vídeo longo em cortes. O uso grátis dá 60 créditos por mês e o Starter custa 15 dólares." },
    capacidades: [
      { titulo: "Cortes em 1080p", trecho: "Up to 1080p rendered clips", texto: "Os cortes saem em até 1080p.", plano: "Free" },
      { titulo: "No Starter: sem marca d'água", trecho: "Remove watermark", texto: "No Starter, o vídeo sai sem a marca d'água.", plano: "Starter" },
      { titulo: "No Starter: legendas animadas", trecho: "AI animated captions in 20+ languages", texto: "Legendas animadas em mais de 20 línguas.", plano: "Starter" },
    ],
    // volta 3: o limite é o que a página mostra ("Expires after 3 days" é limite, não L3)
    limite: "No uso grátis, os cortes expiram em 3 dias",
    limiteTrecho: "Expires after 3 days",
    fecho: "Dá para testar cortes de um vídeo longo antes de pagar.",
    legenda1aLinha: "OpusClip dá 60 créditos por mês no uso grátis.",
    ...over,
  };
}

function recorte(trecho: string, i = 1): Recorte {
  return {
    trecho,
    url: "https://www.opus.pro/pricing",
    urlFinal: "https://www.opus.pro/pt-br/pricing",
    capturaEm: "2026-12-06T23:00:00.000Z",
    arquivo: `/tmp/recorte-${i}.png`,
    larguraPx: 1170,
    alturaPx: 900,
    densidade: 3,
    caixas: [[0.2, 0.4, 0.7, 0.45]],
    menorTextoCssPx: 14,
    // volta 4: o recorte confirma o plano (senão o slide sai da sequência)
    contexto: { linha: null, cabecalho: null, plano: /watermark|captions/i.test(trecho) ? "Starter" : "Free", bloco: trecho },
  };
}

function mapaDe(r: RedacaoCarrossel, faltando: string[] = []): Map<string, Recorte> {
  const m = new Map<string, Recorte>();
  [r.capaTrecho, ...r.capacidades.map((c) => c.trecho)].forEach((t, i) => {
    if (!faltando.includes(t)) m.set(t, recorte(t, i + 1));
  });
  return m;
}

describe("montarSequencia (§8.13.3, Demo de uma ferramenta)", () => {
  it("capa com prova · L1 · L3 por capacidade · L1 do limite · L6, e nada depois do L6", () => {
    const r = redacao();
    const { slides, capaSemCaptura } = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapaDe(r) });
    expect(capaSemCaptura).toBe(false);
    expect(slides.map((s) => s.layout)).toEqual(["capa", "L1", "L3", "L3", "L3", "L1", "L6"]);
    const lim = slides[5];
    expect(lim.layout === "L1" && lim.titulo).toBe(TITULO_LIMITE);
    expect(lim.layout === "L1" && lim.texto).toContain("Não testei à mão: é o que a página oficial mostra.");
    const fim = slides[6];
    expect(fim.layout === "L6" && fim.titulo).toBe(TITULO_L6);
    expect(fim.layout === "L6" && fim.cta).toBe(CTA_CARROSSEL);
    expect(slides[0].layout === "capa" && slides[0].deslize).toBe(true);
  });

  it("F04: capacidade sem captura vira L1, sem prova", () => {
    const r = redacao();
    const { slides, semCaptura } = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapaDe(r, ["Remove watermark"]) });
    expect(slides[3].layout).toBe("L1");
    expect(slides[3].layout === "L1" && slides[3].papel).toBe("capacidade_sem_captura");
    expect(semCaptura).toEqual(["Remove watermark"]);
  });

  it("F02, RB28: capa sem captura não monta (a pauta troca)", () => {
    const r = redacao();
    const out = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapaDe(r, [r.capaTrecho]) });
    expect(out.capaSemCaptura).toBe(true);
    expect(out.slides).toEqual([]);
  });

  it("com #publi, sem selo de deslize (C05); no máximo 5 capacidades (faixa 6 a 9)", () => {
    const caps = Array.from({ length: 7 }, (_, i) => ({ titulo: `Item ${i}`, trecho: `t${i}`, texto: "x", plano: "" }));
    const r = redacao({ capacidades: caps });
    const out = montarSequencia({ redacao: r, ferramenta: "OpusClip", recortes: mapaDe(r), publi: true });
    expect(out.slides.length).toBe(9);
    expect(out.slides[0].layout === "capa" && out.slides[0].deslize).toBe(false);
  });

  it("decisão 6: no Google Flow, o limite sem 'não testei à mão'", () => {
    expect(textoDoLimite("A página não diz o custo por vídeo", "Google Flow")).toBe(
      "A página não diz o custo por vídeo. É o que a página oficial mostra."
    );
  });
});

describe("fraseNormal (ID §2: o motor acerta só a caixa)", () => {
  it("maiúscula no começo e depois de ponto; o nome da ferramenta como ela escreve; o gancho só na 1ª linha", () => {
    expect(fraseNormal("o opusclip corta vídeos. o uso grátis dá 60 créditos.", "OpusClip")).toBe(
      "O OpusClip corta vídeos. O uso grátis dá 60 créditos."
    );
    const r = redacaoEmFraseNormal(redacao({ gancho: ["opusclip: 60 créditos", "por mês no uso grátis"] }), "OpusClip");
    expect(r.gancho).toEqual(["OpusClip: 60 créditos", "por mês no uso grátis"]);
    expect(r.capaTrecho).toBe("60 credits per month"); // o trecho da página nunca muda
  });
});

describe("lerRedacaoCarrossel", () => {
  it("lê o JSON com todos os campos e recusa o incompleto", () => {
    const raw = JSON.stringify({
      gancho: ["A", "b"],
      capa_trecho: "60 credits",
      o_que_e: { titulo: "T", texto: "X" },
      capacidades: [{ titulo: "c", trecho: "t", texto: "x" }],
      limite: "L",
      fecho: "F",
      legenda_1a_linha: "P",
    });
    expect(lerRedacaoCarrossel("```json\n" + raw + "\n```")?.capaTrecho).toBe("60 credits");
    expect(lerRedacaoCarrossel(JSON.stringify({ gancho: ["A"] }))).toBeNull();
    expect(lerRedacaoCarrossel("não é json")).toBeNull();
  });

  it("o prompt leva a página, a regra do milhar e o trecho letra por letra", () => {
    const p = promptCarrosselDemo({ pauta: PAUTAS_CARROSSEL_ETAPA_2.find((x) => x.id === "BP-04")!, textoDaPagina: PAGINA, urlFonte: "https://www.opus.pro/pricing" });
    expect(p).toContain("60 credits per month");
    expect(p).toContain("'10 mil'");
    expect(p).toContain("LETRA POR LETRA");
  });
});

describe("montarLegendaCarrossel (§5, LG03, LG06, LG07)", () => {
  it("1ª linha, URL, honestidade, fecho, o CTA do L6 e a última linha da marca", () => {
    const leg = montarLegendaCarrossel({
      primeiraLinha: "OpusClip dá 60 créditos por mês no uso grátis.",
      urls: ["https://www.opus.pro/pricing"],
      ferramenta: "OpusClip",
      fecho: "Dá para testar cortes antes de pagar.",
    });
    const blocos = leg.split("\n\n");
    expect(blocos[0]).toBe("OpusClip dá 60 créditos por mês no uso grátis.");
    expect(blocos[1]).toBe("Página oficial: https://www.opus.pro/pricing");
    expect(blocos[2]).toBe("O que a página oficial mostra; não testei à mão.");
    expect(blocos[3]).toBe("O que isso muda para o seu conteúdo: dá para testar cortes antes de pagar.");
    expect(blocos[4]).toBe(`${CTA_CARROSSEL}.`);
    expect(blocos[5]).toBe(LINHA_FINAL_DA_MARCA);
    expect(leg).not.toMatch(/[Cc]omenta\s+[A-Z]{3,}/);
  });
});

describe("conferirTextoCarrossel (§8.18.10)", () => {
  const base = (over: Partial<Parameters<typeof conferirTextoCarrossel>[0]> = {}) => {
    const r = redacao();
    const legenda = montarLegendaCarrossel({ primeiraLinha: r.legenda1aLinha, urls: ["https://www.opus.pro/pricing"], ferramenta: "OpusClip", fecho: r.fecho });
    return conferirTextoCarrossel({
      textoIA: [r.gancho.join(" "), r.oQueE.texto, r.limite, r.fecho].join("\n"),
      trechos: [r.capaTrecho, ...r.capacidades.map((c) => c.trecho)],
      legenda,
      urlFonte: "https://www.opus.pro/pricing",
      textoDaPagina: PAGINA,
      ferramenta: "OpusClip",
      linha: "demo",
      noticiaLigada: false,
      cta: CTA_CARROSSEL,
      ctaDoSlide: CTA_CARROSSEL,
      trechoNaPagina,
      frases: [r.gancho[0], r.oQueE.texto],
      gancho: r.gancho.join(" "),
      capaTrecho: r.capaTrecho,
      ...over,
    });
  };

  it("o carrossel certo passa", () => {
    const c = base();
    expect(c.bloqueia).toEqual([]);
    expect(c.remonta).toEqual([]);
  });

  it("RB47: número fora da página bloqueia (troca de pauta)", () => {
    expect(base({ textoIA: "O uso grátis dá 90 créditos por mês." }).bloqueia.some((b) => b.startsWith("RB47"))).toBe(true);
  });

  it("F01: trecho que não está na página remonta", () => {
    expect(base({ trechos: ["60 credits per month", "texto inventado"] }).remonta.some((m) => m.startsWith("F01"))).toBe(true);
  });

  it("ID §2 e regra do milhar: por extenso e '10k' remontam", () => {
    expect(numerosPorExtenso("o uso grátis dá sessenta créditos")).toEqual(["sessenta"]);
    expect(base({ textoIA: "O uso grátis dá sessenta créditos." }).remonta.some((m) => m.startsWith("número por extenso"))).toBe(true);
    expect(base({ textoIA: "O OpusClip dá 60 créditos, até 10k." }).remonta.some((m) => m.includes("milhar"))).toBe(true);
  });

  it("§8.13.3: o trecho da capa tem de mostrar o número do gancho", () => {
    expect(base({ capaTrecho: "Remove watermark" }).remonta.some((m) => m.startsWith("§8.13.3"))).toBe(true);
  });

  it("frase com minúscula e nome da ferramenta errado remontam", () => {
    expect(base({ frases: ["opusclip transforma vídeo"] }).remonta.some((m) => m.startsWith("frase começando"))).toBe(true);
    expect(base({ textoIA: "O opusclip dá 60 créditos." }).remonta.some((m) => m.startsWith("o nome da ferramenta"))).toBe(true);
  });

  it("LG07: o CTA da legenda diferente do slide final bloqueia", () => {
    expect(base({ ctaDoSlide: "Comenta CORTES" }).bloqueia.some((b) => b.startsWith("LG07"))).toBe(true);
  });

  it("a IA não escreve 'não testei' (a frase é do motor)", () => {
    expect(base({ textoIA: "Não testei à mão o OpusClip." }).remonta.some((m) => m.startsWith("LG03"))).toBe(true);
  });
});

// ---------- a imagem (§8.13.0) ----------
function el(k: string, x0: number, y0: number, x1: number, y1: number, over: Partial<ElementoRelatorio> = {}): ElementoRelatorio {
  return {
    k, x0, y0, x1, y1,
    fonte: k === "gancho" || k === "titulo" || k === "cta" ? "Bricolage Grotesque" : k === "pe" ? "IBM Plex Mono" : "IBM Plex Sans",
    peso: "400", estilo: "normal", tamanhoPx: k === "gancho" ? 92 : k === "titulo" || k === "cta" ? 56 : k === "pe" ? 20 : k === "tag-ia" ? 18 : 38,
    cor: "rgb(245, 242, 234)", fundo: "rgba(0, 0, 0, 0)", palavras: 4, linhas: 1, transborda: false, texto: "Texto",
    capturaUrl: null, capturaEm: null, escala: null, densidade: null, menorCss: null, alvo: null,
    ...over,
  };
}
const FONTES = ["Bricolage Grotesque 200 800 normal", "IBM Plex Sans 400 normal", "IBM Plex Mono 500 normal"];
function chipEls(): ElementoRelatorio[] {
  return [el("chip", 80, 72, 474, 176), el("tag-ia", 395, 95, 436, 121, { texto: "IA" }), el("chip-nome", 188, 92, 384, 124, { texto: "Rodrigo Felix" })];
}
function cartaoEls(y0: number, y1: number): ElementoRelatorio[] {
  return [
    el("cartao", 80, y0, 1000, y1, { capturaUrl: "https://www.opus.pro/pt-br/pricing", capturaEm: "2026-12-06T23:00:00.000Z", escala: 0.72, densidade: 3, menorCss: 14 }),
    el("captura", 114, y0 + 34, 966, y1 - 120),
    el("sublinhado", 300, y0 + 300, 700, y0 + 306, { alvo: [300, y0 + 300, 700] }),
    el("pe", 112, y1 - 82, 450, y1 - 57, { texto: "https://www.opus.pro/pricing" }),
    el("pe", 112, y1 - 57, 330, y1 - 32, { texto: "lido em 06/12/2026" }),
  ];
}
function slide(indice: number, layout: RelatorioSlide["layout"], elementos: ElementoRelatorio[]): RelatorioSlide {
  return { indice, layout, arquivo: null, elementos: [...chipEls(), ...elementos], fontesCarregadas: FONTES, corForaDoLugar: { claro: 0, ambar: 0 } };
}
function carrosselBom(): RelatorioSlide[] {
  return [
    slide(1, "capa", [
      el("selo-deslize", 837, 102, 1000, 146, { texto: "DESLIZE →", tamanhoPx: 22 }),
      ...cartaoEls(216, 898),
      el("gancho", 80, 914, 1000, 1190, { linhas: 3, palavras: 8, texto: "OpusClip: 60 créditos\npor mês no\nuso grátis" }),
      el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24, texto: "Imagem: página oficial da ferramenta" }),
    ]),
    slide(2, "L1", [el("titulo", 80, 216, 1000, 328), el("texto", 80, 368, 1000, 1190, { palavras: 30 })]),
    slide(3, "L3", [el("titulo", 80, 216, 1000, 328), ...cartaoEls(368, 1190), el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24 })]),
    slide(4, "L3", [el("titulo", 80, 216, 1000, 328), ...cartaoEls(368, 1190), el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24 })]),
    slide(5, "L3", [el("titulo", 80, 216, 1000, 328), ...cartaoEls(368, 1190), el("credito", 80, 1222, 1000, 1254, { tamanhoPx: 24 })]),
    slide(6, "L1", [el("titulo", 80, 216, 1000, 328), el("texto", 80, 368, 1000, 1190, { palavras: 25 })]),
    slide(7, "L6", [el("titulo", 80, 216, 1000, 328, { linhas: 2, palavras: 7 }), el("texto", 80, 368, 1000, 982, { palavras: 20 }), el("cta", 80, 998, 1000, 1190, { palavras: 6 })]),
  ];
}

describe("conferirImagem (§8.13.0, §8.13.13)", () => {
  it("o carrossel certo passa nas duas classes", () => {
    expect(conferirImagem(carrosselBom())).toEqual({ bloqueia: [], hipotese: [] });
  });

  it("P02: chip fora do lugar ou ausente bloqueia", () => {
    const c = carrosselBom();
    c[2].elementos = c[2].elementos.map((e) => (e.k === "chip" ? { ...e, y0: 90 } : e));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("P02 slide 3"))).toBe(true);
    const d = carrosselBom();
    d[1].elementos = d[1].elementos.filter((e) => e.k !== "chip");
    expect(conferirImagem(d).bloqueia.some((b) => b.startsWith("P02 slide 2"))).toBe(true);
  });

  it("P01: texto fora da área segura bloqueia; P13: texto de 18 px e fonte de reserva bloqueiam", () => {
    const c = carrosselBom();
    c[1].elementos.push(el("texto", 80, 1200, 1000, 1290));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("P01 slide 2"))).toBe(true);
    const d = carrosselBom();
    d[1].elementos = d[1].elementos.map((e) => (e.k === "texto" ? { ...e, tamanhoPx: 18 } : e));
    expect(conferirImagem(d).bloqueia.some((b) => b.startsWith("P13 slide 2"))).toBe(true);
    const f = carrosselBom();
    f[1].fontesCarregadas = ["IBM Plex Sans 400 normal"];
    expect(conferirImagem(f).bloqueia.some((b) => b.includes("Bricolage Grotesque não carregou"))).toBe(true);
  });

  it("a tag 'IA' de 18 px é a exceção registrada da G10", () => {
    expect(conferirImagem(carrosselBom()).bloqueia.some((b) => b.includes("tag-ia"))).toBe(false);
  });

  it("P03 e P04: Claro e Âmbar fora do lugar bloqueiam", () => {
    const c = carrosselBom();
    c[0].corForaDoLugar = { claro: 40, ambar: 3 };
    const r = conferirImagem(c);
    expect(r.bloqueia.some((b) => b.startsWith("P03"))).toBe(true);
    expect(r.bloqueia.some((b) => b.startsWith("P04"))).toBe(true);
  });

  it("F02: cartão sem captura_url e captura_em bloqueia; F01: sem 'lido em' bloqueia", () => {
    const c = carrosselBom();
    c[2].elementos = c[2].elementos.map((e) => (e.k === "cartao" ? { ...e, capturaEm: null } : e));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("F02 slide 3"))).toBe(true);
    const d = carrosselBom();
    d[3].elementos = d[3].elementos.filter((e) => !(e.k === "pe" && e.texto.startsWith("lido")));
    expect(conferirImagem(d).bloqueia.some((b) => b.startsWith("F01 slide 4"))).toBe(true);
  });

  it("G14: texto por cima da captura bloqueia; F03: sublinhado fora da caixa do trecho bloqueia", () => {
    const c = carrosselBom();
    c[2].elementos.push(el("texto", 200, 500, 600, 560));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("G14 slide 3"))).toBe(true);
    const d = carrosselBom();
    d[2].elementos = d[2].elementos.map((e) => (e.k === "sublinhado" ? { ...e, x0: e.x0 + 5 } : e));
    expect(conferirImagem(d).bloqueia.some((b) => b.startsWith("F03 slide 3"))).toBe(true);
  });

  it("ID §4: o texto da captura abaixo de 20 px bloqueia", () => {
    const c = carrosselBom();
    c[2].elementos = c[2].elementos.map((e) => (e.k === "cartao" ? { ...e, menorCss: 8 } : e));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("ID §4 slide 3"))).toBe(true);
  });

  it("texto cortado bloqueia (encurta, nunca espreme)", () => {
    const c = carrosselBom();
    c[1].elementos = c[1].elementos.map((e) => (e.k === "texto" ? { ...e, transborda: true } : e));
    expect(conferirImagem(c).bloqueia.some((b) => b.includes("não cabe"))).toBe(true);
  });

  it("P17: slide depois do final bloqueia; §8.13.2: fora da faixa só marca [HIPÓTESE]", () => {
    const c = carrosselBom();
    c.push(slide(8, "L1", [el("titulo", 80, 216, 1000, 328), el("texto", 80, 368, 1000, 1190)]));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("P17"))).toBe(true);
    const curto = carrosselBom().filter((s) => s.indice !== 4 && s.indice !== 5).map((s, i) => ({ ...s, indice: i + 1 }));
    const r = conferirImagem(curto);
    expect(r.bloqueia).toEqual([]);
    expect(r.hipotese.some((h) => h.startsWith("§8.13.2"))).toBe(true);
  });

  it("C01: gancho de 1 linha e linha com mais de 24 caracteres só marcam; mais de 4 linhas bloqueia", () => {
    const c = carrosselBom();
    c[0].elementos = c[0].elementos.map((e) =>
      e.k === "gancho" ? { ...e, linhas: 1, y0: 1098, texto: "OpusClip: 60 créditos por mês grátis" } : e
    );
    const r = conferirImagem(c);
    expect(r.hipotese.some((h) => h.startsWith("C01"))).toBe(true);
    const d = carrosselBom();
    d[0].elementos = d[0].elementos.map((e) => (e.k === "gancho" ? { ...e, linhas: 5 } : e));
    expect(conferirImagem(d).bloqueia.some((b) => b.includes("gancho com 5 linhas"))).toBe(true);
  });

  it("P11: caixa alta fora dos selos bloqueia", () => {
    const c = carrosselBom();
    c[1].elementos = c[1].elementos.map((e) => (e.k === "titulo" ? { ...e, texto: "GRÁTIS de verdade" } : e));
    expect(conferirImagem(c).bloqueia.some((b) => b.startsWith("P11"))).toBe(true);
  });
});

describe("brand-carousel (puro)", () => {
  it("lido em DD/MM/AAAA no fuso de Brasília; a URL do pé em até 2 linhas, senão com '…'", () => {
    expect(lidoEm("2026-12-07T01:00:00.000Z")).toBe("06/12/2026");
    expect(urlDoPe("https://www.opus.pro/pricing")).toEqual({ linhas: ["https://www.opus.pro/pricing"], encurtada: false });
    const longa = "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details";
    expect(urlDoPe(longa).linhas.length).toBe(2);
    expect(urlDoPe(longa + "/".repeat(80)).encurtada).toBe(true);
  });

  it("o gancho tem base em 1190 (92 px por linha)", () => {
    expect(topoDoGancho(3)).toBe(914);
  });

  it("o cartão: sublinhado sob a caixa do trecho, sem cantos, com captura_url e captura_em", () => {
    const html = htmlCartao(80, 368, 1000, 1190, recorte("60 credits per month"), "data:image/png;base64,AA==");
    expect(html).toContain('data-captura-url="https://www.opus.pro/pt-br/pricing"');
    expect(html).toContain('data-captura-em="2026-12-06T23:00:00.000Z"');
    // largura útil 852, bitmap 1170×900 → escala = min(1, 852/1170, …)
    // a caixa do trecho vai em fração; a conferência mede a posição de volta pela imagem
    expect(html).toContain('data-caixa="0.2,0.45,0.7"');
    // a imagem tem o tamanho de conteúdo exato (o filete fica fora: content-box)
    expect(html).toContain("box-sizing:content-box;width:852px");
    expect(html).toContain("height:6px;background:#1E6B3E");
    expect(html).not.toMatch(/#A6F25C/i); // nada de Claro (cantos) no cartão
  });

  it("o slide sempre leva o chip com a tag IA e nunca o selo de deslize fora da capa", () => {
    const ctx = { fontesCss: "", avatarDataUrl: "data:,", imagens: new Map<string, string>() };
    const l1 = htmlDoSlide({ layout: "L1", titulo: "T", texto: "X 60", papel: "o_que_e" }, ctx);
    expect(l1).toContain('data-k="chip"');
    expect(l1).toContain('data-k="tag-ia"');
    expect(l1).not.toContain("selo-deslize");
    expect(l1).toContain("font-family:'IBM Plex Mono';font-weight:500;\">60</span>");
  });
});

describe("rótulo de IA (RB53, RB55t)", () => {
  it("ai_label_required liga o rótulo; a ferramenta fotorrealista pede o rótulo", () => {
    expect(wantsAiLabel({ hasAiAvatar: false, aiLabelRequired: true })).toBe(true);
    expect(wantsAiLabel({ hasAiAvatar: false, aiLabelRequired: false })).toBe(false);
    const lista = ["runway", "higgsfield", "nano_banana", "google_flow", "seedance"];
    expect(rotuloPorFerramenta("Runway", lista)).toBe(true);
    expect(rotuloPorFerramenta("Nano Banana Pro", lista)).toBe(true);
    expect(rotuloPorFerramenta("Google Flow", lista)).toBe(true);
    expect(rotuloPorFerramenta("ElevenLabs", lista)).toBe(false);
    expect(rotuloPorFerramenta("OpusClip", lista)).toBe(false);
  });
});

describe("pautas da etapa 2", () => {
  it("BP-04, BP-05 e BP-07 em carrossel; sem BP-02 e BP-08; a carga do deploy 1 não muda", () => {
    expect(PAUTAS_CARROSSEL_ETAPA_2.map((p) => p.id)).toEqual(["BP-03", "BP-04", "BP-05", "BP-07"]);
    expect(PAUTAS_CARROSSEL_ETAPA_2.every((p) => p.formatos.includes("carrossel"))).toBe(true);
    expect(PAUTAS_ETAPA_1.find((p) => p.id === "BP-05")!.formatos).not.toContain("carrossel");
  });

  it("trechoNaPagina compara sem caixa e com espaços normalizados", () => {
    expect(trechoNaPagina("60 Credits  per month", PAGINA)).toBe(true);
    expect(trechoNaPagina("90 credits", PAGINA)).toBe(false);
  });
});

describe("montarCarrosselDemo (dependências falsas)", () => {
  const params = (() => {
    const b = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    b.produtor.carrossel.demo = "ensaio";
    return lerParametrosMarca(b).params!;
  })();
  const pauta: Pauta = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-04")!;

  function deps(over: Partial<DepsCarrossel> = {}, respostas: RedacaoCarrossel[] = [redacao()]): DepsCarrossel & { chamadas: number } {
    let i = 0;
    const d = {
      chamadas: 0,
      // P-0009 (09/12): os cartões de plano, como a captura real; o recorte da capa
      // pega o cartão do Free, que mostra o "Expires after 3 days" do limite
      capturar: async (url: string) => ({
        ok: true as const,
        captura: {
          url, urlFinal: url, capturaEm: "2026-12-06T23:00:00.000Z", texto: PAGINA, arquivo: null,
          cartoes: [
            { plano: "Free", texto: "Free forever $0 USD/mo. 60 credits per month. Up to 1080p rendered clips. Expires after 3 days.", avisos: [] },
            { plano: "Starter", texto: "Starter $15 USD/mo. 150 credits per month. AI animated captions in 20+ languages. Remove watermark.", avisos: [] },
          ],
        },
      }),
      recortar: async (_url: string, trechos: readonly string[]) => ({
        ok: true as const,
        urlFinal: "https://www.opus.pro/pricing",
        recortes: trechos.map((t, k) => ({ ok: true as const, recorte: recorte(t, k) })),
      }),
      renderizar: async () => carrosselBom(),
      gerar: async () => {
        d.chamadas++;
        const r = respostas[Math.min(i++, respostas.length - 1)];
        return JSON.stringify({
          gancho: r.gancho, capa_trecho: r.capaTrecho, o_que_e: r.oQueE, capacidades: r.capacidades,
          limite: r.limite, limite_trecho: r.limiteTrecho, fecho: r.fecho, legenda_1a_linha: r.legenda1aLinha,
        });
      },
      ...over,
    };
    return d;
  }

  it("o carrossel certo sai na 1ª escrita, com a legenda e 1 chamada ao Gemini", async () => {
    const d = deps();
    const peca = await montarCarrosselDemo({ params, pautas: [pauta], deps: d });
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(1);
    expect(peca.slides.length).toBe(7);
    expect(peca.legenda).toContain("Página oficial: https://www.opus.pro/pricing");
  });

  it("capa sem captura: troca de pauta; sem outra pauta, a vaga fica vazia com o motivo", async () => {
    const d = deps({
      recortar: async (_u, trechos) => ({
        ok: true,
        urlFinal: "x",
        recortes: trechos.map((t) => ({ ok: false as const, trecho: t, motivo: "trecho coberto por outra camada (aviso ou login)" })),
      }),
    });
    const peca = await montarCarrosselDemo({ params, pautas: [pauta], deps: d });
    expect(peca.bloqueado).toBe(true);
    // o motivo guarda a causa (os recortes cobertos), não só "sem outra pauta"
    expect(peca.motivo).toContain("coberto por outra camada");
    expect(peca.slides).toEqual([]);
    expect(peca.tentativas).toEqual(["BP-04"]);
  });

  it("falha só [HIPÓTESE] duas vezes: sai marcado, com no máximo 2 chamadas", async () => {
    const curto = () => carrosselBom().filter((s) => s.indice !== 4 && s.indice !== 5).map((s, i) => ({ ...s, indice: i + 1 }));
    const d = deps({ renderizar: async () => curto() });
    const peca = await montarCarrosselDemo({ params, pautas: [pauta], deps: d });
    expect(peca.bloqueado).toBe(false);
    expect(peca.marcado).toBe(true);
    expect(d.chamadas).toBe(2);
  });

  it("falha da Identidade depois da reescrita: não sai", async () => {
    const ruim = () => {
      const c = carrosselBom();
      c[0].corForaDoLugar = { claro: 10, ambar: 0 };
      return c;
    };
    const d = deps({ renderizar: async () => ruim() });
    const peca = await montarCarrosselDemo({ params, pautas: [pauta], deps: d });
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toContain("P03");
    expect(d.chamadas).toBe(2);
  });

  it("RB47: número fora da página troca de pauta", async () => {
    const d = deps({}, [redacao({ oQueE: { titulo: "O que é o OpusClip", texto: "O uso grátis dá 999 créditos." } })]);
    const bp05 = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-05")!;
    const peca = await montarCarrosselDemo({ params, pautas: [pauta, bp05], deps: d });
    expect(peca.tentativas).toEqual(["BP-04", "BP-05"]);
  });
});
