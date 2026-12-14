/**
 * trava-pauta — P-0009/T-25 (grade v1.3, proposta §4): monta a trava da vaga a
 * partir dos posts do produtor já gravados. PURO; quem lê o banco é a task.
 *
 * O que conta como "já foi à rede": post do produtor que não falhou e não foi
 * devolvido nem expirou no portão do Revisor (esses não chegaram à rede e a
 * pauta pode voltar com captura nova, como o BP-04 de 10/12).
 * A rede do post: `target_platforms` (threads | instagram), ou o formato
 * (text → threads, carousel → instagram) quando a lista falta.
 */
import type { ParametrosMarca, TravaPauta } from "./parametros-marca.js";
import type { Pauta, TravaDaVaga, UsoNaRede } from "./pautas.js";

export interface LinhaDoHistorico {
  pautaId: string | null;
  ferramenta: string | null;
  scheduledFor: Date | null;
  createdAt: Date | null;
  targetPlatforms: string | null;
  format: string | null;
  status: string | null;
  revisao: string | null;
}

/** A rede de um post do produtor (instagram | threads | shorts), ou null. */
export function redeDoPost(l: Pick<LinhaDoHistorico, "targetPlatforms" | "format">): string | null {
  let alvos: unknown = null;
  try {
    alvos = l.targetPlatforms ? JSON.parse(l.targetPlatforms) : null;
  } catch {
    alvos = null;
  }
  if (Array.isArray(alvos)) {
    if (alvos.includes("threads")) return "threads";
    if (alvos.includes("instagram")) return "instagram";
    if (alvos.includes("youtube")) return "shorts";
  }
  if (l.format === "text") return "threads";
  if (l.format === "carousel") return "instagram";
  return null;
}

/** O post ocupou a rede? (não falhou, não foi devolvido nem expirou) */
export function postContaNaTrava(l: Pick<LinhaDoHistorico, "status" | "revisao">): boolean {
  if (l.status === "failed") return false;
  if (l.revisao === "devolvido" || l.revisao === "expirado") return false;
  return true;
}

/** A trava da vaga: o histórico da rede (ou da conta, no escopo conta) e a regra. */
export function historicoDaRede(
  linhas: readonly LinhaDoHistorico[],
  rede: string,
  regra: TravaPauta,
  instante: Date
): TravaDaVaga {
  const historico: UsoNaRede[] = [];
  for (const l of linhas) {
    if (!postContaNaTrava(l)) continue;
    if (regra.escopo === "rede" && redeDoPost(l) !== rede) continue;
    const quando = l.scheduledFor ?? l.createdAt;
    if (!quando) continue;
    historico.push({ pautaId: l.pautaId, ferramenta: l.ferramenta, quando });
  }
  return {
    historico,
    instante,
    mesmaPautaDias: regra.mesma_pauta_mesma_rede_dias,
    maxFerramenta: regra.mesma_ferramenta_max_por_rede_7d,
    intervaloMinH: regra.mesma_ferramenta_intervalo_min_h,
  };
}

/** A pauta que a agenda da semana pôs na vaga (data, rede, hora), ou null. PURO. */
export function pautaDaAgenda(params: ParametrosMarca, dataBrt: string, rede: string, hora: string): string | null {
  return params.agenda_pautas?.[dataBrt]?.[rede]?.[hora] ?? null;
}

/**
 * As pautas que a agenda guarda para as vagas DEPOIS desta, na mesma rede: a
 * escolha de sempre só usa uma delas se não houver outra (assim a vaga que
 * perdeu a pauta da agenda não "rouba" a pauta de um dia seguinte). PURO.
 */
export function pautasReservadas(params: ParametrosMarca, rede: string, dataBrt: string, hora: string): string[] {
  const agenda = params.agenda_pautas ?? {};
  const out: string[] = [];
  for (const [data, redes] of Object.entries(agenda)) {
    for (const [h, pauta] of Object.entries(redes[rede] ?? {})) {
      if (data > dataBrt || (data === dataBrt && h > hora)) out.push(pauta);
    }
  }
  return out;
}

/**
 * Por trás do robô na grade v1.3 (§3.0.5, regra 1): a vaga vai à linha só com
 * pauta LIVRE: uma do dia que não foi ao Threads nos últimos 7 dias. Devolve
 * as pautas sem as repetidas (para o montador) e a pauta que sairia, ou null
 * (a vaga vai ao Demo). Não usa a trava de ferramenta (a linha não tem
 * ferramenta). `escolher` é o escolherPautaPorTras (dias da pauta). PURO.
 */
export function porTrasLivre<D>(
  pautas: readonly Pauta[],
  linhas: readonly LinhaDoHistorico[],
  instante: Date,
  dia: D,
  escolher: (pautas: readonly Pauta[], dia: D) => Pauta | null,
  dias = 7
): { pautas: Pauta[]; pauta: Pauta | null } {
  const lim = instante.getTime() - dias * 24 * 60 * 60 * 1000;
  const repetidas = new Set(
    linhas
      .filter((l) => postContaNaTrava(l) && redeDoPost(l) === "threads")
      .filter((l) => {
        const q = l.scheduledFor ?? l.createdAt;
        return q && q.getTime() > lim && q.getTime() <= instante.getTime();
      })
      .map((l) => l.pautaId)
      .filter((x): x is string => Boolean(x))
  );
  const livres = pautas.filter((p) => !repetidas.has(p.id));
  return { pautas: livres, pauta: escolher(livres, dia) };
}
