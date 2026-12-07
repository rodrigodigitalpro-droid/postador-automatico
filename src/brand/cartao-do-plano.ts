/**
 * cartao-do-plano — P-0009/T-04, volta 3 do Revisor. PURO.
 *
 *   1. A COBRANÇA: o preço que o texto dá para um plano tem de estar no
 *      CARTÃO daquele plano, com a mesma condição de cobrança (mensal, anual,
 *      primeiro mês) que está ao lado do número. Não basta o número existir
 *      na página (volta 2: "Starter custa 9 dólares por mês no ciclo anual",
 *      mas o cartão do Starter diz "$9 billed monthly"; o "anual" era do Pro).
 *   2. O AVISO: item que a página marca com ícone de aviso, ou que se lê como
 *      limite ("Has watermark", "Expires after 3 days"), é limite: vai no
 *      slide do limite, nunca num L3 de capacidade.
 *   3. O LIMITE COM LASTRO: termo do slide do limite que a página não usa
 *      ("banda larga", "taxas extras de reembolso") faz reescrever.
 */
import type { CartaoDoPlano } from "../media/page-capture.js";
import { numeroNaFonte } from "./conferir-fonte.js";
import { planoEhGratis, type RegraDaFerramenta } from "./ferramentas.js";

export type Condicao = "anual" | "mensal" | "primeiro_mes";

/** A condição de cobrança que o TEXTO (em português) diz. "por mês" sozinho é a unidade do preço, não a cobrança. */
const CONDICAO_NO_TEXTO: Record<Condicao, RegExp> = {
  anual: /\b(anual|anualmente|por ano|ao ano|cobrad[oa]s? por ano)\b/i,
  mensal: /\b(cobrad[oa]s? (por m[eê]s|mensalmente|todo m[eê]s)|mensalmente|no (plano|ciclo) mensal|s[oó] (no )?mensal|apenas (no )?mensal|s[oó] (na )?assinatura mensal)\b/i,
  primeiro_mes: /\b(1[ºo°]|primeiro) m[eê]s\b/i,
};

/**
 * A cobrança como o CARTÃO da página escreve (inglês ou português). "/month"
 * e "/mo" são a UNIDADE do preço, não a cobrança: o Submagic mostra "R$ 79
 * /month" e, no mesmo cartão, "Yearly billing · Billed R$ 948 a year" (1ª
 * rodada da volta 3: o texto disse "cobrado mensalmente" e passou).
 */
const COBRANCA_ANUAL = /\b(billed (annually|yearly)|yearly billing|annual billing|billed [^·\n]{0,24}\b(a|per) year|per year|anual|anualmente|por ano|ao ano|cobrad[oa] por ano)\b|\/\s?y(ea)?r\b/i;
const COBRANCA_MENSAL = /\b(billed monthly|monthly billing|available in monthly|month-to-month|cobrad[oa] (mensalmente|por m[eê]s)|cobran[çc]a mensal)\b/i;
const UNIDADE_MENSAL = /\/\s?mo(nth)?\b|\bper month\b|\bpor m[eê]s\b|\/\s?m[eê]s\b|\bmonthly\b|\bmensal\b/i;
const PRIMEIRO_MES = /\b(first month|1st month|primeiro m[eê]s|1[ºo°] m[eê]s)\b/i;

/** O cartão mostra essa condição de cobrança? PURO. */
export function cartaoTemCondicao(texto: string, c: Condicao): boolean {
  if (c === "primeiro_mes") return PRIMEIRO_MES.test(texto);
  if (c === "anual") return COBRANCA_ANUAL.test(texto);
  // mensal: dito com todas as letras; ou o preço por mês sem nenhuma cobrança anual no cartão
  return COBRANCA_MENSAL.test(texto) || (UNIDADE_MENSAL.test(texto) && !COBRANCA_ANUAL.test(texto));
}

const NOME_DA_CONDICAO: Record<Condicao, string> = { anual: "anual", mensal: "mensal", primeiro_mes: "no primeiro mês" };

/**
 * Preço em dinheiro: "9 dólares", "US$ 9", "$9", "R$ 79", "6 reais" e, sem a
 * moeda, o número logo depois de "custa", "sai por" ou "a partir de" (1ª
 * rodada da volta 3: "o plano Pro custa 79 por mês" passava sem conferir).
 */
const PRECO_RE =
  /\b(?:custa(?:m)?|sai(?:em)? (?:por|a)|a partir de|por apenas)\s+(?:(?:US\$|R\$|\$|€)\s?)?(\d+(?:[.,]\d+)?)|(?:US\$|R\$|\$|€)\s?(\d+(?:[.,]\d+)?)|\b(\d+(?:[.,]\d+)?)\s*(?:d[oó]lar(?:es)?|reais|real|euros?|USD|BRL)\b/gi;

/**
 * 3ª rodada da volta 3: preço depois de "custa"/"sai por"/"a partir de" sem
 * moeda nenhuma ("custa 79 por mês"). Zero não conta. PURO.
 */
export function precosSemMoeda(texto: string): string[] {
  const out: string[] = [];
  const re = /\b(custa(?:m)?|sai(?:em)? (?:por|a)|a partir de|por apenas)\s+(?!(?:US\$|R\$|\$|€))(\d+(?:[.,]\d+)?)(?![\d.,]\d)(?!\d)(?!\s*(?:d[oó]lar(?:es)?|reais|real|euros?|USD|BRL)\b)(?!\s*cr[eé]ditos?)/gi;
  for (const m of texto.matchAll(re)) if (Number(m[2].replace(",", ".")) !== 0) out.push(`${m[1]} ${m[2]}`);
  return out;
}

const GRATIS_NO_TEXTO =/\b(uso gr[aá]tis|plano gr[aá]tis|plano gratuito|gr[aá]tis|gratuito|free)\b/gi;

/** O nome da moeda em português, no singular e no plural. */
const NOME_DA_MOEDA: Record<string, [string, string]> = {
  "R$": ["real", "reais"],
  BRL: ["real", "reais"],
  "US$": ["dólar", "dólares"],
  $: ["dólar", "dólares"],
  USD: ["dólar", "dólares"],
  "€": ["euro", "euros"],
  EUR: ["euro", "euros"],
};

/**
 * A moeda que o cartão escreve colada ao número ("R$ 79", "$9", "9 USD").
 * null se o cartão não mostra esse número com moeda. PURO.
 */
export function moedaDoCartao(textoDoCartao: string, numero: string): string | null {
  const n = escapar(numero);
  const antes = textoDoCartao.match(new RegExp(`(US\\$|R\\$|\\$|€)\\s?${n}(?![\\d.,]?\\d)`));
  if (antes) return antes[1];
  const depois = textoDoCartao.match(new RegExp(`(?<![\\d.,])${n}\\s?(USD|BRL|EUR|€)(?![A-Za-z])`));
  return depois ? depois[1] : null;
}

/**
 * Decisão do dono (07/12, volta 4): o preço que a IA deu sem moeda ("o plano
 * Pro custa 79 por mês") ganha a moeda do CARTÃO do plano ("custa 79 reais
 * por mês"). É a única palavra que o motor põe: o número, o plano e a
 * cobrança continuam sendo conferidos pela `conferirCobranca`. Sem cartão do
 * plano, vale a moeda única dos cartões que mostram esse número; sem moeda
 * certa, o texto fica como está (e a conferência pede a reescrita). PURO.
 */
export function porMoedaDoCartao(
  texto: string,
  cartoes: readonly CartaoDoPlano[],
  regra: RegraDaFerramenta
): { texto: string; trocas: string[] } {
  const trocas: string[] = [];
  if (!cartoes.length) return { texto, trocas };
  const pagos = regra.planos.filter((p) => !planoEhGratis(p, regra));
  const gratis = regra.planos.find((p) => planoEhGratis(p, regra)) ?? regra.gratis[0] ?? "Free";
  const re = /\b(custa(?:m)?|sai(?:em)? (?:por|a)|a partir de|por apenas)\s+(?!(?:US\$|R\$|\$|€))(\d+(?:[.,]\d+)?)(?![\d.,]\d)(?!\d)(?!\s*(?:d[oó]lar(?:es)?|reais|real|euros?|USD|BRL)\b)(?!\s*cr[eé]ditos?)/gi;
  const novo = texto.replace(re, (m: string, verbo: string, numero: string, offset: number) => {
    if (Number(numero.replace(",", ".")) === 0) return m;
    // o plano: a última menção antes do preço, na mesma frase
    const ini = Math.max(texto.lastIndexOf(".", offset - 1), texto.lastIndexOf("!", offset - 1), texto.lastIndexOf("?", offset - 1), texto.lastIndexOf("\n", offset - 1)) + 1;
    const frase = texto.slice(ini, offset);
    let plano: string | null = null;
    let ultimo = -1;
    for (const p of pagos) {
      for (const mm of frase.matchAll(new RegExp(`(^|[^A-Za-z0-9])(${escapar(p)})(?![A-Za-z0-9])`, "g"))) {
        const i = (mm.index ?? 0) + mm[1].length;
        if (i > ultimo) {
          ultimo = i;
          plano = p;
        }
      }
    }
    for (const mm of frase.matchAll(GRATIS_NO_TEXTO)) {
      if ((mm.index ?? 0) > ultimo) {
        ultimo = mm.index ?? 0;
        plano = gratis;
      }
    }
    const cartao = plano ? cartaoDoPlano(cartoes, plano) : null;
    let moeda = cartao ? moedaDoCartao(cartao.texto, numero) : null;
    if (!moeda) {
      const todas = [...new Set(cartoes.map((c) => moedaDoCartao(c.texto, numero)).filter((x): x is string => !!x).map((x) => NOME_DA_MOEDA[x]?.[1] ?? x))];
      if (todas.length === 1) moeda = Object.keys(NOME_DA_MOEDA).find((k) => NOME_DA_MOEDA[k][1] === todas[0]) ?? null;
    }
    const nome = moeda ? NOME_DA_MOEDA[moeda] : undefined;
    if (!nome) return m;
    const certo = `${verbo} ${numero} ${Number(numero.replace(",", ".")) === 1 ? nome[0] : nome[1]}`;
    trocas.push(`"${m}" → "${certo}"`);
    return certo;
  });
  return { texto: novo, trocas };
}

function escapar(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** O cartão do plano (o nome da regra, sem caixa). */
export function cartaoDoPlano(cartoes: readonly CartaoDoPlano[], plano: string): CartaoDoPlano | null {
  const p = plano.trim().toLowerCase();
  return cartoes.find((c) => c.plano.trim().toLowerCase() === p) ?? null;
}

export interface PrecoNoTexto {
  plano: string;
  numero: string;
  condicoes: Condicao[];
  frase: string;
}

/**
 * Os preços que o texto dá, cada um com o plano a que se refere (o último
 * plano citado antes dele, na mesma frase) e as condições de cobrança ditas
 * logo depois dele (até o próximo preço ou o próximo plano). PURO.
 */
export function precosDoTexto(texto: string, regra: RegraDaFerramenta): PrecoNoTexto[] {
  const out: PrecoNoTexto[] = [];
  const pagos = regra.planos.filter((p) => !planoEhGratis(p, regra));
  const gratis = regra.planos.find((p) => planoEhGratis(p, regra)) ?? regra.gratis[0] ?? "Free";
  for (const frase of texto.split(/(?<=[.!?])\s+|\n+/)) {
    // as menções de plano, em ordem
    const mencoes: Array<{ i: number; fim: number; plano: string }> = [];
    for (const p of pagos) {
      for (const m of frase.matchAll(new RegExp(`(^|[^A-Za-z0-9])(${escapar(p)})(?![A-Za-z0-9])`, "g"))) {
        const i = (m.index ?? 0) + m[1].length;
        mencoes.push({ i, fim: i + m[2].length, plano: p });
      }
    }
    for (const m of frase.matchAll(GRATIS_NO_TEXTO)) mencoes.push({ i: m.index ?? 0, fim: (m.index ?? 0) + m[0].length, plano: gratis });
    mencoes.sort((a, b) => a.i - b.i);
    const precos = [...frase.matchAll(PRECO_RE)].map((m) => ({ i: m.index ?? 0, fim: (m.index ?? 0) + m[0].length, numero: m[1] ?? m[2] ?? m[3] }));
    for (let k = 0; k < precos.length; k++) {
      const pr = precos[k];
      const antes = mencoes.filter((m) => m.fim <= pr.i);
      if (!antes.length) continue;
      const plano = antes[antes.length - 1].plano;
      const proxPlano = mencoes.find((m) => m.i >= pr.fim && m.plano !== plano)?.i ?? frase.length;
      const proxPreco = precos[k + 1]?.i ?? frase.length;
      const depois = frase.slice(pr.fim, Math.min(proxPlano, proxPreco));
      let condicoes = (Object.keys(CONDICAO_NO_TEXTO) as Condicao[]).filter((c) => CONDICAO_NO_TEXTO[c].test(depois));
      // T-05 (ensaio de 07/12, BP-03): "custa 79 reais por mês, cobrado no valor
      // de R$ 948 por ano": o "cobrado ... por ano" do total vale para o preço
      // mensal que vem antes, na mesma frase e no mesmo plano
      if (!condicoes.length && /\bcobrad[oa]s?\b/i.test(depois) && precos[k + 1] && proxPreco < proxPlano) {
        const resto = frase.slice(precos[k + 1].fim, proxPlano);
        if (CONDICAO_NO_TEXTO.anual.test(resto.split(/[,;]/)[0])) condicoes = ["anual"];
      }
      out.push({ plano, numero: pr.numero, condicoes, frase: frase.trim() });
    }
  }
  return out;
}

/**
 * Item 1 da volta 3: cada preço de plano pago tem de estar no cartão daquele
 * plano, com a condição de cobrança que o cartão mostra ao lado do número.
 * Devolve os motivos de reescrita (depois da reescrita, o post não sai). Sem
 * cartão nenhum na página, não há como conferir: devolve `semCartao`. PURO.
 */
export function conferirCobranca(
  texto: string,
  cartoes: readonly CartaoDoPlano[],
  regra: RegraDaFerramenta
): { remonta: string[]; semCartao: string[] } {
  const remonta: string[] = [];
  const semCartao: string[] = [];
  for (const p of precosDoTexto(texto, regra)) {
    if (planoEhGratis(p.plano, regra) && Number(p.numero.replace(",", ".")) === 0) continue;
    if (!cartoes.length) {
      semCartao.push(`${p.plano}: ${p.numero}`);
      continue;
    }
    const c = cartaoDoPlano(cartoes, p.plano);
    if (!c) {
      remonta.push(`cobrança: o preço do ${p.plano} (${p.numero}) não está num cartão de plano da página; dê o preço que está no cartão do ${p.plano}, ou não dê preço`);
      continue;
    }
    if (!numeroNaFonte(p.numero.replace(/[.,]\d+$/, ""), c.texto).ok) {
      remonta.push(`cobrança: o cartão do ${p.plano} não mostra ${p.numero} (o número é de outro plano ou de outra cobrança); copie o preço do cartão do ${p.plano}`);
      continue;
    }
    const antes = remonta.length;
    for (const cond of p.condicoes) {
      if (!cartaoTemCondicao(c.texto, cond)) {
        remonta.push(
          `cobrança: o texto diz que o ${p.plano} custa ${p.numero} com cobrança ${NOME_DA_CONDICAO[cond]}, mas o cartão do ${p.plano} não diz isso ("${c.texto.slice(0, 160)}"); use só a condição que está no cartão do ${p.plano}`
        );
      }
    }
    // 2ª rodada da volta 3 ("exibe o plano Pro por 79 reais por mês"): o preço
    // que só vale com a cobrança anual não sai sem dizer "cobrado por ano"
    if (remonta.length === antes && !p.condicoes.includes("anual") && cartaoTemCondicao(c.texto, "anual") && !COBRANCA_MENSAL.test(c.texto)) {
      // volta 4: o motivo diz a FRASE do preço (o gancho "Submagic Pro: R$ 79 por mês" não sabia que era ele)
      remonta.push(`cobrança: o cartão do ${p.plano} só cobra por ano; a frase "${p.frase.slice(0, 120)}" dá o preço ${p.numero} sem dizer isso; diga a condição junto do preço (ex.: '${p.numero} por mês, cobrado por ano') ou tire o preço dessa frase`);
    }
  }
  return { remonta: [...new Set(remonta)], semCartao };
}

/**
 * Item 2 da volta 3, pelo texto: a frase que se lê como LIMITE (marca d'água,
 * prazo para expirar, "sem edição", teto de duração). Vale junto com o ícone
 * de aviso que a captura lê; "Remove Watermark" e "Watermark-free" são
 * capacidades e não contam. PURO.
 */
export function textoEhLimite(texto: string): boolean {
  const t = texto.trim();
  if (/\b(remove|removes|no|without|sem)\s+watermark|watermark[- ]free|sem marca d[''’]?[aá]gua/i.test(t)) return false;
  return (
    /\b(has|with|includes?)\s+(a\s+)?watermark\b|\bwatermarked\b/i.test(t) ||
    /\bcom marca d[''’]?[aá]gua\b|\baplica marca d[''’]?[aá]gua\b/i.test(t) ||
    /\bexpires?\s+after\b|\bno longer\b|\bexpira\b/i.test(t) ||
    /^(no|without)\s+\w+/i.test(t) ||
    /\b(limited|limit)\b/i.test(t)
  );
}

/** O item é aviso: o ícone da página diz aviso, ou o texto se lê como limite. PURO. */
export function itemEhAviso(trecho: string, contextoAviso: boolean | undefined, cartoes: readonly CartaoDoPlano[] = []): boolean {
  if (contextoAviso) return true;
  const t = trecho.trim().toLowerCase();
  if (cartoes.some((c) => c.avisos.some((a) => a.toLowerCase().includes(t) || (t.length >= 6 && t.includes(a.toLowerCase()))))) return true;
  return textoEhLimite(trecho);
}

/**
 * Item 3 da volta 3: termos do slide do limite que só valem se a página usa
 * a mesma ideia ("banda larga" sem "bandwidth" na página é termo errado;
 * "reembolso" e "taxa extra" sem "refund" ou "fee" são inventados). PURO.
 */
const TERMOS_COM_LASTRO: Array<[string, RegExp, RegExp]> = [
  ["banda larga", /\bbanda larga\b|\blargura de banda\b/i, /\bbandwidth\b|\bbanda\b/i],
  ["reembolso", /\breembols\w*/i, /\brefund\w*|\breembols\w*/i],
  ["taxa extra", /\btaxas?\s+(extras?|adiciona\w+|escondid\w+|ocult\w+)\b|\bcobran[çc]as?\s+extras?\b/i, /\bfees?\b|\bsurcharge\b|\bextra charges?\b|\btaxas?\b/i],
  ["armazenamento ilimitado", /\barmazenamento ilimitado\b/i, /\bunlimited storage\b|\barmazenamento ilimitado\b/i],
];

export function termosSemLastro(texto: string, textoDaPagina: string): string[] {
  return TERMOS_COM_LASTRO.filter(([, noTexto, naPagina]) => noTexto.test(texto) && !naPagina.test(textoDaPagina)).map(([nome]) => nome);
}

/** Os cartões em texto, para o prompt (o preço e a cobrança de cada plano; os avisos). PURO. */
export function cartoesEmTexto(cartoes: readonly CartaoDoPlano[]): string {
  return cartoes
    .map((c) => `- ${c.plano}: "${c.texto.slice(0, 800)}"${c.avisos.length ? `\n  itens com ícone de AVISO (são limites): ${c.avisos.map((a) => `"${a}"`).join(", ")}` : ""}`)
    .join("\n");
}
