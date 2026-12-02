// src/orchestration/daily-guard-core.ts
//
// M-207 — as regras PURAS da guarda diária (a task em trigger/daily-guard.ts
// só faz I/O e orquestra). Separado por dois motivos: testar sem subir banco
// nem SDK do Trigger, e deixar a REGRA legível num arquivo curto.
//
// Contexto em trigger/daily-guard.ts.
//
// M-213 — O QUE A AUDITORIA DE 14/09/2026 MOSTROU SOBRE A GUARDA:
//   • Rodou 22/22 dias e devolveu ok:false em 16/16 — tendo, no banco,
//     consertado 15. Ela re-media ~90 s antes de os assemble-* filhos gravarem
//     a linha em publications (o enqueue dispara e RETORNA).
//   • Media o estoque às 08:00, a única hora do dia em que ele está no
//     mínimo (o enqueue das 06:00 acabou de consumir). "Seco" às 08:00 não
//     diz nada sobre amanhã — o que diz é se o radar das 04:00 TROUXE algo.
//   • A varredura de resgate usava a MESMA semente do cron (mesma janela de
//     6h) e repetia as 16 queries já esgotadas pelo dedup.
// As três correções: `descobertosHoje` entra na regra, `esperaAteQue` segura
// a re-medição até as montagens fecharem, e a task passa seedOffset=1.
//
// M-211 — FALHA POR REDE. O TikTok ficou 11 dias com 0/32 (100% falha, um
// único motivo: Zernio "at capacity") e NINGUÉM soube: a publicação-mãe vira
// 'published' se qualquer outra rede publicou, o e-mail de sucesso lista só
// as que saíram, e a guarda contava posts do dia em `publications` — sem
// nenhum eixo "rede". Agora a guarda lê publication_targets por rede, uma
// rede com N falhas e 0 sucessos no dia entra no aviso com o motivo literal,
// e 3 dias seguidos nesse estado PAUSAM a rede nas redes-padrão da conta
// (consertar antes de avisar: parar de acumular falha muda é o conserto
// possível quando a causa é externa). O dono reativa no painel.
//
// Fase 14 (1d) — `descobertosHoje` CONTA SÓ CANDIDATO UTILIZÁVEL. A varredura
// passou a gravar também o que o juiz REPROVOU (como 'dismissed', para o post
// não voltar ao juiz a cada rodada). Contando toda linha do dia, um radar que
// leu 12 posts e reprovou os 12 pareceria "trouxe 12" — e a varredura de
// resgate nunca dispararia justamente no dia sem material. A regra está em
// candidatoUtilizavel, abaixo.

import { parseDefaultPlatforms } from "../scheduling/schedule-plan.js";
import { EXPIRED_FAIL_REASON } from "../intelligence/viral-radar.js";

/**
 * Fase 14 (1d) — PURA: o candidato descoberto conta como material que o radar
 * TROUXE? Conta o que não foi dispensado — na fila ('new'), em montagem, usado
 * ou com montagem que falhou — e o que só saiu pelo teto de 'new' vivos
 * ('expirado': o juiz aprovou, faltou vez). Não conta o dispensado: o que o
 * juiz reprovou na descoberta, o que a conferência da montagem barrou e o que
 * o dono descartou no painel.
 *
 * É a MESMA regra das contas quentes do rodízio do X (loadHotXAuthors, em
 * x-watchlist.ts): o que não é material para uma não é para a outra.
 */
export function candidatoUtilizavel(c: {
  status: string;
  failReason?: string | null;
}): boolean {
  return c.status !== "dismissed" || c.failReason === EXPIRED_FAIL_REASON;
}

/** Quantos posts o dia deveria ter (env acompanha o postsPerDay do produto). */
export const ALVO_POSTS_DIA = Number(process.env.DAILY_GUARD_TARGET ?? "3");

/**
 * Piso de candidatos COM VÍDEO abaixo do qual o radar conta como seco.
 *
 * Por que 2 e não 0: em 11/08/2026 o estoque chegou a zero e o dia seguinte
 * saiu sem reel e, por consequência, sem Story. Esperar zerar é esperar a
 * falha acontecer — com 2 de folga ainda dá tempo de varrer antes do enqueue
 * da manhã.
 */
export const PISO_ESTOQUE_VIDEO = 2;

/**
 * M-211 — falhas no dia a partir das quais uma rede com ZERO sucessos conta
 * como quebrada. 2 e não 1: uma falha isolada é a rede oscilando (rate limit,
 * corrida de container); duas sem nenhum sucesso é padrão.
 */
export const MIN_FALHAS_REDE_QUEBRADA = 2;

/**
 * M-211 — dias consecutivos de rede quebrada até o motor pausá-la sozinho.
 * 3: dá tempo de o problema externo (capacidade do provedor, bloqueio) se
 * resolver, e limita a 3 o número de dias de falha muda acumulada.
 */
export const DIAS_PARA_AUTOPAUSA = 3;

/** M-211 — resumo de uma rede no dia (de publication_targets). */
export interface FalhaRede {
  platform: string;
  failed: number;
  published: number;
  /** Um failure_reason da rede no dia (o mais recente/qualquer) — o motivo literal vai no aviso. */
  motivo: string | null;
}

export interface DiagnosticoDia {
  ok: boolean;
  faltamPosts: number;
  radarSeco: boolean;
  /** M-211 — redes com falhas e zero sucessos no dia. */
  redesQuebradas: FalhaRede[];
}

/** M-211 — PURA: quais redes falharam no dia sem nenhum sucesso. */
export function redesQuebradas(
  falhas: ReadonlyArray<FalhaRede>,
  minFalhas: number = MIN_FALHAS_REDE_QUEBRADA
): FalhaRede[] {
  return falhas.filter((f) => f.published === 0 && f.failed >= minFalhas);
}

/** M-211 — PURA: dias consecutivos quebrada → o motor pausa a rede? */
export function deveAutoPausar(diasConsecutivos: number): boolean {
  return diasConsecutivos >= DIAS_PARA_AUTOPAUSA;
}

/**
 * M-211 — PURA: o JSON de redes-padrão SEM a rede pausada, no MESMO formato
 * que o painel grava (JSON.stringify de array). Nunca deixa a lista vazia:
 * o Instagram é a rede-fonte e fica.
 */
export function semPlataforma(
  defaultPlatformsJson: string | null | undefined,
  platform: string
): string {
  const lista = parseDefaultPlatforms(defaultPlatformsJson).filter((p) => p !== platform);
  return JSON.stringify(lista.length > 0 ? lista : ["instagram"]);
}

/**
 * PURA — o dia está saudável? É a regra de negócio da guarda.
 *
 * M-213 — `radarSeco` exige DUAS coisas: estoque abaixo do piso E o radar de
 * hoje ter trazido menos que o piso. Só o leftover às 08:00 é sinal ruim: o
 * enqueue das 06:00 acabou de consumir o que o radar das 04:00 trouxe — 0 em
 * estoque com 5 descobertos hoje é um dia PRODUTIVO, não um radar seco.
 * Chamador antigo (sem `descobertosHoje`) mantém a regra do M-207.
 *
 * M-211 — uma rede quebrada também derruba o `ok`: o dia "publicou 3" mas
 * uma das redes não recebeu nenhum — o dono precisa saber.
 */
export function avaliaDia(input: {
  postsDoDia: number;
  estoqueVideo: number;
  /**
   * Candidatos UTILIZÁVEIS que o radar descobriu HOJE (dia BRT) — ver
   * candidatoUtilizavel. Ausente = 0.
   */
  descobertosHoje?: number;
  /** M-211 — resumo por rede do dia (publication_targets). Ausente = sem eixo de rede. */
  falhasPorRede?: ReadonlyArray<FalhaRede>;
  alvo?: number;
  pisoVideo?: number;
}): DiagnosticoDia {
  const alvo = input.alvo ?? ALVO_POSTS_DIA;
  const piso = input.pisoVideo ?? PISO_ESTOQUE_VIDEO;
  const faltamPosts = Math.max(0, alvo - input.postsDoDia);
  const descobertos = input.descobertosHoje ?? 0;
  const radarSeco = input.estoqueVideo < piso && descobertos < piso;
  const quebradas = redesQuebradas(input.falhasPorRede ?? []);
  return {
    ok: faltamPosts === 0 && !radarSeco && quebradas.length === 0,
    faltamPosts,
    radarSeco,
    redesQuebradas: quebradas,
  };
}

/**
 * M-213 — PURA (relógio e sono injetáveis): espera até `cond` ficar
 * verdadeira ou o tempo acabar. Devolve true se a condição fechou.
 *
 * Existe porque o enqueue dispara os assemble-* e retorna em ~400 ms; a
 * linha em publications nasce 60-90 s depois. Re-medir na hora (o que a
 * guarda fazia) reportava "não consertou" em 16/16 dias tendo consertado 15.
 */
export async function esperaAteQue(
  cond: () => Promise<boolean>,
  opts: {
    timeoutMs: number;
    intervaloMs: number;
    sleep?: (ms: number) => Promise<void>;
    agora?: () => number;
  }
): Promise<boolean> {
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const agora = opts.agora ?? Date.now;
  const inicio = agora();
  for (;;) {
    if (await cond()) return true;
    if (agora() - inicio >= opts.timeoutMs) return false;
    await sleep(opts.intervaloMs);
  }
}

/**
 * PURA — o corpo do aviso. O TEXTO É O PRODUTO aqui: é a única coisa que o
 * dono vê quando algo dá errado, então ele diz o que foi tentado (não só o
 * número) e afirma que silêncio significa normalidade — senão o dono segue
 * conferindo por precaução, que é o hábito que o M-207 veio encerrar.
 */
export function montaAviso(input: {
  postsDoDia: number;
  alvo: number;
  estoqueVideo: number;
  tentouEnqueue: boolean;
  tentouVarredura: boolean;
  pisoVideo?: number;
  /** M-211 — redes quebradas no dia; `pausada` = o motor já a tirou das redes-padrão. */
  redesQuebradas?: ReadonlyArray<FalhaRede & { pausada?: boolean }>;
}): { subject: string; html: string } {
  const { postsDoDia, alvo, estoqueVideo, tentouEnqueue, tentouVarredura } = input;
  const piso = input.pisoVideo ?? PISO_ESTOQUE_VIDEO;
  const redes = input.redesQuebradas ?? [];
  const linhas: string[] = [];
  if (postsDoDia < alvo) {
    linhas.push(
      `<li><b>${postsDoDia} de ${alvo} posts</b> no dia.` +
        (tentouEnqueue ? " O motor tentou replanejar e não conseguiu preencher." : "") +
        `</li>`
    );
  }
  if (estoqueVideo < piso) {
    linhas.push(
      `<li><b>${estoqueVideo} candidato(s) de vídeo</b> em estoque.` +
        (tentouVarredura ? " Uma varredura extra foi disparada e não trouxe material." : "") +
        ` Sem vídeo não há reel — e sem reel não há Story.</li>`
    );
  }
  for (const r of redes) {
    const motivo = r.motivo ? ` Motivo: <i>${escapeHtml(r.motivo.slice(0, 160))}</i>.` : "";
    linhas.push(
      `<li><b>${r.platform}</b>: ${r.failed} envio(s) falharam hoje e nenhum saiu.${motivo}` +
        (r.pausada
          ? ` O motor <b>pausou esta rede</b> após ${DIAS_PARA_AUTOPAUSA} dias seguidos assim — reative em Configurações → Agenda do piloto → Redes quando o problema passar.`
          : "") +
        `</li>`
    );
  }
  const subject =
    postsDoDia < alvo
      ? `Postador: o dia está com ${postsDoDia} de ${alvo} posts`
      : estoqueVideo < piso
        ? `Postador: estoque de vídeo baixo (${estoqueVideo})`
        : redes.length > 0
          ? `Postador: ${redes.map((r) => r.platform).join(", ")} não publicou hoje (${redes[0].failed} falha(s))`
          : `Postador: o dia precisa de atenção`;
  const html = `
    <p>A guarda diária tentou corrigir sozinha e não deu conta. O que está pendente:</p>
    <ul>${linhas.join("")}</ul>
    <p style="color:#666;font-size:13px">
      Você só recebe este e-mail quando o motor NÃO conseguiu resolver.
      Silêncio significa que o dia está em ordem.
    </p>`;
  return { subject, html };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * PURA — janela do dia corrente em BRT, expressa em UTC.
 *
 * ⚠️ As colunas de `publications` são `timestamp` SEM fuso guardando UTC, e o
 * dia do dono é BRT (UTC-3). Errar isto desloca a contagem em 3h e a guarda
 * mediria o dia errado — o mesmo tipo de engano que já produziu dois falsos
 * alarmes nesta sessão, em direções opostas.
 */
export function janelaDoDiaBrt(agora: Date): { de: Date; ate: Date } {
  const brt = new Date(agora.getTime() - 3 * 3_600_000);
  const de = new Date(
    Date.UTC(brt.getUTCFullYear(), brt.getUTCMonth(), brt.getUTCDate(), 3, 0, 0)
  );
  return { de, ate: new Date(de.getTime() + 24 * 3_600_000) };
}
