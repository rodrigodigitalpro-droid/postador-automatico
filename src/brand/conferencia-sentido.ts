/**
 * conferencia-sentido — P-0009/T-05 (volta 4 do Revisor, 07/12/2026): os 4
 * ajustes de TEXTO pedidos antes de ligar o carrossel Demo, como regra da
 * conferência (e não remendo no texto de uma pauta). PURO.
 *
 *   1. a restrição que a pauta promete (BP-05: "sem uso comercial") tem de
 *      estar no slide do limite, provada por um trecho da página; e o limite
 *      não pode repetir o número da capa (a volta 4 do BP-05 disse "10 mil
 *      créditos" no limite, que é o que o grátis DÁ, não o limite);
 *   2. glossário dos termos da página: "Auto reframe" é reenquadrar, nunca
 *      "recortar" (BP-04, "Recorta o vídeo sozinho") nem "requadramento";
 *   3. o uso grátis não tem preço: "custa zero dólares", "custa 0", "sai por
 *      0 dólares" fazem reescrever (BP-05 da volta 4, Hydrogen da rodada 2);
 *   4. o fecho genérico ("respeitando os limites de cada plano") faz
 *      reescrever: o fecho diz o que dá para fazer com o que a página mostra.
 */

export interface RestricaoDaPauta {
  /** o que o slide do limite tem de dizer (em português) */
  exige: RegExp;
  /** o trecho da página que prova a restrição (limite_trecho) */
  trecho: RegExp;
  /** como o motivo da reescrita diz o que falta */
  diga: string;
}

/**
 * A restrição que o gancho da pauta promete (Banco de Pautas v0.3). Só as
 * pautas que prometem uma restrição entram aqui; as outras escolhem o limite
 * que a página mostrar.
 */
export const RESTRICAO_DA_PAUTA: Readonly<Record<string, RestricaoDaPauta>> = {
  // "ElevenLabs: 10 mil créditos grátis. Mas sem uso comercial"
  "BP-05": {
    exige: /\buso comercial\b|\blicen[çc]a comercial\b/i,
    trecho: /commercial/i,
    diga: "o slide do limite tem de dizer a restrição da pauta: o uso grátis não tem uso comercial (licença comercial), com o limite_trecho copiado da linha da página que diz isso",
  },
};

/** O limite cumpre a restrição da pauta? Devolve os motivos da reescrita. PURO. */
export function conferirRestricaoDoLimite(input: {
  restricao: RestricaoDaPauta | null | undefined;
  limite: string;
  limiteTrecho: string;
  textoDaPagina: string;
}): { remonta: string[]; marca: string[] } {
  const out = { remonta: [] as string[], marca: [] as string[] };
  const r = input.restricao;
  if (!r) return out;
  // a página mudou e não diz mais a restrição: não se inventa (só marca)
  if (!r.trecho.test(input.textoDaPagina)) {
    out.marca.push("a página de hoje não mostra a restrição da pauta; o limite segue o que a página mostra");
    return out;
  }
  if (!r.exige.test(input.limite) || !r.trecho.test(input.limiteTrecho)) out.remonta.push(r.diga);
  return out;
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * O limite não é o número da capa. BP-05 da volta 4: capa "10k credits per
 * month" e limite "o uso grátis oferece 10 mil créditos por mês" (o mesmo
 * trecho). PURO.
 */
export function limiteRepeteACapa(limiteTrecho: string, capaTrecho: string): boolean {
  const a = norm(limiteTrecho);
  const b = norm(capaTrecho);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

export interface TermoDoGlossario {
  /** o termo da página (no trecho copiado) */
  pagina: RegExp;
  /** o que o título ou o texto do slide tem de dizer */
  exige: RegExp;
  diga: string;
}

/** Glossário dos termos de página de preço que o Gemini traduz errado. */
export const GLOSSARIO: readonly TermoDoGlossario[] = [
  {
    pagina: /\b(auto[\s-]?)?re-?frame\b/i,
    exige: /\breenquadr/i,
    diga: "'reframe' é reenquadrar, nunca recortar (ex.: 'Reenquadra o vídeo sozinho')",
  },
];

/** Palavras erradas, com a certa. */
const GRAFIA: ReadonlyArray<readonly [RegExp, string]> = [[/\brequadr\w*/gi, "reenquadramento / reenquadra"]];

/**
 * Cada slide de capacidade diz o termo da página com a palavra certa
 * (glossário) e sem grafia errada. PURO.
 */
export function conferirGlossario(capacidades: ReadonlyArray<{ titulo: string; texto: string; trecho: string }>, textoIA: string): string[] {
  const out: string[] = [];
  for (const c of capacidades) {
    for (const g of GLOSSARIO) {
      if (g.pagina.test(c.trecho) && !g.exige.test(c.titulo)) out.push(`o título "${c.titulo}" traduz errado "${c.trecho}": ${g.diga}`);
    }
  }
  for (const [re, certo] of GRAFIA) {
    const achadas = [...new Set([...textoIA.matchAll(re)].map((m) => m[0]))];
    if (achadas.length) out.push(`grafia errada (${achadas.join(", ")}); escreva ${certo}`);
  }
  return out;
}

/**
 * O uso grátis não tem preço: "custa zero dólares", "custa 0", "sai por 0
 * dólares", "por $0". Devolve os trechos achados. PURO.
 */
export function precoZero(texto: string): string[] {
  const re = /\b(custa|custam|sai|saem|por|de)\s+(por\s+)?(zero|0|US\$\s?0|R\$\s?0|\$\s?0)(?![\d,.]\d)(\s+(d[oó]lares?|reais|real))?/gi;
  return [...new Set([...texto.matchAll(re)].map((m) => m[0].trim()))];
}

/** Os fechos genéricos que o Revisor devolveu (e os da mesma família). */
const FECHO_GENERICO: ReadonlyArray<readonly [string, RegExp]> = [
  ["respeitando os limites", /\brespeitando (os|as) (limites|regras)\b/i],
  ["os limites de cada plano", /\b(limites|regras) de cada plano\b/i],
  ["conhecer/entender os limites", /\b(conhecer|entender|saber) (as regras|os limites)\b/i],
  ["planejar a rotina", /\bplanejar (a|sua) rotina\b/i],
  ["evitar interrupções", /\bevitar interrup/i],
  ["de forma eficiente", /\bde forma (eficiente|pr[aá]tica|simples|r[aá]pida)\b/i],
  ["otimizar", /\botimiz\w*/i],
];

/** O fecho é genérico? Devolve o nome de cada vício achado. PURO. */
export function fechoGenerico(fecho: string): string[] {
  return FECHO_GENERICO.filter(([, re]) => re.test(fecho)).map(([n]) => n);
}

/** As linhas do prompt com as 4 regras (o Gemini sabe antes da conferência). */
export function regrasDoSentidoNoPrompt(restricao: RestricaoDaPauta | null | undefined): string[] {
  return [
    "- o uso grátis não tem preço: nunca 'custa zero', 'custa 0 dólares' ou 'sai por 0'; diga o que ele DÁ ('o uso grátis dá 60 créditos por mês');",
    `- glossário: ${GLOSSARIO.map((g) => g.diga).join("; ")};`,
    "- o 'limite' é uma restrição (o que o plano NÃO deixa, ou um teto), nunca o mesmo número da capa (o que o grátis dá não é limite);",
    "- o 'fecho' diz uma ação concreta com o que a página mostra; nunca genérico ('respeitando os limites de cada plano', 'conhecer as regras', 'de forma eficiente');",
    restricao ? `- esta pauta promete uma restrição: ${restricao.diga};` : "",
  ].filter(Boolean);
}
