/**
 * guarda-da-grade — P-0009 (09/12/2026): o que a guarda diária cobra do dia
 * quando a conta do dono está no regime playbook com a ponte do tweet-reel
 * desligada.
 *
 * Antes, a guarda cobrava sempre 3 posts (DAILY_GUARD_TARGET) e um estoque de
 * vídeo do radar. Com a ponte desligada nenhum tweet-reel sai, então os 3
 * posts nunca chegavam e a guarda avisava todo dia (e varria o radar à toa).
 * Aqui o esperado passa a ser o da grade: as vagas do dia que o produtor
 * PUBLICA (modo efetivo `publica`); as de ensaio não viram post. O estoque de
 * vídeo deixa de ser cobrado (piso 0).
 *
 * Fora desse caso (cliente, regime x_trends, ponte ligada), a regra é a de
 * sempre. PURO.
 */
import type { ParametrosMarca } from "./parametros-marca.js";
import { vagasDoDia } from "./vagas.js";
import { ponteDesligada } from "./ponte.js";

export interface RegraDaGuarda {
  /** Quantos posts o dia deve ter. */
  alvo: number;
  /** Piso do estoque de vídeo do radar; undefined = o piso de sempre. */
  pisoVideo?: number;
  /** true = a ponte está desligada: a guarda não repõe tweet-reel nem varre o radar. */
  ponteDesligada: boolean;
}

/** As vagas do dia que viram post publicado (modo efetivo `publica`). */
export function postsEsperadosDaGrade(params: ParametrosMarca, dataBrt: string): number {
  return vagasDoDia(params, dataBrt).filter((v) => v.modo === "publica").length;
}

/**
 * `contas` = o `playbookRegimeFor` de cada conta Instagram ativa do dono (null
 * = fora do regime). Vale a grade só se HÁ conta no regime e TODAS estão com a
 * ponte desligada; uma conta com a ponte ligada ainda depende do tweet-reel e
 * a regra de sempre continua valendo.
 */
export function regraDaGuarda(
  contas: ReadonlyArray<ParametrosMarca | null>,
  dataBrt: string,
  alvoPadrao: number
): RegraDaGuarda {
  const noRegime = contas.filter((c): c is ParametrosMarca => c !== null);
  if (noRegime.length === 0 || !noRegime.every((p) => ponteDesligada(p))) {
    return { alvo: alvoPadrao, ponteDesligada: false };
  }
  const alvo = noRegime.reduce((n, p) => n + postsEsperadosDaGrade(p, dataBrt), 0);
  return { alvo, pisoVideo: 0, ponteDesligada: true };
}
