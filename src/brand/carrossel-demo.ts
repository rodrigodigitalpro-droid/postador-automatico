/**
 * carrossel-demo — P-0009/T-04, etapa 2 (Playbook §8.18.8, §8.13.2, §8.13.3,
 * §8.13.4, §8.13.8, §5): o carrossel Demo de UMA ferramenta, sem a imagem.
 * PURO: o prompt da redação, a leitura do JSON, a sequência dos slides e a
 * legenda. Quem captura e renderiza é o `produtor-carrossel` (dependências
 * injetadas) e o `brand-carousel`.
 *
 * Sequência (§8.13.3, Demo): 1 capa com prova (o resultado real, nunca a home
 * genérica) · 2 L1 (o que é e o custo real, conforme a página) · 3 a n−2 L3
 * (uma capacidade por slide, com captura) · n−1 L1 ("o que a página oficial
 * não mostra" e "não testei à mão") · último L6. Padrão 7, faixa 6 a 9 [HIPÓTESE].
 *
 * F02, F04, RB28: slide sem captura vira L1 (sem prova); capa sem captura ⇒ a
 * pauta troca (quem decide é o orquestrador; aqui, `montarSequencia` devolve
 * `capaSemCaptura`).
 */
import type { Pauta } from "./pautas.js";
import type { Recorte } from "../media/page-capture.js";
import { FECHO_PREFIXO, honestidadeDemo } from "./legenda.js";
import { ehFerramentaDoDono } from "./pautas.js";
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";

/** O título fixo do slide final (§8.13.8) [DONO]. */
export const TITULO_L6 = "O que isso muda para o seu conteúdo";
/** O título fixo do slide n−1 (§8.13.3). */
export const TITULO_LIMITE = "O que a página oficial não mostra";
/** O crédito da prova na Demo (§8.13.4, faixa de rodapé). */
export const CREDITO_DEMO = "Imagem: página oficial da ferramenta";
/**
 * A chamada do carrossel (§5.4): com a trava da §11.3.1 fechada, nunca
 * "comenta PALAVRA"; das duas chamadas da marca, a que não depende do robô
 * fazer post a pedido. A mesma no L6 e na legenda (LG07).
 */
export const CTA_CARROSSEL = "Segue para ver os próximos números";

export const FAIXA_SLIDES_DEMO = { minimo: 6, padrao: 7, maximo: 9 } as const;
/** Teto da publicação até o Dev confirmar mais de 10 itens (§8.18.8). */
export const TETO_ITENS_CARROSSEL = 10;

export interface Capacidade {
  titulo: string;
  /** texto exato da página que prova a capacidade (vira o recorte) */
  trecho: string;
  /** usado só se a captura falhar (F04: o slide vira L1) */
  texto: string;
}

export interface RedacaoCarrossel {
  /** 2 a 3 linhas (4 no máximo), até 24 caracteres cada */
  gancho: string[];
  /** texto exato da página que prova o gancho (o recorte da capa) */
  capaTrecho: string;
  oQueE: { titulo: string; texto: string };
  capacidades: Capacidade[];
  /** o limite que a página não mostra (sem a frase de honestidade, que o motor põe) */
  limite: string;
  /** a resposta do "O que isso muda para o seu conteúdo" (L6 e legenda) */
  fecho: string;
  /** a 1ª linha da legenda: o gancho reescrito (§5.1, sem relação comercial) */
  legenda1aLinha: string;
}

export type SlideCarrossel =
  | { layout: "capa"; gancho: string[]; recorte: Recorte; credito: string; deslize: boolean }
  | { layout: "L1"; titulo: string; texto: string; papel: "o_que_e" | "capacidade_sem_captura" | "limite" }
  | { layout: "L3"; titulo: string; recorte: Recorte; credito: string }
  | { layout: "L6"; titulo: string; texto: string; cta: string };

/** O prompt da redação do carrossel Demo. PURO. */
export function promptCarrosselDemo(input: {
  pauta: Pauta;
  textoDaPagina: string;
  urlFonte: string;
  motivoReescrita?: string | null;
}): string {
  const p = input.pauta;
  const pagina = input.textoDaPagina.replace(/\s+/g, " ").slice(0, 9000);
  const ferramenta = p.ferramenta ?? "a ferramenta desta página";
  return [
    "Você escreve o texto de UM carrossel do Instagram do perfil @inteligenciafelix (IA para quem cria conteúdo).",
    "Português do Brasil, frases curtas, tom direto e honesto, sem exagero.",
    `Frase normal: maiúscula só no começo de cada frase (o gancho é UMA frase quebrada em linhas: só a 1ª linha começa com maiúscula, as outras continuam a frase em minúscula, salvo nome próprio); o nome da ferramenta sempre escrito "${ferramenta}"; número sempre em algarismo ("60 créditos", nunca "sessenta créditos").`,
    `Pauta: ${p.gancho ?? p.id}. Ferramenta: ${ferramenta}.`,
    `Página oficial lida hoje (${input.urlFonte}):`,
    `"""${pagina}"""`,
    "Regras:",
    "- 'gancho': a capa, 2 ou 3 linhas (no máximo 4), cada linha com até 22 caracteres, no total até 14 palavras; frase normal (sem caixa alta); diz o resultado real com o nome da ferramenta e o número da página;",
    "- 'capa_trecho': um trecho COPIADO LETRA POR LETRA da página acima (de 2 a 10 palavras) que prova o gancho e contém o MESMO número do gancho; nunca o menu, o rodapé, um aviso de cobrança ou a home genérica;",
    "- 'o_que_e': título de até 6 palavras e texto de 18 a 35 palavras: o que a ferramenta faz e o custo real do uso grátis e do primeiro plano pago, como a página mostra;",
    "- 'capacidades': de 3 a 4 itens; cada um com 'titulo' (até 7 palavras, até 30 caracteres por linha, uma capacidade ou um limite do grátis), 'trecho' (COPIADO LETRA POR LETRA da página, de 2 a 10 palavras, diferente dos outros trechos) e 'texto' (até 25 palavras, explica o item, só com o que a página diz);",
    "- 'limite': até 30 palavras sobre o que a página oficial NÃO mostra ou deixa em aberto (o que fica de fora, o que não dá para saber pela página); sem dizer 'não testei' (o sistema põe);",
    "- 'fecho': de 12 a 30 palavras, a consequência concreta para quem cria conteúdo; diga o que dá para fazer ('dá para', 'ajuda a'); sem número novo;",
    "- 'legenda_1a_linha': o gancho reescrito em uma frase, até 120 caracteres;",
    "- todo número e todo nome de plano TEM de estar escrito na página acima; sem número na página, não use número;",
    "- milhar sempre com 'mil': '10 mil', '30 mil'; nunca '10k', '10K', '10.000' ou '10,000' (no 'trecho' copie como a página escreve);",
    "- nome de plano só como a página escreve; se a página não chama de 'plano grátis' ou 'free plan', escreva 'o uso grátis';",
    `- fale só de ${ferramenta}; não cite outra ferramenta;`,
    "- nunca 'testei', 'não testei', 'usei', 'na minha experiência', 'segredo', promessa de dinheiro, 'garante', 'assegura', 'com certeza', 'nunca mais', 'sem limite';",
    "- nunca travessão; use ponto ou vírgula; nunca peça para comentar uma palavra nem prometa mandar nada por direct;",
    input.motivoReescrita ? `A versão anterior foi recusada por: ${input.motivoReescrita}. Corrija isso, encurtando o que for preciso.` : "",
    'Responda SÓ com JSON: {"gancho": ["...", "..."], "capa_trecho": "...", "o_que_e": {"titulo": "...", "texto": "..."}, "capacidades": [{"titulo": "...", "trecho": "...", "texto": "..."}], "limite": "...", "fecho": "...", "legenda_1a_linha": "..."}',
  ]
    .filter(Boolean)
    .join("\n");
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Lê o JSON da redação do carrossel. null se o formato não veio. PURO. */
export function lerRedacaoCarrossel(raw: string): RedacaoCarrossel | null {
  const limpo = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const ini = limpo.indexOf("{");
  const fim = limpo.lastIndexOf("}");
  if (ini < 0 || fim <= ini) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(limpo.slice(ini, fim + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const gancho = Array.isArray(o.gancho) ? o.gancho.map(str).filter((s): s is string => !!s) : [];
  const oq = (o.o_que_e ?? {}) as Record<string, unknown>;
  const caps = Array.isArray(o.capacidades) ? o.capacidades : [];
  const capacidades: Capacidade[] = [];
  for (const c of caps) {
    const cc = (c ?? {}) as Record<string, unknown>;
    const titulo = str(cc.titulo);
    const trecho = str(cc.trecho);
    const texto = str(cc.texto);
    if (titulo && trecho && texto) capacidades.push({ titulo, trecho, texto });
  }
  const r: RedacaoCarrossel = {
    gancho,
    capaTrecho: str(o.capa_trecho) ?? "",
    oQueE: { titulo: str(oq.titulo) ?? "", texto: str(oq.texto) ?? "" },
    capacidades,
    limite: str(o.limite) ?? "",
    fecho: str(o.fecho) ?? "",
    legenda1aLinha: str(o.legenda_1a_linha) ?? "",
  };
  if (!r.gancho.length || !r.capaTrecho || !r.oQueE.titulo || !r.oQueE.texto || !r.limite || !r.fecho || !r.legenda1aLinha) return null;
  if (r.capacidades.length === 0) return null;
  return r;
}

/**
 * ID §2 (frase normal): o Gemini, em modo JSON, às vezes devolve tudo em
 * minúscula, mesmo depois da reescrita (ensaio de 06/12, BP-04). O motor
 * acerta só a CAIXA, nunca as palavras: maiúscula no começo e depois de
 * ponto, e o nome da ferramenta como ela escreve. PURO.
 */
export function fraseNormal(texto: string, ferramenta: string | null, comecoMaiusculo = true): string {
  let s = texto.trim();
  if (ferramenta) {
    const re = new RegExp(`\\b${ferramenta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")}\\b`, "gi");
    s = s.replace(re, ferramenta);
  }
  s = s.replace(/([.!?]\s+)([a-záéíóúâêôãõç])/g, (_m, p: string, l: string) => p + l.toUpperCase());
  if (comecoMaiusculo) s = s.replace(/^([a-záéíóúâêôãõç])/, (l) => l.toUpperCase());
  return s;
}

/** A redação com a caixa acertada (as palavras não mudam). PURO. */
export function redacaoEmFraseNormal(r: RedacaoCarrossel, ferramenta: string | null): RedacaoCarrossel {
  return {
    ...r,
    // o gancho é uma frase quebrada em linhas: só a 1ª linha começa com maiúscula
    gancho: r.gancho.map((l, i) => fraseNormal(l, ferramenta, i === 0)),
    oQueE: { titulo: fraseNormal(r.oQueE.titulo, ferramenta), texto: fraseNormal(r.oQueE.texto, ferramenta) },
    capacidades: r.capacidades.map((c) => ({ ...c, titulo: fraseNormal(c.titulo, ferramenta), texto: fraseNormal(c.texto, ferramenta) })),
    limite: fraseNormal(r.limite, ferramenta),
    fecho: fraseNormal(r.fecho, ferramenta),
    legenda1aLinha: fraseNormal(r.legenda1aLinha, ferramenta),
  };
}

/** O texto do slide n−1: o limite e a frase de honestidade da ferramenta. PURO. */
export function textoDoLimite(limite: string, ferramenta: string | null): string {
  const base = limite.trim().replace(/[.\s]+$/, "") + ".";
  // decisão 6: no Google Flow, que o dono usa, sem "não testei à mão"
  return ehFerramentaDoDono(ferramenta)
    ? `${base} É o que a página oficial mostra.`
    : `${base} Não testei à mão: é o que a página oficial mostra.`;
}

/** O fecho sem o prefixo, com a 1ª letra minúscula depois dos dois pontos. PURO. */
export function fechoSemPrefixo(fecho: string): string {
  const s = fecho.trim().replace(/^o que (isso )?muda para o seu conteúdo:\s*/i, "");
  return /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
}

/** O texto do L6: a consequência, com a 1ª letra maiúscula (é o corpo do slide). PURO. */
function fechoDoSlide(fecho: string): string {
  const s = fechoSemPrefixo(fecho);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * A sequência dos slides (§8.13.3, uma ferramenta). `recortes` é indexado
 * pelo trecho pedido; trecho sem recorte é captura que falhou. PURO.
 */
export function montarSequencia(input: {
  redacao: RedacaoCarrossel;
  ferramenta: string | null;
  recortes: ReadonlyMap<string, Recorte>;
  /** com #publi, o selo de deslize sai (C05); hoje nenhum afiliado está ativo */
  publi?: boolean;
}): { slides: SlideCarrossel[]; capaSemCaptura: boolean; semCaptura: string[] } {
  const r = input.redacao;
  const capa = input.recortes.get(r.capaTrecho);
  const semCaptura: string[] = [];
  if (!capa) return { slides: [], capaSemCaptura: true, semCaptura: [r.capaTrecho] };
  const slides: SlideCarrossel[] = [
    { layout: "capa", gancho: r.gancho, recorte: capa, credito: CREDITO_DEMO, deslize: !input.publi },
    { layout: "L1", titulo: r.oQueE.titulo, texto: r.oQueE.texto, papel: "o_que_e" },
  ];
  // de 3 a n−2: uma capacidade por slide; no máximo o que cabe na faixa (9 − 4 fixos = 5)
  const maxCaps = FAIXA_SLIDES_DEMO.maximo - 4;
  for (const c of r.capacidades.slice(0, maxCaps)) {
    const rec = input.recortes.get(c.trecho);
    if (rec) slides.push({ layout: "L3", titulo: c.titulo, recorte: rec, credito: CREDITO_DEMO });
    else {
      semCaptura.push(c.trecho);
      slides.push({ layout: "L1", titulo: c.titulo, texto: c.texto, papel: "capacidade_sem_captura" });
    }
  }
  slides.push({ layout: "L1", titulo: TITULO_LIMITE, texto: textoDoLimite(r.limite, input.ferramenta), papel: "limite" });
  slides.push({ layout: "L6", titulo: TITULO_L6, texto: fechoDoSlide(r.fecho), cta: CTA_CARROSSEL });
  return { slides, capaSemCaptura: false, semCaptura };
}

/**
 * A legenda do carrossel no Instagram (§5, LG03, LG06, LG07): a 1ª linha (o
 * gancho reescrito; com afiliado ativo, a linha #publi), o corpo com a URL de
 * cada página lida e a frase de honestidade, o fecho, a chamada (a mesma do
 * L6) e a última linha da marca. PURO.
 */
export function montarLegendaCarrossel(input: {
  primeiraLinha: string;
  urls: readonly string[];
  ferramenta: string | null;
  fecho: string;
  cta?: string;
  publi1aLinha?: string | null;
}): string {
  const linhas: string[] = [];
  if (input.publi1aLinha) linhas.push(input.publi1aLinha);
  linhas.push(input.primeiraLinha.trim());
  const urls = [...new Set(input.urls.map((u) => u.trim()).filter(Boolean))];
  linhas.push(urls.length > 1 ? `Páginas oficiais:\n${urls.join("\n")}` : `Página oficial: ${urls[0] ?? ""}`);
  linhas.push(honestidadeDemo(input.ferramenta));
  linhas.push(`${FECHO_PREFIXO} ${fechoSemPrefixo(input.fecho)}`);
  linhas.push(`${input.cta ?? CTA_CARROSSEL}.`);
  linhas.push(LINHA_FINAL_DA_MARCA);
  return linhas.join("\n\n");
}

/** Os textos que a IA escreveu (para as conferências de texto). PURO. */
export function textosDaRedacao(r: RedacaoCarrossel): string {
  return [
    r.gancho.join(" "),
    r.oQueE.titulo,
    r.oQueE.texto,
    ...r.capacidades.flatMap((c) => [c.titulo, c.texto]),
    r.limite,
    r.fecho,
    r.legenda1aLinha,
  ].join("\n");
}
