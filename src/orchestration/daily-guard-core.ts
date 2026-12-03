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
//
// Fase 14 (1f) — REPOSIÇÃO NO MESMO DIA E GUARDA EM DOIS TEMPOS. Com seis
// varreduras por dia, o material que chega à tarde ficava parado até o
// planejamento do dia seguinte. Agora cada varredura (menos a das 08:30 UTC e a
// da guarda) pede o planejamento SÓ da conta do dono, que repõe o que falta no
// dia (slotsParaRepor), e a guarda roda duas vezes: de manhã conserta como
// antes, sem a espera paga; às 20:00 de Brasília faz a última reposição do
// dono, mede e avisa (faseDaGuardaOf, guardaDeveAvisar). As regras puras de
// cada parte estão no fim deste arquivo.

import {
  MAX_POSTS_PER_DAY,
  parseDefaultPlatforms,
} from "../scheduling/schedule-plan.js";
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
  /**
   * Fase 14 (1f) — o aviso fala dos posts do dia? Ausente = sim (como antes).
   * A guarda da manhã passa false quando o fechamento das 20h está ligado: é
   * ele que cobra os posts, depois da última reposição (guardaDeveAvisar).
   */
  cobraPosts?: boolean;
  /**
   * Fase 14 (1f) — o aviso fala do estoque de vídeo? Ausente = sim. O
   * fechamento passa false: o radar seco é da manhã, que ainda tem a varredura
   * de resgate e o dia inteiro pela frente.
   */
  cobraEstoque?: boolean;
}): { subject: string; html: string } {
  const { postsDoDia, alvo, estoqueVideo, tentouEnqueue, tentouVarredura } = input;
  const piso = input.pisoVideo ?? PISO_ESTOQUE_VIDEO;
  const redes = input.redesQuebradas ?? [];
  const faltamPosts = input.cobraPosts !== false && postsDoDia < alvo;
  const estoqueBaixo = input.cobraEstoque !== false && estoqueVideo < piso;
  const linhas: string[] = [];
  if (faltamPosts) {
    linhas.push(
      `<li><b>${postsDoDia} de ${alvo} posts</b> no dia.` +
        (tentouEnqueue ? " O motor tentou replanejar e não conseguiu preencher." : "") +
        `</li>`
    );
  }
  if (estoqueBaixo) {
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
    faltamPosts
      ? `Postador: o dia está com ${postsDoDia} de ${alvo} posts`
      : estoqueBaixo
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

// ============================================================
// Fase 14 (1f) — A GUARDA EM DOIS TEMPOS
//
// Medido em produção (01/12/2026): a guarda levava 481 s por execução. Quase
// tudo era a espera das montagens depois do replanejamento (esperaAteQue com
// setTimeout: 8 min com o processo vivo e cobrando) — ~1,6 centavo por dia,
// quase o custo de uma montagem inteira, só para re-medir e avisar "faltam
// posts" às 08:00, quando o dia ainda tem horas de varredura pela frente.
//
// Agora o cron tem duas horas (um schedule só — o plano tem 10 e o projeto usa
// 9): às 11:00 UTC (08:00 de Brasília) a MANHÃ conserta como antes — varredura
// de resgate e replanejamento — e não espera nada nem cobra os posts; às 23:00
// UTC (20:00) o FECHAMENTO faz a última reposição do dono, espera as montagens
// com checkpoint (wait.for: o run fica suspenso e não cobra), mede e avisa.
// DAILY_GUARD_CLOSING=off desliga o fechamento e devolve à manhã o aviso dos
// posts (com a espera de checkpoint no lugar do setTimeout).
// ============================================================

/** Fase 14 (1f) — as duas execuções do dia da guarda. */
export type FaseDaGuarda = "manha" | "fechamento";

/** Hora UTC da manhã (08:00 de Brasília): conserta como antes. */
export const GUARDA_HORA_MANHA_UTC = 11;

/** Hora UTC do fechamento (20:00 de Brasília): última reposição do dono, medida e aviso. */
export const GUARDA_HORA_FECHAMENTO_UTC = 23;

/** O cron da guarda — o mesmo `cron` da casca em trigger/daily-guard.ts (um teste confere). */
export const GUARDA_CRON = `0 ${GUARDA_HORA_MANHA_UTC},${GUARDA_HORA_FECHAMENTO_UTC} * * *`;

/**
 * PURA — qual fase é a execução agendada para `timestamp` (o horário do
 * AGENDAMENTO que o Trigger.dev entrega: atraso na fila não troca a fase).
 * Sem horário válido é a manhã — a fase que existia antes, nunca a nova.
 */
export function faseDaGuardaOf(timestamp: Date | null | undefined): FaseDaGuarda {
  return timestamp instanceof Date &&
    timestamp.getUTCHours() === GUARDA_HORA_FECHAMENTO_UTC
    ? "fechamento"
    : "manha";
}

/**
 * PURA — a guarda avisa o dono? É a parte da regra do M-207 ("consertar antes
 * de avisar") que muda com as duas fases:
 *   • manhã: radar seco e rede quebrada, como antes; os posts do dia só quando
 *     o fechamento está desligado (sem ele, a manhã é a única que mede);
 *   • fechamento: os posts do dia e rede quebrada. O radar seco fica com a
 *     manhã, que ainda pode varrer de novo — às 20:00 o aviso não muda nada.
 * Manhã com o fechamento desligado = exatamente o `!ok` de antes.
 */
export function guardaDeveAvisar(
  diag: DiagnosticoDia,
  o: { fase: FaseDaGuarda; fechamentoLigado: boolean }
): boolean {
  const cobraPosts = o.fase === "fechamento" || !o.fechamentoLigado;
  const cobraEstoque = o.fase === "manha";
  return (
    (cobraPosts && diag.faltamPosts > 0) ||
    (cobraEstoque && diag.radarSeco) ||
    diag.redesQuebradas.length > 0
  );
}

// ============================================================
// Fase 14 (1f) — REPOSIÇÃO DO DONO NO MESMO DIA
//
// O planejamento (enqueue-for-active-accounts-run com { somenteUserId }) roda
// de novo no meio do dia, só para a conta do dono. Três cuidados que o
// planejamento das 06:00 não precisava ter:
//   • quanto falta: postsPerDay − posts de hoje − candidatos em montagem
//     (slotsParaRepor). O candidato em montagem ('building') ainda não tem a
//     linha em publications e conta como post do dia;
//   • em que janela NÃO pôr: a janela de um candidato em montagem também não
//     aparece em publications. A telemetria do planejamento (enqueue_run_slots)
//     diz qual janela cada execução serviu — sem unicidade por janela: cada
//     execução grava as suas linhas, e quem lê usa o ÚLTIMO estado de cada
//     janela, casando horários a menos de 30 min (o jitter de ±8 min muda o
//     horário exato de uma execução para a outra). Ver
//     janelasReservadasPorMontagem;
//   • o teto por execução: RADAR_MAX_REELS_PER_RUN passa a valer por execução,
//     e o limite do dia é o que falta (o enqueue usa o menor dos dois).
// ============================================================

/**
 * Tolerância para dizer que dois horários são a MESMA janela da agenda: a
 * mesma folga mínima entre posts que o motor já usa (SLOT_GAP_MS do enqueue,
 * NEXT_SLOT_MIN_GAP_MINUTES do M-138).
 */
export const JANELA_TOLERANCIA_MS = 30 * 60_000;

/**
 * PURA — quantos posts a reposição ainda pode pôr no dia da conta.
 *
 * `postsPerDay` segue a mesma régua do planejamento (1 a MAX_POSTS_PER_DAY;
 * ausente ou torto = 1). `postsDeHoje` no padrão do M-138: pending, approved,
 * publishing e published agendados para hoje em Brasília. `emMontagem`: os
 * candidatos do radar do usuário em 'building' — viram post em ~1 min e ainda
 * não estão em publications.
 */
export function slotsParaRepor(i: {
  postsPerDay: number | null | undefined;
  postsDeHoje: number;
  emMontagem: number;
}): number {
  const pedidos = Math.floor(Number(i.postsPerDay));
  const alvo = Math.min(
    MAX_POSTS_PER_DAY,
    Math.max(1, Number.isFinite(pedidos) ? pedidos : 1)
  );
  const ocupados = Math.max(0, i.postsDeHoje) + Math.max(0, i.emMontagem);
  return Math.max(0, alvo - ocupados);
}

/** Uma linha da telemetria do planejamento (enqueue_run_slots). */
export interface RegistroDeSlot {
  scheduledFor: Date;
  laneUsed: string | null;
  emptyReason?: string | null;
  createdAt: Date;
}

/**
 * O motivo que a reposição grava na janela que ela pulou por estar reservada
 * por uma montagem. É estado de reserva também: a reposição seguinte, se a
 * montagem continuar em andamento, tem de continuar pulando essa janela — e o
 * último estado gravado dela passa a ser esta linha, não a da lane que a
 * serviu.
 */
export const MOTIVO_JANELA_EM_MONTAGEM =
  "Fase 14 (1f): janela reservada por candidato em montagem (a publicação ainda não existe)";

/**
 * Lanes em que a execução SERVIU a janela (disparou montagem ou geração). As
 * outras duas — 'slot-ocupado' e 'vazio' — não reservam nada, menos a linha
 * de reserva (MOTIVO_JANELA_EM_MONTAGEM).
 */
const LANES_QUE_SERVEM = new Set([
  "tweet-reel",
  "tweet-print",
  "carousel-radar",
  "geracao-normal",
]);

/** O último estado da janela diz que ela foi servida (ou segue reservada)? */
function reservaAJanela(r: RegistroDeSlot): boolean {
  return (
    LANES_QUE_SERVEM.has(r.laneUsed ?? "") ||
    (r.laneUsed === "slot-ocupado" && r.emptyReason === MOTIVO_JANELA_EM_MONTAGEM)
  );
}

/**
 * PURA — o último estado gravado da `janela`: a linha mais recente
 * (createdAt) cujo horário está a menos de `toleranciaMs` dela. null = nenhuma
 * execução falou dessa janela. No empate de createdAt vale a que veio depois.
 */
export function ultimoRegistroDaJanela<T extends RegistroDeSlot>(
  registros: readonly T[],
  janela: Date,
  toleranciaMs: number = JANELA_TOLERANCIA_MS
): T | null {
  let ultimo: T | null = null;
  for (const r of registros) {
    if (Math.abs(r.scheduledFor.getTime() - janela.getTime()) >= toleranciaMs) continue;
    if (!ultimo || r.createdAt.getTime() >= ultimo.createdAt.getTime()) ultimo = r;
  }
  return ultimo;
}

/**
 * PURA — as janelas livres (sem post em publications) que a reposição NÃO pode
 * usar porque um candidato do dia está em montagem para elas.
 *
 * Sem candidato em montagem, nada fica reservado: uma janela servida antes e
 * ainda sem post é montagem que FALHOU (o candidato voltou a 'new' ou virou
 * 'failed') e pode ser reposta.
 *
 * Com candidato em montagem:
 *   1. a janela cujo último estado na telemetria é uma lane que serve — ou a
 *      reserva gravada por uma reposição anterior (MOTIVO_JANELA_EM_MONTAGEM)
 *      — fica reservada; todas elas, mesmo que haja mais janelas assim do que
 *      candidatos em montagem (não dá para saber qual montagem falhou; na
 *      dúvida a janela espera a reposição seguinte, nunca recebe dois posts);
 *   2. montagem sem janela conhecida na telemetria (a do painel /radar, que
 *      agenda no fim da montagem a próxima janela livre — M-138 —, ou a do
 *      planejamento das 06:00, que grava a telemetria sem esperar) reserva as
 *      primeiras janelas livres, uma por montagem — é para elas que o M-138 a
 *      mandaria.
 * Devolve as janelas reservadas em ordem cronológica (as mesmas instâncias de
 * `janelasLivres`).
 */
export function janelasReservadasPorMontagem(i: {
  janelasLivres: readonly Date[];
  registros: readonly RegistroDeSlot[];
  emMontagem: number;
  toleranciaMs?: number;
}): Date[] {
  if (i.emMontagem <= 0) return [];
  const tolerancia = i.toleranciaMs ?? JANELA_TOLERANCIA_MS;
  const livres = [...i.janelasLivres].sort((a, b) => a.getTime() - b.getTime());
  const reservadas = new Set<Date>();
  for (const janela of livres) {
    const ultimo = ultimoRegistroDaJanela(i.registros, janela, tolerancia);
    if (ultimo && reservaAJanela(ultimo)) reservadas.add(janela);
  }
  let semJanelaConhecida = i.emMontagem - reservadas.size;
  for (const janela of livres) {
    if (semJanelaConhecida <= 0) break;
    if (reservadas.has(janela)) continue;
    reservadas.add(janela);
    semJanelaConhecida--;
  }
  return livres.filter((janela) => reservadas.has(janela));
}
