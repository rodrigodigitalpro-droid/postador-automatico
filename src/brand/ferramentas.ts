/**
 * ferramentas — P-0009/T-04, volta 2 do Revisor: o que o robô sabe de cada
 * ferramenta para ler a página oficial certo. PURO.
 *
 *   - `planos`: os nomes dos planos como a página escreve (para achar o plano
 *     de cada recorte: a coluna da tabela ou o cartão de plano);
 *   - `gratis`: quais desses são o uso grátis;
 *   - `nomeNaLinha`: a página é de VÁRIOS produtos (ex.: a ajuda do app
 *     Gemini). Todo recorte tem de estar numa linha ou bloco que diz o nome
 *     da ferramenta, e a página tem de ter pelo menos 3 linhas com o nome
 *     para render os L3; senão, troca de pauta.
 */
export interface RegraDaFerramenta {
  planos: string[];
  gratis: string[];
  nomeNaLinha: string[] | null;
}

const SEM_REGRA: RegraDaFerramenta = { planos: [], gratis: [], nomeNaLinha: null };

export const REGRAS_DAS_FERRAMENTAS: Record<string, RegraDaFerramenta> = {
  opusclip: { planos: ["Free", "Starter", "Pro", "Business"], gratis: ["Free"], nomeNaLinha: null },
  elevenlabs: { planos: ["Free", "Starter", "Creator", "Pro", "Scale", "Business", "Enterprise"], gratis: ["Free"], nomeNaLinha: null },
  runway: { planos: ["Free", "Standard", "Pro", "Max", "Unlimited", "Enterprise"], gratis: ["Free"], nomeNaLinha: null },
  submagic: { planos: ["Starter", "Pro", "Business"], gratis: [], nomeNaLinha: null },
  "nano banana pro": {
    planos: [],
    gratis: ["Sem um plano com IA do Google", "Sem um plano de IA"],
    nomeNaLinha: ["Nano Banana Pro"],
  },
  "google flow": { planos: [], gratis: [], nomeNaLinha: null },
};

export function regraDaFerramenta(ferramenta: string | null | undefined): RegraDaFerramenta {
  return REGRAS_DAS_FERRAMENTAS[(ferramenta ?? "").trim().toLowerCase()] ?? SEM_REGRA;
}

const GRATIS_RE = /^(free|gr[aá]tis|gratuito|sem (um )?plano)/i;

/** O plano é o uso grátis? (pelo nome da regra ou pela forma do nome) PURO. */
export function planoEhGratis(plano: string | null | undefined, regra: RegraDaFerramenta): boolean {
  if (!plano) return false;
  const p = plano.trim().toLowerCase();
  return regra.gratis.some((g) => g.toLowerCase() === p) || GRATIS_RE.test(p);
}

/** Dois nomes de plano são o mesmo? ("Free" = "Free forever"; caixa e espaços não contam) PURO. */
export function mesmoPlano(a: string | null | undefined, b: string | null | undefined, regra: RegraDaFerramenta): boolean {
  if (!a || !b) return false;
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `)) return true;
  return planoEhGratis(a, regra) && planoEhGratis(b, regra);
}

/** Quantas linhas do texto da página citam a ferramenta (para render os L3). PURO. */
export function linhasComONome(textoDaPagina: string, nomes: readonly string[]): number {
  const linhas = textoDaPagina.split(/\n+/).map((l) => l.trim().toLowerCase()).filter(Boolean);
  return linhas.filter((l) => nomes.some((n) => l.includes(n.toLowerCase()))).length;
}

/**
 * A linha da ferramenta numa tabela da página e o valor da coluna do uso
 * grátis (✓, ✗ ou o texto). null se a tabela não tem a ferramenta. PURO.
 */
export function linhaDaFerramenta(
  tabelas: readonly string[][][],
  regra: RegraDaFerramenta
): { cabecalho: string[]; linha: string[]; gratis: string | null } | null {
  const nomes = regra.nomeNaLinha ?? [];
  if (!nomes.length) return null;
  for (const t of tabelas) {
    const cab = t[0] ?? [];
    for (const l of t.slice(1)) {
      if (!nomes.some((n) => (l[0] ?? "").toLowerCase().includes(n.toLowerCase()))) continue;
      const i = cab.findIndex((c, k) => k > 0 && planoEhGratis(c, regra));
      return { cabecalho: cab, linha: l, gratis: i > 0 ? (l[i] ?? null) : null };
    }
  }
  return null;
}
