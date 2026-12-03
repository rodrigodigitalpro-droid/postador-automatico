// src/intelligence/radar-prescore.ts
//
// Fase 14 (item 1a) — PRÉ-NOTA DO RADAR: o post é ATUAL e está ESTOURANDO?
//
// CONTEXTO: até aqui o candidato do X carregava só as views do post (score).
// Faltava o que separa "viral agora" de "grande, mas velho":
//   • a IDADE REAL do post — discovered_at é a hora em que o motor achou, não
//     a hora em que o autor postou;
//   • a VELOCIDADE — 40 mil views em 3 h valem mais que 60 mil em 2 dias;
//   • o TAMANHO DO AUTOR — 80 mil views é um estouro numa conta de curadoria
//     e um dia comum num laboratório com milhões de seguidores.
// As contas abaixo saem de números que a leitura do fxtwitter já traz
// (x-watchlist.ts) e viajam no candidato EM MEMÓRIA (`sinais`). A varredura
// usa a pré-nota para decidir quem entra quando há mais achado do que vaga.
//
// PURO: sem rede, sem banco e sem env. O relógio entra por parâmetro.
//
// IMPORT CIRCULAR CONHECIDO (inofensivo): x-watchlist → este módulo →
// external-candidates → x-watchlist (e, desde o item 1g, external-candidates
// → este módulo, para a releitura do post na montagem). Os três só usam uns
// aos outros DENTRO de funções; nada roda no topo do arquivo com símbolo do
// vizinho, então a ordem de carga não importa. Mantenha assim: não chame nada
// de x-watchlist nem de external-candidates no topo deste arquivo.
import { xStatusIdFromUrl } from "./external-candidates.js";

/**
 * Sinais medidos na leitura de um post do X. Viajam no candidato em memória
 * (RadarCandidate.sinais) — nada aqui é coluna de viral_candidates.
 */
export interface RadarSinais {
  /** Instante em que o autor postou (ms desde 1970, do created_timestamp). */
  postadoEmMs: number;
  /** Instante em que os números foram lidos (ms) — o relógio da varredura. */
  lidoEmMs: number;
  /** Idade do post na leitura, em horas (nunca negativa). */
  idadeH: number;
  /** Views no momento da leitura. */
  views: number;
  /** Curtidas no momento da leitura. */
  likes: number;
  /** Reposts (`reposts` na API /2 do fxtwitter, `retweets` na antiga); null se não veio. */
  reposts: number | null;
  /** Duração do vídeo em segundos; null em post de texto ou sem a informação. */
  duracaoS: number | null;
  /** Seguidores do autor do post; null se a fonte não informou. */
  seguidoresAutor: number | null;
  /** Views por hora de vida — ver viewsPorHora(). */
  viewsPorHora: number;
  /** Views que o post tende a alcançar — ver projecao(). */
  projecao: number;
  /** Quanto o post rende contra a mediana do próprio autor — ver razaoAutor(). */
  razaoAutor: number;
  /** Pré-nota que ordena a fila da varredura — ver preScore(). */
  preScore: number;
}

// ============================================================
// DATA DO POST PELO ID
// ============================================================

/** Época do id do X ("snowflake"), em ms: 04/11/2010 01:42:54.657 UTC. */
const X_SNOWFLAKE_EPOCH_MS = 1288834974657n;

/** Os 22 bits de baixo do id são máquina + sequência; o resto é o relógio. */
const X_SNOWFLAKE_TIME_SHIFT = 22n;

/**
 * Relógio mínimo (ms depois da época) para o id valer como snowflake: 1 dia.
 * Abaixo disso é id sequencial antigo (post de 2006-2010, cuja data NÃO está
 * no id) ou id inventado de teste ("/status/123456789") — em nenhum dos dois
 * casos a conta abaixo diria a verdade, então a resposta é "não sei" (null).
 */
const X_SNOWFLAKE_MIN_CLOCK_MS = 86_400_000n;

/** Maior id possível (inteiro de 63 bits). Acima disso não é id do X. */
const X_SNOWFLAKE_MAX_ID = (1n << 63n) - 1n;

/**
 * PURA — instante em que o post foi feito, lido do próprio id (snowflake):
 * `(id >> 22) + época`. Conferido com o fxtwitter em 01/12/2026: o id
 * 2127474840118702200 dá 2026-11-30T18:48:23Z, o mesmo created_timestamp.
 * null quando o id não é um snowflake (vazio, não numérico, sequencial antigo).
 */
export function xPostedAtFromId(id: string | null | undefined): Date | null {
  const digitos = (id ?? "").trim();
  if (!/^\d{1,19}$/.test(digitos)) return null;
  const n = BigInt(digitos);
  if (n > X_SNOWFLAKE_MAX_ID) return null;
  const relogio = n >> X_SNOWFLAKE_TIME_SHIFT;
  if (relogio < X_SNOWFLAKE_MIN_CLOCK_MS) return null;
  return new Date(Number(relogio + X_SNOWFLAKE_EPOCH_MS));
}

/**
 * Hosts que o PAINEL aceita como link de post do X — espelha X_HOSTS de
 * web/lib/x-video.ts: x.com, twitter.com e os espelhos de embed (fxtwitter,
 * vxtwitter, fixupx), com qualquer subdomínio. O painel grava a URL COLADA
 * como source_url, então é com estes hosts que a linha do banco chega aqui.
 */
const X_LINK_HOST_RE =
  /(^|\.)(?:x\.com|twitter\.com|fxtwitter\.com|vxtwitter\.com|fixupx\.com)$/i;

/**
 * PURA — id do status de um link de post do X, direto ou por espelho de embed.
 * O caminho do espelho é o mesmo do X (/autor/status/<id>): troca só o host e
 * reaproveita o extrator da ponte (xStatusIdFromUrl) — a régua do CAMINHO
 * continua uma só. A ponte em si não muda: ela segue aceitando só x.com e
 * twitter.com.
 *
 * Fase 14 (1g) — exportada para a releitura do post na montagem
 * (relerPostDoX, em external-candidates.ts): o link do candidato é o mesmo
 * que dá a idade real, então o id lido é o mesmo também.
 */
export function statusIdDoLinkDoX(raw: string): string | null {
  const direto = xStatusIdFromUrl(raw);
  if (direto) return direto;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (!X_LINK_HOST_RE.test(u.hostname)) return null;
  u.hostname = "x.com";
  return xStatusIdFromUrl(u.toString());
}

/**
 * PURA — instante do post a partir da URL de status. Serve a quem só tem a
 * source_url do candidato (linha do banco, link colado no painel) e precisa da
 * idade REAL do post, não da hora da descoberta. Aceita os links que o painel
 * aceita: x.com, twitter.com e os espelhos fxtwitter.com, vxtwitter.com e
 * fixupx.com (X_LINK_HOST_RE).
 *
 * CONTRATO: null = IDADE DESCONHECIDA (não é link de post do X, ou o id não
 * traz data). Quem ordena por idade tem de cair na data da descoberta
 * (discovered_at) — NUNCA tratar o null como idade 0. Idade 0 é frescor
 * MÁXIMO, e "sem data não é frescor máximo" (M-194, computeRelevanceScore em
 * radar-autopilot.ts). Cuidado com o atalho
 * `idadeEmHoras(Number(data?.getTime()), agora)`: com data nula ele dá 0.
 */
export function xPostedAtFromUrl(url: string | null | undefined): Date | null {
  if (!url) return null;
  return xPostedAtFromId(statusIdDoLinkDoX(url));
}

// ============================================================
// AS CONTAS DA PRÉ-NOTA
// ============================================================

/** Número finito e não negativo; qualquer outra coisa vira 0. */
function naoNegativo(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Mediana de uma lista NÃO vazia (a média dos dois do meio quando é par). */
function mediana(valores: readonly number[]): number {
  const ordenados = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 === 1
    ? ordenados[meio]
    : (ordenados[meio - 1] + ordenados[meio]) / 2;
}

/**
 * PURA — idade do post em horas. Nunca negativa: relógio adiantado da fonte
 * (post "do futuro") vira 0, não um número que inverte as contas abaixo.
 * Instante inválido (NaN) também vira 0 — é guarda para as contas não darem
 * NaN, NÃO a resposta para "não sei a data": quem não tem a data do post
 * (xPostedAtFromUrl devolveu null) decide ANTES de chamar esta função.
 */
export function idadeEmHoras(postadoEmMs: number, agoraMs: number): number {
  return naoNegativo((agoraMs - postadoEmMs) / 3_600_000);
}

/**
 * PURA — views por hora de vida. A idade tem piso de 1 h: um post de 10
 * minutos com 2 mil views não vira "12 mil por hora" (a primeira hora é
 * barulho — depende de quem estava online quando saiu).
 */
export function viewsPorHora(views: number, idadeH: number): number {
  return naoNegativo(views) / Math.max(1, naoNegativo(idadeH));
}

/** Constante de tempo (h) da curva de acúmulo de views usada na projeção. */
export const PROJECAO_TAU_H = 12;

/** Piso da fração já acumulada: sem ele, post de minutos projetaria ao infinito. */
export const PROJECAO_FRACAO_MIN = 0.15;

/**
 * PURA — views que o post tende a alcançar, pela idade:
 * `views / max(0,15; 1 − e^(−idadeH/12))`.
 *
 * Um post junta a maior parte das views nas primeiras horas e depois achata;
 * `1 − e^(−t/12)` é a fração do total que ele já teria juntado na idade t
 * (63% com 12 h, 86% com 24 h, 98% com 48 h). Dividir por ela põe um post de
 * 3 h e um de 2 dias na MESMA régua — é isso que deixa comparar o post novo
 * com a mediana dos posts já maduros do mesmo autor. O piso de 0,15 (≈ 2 h de
 * idade) limita a aposta em post recém-nascido a 6,7× o que ele já tem.
 */
export function projecao(views: number, idadeH: number): number {
  const fracao = 1 - Math.exp(-naoNegativo(idadeH) / PROJECAO_TAU_H);
  return naoNegativo(views) / Math.max(PROJECAO_FRACAO_MIN, fracao);
}

/** Limites da razão do autor: nenhum post vale menos de 1/4 nem mais de 8×. */
export const RAZAO_AUTOR_MIN = 0.25;
export const RAZAO_AUTOR_MAX = 8;

/** Com menos posts que isso a mediana do autor não é confiável (razão = 1). */
export const RAZAO_AUTOR_MIN_POSTS = 5;

/**
 * PURA — quanto este post rende contra o que o AUTOR costuma render:
 * `clamp(projeção do post / mediana das projeções dos outros, 0,25, 8)`.
 *
 * `projecoesDosOutros` são as projeções dos OUTROS posts originais do mesmo
 * autor na mesma página lida (o próprio post fica de fora — senão ele puxa a
 * régua com que é medido). Projeção inválida ou zerada não entra na amostra.
 * Com menos de 5 posts válidos, ou mediana zerada, a razão é 1: sem base para
 * comparar, o post não é premiado nem punido.
 */
export function razaoAutor(
  projecaoDoPost: number,
  projecoesDosOutros: readonly number[]
): number {
  const amostra = projecoesDosOutros.filter((p) => Number.isFinite(p) && p > 0);
  if (amostra.length < RAZAO_AUTOR_MIN_POSTS) return 1;
  const med = mediana(amostra);
  if (!(med > 0) || !Number.isFinite(projecaoDoPost)) return 1;
  return clamp(projecaoDoPost / med, RAZAO_AUTOR_MIN, RAZAO_AUTOR_MAX);
}

/**
 * PURA — pré-nota do candidato:
 * `log10(1 + views/max(1, idadeH)) × raiz(razaoAutor)`.
 *
 * O log achata a velocidade (10× mais views por hora soma 1 ponto, não
 * multiplica por 10 — senão um único post gigante esconderia todo o resto) e
 * a raiz modera o peso do autor (a razão vai de 0,25 a 8; a raiz, de 0,5 a
 * 2,8). Serve para ORDENAR candidatos da mesma varredura; não é nota de
 * qualidade — essa é do juiz.
 */
export function preScore(views: number, idadeH: number, razao: number = 1): number {
  const peso = Number.isFinite(razao) && razao > 0 ? razao : 1;
  return Math.log10(1 + viewsPorHora(views, idadeH)) * Math.sqrt(peso);
}

// ============================================================
// Fase 14 (1d) — A FILA DA VARREDURA PELA PRÉ-NOTA
// ============================================================

/** O que a fila da varredura compara: a pré-nota e, no empate, o score cru. */
export interface ComPreScore {
  score: number;
  sinais?: Pick<RadarSinais, "preScore"> | null;
}

/** Pré-nota do candidato; quem não tem sinais fica abaixo de qualquer pré-nota (que é ≥ 0). */
function preScoreDe(c: ComPreScore): number {
  const p = c.sinais?.preScore;
  return typeof p === "number" && Number.isFinite(p) ? p : -1;
}

/**
 * PURA — comparador da fila da varredura: POSITIVO quando `a` vale mais que
 * `b`, negativo quando vale menos, 0 no empate. Vale a pré-nota; no empate, o
 * score cru (as views, no X). Candidato sem sinais (fonte que não mede) perde
 * para qualquer um que os tenha.
 *
 * É o comparador que a varredura do dono passa ao agrupamento por assunto
 * (groupByTopic): entre dois posts sobre o mesmo evento fica o que está
 * estourando agora, não o que juntou mais views em dois dias.
 */
export function compararPorPreScore(a: ComPreScore, b: ComPreScore): number {
  const pa = preScoreDe(a);
  const pb = preScoreDe(b);
  if (pa !== pb) return pa - pb;
  return naoNegativo(a.score) - naoNegativo(b.score);
}

/**
 * PURA — a fila da varredura, da MAIOR pré-nota para a menor (ordenação
 * estável: no empate total fica a ordem em que vieram). Não altera a lista
 * recebida. É o que decide quem entra quando há mais achado do que vaga: o
 * teto de candidatos novos por varredura corta o FIM da fila, e antes desta
 * ordenação o fim da fila era simplesmente a última conta lida.
 */
export function ordenarPorPreScore<T extends ComPreScore>(
  candidatos: readonly T[]
): T[] {
  return [...candidatos].sort((a, b) => compararPorPreScore(b, a));
}

/** O que a leitura de um post entrega para virar `sinais`. */
export interface LeituraDoPost {
  views: number;
  likes: number;
  reposts?: number | null;
  /** Instante do post (ms) e instante da leitura (ms). */
  postadoEmMs: number;
  lidoEmMs: number;
  duracaoS?: number | null;
  seguidoresAutor?: number | null;
  /** Projeções dos OUTROS posts originais do autor na mesma página. */
  projecoesDosOutros?: readonly number[];
}

/** PURA — monta os sinais de um post a partir da leitura crua (fonte única das contas). */
export function calcularSinais(leitura: LeituraDoPost): RadarSinais {
  const views = naoNegativo(leitura.views);
  const idadeH = idadeEmHoras(leitura.postadoEmMs, leitura.lidoEmMs);
  const proj = projecao(views, idadeH);
  const razao = razaoAutor(proj, leitura.projecoesDosOutros ?? []);
  return {
    postadoEmMs: leitura.postadoEmMs,
    lidoEmMs: leitura.lidoEmMs,
    idadeH,
    views,
    likes: naoNegativo(leitura.likes),
    reposts: leitura.reposts ?? null,
    duracaoS: leitura.duracaoS ?? null,
    seguidoresAutor: leitura.seguidoresAutor ?? null,
    viewsPorHora: viewsPorHora(views, idadeH),
    projecao: proj,
    razaoAutor: razao,
    preScore: preScore(views, idadeH, razao),
  };
}
