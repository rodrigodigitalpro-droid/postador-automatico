// P-0009/T-04 — volta 3 do Revisor (07/12/2026): a cobrança no cartão do plano,
// o item de aviso fora dos L3 e o limite com lastro na página.
import { describe, it, expect } from "vitest";
import {
  cartoesEmTexto,
  conferirCobranca,
  itemEhAviso,
  precosDoTexto,
  termosSemLastro,
  textoEhLimite,
} from "../cartao-do-plano.js";
import { lerRedacaoCarrossel, montarLegendaCarrossel, montarSequencia, promptCarrosselDemo, CTA_CARROSSEL, type RedacaoCarrossel } from "../carrossel-demo.js";
import { conferirRecortesCarrossel, conferirTextoCarrossel } from "../conferencia.js";
import { regraDaFerramenta } from "../ferramentas.js";
import { montarCarrosselDemo } from "../produtor-carrossel.js";
import { PAUTAS_CARROSSEL_ETAPA_2 } from "../pautas.js";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { trechoNaPagina, type CartaoDoPlano, type Recorte } from "../../media/page-capture.js";

const opus = regraDaFerramenta("OpusClip");
const eleven = regraDaFerramenta("ElevenLabs");
const submagic = regraDaFerramenta("Submagic");

/** Os cartões do OpusClip como o robô leu em 07/12/2026 (largura de celular). */
const CARTOES_OPUS: CartaoDoPlano[] = [
  {
    plano: "Free",
    texto: "Free · Free forever · $0 USD/mo · Create an account · 60 credits · per month · Up to 1080p rendered clips · Auto reframe · AI captions with emoji and keyword highlighter · Has watermark · No editing · After 3 days, the clips will no longer be exportable",
    avisos: ["Has watermark", "No editing", "After 3 days, the clips will no longer be exportable"],
  },
  {
    plano: "Starter",
    texto: "Starter · For individual creators · $15 USD · $9 USD/mo · Starter plan only available in monthly · Start your free trial · No credit card required · $9 billed monthly · 150 credits · per month · AI clipping with Virality Score · Remove Watermark",
    avisos: [],
  },
  {
    plano: "Pro",
    texto: "Pro · For professional creators, marketers, & teams · $29 USD · $9.5 USD/mo · Start your free trial · $114 billed annually · 3,600 credits over 12 months",
    avisos: [],
  },
];

const PAGINA_OPUS =
  "Pricing. Yearly Monthly. Free forever $0 USD/mo. 60 credits per month. Up to 1080p rendered clips. Has watermark. No editing. " +
  "After 3 days, the clips will no longer be exportable. Starter $15 USD $9 USD/mo. Starter plan only available in monthly. $9 billed monthly. " +
  "150 credits per month. AI clipping with Virality Score. Remove Watermark. Pro $29 USD $9.5 USD/mo. $114 billed annually. Expires after 3 days.";

/** O texto do L1 da volta 2, que o Revisor bloqueou. */
const L1_VOLTA_2 =
  "Converte um vídeo longo em cortes automáticos. O uso grátis fornece 60 créditos mensais, enquanto o plano Starter custa 9 dólares por mês no ciclo anual.";

describe("volta 3, item 1: a condição da cobrança está no cartão do plano", () => {
  it("lê o preço, o plano dele e a condição dita depois do número", () => {
    expect(precosDoTexto(L1_VOLTA_2, opus)).toEqual([
      { plano: "Starter", numero: "9", condicoes: ["anual"], frase: "O uso grátis fornece 60 créditos mensais, enquanto o plano Starter custa 9 dólares por mês no ciclo anual." },
    ]);
    // "por mês" sozinho é a unidade do preço, não a condição da cobrança
    expect(precosDoTexto("O Starter custa 9 dólares por mês.", opus)[0].condicoes).toEqual([]);
  });

  it("BP-04 da volta 2: 'Starter ... no ciclo anual' com o cartão '$9 billed monthly' faz reescrever", () => {
    const r = conferirCobranca(L1_VOLTA_2, CARTOES_OPUS, opus);
    expect(r.remonta).toHaveLength(1);
    expect(r.remonta[0]).toContain("cobrança anual");
    expect(r.remonta[0]).toContain("cartão do Starter");
  });

  it("a condição que está no cartão passa: Starter mensal; Pro cobrado por ano", () => {
    expect(conferirCobranca("O plano Starter custa 9 dólares por mês, cobrado mensalmente.", CARTOES_OPUS, opus).remonta).toEqual([]);
    expect(conferirCobranca("O Starter custa 9 dólares por mês.", CARTOES_OPUS, opus).remonta).toEqual([]);
    expect(conferirCobranca("O Pro sai por 9,5 dólares por mês, cobrado por ano.", CARTOES_OPUS, opus).remonta).toEqual([]);
  });

  it("o número de outro plano no plano errado faz reescrever (não basta estar na página)", () => {
    const r = conferirCobranca("O Starter custa 114 dólares por ano.", CARTOES_OPUS, opus);
    expect(r.remonta.some((m) => m.includes("não mostra 114"))).toBe(true);
  });

  it("plano sem cartão faz reescrever; página sem cartão nenhum só marca", () => {
    expect(conferirCobranca("O Business custa 50 dólares.", CARTOES_OPUS, opus).remonta[0]).toContain("não está num cartão de plano");
    const sem = conferirCobranca("O Starter custa 9 dólares.", [], opus);
    expect(sem.remonta).toEqual([]);
    expect(sem.semCartao).toEqual(["Starter: 9"]);
  });

  it("ElevenLabs: '1 dólar no primeiro mês' só passa com 'first month' no cartão do Starter", () => {
    const texto = "O uso grátis custa zero e o plano Starter custa 1 dólar no primeiro mês, depois 6 dólares por mês.";
    const com: CartaoDoPlano[] = [{ plano: "Starter", texto: "Starter · $6 /mo · $1 first month · 30k credits", avisos: [] }];
    // o 1 está no cartão (desconto de 1 dólar), mas não a condição "first month"
    const sem: CartaoDoPlano[] = [{ plano: "Starter", texto: "Starter · $6 /mo · save $1 · 30k credits", avisos: [] }];
    expect(conferirCobranca(texto, com, eleven).remonta).toEqual([]);
    expect(conferirCobranca(texto, sem, eleven).remonta.some((m) => m.includes("primeiro mês"))).toBe(true);
  });

  it("Submagic: 'R$ 79 por mês, cobrado por ano' passa com 'Billed R$ 948 a year' no cartão do Pro", () => {
    const c: CartaoDoPlano[] = [{ plano: "Pro", texto: "Pro · R$ 159 · R$ 79 · /month · 120 credits / month · Yearly billing · Billed R$ 948 a year.", avisos: [] }];
    expect(conferirCobranca("O Pro custa R$ 79 por mês, cobrado por ano.", c, submagic).remonta).toEqual([]);
  });

  it("a conferência do texto leva a regra: o L1 da volta 2 remonta pela cobrança", () => {
    const legenda = montarLegendaCarrossel({ primeiraLinha: "OpusClip: 60 créditos por mês no uso grátis.", urls: ["https://www.opus.pro/pricing"], ferramenta: "OpusClip", fecho: "Dá para testar cortes antes de pagar." });
    const r = conferirTextoCarrossel({
      textoIA: L1_VOLTA_2,
      trechos: ["60 credits per month"],
      legenda,
      urlFonte: "https://www.opus.pro/pricing",
      textoDaPagina: PAGINA_OPUS,
      ferramenta: "OpusClip",
      linha: "demo",
      noticiaLigada: false,
      cta: CTA_CARROSSEL,
      ctaDoSlide: CTA_CARROSSEL,
      trechoNaPagina,
      cartoes: CARTOES_OPUS,
      regra: opus,
    });
    expect(r.bloqueia).toEqual([]);
    expect(r.remonta.some((m) => m.startsWith("cobrança:"))).toBe(true);
  });

  it("o prompt leva os cartões com a cobrança e os avisos", () => {
    const p = promptCarrosselDemo({
      pauta: PAUTAS_CARROSSEL_ETAPA_2.find((x) => x.id === "BP-04")!,
      textoDaPagina: PAGINA_OPUS,
      urlFonte: "https://www.opus.pro/pricing",
      cartoes: CARTOES_OPUS,
    });
    expect(p).toContain("$9 billed monthly");
    expect(p).toContain("NO CARTÃO DESSE PLANO");
    expect(p).toContain('itens com ícone de AVISO (são limites): "Has watermark"');
    expect(p).toContain("limite_trecho");
    expect(cartoesEmTexto(CARTOES_OPUS)).toContain("- Pro:");
  });
});

function rec(trecho: string, contexto: Partial<NonNullable<Recorte["contexto"]>> = {}): Recorte {
  return {
    trecho, url: "https://x", urlFinal: "https://x", capturaEm: "2026-12-07T05:00:00Z", arquivo: `/tmp/${trecho}.png`,
    larguraPx: 900, alturaPx: 600, densidade: 3, caixas: [[0.1, 0.4, 0.6, 0.45]], menorTextoCssPx: 14, textoPartido: 0,
    contexto: { linha: null, cabecalho: null, plano: "Free", bloco: trecho, ...contexto },
  };
}

describe("volta 3, item 2: item marcado como aviso ou limite não vira L3", () => {
  it("o texto que se lê como limite; 'Remove Watermark' e 'Watermark-free' são capacidade", () => {
    expect(textoEhLimite("Has watermark")).toBe(true);
    expect(textoEhLimite("Expires after 3 days")).toBe(true);
    expect(textoEhLimite("No editing")).toBe(true);
    expect(textoEhLimite("Remove Watermark")).toBe(false);
    expect(textoEhLimite("Watermark-free video export")).toBe(false);
    expect(textoEhLimite("Up to 1080p rendered clips")).toBe(false);
    expect(textoEhLimite("AI captions with emoji and keyword highlighter")).toBe(false);
  });

  it("o ícone de aviso (lido na captura) ou a lista de avisos do cartão bastam", () => {
    expect(itemEhAviso("Ícone qualquer", true)).toBe(true);
    expect(itemEhAviso("the clips will no longer be exportable", false, CARTOES_OPUS)).toBe(true);
    expect(itemEhAviso("Auto reframe", false, CARTOES_OPUS)).toBe(false);
  });

  it("BP-04 slide 5: 'Has watermark' sai dos L3, com o motivo para a reescrita", () => {
    const capacidades = [
      { trecho: "Up to 1080p rendered clips", plano: "Free", titulo: "Cortes em 1080p" },
      { trecho: "Auto reframe", plano: "Free", titulo: "Reenquadra o vídeo" },
      { trecho: "Has watermark", plano: "Free", titulo: "Aplica marca d'água" },
    ];
    const recortes = new Map(capacidades.map((c) => [c.trecho, rec(c.trecho, { aviso: c.trecho === "Has watermark" })] as const));
    recortes.set("60 credits per month", rec("60 credits per month"));
    const r = conferirRecortesCarrossel({ gancho: "OpusClip: 60 créditos por mês no grátis", textoIA: "", capaTrecho: "60 credits per month", capacidades, recortes, tabelas: [], regra: opus, cartoes: CARTOES_OPUS });
    expect(r.avisos).toEqual(["Has watermark"]);
    expect(r.recusados).toContain("Has watermark");
    expect(r.remonta.some((m) => m.includes("'limite'"))).toBe(true);
  });

  it("na sequência, o item de aviso não vira slide nenhum (nem L3, nem L1 de capacidade)", () => {
    const red: RedacaoCarrossel = {
      gancho: ["OpusClip: 60 créditos", "por mês no grátis"],
      capaTrecho: "60 credits per month",
      oQueE: { titulo: "O que faz", texto: "Corta vídeo longo." },
      capacidades: [
        { titulo: "Cortes em 1080p", trecho: "Up to 1080p rendered clips", texto: "x", plano: "Free" },
        { titulo: "Reenquadra o vídeo", trecho: "Auto reframe", texto: "x", plano: "Free" },
        { titulo: "Aplica marca d'água", trecho: "Has watermark", texto: "x", plano: "Free" },
      ],
      limite: "No grátis, o vídeo sai com marca d'água",
      fecho: "Dá para testar.",
      legenda1aLinha: "OpusClip.",
    };
    const mapa = new Map([red.capaTrecho, ...red.capacidades.map((c) => c.trecho)].map((t) => [t, rec(t)] as const));
    const { slides } = montarSequencia({ redacao: red, ferramenta: "OpusClip", recortes: mapa, recusados: ["Has watermark"], avisos: ["Has watermark"] });
    expect(slides.map((s) => s.layout)).toEqual(["capa", "L1", "L3", "L3", "L1", "L6"]);
    expect(slides.some((s) => "titulo" in s && s.titulo.includes("marca d'água"))).toBe(false);
  });
});

describe("volta 3, item 3: o limite é o que a página mostra", () => {
  const PAGINA_SUB = "Pro R$ 79 /month 120 credits / month 5 min video duration Export in 2K & 30 FPS Yearly billing Billed R$ 948 a year.";

  it("'banda larga' e 'taxas extras de reembolso' sem lastro na página fazem reescrever", () => {
    expect(termosSemLastro("A página não fala de banda larga nem de taxas extras de reembolso", PAGINA_SUB)).toEqual(["banda larga", "reembolso", "taxa extra"]);
    expect(termosSemLastro("O reembolso vale por 7 dias", "Refund within 7 days")).toEqual([]);
    expect(termosSemLastro("Cada vídeo tem até 5 minutos", PAGINA_SUB)).toEqual([]);
  });

  const conf = (limite: string, limiteTrecho: string) =>
    conferirTextoCarrossel({
      textoIA: limite,
      trechos: [],
      legenda: montarLegendaCarrossel({ primeiraLinha: "Submagic Pro: 120 créditos por mês.", urls: ["https://www.submagic.co/pricing"], ferramenta: "Submagic", fecho: "Dá para legendar vídeos curtos." }),
      urlFonte: "https://www.submagic.co/pricing",
      textoDaPagina: PAGINA_SUB,
      ferramenta: "Submagic",
      linha: "demo",
      noticiaLigada: false,
      cta: CTA_CARROSSEL,
      ctaDoSlide: CTA_CARROSSEL,
      trechoNaPagina,
      limite,
      limiteTrecho,
    });

  it("o limite com o trecho da página e o número dele passa", () => {
    expect(conf("No Pro, cada vídeo tem até 5 minutos", "5 min video duration").remonta).toEqual([]);
  });

  it("limite sem trecho, trecho fora da página, número fora do trecho e termo sem lastro remontam", () => {
    expect(conf("No Pro, cada vídeo tem até 5 minutos", "").remonta.some((m) => m.includes("limite_trecho"))).toBe(true);
    expect(conf("No Pro, cada vídeo tem até 5 minutos", "5 minutes max").remonta.some((m) => m.startsWith("F01"))).toBe(true);
    expect(conf("O Pro exporta em até 30 FPS", "5 min video duration").remonta.some((m) => m.includes("número do limite"))).toBe(true);
    expect(conf("A página não fala de banda larga", "5 min video duration").remonta.some((m) => m.includes("banda larga"))).toBe(true);
  });

  it("lerRedacaoCarrossel lê o limite_trecho", () => {
    const r = lerRedacaoCarrossel(
      JSON.stringify({ gancho: ["a"], capa_trecho: "b", o_que_e: { titulo: "t", texto: "x" }, capacidades: [{ titulo: "c", trecho: "d", texto: "e" }], limite: "L", limite_trecho: "5 min video duration", fecho: "f", legenda_1a_linha: "g" })
    );
    expect(r?.limiteTrecho).toBe("5 min video duration");
  });
});

describe("volta 3, o que a 1ª rodada mostrou", () => {
  const PRO_SUB: CartaoDoPlano[] = [
    { plano: "Pro", texto: "Pro · R$ 159 · R$ 79 · /month · save R$ 960 a year · 120 credits / month · 5 min video duration · Yearly billing · Save up to 51% · Get Pro · Billed R$ 948 a year.", avisos: [] },
  ];

  it("Submagic: '/month' é unidade; 'cobrado mensalmente' com 'Yearly billing' no cartão faz reescrever", () => {
    const r = conferirCobranca("O plano Pro custa R$ 79 por mês, cobrado mensalmente, e oferece 120 créditos.", PRO_SUB, submagic);
    expect(r.remonta.some((m) => m.includes("cobrança mensal"))).toBe(true);
    expect(conferirCobranca("O plano Pro custa R$ 79 por mês, cobrado por ano.", PRO_SUB, submagic).remonta).toEqual([]);
  });

  it("2ª rodada: o preço do cartão que só cobra por ano não sai sem 'cobrado por ano'", () => {
    expect(conferirCobranca("A página exibe o plano Pro por 79 reais por mês.", PRO_SUB, submagic).remonta.some((m) => m.includes("só cobra por ano"))).toBe(true);
    expect(conferirCobranca("O Submagic Pro custa 79 reais por mês e oferece 120 créditos.", PRO_SUB, submagic).remonta).toHaveLength(1);
    expect(conferirCobranca("O Pro custa 79 reais por mês, cobrado por ano.", PRO_SUB, submagic).remonta).toEqual([]);
    // o Starter do OpusClip cobra por mês: sem condição no texto, passa
    expect(conferirCobranca("O plano Starter custa 9 dólares por mês.", CARTOES_OPUS, opus).remonta).toEqual([]);
  });

  it("o preço sem moeda depois de 'custa' também é conferido", () => {
    expect(precosDoTexto("O plano Pro custa 79 por mês, cobrado mensalmente.", submagic)).toMatchObject([{ plano: "Pro", numero: "79", condicoes: ["mensal"] }]);
    expect(conferirCobranca("O plano Pro custa 79 por mês, cobrado mensalmente.", PRO_SUB, submagic).remonta).toHaveLength(1);
  });

  it("3ª rodada: preço sem moeda e gancho com a barra da página remontam", async () => {
    const { precosSemMoeda } = await import("../cartao-do-plano.js");
    expect(precosSemMoeda("O plano Pro custa 79 por mês, cobrado por ano.")).toEqual(["custa 79"]);
    expect(precosSemMoeda("O Pro custa 79 reais por mês. O Starter custa US$ 9. O grátis custa 0.")).toEqual([]);
    expect(precosSemMoeda("O Starter custa 9 dólares.")).toEqual([]);
    const legenda = montarLegendaCarrossel({ primeiraLinha: "Submagic Pro: 120 créditos por mês.", urls: ["https://www.submagic.co/pricing"], ferramenta: "Submagic", fecho: "Dá para legendar vídeos curtos." });
    const base = { trechos: [], legenda, urlFonte: "https://www.submagic.co/pricing", textoDaPagina: "Pro R$ 79 /month 120 credits / month Yearly billing Billed R$ 948 a year.", ferramenta: "Submagic", linha: "demo", noticiaLigada: false, cta: CTA_CARROSSEL, ctaDoSlide: CTA_CARROSSEL, trechoNaPagina, cartoes: PRO_SUB, regra: submagic };
    expect(conferirTextoCarrossel({ ...base, textoIA: "O plano Pro custa 79 por mês, cobrado por ano." }).remonta.some((m) => m.startsWith("preço sem a moeda"))).toBe(true);
    expect(conferirTextoCarrossel({ ...base, textoIA: "Submagic Pro: 120 créditos / por mês", gancho: "Submagic Pro: 120 créditos / por mês" }).remonta.some((m) => m.startsWith("gancho com barra"))).toBe(true);
    expect(conferirTextoCarrossel({ ...base, textoIA: "O plano Pro custa 79 reais por mês, cobrado por ano." }).remonta).toEqual([]);
  });

  it("4ª rodada: 'meses' tem a grafia certa; o limite cita o plano do cartão do trecho", async () => {
    const { palavrasSemAcento } = await import("../conferencia.js");
    expect(palavrasSemAcento("economia de 12 meses")).toEqual([]);
    const legenda = montarLegendaCarrossel({ primeiraLinha: "Submagic Pro: 120 créditos por mês.", urls: ["https://www.submagic.co/pricing"], ferramenta: "Submagic", fecho: "Dá para legendar vídeos curtos." });
    const lim = (limite: string) =>
      conferirTextoCarrossel({
        textoIA: limite, trechos: [], legenda, urlFonte: "https://www.submagic.co/pricing", textoDaPagina: PRO_SUB[0].texto, ferramenta: "Submagic",
        linha: "demo", noticiaLigada: false, cta: CTA_CARROSSEL, ctaDoSlide: CTA_CARROSSEL, trechoNaPagina, cartoes: PRO_SUB, regra: submagic,
        limite, limiteTrecho: "5 min video duration",
      }).remonta;
    expect(lim("O plano Starter tem duração máxima de 5 minutos por vídeo").some((m) => m.includes("cartão do Pro"))).toBe(true);
    expect(lim("No plano Pro, cada vídeo tem até 5 minutos")).toEqual([]);
  });

  it("5ª rodada: o motor tira a barra solta do gancho e o prompt não ensina a barra", async () => {
    const { semBarraSolta, redacaoEmFraseNormal } = await import("../carrossel-demo.js");
    expect(semBarraSolta("120 créditos / por mês")).toBe("120 créditos por mês");
    expect(semBarraSolta("120 créditos /")).toBe("120 créditos");
    expect(semBarraSolta("suporte 24/7")).toBe("suporte 24/7");
    const r = redacaoEmFraseNormal(
      { gancho: ["Submagic pro:", "120 créditos /", "por mês"], capaTrecho: "120 credits / month", oQueE: { titulo: "t", texto: "x" }, capacidades: [], limite: "l", fecho: "f", legenda1aLinha: "Submagic Pro: 120 créditos / por mês" },
      "Submagic"
    );
    expect(r.gancho).toEqual(["Submagic Pro:", "120 créditos", "por mês"]);
    expect(r.legenda1aLinha).toBe("Submagic Pro: 120 créditos por mês");
    expect(r.capaTrecho).toBe("120 credits / month");
    const p = promptCarrosselDemo({ pauta: PAUTAS_CARROSSEL_ETAPA_2.find((x) => x.id === "BP-03")!, textoDaPagina: "x", urlFonte: "https://www.submagic.co/pricing" });
    expect(p).not.toMatch(/créditos \/ por mês/);
  });

  it("o OpusClip continua: Starter 'billed monthly' aceita 'cobrado por mês'; Pro 'billed annually' recusa 'mensal'", () => {
    expect(conferirCobranca("O Starter custa 9 dólares cobrado por mês.", CARTOES_OPUS, opus).remonta).toEqual([]);
    expect(conferirCobranca("O Pro custa 9,5 dólares por mês, cobrado mensalmente.", CARTOES_OPUS, opus).remonta).toHaveLength(1);
  });

  it("o limite pode citar outro número da página, desde que diga o do trecho", () => {
    const legenda = montarLegendaCarrossel({ primeiraLinha: "OpusClip: 60 créditos por mês no uso grátis.", urls: ["https://www.opus.pro/pricing"], ferramenta: "OpusClip", fecho: "Dá para testar cortes antes de pagar." });
    const c = (limite: string) =>
      conferirTextoCarrossel({
        textoIA: limite, trechos: [], legenda, urlFonte: "https://www.opus.pro/pricing", textoDaPagina: PAGINA_OPUS, ferramenta: "OpusClip",
        linha: "demo", noticiaLigada: false, cta: CTA_CARROSSEL, ctaDoSlide: CTA_CARROSSEL, trechoNaPagina,
        limite, limiteTrecho: "After 3 days, the clips will no longer be exportable",
      }).remonta;
    expect(c("O uso grátis tem 60 créditos por mês. Os clipes ficam disponíveis para exportar por 3 dias")).toEqual([]);
    expect(c("O uso grátis tem 60 créditos por mês").some((m) => m.includes("número do limite_trecho"))).toBe(true);
  });

  it("'No Starter:' com recorte do Pro vira 'No Pro:' (nunca 'No Pro: no Starter:')", async () => {
    const { tituloComPlano } = await import("../carrossel-demo.js");
    expect(tituloComPlano("No Starter: legendas automáticas", "Pro", submagic)).toBe("No Pro: legendas automáticas");
    expect(tituloComPlano("No Starter: legendas", "Free", opus)).toBe("Legendas");
  });
});

describe("volta 3, a 1ª rodada: o nome do plano com a caixa da página", () => {
  it("'Submagic pro' vira 'Submagic Pro'; 'no starter:' vira 'No Starter:'; o resto não muda", async () => {
    const { fraseNormal } = await import("../carrossel-demo.js");
    expect(fraseNormal("Submagic pro", "Submagic")).toBe("Submagic Pro");
    expect(fraseNormal("no pro: legendas", "Submagic")).toBe("No Pro: legendas");
    expect(fraseNormal("o plano starter custa 9 dólares", "OpusClip")).toBe("O plano Starter custa 9 dólares");
    expect(fraseNormal("vale pro dia a dia", "OpusClip")).toBe("Vale pro dia a dia");
  });
});

describe("volta 3 de ponta a ponta (dependências falsas): a cobrança errada não sai", () => {
  const params = (() => {
    const b = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
    b.produtor.carrossel.demo = "ensaio";
    return lerParametrosMarca(b).params!;
  })();
  const bp04 = PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-04")!;
  const resposta = (oQueE: string) =>
    JSON.stringify({
      gancho: ["OpusClip: 60 créditos", "por mês no grátis"],
      capa_trecho: "60 credits per month",
      o_que_e: { titulo: "O que faz o OpusClip", texto: oQueE },
      capacidades: [
        { plano: "Free", titulo: "Cortes em 1080p", trecho: "Up to 1080p rendered clips", texto: "Os cortes saem em até 1080p." },
        { plano: "Starter", titulo: "No Starter: sem marca d'água", trecho: "Remove Watermark", texto: "O vídeo sai sem a marca d'água." },
      ],
      limite: "No uso grátis, o vídeo sai com marca d'água",
      limite_trecho: "Has watermark",
      fecho: "Dá para testar cortes de um vídeo longo antes de pagar.",
      legenda_1a_linha: "OpusClip dá 60 créditos por mês no uso grátis.",
    });
  const deps = (respostas: string[]) => {
    let i = 0;
    const d = {
      chamadas: 0,
      capturar: async (url: string) => ({ ok: true as const, captura: { url, urlFinal: url, capturaEm: "2026-12-07T05:00:00Z", texto: PAGINA_OPUS, cartoes: CARTOES_OPUS, arquivo: null } }),
      recortar: async (_u: string, trechos: readonly string[]) => ({ ok: true as const, urlFinal: "x", recortes: trechos.map((t) => ({ ok: true as const, recorte: rec(t) })) }),
      renderizar: async () => [],
      gerar: async () => {
        d.chamadas++;
        return respostas[Math.min(i++, respostas.length - 1)];
      },
    };
    return d;
  };

  it("a cobrança errada nas 2 escritas: o post não sai, com o motivo", async () => {
    const d = deps([resposta(L1_VOLTA_2)]);
    const peca = await montarCarrosselDemo({ params, pautas: [bp04], deps: d });
    expect(d.chamadas).toBe(2);
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toContain("cobrança");
  });

  it("a reescrita corrige a cobrança: a 2ª escrita passa da conferência do texto", async () => {
    const certo = "Converte um vídeo longo em cortes. O uso grátis dá 60 créditos por mês e o plano Starter custa 9 dólares por mês, cobrado mensalmente.";
    const d = deps([resposta(L1_VOLTA_2), resposta(certo)]);
    const peca = await montarCarrosselDemo({ params, pautas: [bp04], deps: d });
    expect(d.chamadas).toBe(2);
    expect(peca.conferenciaTexto?.remonta.some((m) => m.startsWith("cobrança"))).toBe(false);
    expect(peca.motivo ?? "").not.toContain("cobrança");
  });
});
