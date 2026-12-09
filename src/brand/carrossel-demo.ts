/**
 * carrossel-demo — P-0009/T-04, etapa 2 (Playbook §8.18.8, §8.13.2, §8.13.3,
 * §8.13.4, §8.13.8, §5): o carrossel Demo de UMA ferramenta, sem a imagem.
 * PURO: o prompt da redação, a leitura do JSON, a sequência dos slides e a
 * legenda. Quem captura e renderiza é o `produtor-carrossel` (dependências
 * injetadas) e o `brand-carousel`.
 *
 * Sequência (§8.13.3, Demo): 1 capa com prova (o resultado real, nunca a home
 * genérica) · 2 L1 (o que é e o custo real, conforme a página) · 3 a n−2 L3
 * (uma capacidade por slide, com captura e o plano confirmado no recorte) ·
 * n−1 L1 ("O limite que a página mostra" e "não testei à mão") · último L6.
 * Padrão 7, faixa 6 a 9 [HIPÓTESE].
 *
 * F02, F04, RB28: slide sem captura vira L1 (sem prova); capa sem captura ⇒ a
 * pauta troca (quem decide é o orquestrador; aqui, `montarSequencia` devolve
 * `capaSemCaptura`).
 */
import { REGRAS_ANTI_IA_PROMPT } from "./vicios-ia.js";
import type { Pauta } from "./pautas.js";
import type { Recorte } from "../media/page-capture.js";
import { FECHO_PREFIXO, honestidadeDemo } from "./legenda.js";
import { ehFerramentaDoDono } from "./pautas.js";
import { LINHA_FINAL_DA_MARCA } from "../media/tweet-reel-caption.js";
import { tabelasEmTexto, type CartaoDoPlano } from "../media/page-capture.js";
import { cartoesEmTexto } from "./cartao-do-plano.js";
import { planoEhGratis, regraDaFerramenta, type RegraDaFerramenta } from "./ferramentas.js";
import { RESTRICAO_DA_PAUTA, regrasDoSentidoNoPrompt, LIMITE_NAO_INFORMADO } from "./conferencia-sentido.js";

/** O título fixo do slide final (§8.13.8) [DONO]. */
export const TITULO_L6 = "O que isso muda para o seu conteúdo";
/**
 * O título fixo do slide n−1 (§8.13.3). Decisão do dono (07/12, volta 4): o
 * título antigo ("O que a página oficial não mostra") contradizia o texto, que
 * é justamente o limite que a página mostra.
 */
export const TITULO_LIMITE = "O limite que a página mostra";
/**
 * P-0009 (09/12, Revisor IA): quando a página não mostra limite, o slide n−1
 * diz isso, com o título da §8.13.3.
 */
export const TITULO_SEM_LIMITE = "O que a página oficial não mostra";

/** O título do slide n−1 conforme o texto: limite mostrado ou não informado. PURO. */
export function tituloDoLimite(limite: string): string {
  return LIMITE_NAO_INFORMADO.test(limite) ? TITULO_SEM_LIMITE : TITULO_LIMITE;
}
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
  /** o plano do item, como a página escreve ("Free", "Starter"); "" se a página não separa por plano */
  plano: string;
}

export interface RedacaoCarrossel {
  /** 2 a 3 linhas (4 no máximo), até 24 caracteres cada */
  gancho: string[];
  /** texto exato da página que prova o gancho (o recorte da capa) */
  capaTrecho: string;
  oQueE: { titulo: string; texto: string };
  capacidades: Capacidade[];
  /** o limite que a página mostra e o que fica em aberto (sem a frase de honestidade, que o motor põe) */
  limite: string;
  /** volta 3: o texto da página, letra por letra, que prova o limite */
  limiteTrecho?: string;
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
  tabelas?: readonly string[][][];
  /** volta 3: os cartões de plano (o preço, a cobrança ao lado dele e os avisos) */
  cartoes?: readonly CartaoDoPlano[];
  motivoReescrita?: string | null;
}): string {
  const p = input.pauta;
  const cartoes = input.cartoes?.length ? cartoesEmTexto(input.cartoes) : "";
  const pagina = input.textoDaPagina.replace(/\s+/g, " ").slice(0, 9000);
  const ferramenta = p.ferramenta ?? "a ferramenta desta página";
  const regra = regraDaFerramenta(p.ferramenta);
  const tabelas = input.tabelas?.length ? tabelasEmTexto(input.tabelas).slice(0, 5000) : "";
  return [
    "Você escreve o texto de UM carrossel do Instagram do perfil @inteligenciafelix (IA para quem cria conteúdo).",
    "Português do Brasil, frases curtas, tom direto e honesto, sem exagero.",
    `Frase normal: maiúscula só no começo de cada frase (o gancho é UMA frase quebrada em linhas: só a 1ª linha começa com maiúscula, as outras continuam a frase em minúscula, salvo nome próprio); o nome da ferramenta sempre escrito "${ferramenta}"; número SEMPRE em algarismo, inclusive preço e prazo ("60 créditos", "9 dólares", "16 dólares", "3 dias"; nunca "sessenta créditos", "nove dólares", "três dias").`,
    `Pauta: ${p.gancho ?? p.id}. Ferramenta: ${ferramenta}.`,
    `Página oficial lida hoje (${input.urlFonte}):`,
    `"""${pagina}"""`,
    tabelas
      ? `As tabelas da página, lidas pelo robô (✓ = tem; ✗ = NÃO tem; a 1ª linha é o cabeçalho, cada coluna é um plano):\n${tabelas}`
      : "",
    regra.nomeNaLinha
      ? `ATENÇÃO: esta página é de vários produtos. Só vale o que está numa linha ou bloco que diz "${regra.nomeNaLinha.join('" ou "')}". O resto da página é de outro produto e não entra (nem no texto, nem nos trechos).`
      : "",
    regra.planos.length
      ? `Os planos desta página: ${regra.planos.join(", ")}${regra.gratis.length ? ` (o uso grátis é o ${regra.gratis.join(" ou ")})` : " (esta página NÃO tem uso grátis)"}. Cada item da página é de um plano: nunca diga que o grátis tem o que só um plano pago tem. Se o capa_trecho é de um plano pago, o gancho diz o nome desse plano (ex.: ["${p.ferramenta ?? "A ferramenta"} Pro:", "120 créditos", "por mês"]).`
      : "",
    cartoes
      ? `Os cartões de plano da página, lidos pelo robô (cada um com o preço e a CONDIÇÃO DA COBRANÇA que está ao lado do número: 'billed monthly' = cobrado por mês; 'billed annually', 'a year' ou 'yearly' = cobrado por ano; 'first month' = primeiro mês). O preço de um plano só vale com a condição que está NO CARTÃO DESSE PLANO; a chave mensal/anual do topo da página não vale para todos os planos:\n${cartoes}`
      : "",
    // volta 4: o recurso fora de cartão sai do carrossel; o preço no gancho sem a cobrança barrava o Submagic
    cartoes
      ? "Com cartões de plano: o 'trecho' de cada capacidade é copiado de DENTRO do texto de um dos cartões acima (um item da lista do cartão); item que só aparece fora dos cartões (tabela de comparação, seção de recursos) sai do carrossel. O gancho não leva preço: o gancho fala do que a ferramenta dá (créditos, minutos, recursos); o preço vai no 'o_que_e', com a condição de cobrança do cartão."
      : "",
    "Regras:",
    "- 'gancho': a capa, 2 ou 3 linhas (nunca 4), cada linha com até 22 caracteres, no total até 12 palavras; frase normal (sem caixa alta); UM fato verdadeiro da página, com sujeito e verbo certos, com o nome da ferramenta e o número da página (ex. bom: [\"OpusClip: 60 créditos\", \"por mês no grátis\"], uma linha por item da lista, sem barra; ex. ruim: 'transforme um vídeo em 60 créditos', que não existe); 'uso comercial', nunca 'comercial' sozinho; se a página mostra que o grátis NÃO tem a ferramenta, o gancho diz isso;",
    "- 'capa_trecho': um trecho COPIADO LETRA POR LETRA da página acima (de 2 a 10 palavras) que prova o gancho e contém o MESMO número do gancho; nunca o menu, o rodapé, um aviso de cobrança ou a home genérica;",
    "- 'o_que_e': título de até 6 palavras e texto de 18 a 35 palavras: o que a ferramenta faz, o que o uso grátis DÁ (sem preço: o grátis não 'custa zero') e o custo do primeiro plano pago, com a condição de cobrança que está NO CARTÃO DESSE PLANO, ao lado do número (nunca a condição de outro plano nem a da chave do topo; ex.: '1 dólar no 1º mês, depois 6 por mês'; 'cobrado por ano'); cada verbo com o objeto certo (ex.: 'faz efeitos sonoros e clona voz', nunca 'cria efeitos sonoros e clonagem de voz'); sem repetir palavra (nunca 'exatamente quantas palavras exatas');",
    "- 'capacidades': de 3 a 4 itens, de preferência do uso grátis, só o que a ferramenta FAZ (nunca um item com ícone de aviso, marca d'água, prazo para expirar ou 'no/without': isso é limite e vai no 'limite'); cada um com 'plano' (o plano do item, como a página escreve, ou '' se a página não separa por plano), 'titulo' (até 7 palavras; se o item NÃO é do grátis, o título começa com 'No <plano>:', ex. 'No Starter: legendas animadas'), 'trecho' (COPIADO LETRA POR LETRA da página, de 2 a 10 palavras, de UMA célula ou UM item só, diferente dos outros trechos; numa página com planos, o item tem de estar DENTRO do cartão ou da coluna de um plano: item solto, fora de plano, sai do carrossel) e 'texto' (até 25 palavras, explica o item, só com o que a página diz);",
    "- 'limite': até 30 palavras: o limite que a página MOSTRA (de preferência um item com ícone de aviso; ou um teto como a duração máxima do vídeo, a marca d'água, o prazo para o arquivo expirar), dito com as palavras e o número da página, e, se couber, o que a página deixa em aberto; nada que a página não diga (nunca 'banda larga', 'taxa extra', 'reembolso' se a página não fala disso); sem dizer 'não testei' (o sistema põe);",
    "- 'limite_trecho': o texto desse limite COPIADO LETRA POR LETRA da página (de 2 a 10 palavras, com o número do limite, se houver);",
    "- 'fecho': de 12 a 30 palavras, a consequência concreta para quem cria conteúdo; diga o que dá para fazer ('dá para', 'ajuda a'); sem número novo;",
    "- 'legenda_1a_linha': o gancho reescrito em uma frase, até 120 caracteres;",
    "- todo número e todo nome de plano TEM de estar escrito na página acima; sem número na página, não use número;",
    "- milhar sempre com 'mil': '10 mil', '30 mil'; nunca '10k', '10K', '10.000' ou '10,000' (no 'trecho' copie como a página escreve);",
    "- nome de plano só como a página escreve; se a página não chama de 'plano grátis' ou 'free plan', escreva 'o uso grátis';",
    `- fale só de ${ferramenta}; não cite outra ferramenta;`,
    "- nunca 'testei', 'não testei', 'usei', 'na minha experiência', 'segredo', promessa de dinheiro, 'garante', 'assegura', 'com certeza', 'nunca mais', 'sem limite';",
    "- nunca travessão; use ponto ou vírgula; nunca peça para comentar uma palavra nem prometa mandar nada por direct;",
    `- vícios de IA que o robô barra (skills anti-ia, headlines e ganchos do cofre):
- ${REGRAS_ANTI_IA_PROMPT}`,
    // T-05 (volta 4 do Revisor): preço zero, glossário, limite que não repete a capa, fecho concreto e a restrição da pauta
    ...regrasDoSentidoNoPrompt(RESTRICAO_DA_PAUTA[p.id]),
    input.motivoReescrita ? `A versão anterior foi recusada por: ${input.motivoReescrita}. Corrija isso, encurtando o que for preciso.` : "",
    'Responda SÓ com JSON: {"gancho": ["...", "..."], "capa_trecho": "...", "o_que_e": {"titulo": "...", "texto": "..."}, "capacidades": [{"plano": "...", "titulo": "...", "trecho": "...", "texto": "..."}], "limite": "...", "limite_trecho": "...", "fecho": "...", "legenda_1a_linha": "..."}',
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
    const plano = str(cc.plano) ?? "";
    if (titulo && trecho && texto) capacidades.push({ titulo, trecho, texto, plano });
  }
  const r: RedacaoCarrossel = {
    gancho,
    capaTrecho: str(o.capa_trecho) ?? "",
    oQueE: { titulo: str(oq.titulo) ?? "", texto: str(oq.texto) ?? "" },
    capacidades,
    limite: str(o.limite) ?? "",
    limiteTrecho: str(o.limite_trecho) ?? "",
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
  let s = numerosEmAlgarismo(texto.trim());
  if (ferramenta) {
    const re = new RegExp(`\\b${ferramenta.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")}\\b`, "gi");
    s = s.replace(re, ferramenta);
  }
  // volta 3 ("Submagic pro"): o nome do plano como a página escreve, depois do
  // nome da ferramenta, de "plano", "no", "do" ou "o"
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const plano of regraDaFerramenta(ferramenta).planos) {
    const pre = [ferramenta ? esc(ferramenta) : null, "planos?", "no", "do", "o"].filter(Boolean).join("|");
    s = s.replace(new RegExp(`(^|[^\\p{L}])(${pre})(\\s+)(${esc(plano)})(?![\\p{L}\\d])`, "giu"), (_m, a: string, b: string, c: string) => `${a}${b}${c}${plano}`);
  }
  s = s.replace(/([.!?]\s+)([a-záéíóúâêôãõç])/g, (_m, p: string, l: string) => p + l.toUpperCase());
  if (comecoMaiusculo) s = s.replace(/^([a-záéíóúâêôãõç])/, (l) => l.toUpperCase());
  return s;
}

const UNIDADES: Record<string, number> = {
  dois: 2, duas: 2, "três": 3, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
};
const DEZENAS: Record<string, number> = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };

/**
 * ID §2 (número em algarismo): o Gemini insiste em "nove dólares" e "dez mil"
 * mesmo depois da reescrita (ensaio de 06/12, volta 2). O motor troca a
 * palavra pelo algarismo, sem mexer no resto ("vinte e cinco" → "25",
 * "cem" → "100", "dez mil" → "10 mil"); depois, o número passa pela RB47 como
 * qualquer outro. PURO.
 */
export function numerosEmAlgarismo(texto: string): string {
  const un = Object.keys(UNIDADES).join("|");
  const dz = Object.keys(DEZENAS).join("|");
  const unidades = un.split("|").filter((u) => UNIDADES[u] < 10).join("|");
  // \b não serve com acento ("três"): a borda é "não letra"
  const L = "a-záéíóúâêôãõç";
  let s = texto.replace(new RegExp(`(^|[^${L}])(${dz})(?: e (${unidades}))?(?![${L}])`, "gi"), (_m, pre: string, d: string, u?: string) =>
    pre + String(DEZENAS[d.toLowerCase()] + (u ? UNIDADES[u.toLowerCase()] : 0))
  );
  s = s.replace(new RegExp(`(^|[^${L}])(${un})(?![${L}])`, "gi"), (_m, pre: string, w: string) => pre + String(UNIDADES[w.toLowerCase()]));
  // as centenas, depois das dezenas e unidades já em algarismo ("cento e 20" → "120")
  s = s.replace(new RegExp(`(^|[^${L}])(cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s)(?: e (\\d{1,2}))?(?![${L}\\d])`, "gi"), (_m, pre: string, c: string, r?: string) => {
    const base: Record<string, number> = { cento: 100, duzent: 200, trezent: 300, quatrocent: 400, quinhent: 500 };
    const k = Object.keys(base).find((b) => c.toLowerCase().startsWith(b))!;
    return pre + String(base[k] + (r ? Number(r) : 0));
  });
  s = s.replace(/\bcem\b/gi, "100");
  // regra do deploy 1 ("10 mil", nunca "10k"): a rodada 2 (07/12) mostrou o
  // Gemini copiando o "10k" da página duas vezes; o motor escreve o milhar.
  // "2K", "4K" e "8K" (resolução de vídeo) ficam.
  s = s.replace(/\b(\d+)\s?[kK]\b/g, (m: string, n: string) => (/^[2468]K$/.test(m) ? m : `${n} mil`));
  return s;
}

/** A redação com a caixa acertada (as palavras não mudam). PURO. */
export function redacaoEmFraseNormal(r: RedacaoCarrossel, ferramenta: string | null): RedacaoCarrossel {
  return {
    ...r,
    // o gancho é uma frase quebrada em linhas: só a 1ª linha começa com maiúscula
    // 5ª rodada da volta 3: a barra solta ("120 créditos / por mês") é a quebra
    // de linha da página copiada; o motor tira só a barra, as palavras ficam
    gancho: r.gancho.map((l, i) => fraseNormal(semBarraSolta(l), ferramenta, i === 0)).filter(Boolean),
    oQueE: { titulo: fraseNormal(r.oQueE.titulo, ferramenta), texto: fraseNormal(r.oQueE.texto, ferramenta) },
    capacidades: r.capacidades.map((c) => ({ ...c, titulo: fraseNormal(c.titulo, ferramenta), texto: fraseNormal(c.texto, ferramenta) })),
    limite: fraseNormal(r.limite, ferramenta),
    fecho: fraseNormal(r.fecho, ferramenta),
    legenda1aLinha: fraseNormal(semBarraSolta(r.legenda1aLinha), ferramenta),
  };
}

/** A barra solta entre espaços (ou na ponta) sai; "24/7" e URL ficam. PURO. */
export function semBarraSolta(texto: string): string {
  return texto.replace(/\s+\/(?=\s|$)/g, "").replace(/^\/\s+/, "").replace(/\s{2,}/g, " ").trim();
}

/** O texto do slide n−1: o limite e a frase de honestidade da ferramenta. PURO. */
export function textoDoLimite(limite: string, ferramenta: string | null): string {
  const base = limite.trim().replace(/[.\s]+$/, "") + ".";
  // P-0009 (09/12): "a página não informa o limite" não termina em "é o que a página mostra"
  if (LIMITE_NAO_INFORMADO.test(limite)) return ehFerramentaDoDono(ferramenta) ? base : `${base} Não testei à mão.`;
  // decisão 6: no Google Flow, que o dono usa, sem "não testei à mão"
  return ehFerramentaDoDono(ferramenta)
    ? `${base} É o que a página oficial mostra.`
    : `${base} Não testei à mão: é o que a página oficial mostra.`;
}

const MARCAS = ["runway", "submagic", "google", "gemini", "nano", "opusclip", "elevenlabs", "edits", "flow", "instagram", "youtube", "tiktok", "threads", "meta"];

/** O fecho sem o prefixo, com a 1ª letra minúscula depois dos dois pontos. PURO. */
export function fechoSemPrefixo(fecho: string): string {
  const s = fecho.trim().replace(/^o que (isso )?muda para o seu conteúdo:\s*/i, "");
  // depois dos dois pontos, minúscula; sigla, nome com maiúscula no meio ("OpusClip") e marca ficam
  const primeira = (s.match(/^[^\s,.:;]+/)?.[0] ?? "").toLowerCase();
  if (MARCAS.includes(primeira) || /^[A-Z][a-z]+[A-Z]/.test(s)) return s;
  return /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]([a-záéíóúâêôãõç]|\s)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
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
  /** recortes que a conferência recusou (fora da ferramenta): o slide vira L1 */
  recusados?: readonly string[];
  /** volta 3: itens que a página marca como aviso ou limite: não viram slide de capacidade (nem L3, nem L1) */
  avisos?: readonly string[];
}): { slides: SlideCarrossel[]; capaSemCaptura: boolean; semCaptura: string[]; titulosComPlano: string[]; semPlano: string[] } {
  const regra = regraDaFerramenta(input.ferramenta);
  const titulosComPlano: string[] = [];
  const r = input.redacao;
  const capa = input.recortes.get(r.capaTrecho);
  const semCaptura: string[] = [];
  const semPlano: string[] = [];
  if (!capa) return { slides: [], capaSemCaptura: true, semCaptura: [r.capaTrecho], titulosComPlano, semPlano };
  const slides: SlideCarrossel[] = [
    { layout: "capa", gancho: r.gancho, recorte: capa, credito: CREDITO_DEMO, deslize: !input.publi },
    { layout: "L1", titulo: r.oQueE.titulo, texto: r.oQueE.texto, papel: "o_que_e" },
  ];
  // de 3 a n−2: uma capacidade por slide; no máximo o que cabe na faixa (9 − 4 fixos = 5)
  const maxCaps = FAIXA_SLIDES_DEMO.maximo - 4;
  for (const c of r.capacidades.filter((x) => !(input.avisos ?? []).includes(x.trecho)).slice(0, maxCaps)) {
    const rec = (input.recusados ?? []).includes(c.trecho) ? undefined : input.recortes.get(c.trecho);
    // decisão do dono (07/12, volta 4): na página que separa por plano, o
    // slide de recurso cujo plano o recorte não confirma sai da sequência
    // (nem L3, nem L1). O plano que o Gemini disse não basta.
    if (rec && !planoConfirmado(rec, regra)) {
      semPlano.push(c.trecho);
      continue;
    }
    if (rec) {
      const titulo = tituloComPlano(c.titulo, rec.contexto?.plano || c.plano, regra);
      if (titulo !== c.titulo) titulosComPlano.push(titulo);
      slides.push({ layout: "L3", titulo, recorte: rec, credito: CREDITO_DEMO });
    }
    else {
      semCaptura.push(c.trecho);
      slides.push({ layout: "L1", titulo: c.titulo, texto: c.texto, papel: "capacidade_sem_captura" });
    }
  }
  slides.push({ layout: "L1", titulo: tituloDoLimite(r.limite), texto: textoDoLimite(r.limite, input.ferramenta), papel: "limite" });
  slides.push({ layout: "L6", titulo: TITULO_L6, texto: fechoDoSlide(r.fecho), cta: CTA_CARROSSEL });
  return { slides, capaSemCaptura: false, semCaptura, titulosComPlano, semPlano };
}

/**
 * Volta 4: o recorte confirma o plano do item? Página sem planos na regra da
 * ferramenta não separa por plano: sempre confirma. PURO.
 */
export function planoConfirmado(rec: Pick<Recorte, "contexto">, regra: RegraDaFerramenta): boolean {
  if (!regra.planos.length) return true;
  return !!rec.contexto?.plano?.trim();
}

/**
 * Volta 2 do Revisor: cada L3 diz de que plano é. Item de plano pago sem o
 * nome do plano no título ganha "No <plano>: " na frente (o fato vem do
 * recorte: a coluna ou o cartão em que o trecho está). PURO.
 */
export function tituloComPlano(titulo: string, plano: string | null | undefined, regra: RegraDaFerramenta): string {
  if (!plano) return titulo;
  // volta 3 ("No Pro: no Starter: legendas"): o "No <plano>:" que o Gemini pôs
  // com o plano errado sai; vale o plano do recorte
  const outro = regra.planos.find((p) => p.toLowerCase() !== plano.toLowerCase() && new RegExp(`^no\\s+${p}\\s*:\\s*`, "i").test(titulo));
  if (outro) titulo = titulo.replace(new RegExp(`^no\\s+${outro}\\s*:\\s*`, "i"), "");
  if (planoEhGratis(plano, regra)) return outro ? titulo.charAt(0).toUpperCase() + titulo.slice(1) : titulo;
  if (titulo.toLowerCase().includes(plano.toLowerCase())) return titulo;
  const resto = titulo.charAt(0).toLowerCase() + titulo.slice(1);
  return `No ${plano}: ${/^[A-Z]{2,}|^[A-Z][a-z]+[A-Z]/.test(titulo) ? titulo : resto}`;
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
