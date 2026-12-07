/**
 * vicios-ia — P-0009 (pedido do dono, 06/12): o que é VERIFICÁVEL POR CÓDIGO
 * das skills do cofre `anti-ia` (Lista A1 a A12, pt-BR), `headlines-dr-38-atalhos`,
 * `ganchos-de-conversa` e `escrita-de-conversa`, levado para a conferência do
 * produtor. PURO.
 *
 * A regra de peso é a da `anti-ia`:
 *   - POR OCORRÊNCIA (uma basta, remonta): A1 (fórmulas binárias e pontes),
 *     A4 (clichê de venda), A6 (abertura e fecho prontos), A10 (sinais de
 *     2026), A12 (encenação e inflação), exclamação, promessa vaga;
 *   - POR DENSIDADE, por campo (A2, A3, A5): 1 deixa, 2 marca, 3 ou mais remonta.
 * O travessão já é a RB52 (troca e marca). O acento já é a conferência do texto.
 *
 * O que fica só com o Revisor (julgamento, não código): soar como a voz da
 * marca, trio de cadência e paralelismo de sentido, simetria entre blocos,
 * reação do leitor inventada, dramatização sem matéria, "20 profissionais
 * publicariam isso?", a urgência específica com cena, o fecho que deixa
 * pensando e se a prova está no lugar certo.
 */
export interface Vicio {
  codigo: string;
  re: RegExp;
}

/** Uma ocorrência basta (A1, A4, A6, A10, A12). */
export const VICIOS_POR_OCORRENCIA: Vicio[] = [
  { codigo: "A1.1 não é X, é Y", re: /\bn[aã]o [eé] (sobre |só |apenas )?[^.!?\n]{1,60}[.,;]\s*[eé] (sobre )?\b/i },
  { codigo: "A1.1 o problema não é", re: /\b(o problema|a quest[aã]o|a pergunta certa) n[aã]o [eé](?=\s|$)/i },
  { codigo: "A1.2 sem X. sem Y.", re: /\bsem [^.!?\n]{1,30}\.\s*sem\b/i },
  { codigo: "A1.5/A10.3 ponte de revelação", re: /\b(a verdade|o resultado|a parte boa|o segredo|sabe por qu[eê]|o melhor|a resposta)\s*\?/i },
  { codigo: "A1.6 dois pontos genérico", re: /o que ningu[eé]m (te )?(conta|fala|mostra)/i },
  { codigo: "A4 clichê de venda", re: /\b(chegou a hora|voc[eê] merece|mude sua vida|transforme sua vida|o m[eé]todo definitivo|passo a passo que ningu[eé]m|n[aã]o perca|imperd[ií]vel|[uú]ltimas vagas|corre que)(?![\p{L}])/iu },
  { codigo: "A6 abertura pronta", re: /\b(hoje eu quero falar|voc[eê] sabia que|deixa eu te mostrar|vou te contar|e se eu te dissesse|voc[eê] j[aá] se perguntou)\b|^\s*imagine\b/i },
  { codigo: "A6 fecho pronto", re: /\b(em resumo|resumindo|muda o jogo|isso muda tudo|muda tudo)\b/i },
  { codigo: "A10.1 picote dramático", re: /(^|[.!?]\s+)(\p{Lu}[\p{Ll}]{0,12}\.\s+){3,}/u },
  { codigo: "A12.1 discutir com ninguém", re: /\b(n[aã]o estou dizendo que|n[aã]o me entenda mal|isso n[aã]o quer dizer que|algu[eé]m pode pensar)\b/i },
  { codigo: "A12.2 aforismo", re: /\b(a verdadeira quest[aã]o|no fundo|o que realmente importa)\b/i },
  { codigo: "A12.3 verbo de fachada", re: /\b(conta com|se destaca como|atua como|serve como|se posiciona como)\b/i },
  { codigo: "A12.5 importância inflada", re: /\b(um marco|divisor de [aá]guas|legado|abre caminho para|o futuro [eé] promissor)\b/i },
  { codigo: "A12.7 resíduo de chatbot", re: /\b(espero que (isso|isto) ajude|[oó]tima pergunta|fico [aà] disposi[cç][aã]o)\b/i },
  { codigo: "A12.8 manda reler", re: /\b(leia (isso|de novo)|releia|isso diz tudo)\b/i },
  { codigo: "A8.2 exclamação", re: /!/ },
  // headlines-dr e ganchos-de-conversa: promessa vaga, sem o que nem quanto
  { codigo: "promessa vaga", re: /\b(mais resultados|resultados incr[ií]veis|muito mais|de outro n[ií]vel|sem complica[cç][aã]o|f[aá]cil e r[aá]pido|em poucos cliques)\b/i },
];

/** Contam por campo (A2, A3, A5): 1 deixa, 2 marca, 3+ remonta. */
export const VICIOS_POR_DENSIDADE: Vicio[] = [
  { codigo: "A2 enchimento", re: /\b(vale a pena mencionar|[eé] importante notar|por [uú]ltimo mas n[aã]o menos importante|vale ressaltar|nesse sentido|diante disso|face ao exposto|cumpre destacar|al[eé]m disso|por outro lado|dito isto|com isso em mente|agora que vimos)\b/gi },
  { codigo: "A3 adjetivo vazio", re: /\b(incr[ií]ve(l|is)|extraordin[aá]ri[oa]s?|revolucion[aá]ri[oa]s?|transformador(a|es)?|poderos[oa]s?|definitiv[oa]s?|definitivamente|certamente|absolutamente|simplesmente|resultados? reais?)\b/gi },
  { codigo: "A5 jargão", re: /\b(alavanc\w*|sinergia|agregar valor|ecossistema|otimiz\w*|presen[cç]a digital|perform(ar|ance)|entregar valor)\b/gi },
];

export interface ResultadoVicios {
  /** remonta (por ocorrência, ou densidade 3+ num campo) */
  remonta: string[];
  /** só marca (densidade 2 num campo) */
  marca: string[];
}

/** Os vícios de IA nos campos do post (cada campo: um parágrafo, título ou slide). PURO. */
export function viciosDeIA(campos: readonly string[]): ResultadoVicios {
  const r: ResultadoVicios = { remonta: [], marca: [] };
  const todos = campos.join("\n");
  for (const v of VICIOS_POR_OCORRENCIA) {
    const m = todos.match(v.re);
    if (m) r.remonta.push(`anti-ia ${v.codigo} ("${m[0].trim().slice(0, 40)}")`);
  }
  for (const campo of campos) {
    const achados: string[] = [];
    for (const v of VICIOS_POR_DENSIDADE) {
      for (const m of campo.matchAll(v.re)) achados.push(`${v.codigo} "${m[0]}"`);
    }
    if (achados.length >= 3) r.remonta.push(`anti-ia densidade ${achados.length} num trecho (${achados.join(", ")}); reescreva o trecho inteiro`);
    else if (achados.length === 2) r.marca.push(`anti-ia densidade 2 (${achados.join(", ")})`);
  }
  return { remonta: [...new Set(r.remonta)], marca: [...new Set(r.marca)] };
}

/**
 * headlines-dr (critério "Especificidade") e ganchos-de-conversa: o gancho da
 * capa traz o número da página, quando a página tem número. Sem número no
 * gancho e com número disponível no trecho da capa ⇒ remonta. PURO.
 */
export function ganchoSemEspecificidade(gancho: string, capaTrecho: string): boolean {
  return !/\d/.test(gancho) && /\d/.test(capaTrecho);
}

/** As regras verificáveis em uma linha cada, para o prompt (o modelo escreve já dentro delas). */
export const REGRAS_ANTI_IA_PROMPT = [
  "sem 'não é X, é Y' (nem 'o problema não é'), sem 'Sem X. Sem Y.', sem pergunta de efeito ('O resultado?', 'A verdade?');",
  "sem abertura pronta ('Você sabia que', 'Imagine', 'Vou te contar') e sem fecho pronto ('em resumo', 'muda o jogo', 'muda tudo');",
  "sem clichê de venda ('chegou a hora', 'não perca', 'transforme sua vida') e sem promessa vaga ('mais resultados', 'muito mais', 'fácil e rápido');",
  "sem adjetivo vazio (incrível, poderoso, revolucionário, definitivo, 'resultado real') e sem jargão (alavancar, otimizar, performance, presença digital);",
  "sem 'conta com', 'atua como', 'serve como' (use 'tem', 'é'); sem 'um marco', 'divisor de águas'; sem exclamação;",
  "o gancho diz o número da página (especificidade), com sujeito e verbo, sem dois pontos genérico ('o que ninguém te conta').",
].join("\n- ");
