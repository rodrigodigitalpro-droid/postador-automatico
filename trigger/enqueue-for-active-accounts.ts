// trigger/enqueue-for-active-accounts.ts
import { schedules, task, logger } from "@trigger.dev/sdk";
import { and, eq, gte, lt, ne, desc, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  enqueueRuns,
  enqueueRunSlots,
  produtorVagas,
  publications,
  socialAccounts,
  subscriptions,
  viralCandidates,
} from "../src/db/schema.js";
// P-0009/T-04 (Playbook §8.18.8, OR5) — o gatilho e a reserva do carrossel Demo.
import { ganchoProdutorCarrossel, slotDoProdutor } from "../src/brand/gancho-carrossel.js";
import { isOwnerAccount } from "../src/orchestration/x-trends-only.js";
import { playbookRegimeFor } from "../src/orchestration/owner-regime.js";
import { ponteDesligada, MOTIVO_PONTE_DESLIGADA } from "../src/brand/ponte.js";
import { produtorPlaybook } from "./produtor-playbook.js";
import { randomUUID } from "node:crypto";
import { hasActiveAccess } from "../src/billing/access.js";
import { envEnum, envFlag, envInt } from "../src/config/env.js";
import { allowedFormatsForPlan } from "../src/billing/plan-formats.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import {
  isScheduledDay,
  planPublishTimes,
  // (M-174 usa junto: loadLearnedWindows + windowsForNiche p/ fallback)
  parseDefaultPlatforms,
  // Fase 14 (1f) — o dia de Brasília dos "posts de hoje" da reposição (M-138).
  startOfBrtDayUtc,
} from "../src/scheduling/schedule-plan.js";
// M-174 — janelas adaptativas por conta (fallback: picos do nicho).
import {
  ADAPTIVE_WINDOWS_MODES,
  loadLearnedWindows,
} from "../src/scheduling/adaptive-windows.js";
import { windowsForNiche } from "../src/scheduling/optimal-time.js";
import { pickNextFormat, producibleFromAllowed } from "../src/generation/format-rotation.js";
import {
  resolveNicheProfile,
  DEFAULT_PROFILE,
} from "../src/niches/niche-profile.js";
import { parseAutoPublishMode } from "../src/orchestration/auto-publish-mode.js";
// M-214 — decisão PURA do formato pelo material; a lane tweet-print nasce desligada.
import {
  decideMaterialFormat,
  tweetPrintLaneEnabled,
  // M-220 — mesma decisão do 'none' do produce-media, checada ANTES da geração.
  pregenBlockedReason,
} from "../src/orchestration/slot-material.js";
// M-119c — o radar abastece o autopilot: no slot de reel, candidato viral
// baixável vira tweet-reel automático (helpers com o claim/frase isolados em
// src/intelligence pra este cron não ganhar queries difíceis de testar).
import {
  fetchAutoRadarCandidate,
  loadRadarSupply,
  fetchAutoRadarPrintCandidate,
  // M-179 — gate de suprimento do slot de CARROSSEL: candidato x-text que
  // re-resolve pra 2+ fotos reais (senão o slot cai na geração normal).
  fetchAutoRadarCarouselCandidate,
  resolveRadarPhrase,
  claimRadarCandidate,
  releaseRadarCandidate,
  radarStatusForMode,
  // M-185 — carrega legendas recentes da conta pra detectar colisão de assunto
  // antes de escolher o candidato do radar (trava determinística, sem IA).
  loadRecentCaptionsForAccount,
  // Fase 14 (1e→1f) — o que as regras do 1e tiraram da fila do dono vai para
  // o motivo do slot vazio (mesma linha do log do suprimento).
  linhaForaDaFila,
  type ForaDaFilaDoDono,
  type RegrasDaFilaDoDono,
} from "../src/intelligence/radar-autopilot.js";
import {
  xTrendsOnlyFor,
  xTrendsSkipLine,
} from "../src/orchestration/x-trends-only.js";
// Fase 14 (1f) — as regras PURAS da reposição do mesmo dia (quanto falta,
// que janela está reservada por candidato em montagem).
import {
  slotsParaRepor,
  janelasReservadasPorMontagem,
  MOTIVO_JANELA_EM_MONTAGEM,
  type RegistroDeSlot,
} from "../src/orchestration/daily-guard-core.js";
import { enqueueContentTask } from "./enqueue-content.js";
import { assembleTweetReel } from "./assemble-tweet-reel.js";
import { assembleTweetPrint } from "./assemble-tweet-print.js";
// M-192 — TELEMETRIA DO ENQUEUE: grava no banco o que aconteceu em cada run
// (slots planejados, lane usada, motivo legível quando o slot ficou vazio).
// A gravação é best-effort — falha nunca interrompe o enqueue.
import {
  recordEnqueueRun,
  type SlotRecord,
} from "../src/orchestration/enqueue-telemetry.js";

/**
 * AUD-F7 — o nicho casa com uma chave do registro do motor (perfil dedicado)
 * ou cai no perfil default? Usado só pra ENRIQUECER o WARN de agenda vazia (não
 * bloqueia nada — o nicho é livre por design; ver src/niches/niche-profile.ts).
 * resolveNicheProfile retorna a MESMA referência DEFAULT_PROFILE quando nenhuma
 * chave casa, então a comparação por identidade basta (sem tocar no registro).
 */
function isNicheKnown(niche: string): boolean {
  return resolveNicheProfile(niche) !== DEFAULT_PROFILE;
}

/** Quantos formatos recentes buscar por conta para diversificar a geração. */
const RECENT_FORMATS_LIMIT = 6;

/**
 * M-69 — kill-switch do rodízio de formato. Default LIGADO: o autopilot DECIDE
 * o formato por post (rodízio que garante reels ~1/3), em vez de deixar a IA
 * escolher (que puxava tudo pra carrossel). Desligar (FORMAT_ROTATION=off) volta
 * ao comportamento antigo: hint mole de recentFormats, formato escolhido pela IA.
 */
const FORMAT_ROTATION_ON = !["off", "0", "false"].includes(
  (process.env.FORMAT_ROTATION ?? "").toLowerCase()
);

/**
 * enqueue-for-active-accounts — Orquestração MULTIUSUÁRIO (autopilot).
 *
 * Agendada (diariamente às 09:00 UTC). Também disparável manualmente
 * (enqueueForActiveAccountsTask.trigger()).
 *
 * Lê todas as contas sociais com isActive=true, mapeia cada uma para um
 * ClientConfig (via accountToClientConfig — função pura), valida com
 * ClientConfigSchema e dispara enqueue-content por conta. Erros são isolados
 * POR CONTA: uma conta inválida ou que falhe ao disparar não aborta o lote.
 *
 * scheduledFor: PREENCHIDO por horário (v4.3). planPublishTimes (src/scheduling)
 * calcula os horários do dia da conta — fixos do usuário OU picos do nicho ×
 * postsPerDay — e dispara 1 enqueue-content por horário com scheduledFor (ISO).
 * O publish-approved (a cada 10 min) só publica quando scheduledFor <= agora, o
 * que alimenta a seção "Próximos" do dashboard e o calendário. Posts SEM
 * scheduledFor (ex.: "Gerar agora" manual, texto puro do Threads) saem no
 * próximo ciclo.
 *
 * Segurança: o accessToken NUNCA é lido nem logado aqui; o bloco instagram do
 * ClientConfig é sintético (ver account-to-config.ts).
 *
 * M-119c — RADAR NO PILOTO: quando o rodízio escolhe REEL e existe candidato
 * viral 'new' baixável (radar M-111), o slot vira tweet-reel automático via
 * assemble-tweet-reel (crédito da fonte na legenda; status respeita o
 * autoPublishMode). Ver tryRadarAutopilotSlot no fim deste arquivo.
 *
 * Returns: { accountsProcessed, enqueued, skipped }
 */
// ============================================================
// M-207 — O PLANEJAMENTO DO DIA VIROU TASK CHAMÁVEL.
//
// MANDATO DO FUNDADOR (13/08/2026): "o postador tá deixando a desejar, não
// postou nada, era pra ser automático e eu não precisar ficar em cima o tempo
// todo pra funcionar" — e em seguida a pergunta que define o conserto: "por
// que essas falhas consecutivas? não tem como evitar essas falhas?".
//
// O DIAGNÓSTICO HONESTO: o enqueue rodava UMA VEZ, às 06:00 BRT. Se qualquer
// coisa falhasse ali — radar seco, montagem que não fecha, fonte fora do ar —
// o dia terminava com buraco e NADA tentava de novo. A única recuperação era
// o dono perceber e vir pedir. Foi assim em 11/08 (2 de 3, nenhum reel) e em
// 12/08 (1 de 3).
//
// Como `schedules.task` NÃO é disparável por API nem por outra task (a mesma
// armadilha que matou o botão "Vasculhar agora" e o "Publicar agora"), o
// trabalho vira task NORMAL e o cron fica como casca. Assim a guarda diária
// (daily-guard) consegue reexecutar o planejamento e preencher o que faltou.
//
// SEGURO POR CONSTRUÇÃO: o enqueue já pula slot ocupado (M-138, `slotTaken`),
// então rodar de novo no mesmo dia preenche só os buracos — não duplica.
// ============================================================

/**
 * Fase 14 (1f) — payload opcional do planejamento. Sem payload (o cron das
 * 09:00 UTC e a guarda da manhã) é o planejamento de sempre, para todas as
 * contas, sem mudança nenhuma.
 */
export interface EnqueueForActiveAccountsPayload {
  /**
   * REPOSIÇÃO DO MESMO DIA, só das contas deste usuário. Vale para o dono do
   * radar no regime X_TRENDS_ONLY (xTrendsOnlyFor) — é quem as varreduras do
   * dia e o fechamento da guarda mandam. Qualquer outro usuário, ou o dono
   * fora do regime: a task não lê conta nenhuma e retorna (não há
   * comportamento novo para conta de cliente).
   *
   * Na reposição o planejamento põe no dia só o que falta (slotsParaRepor:
   * postsPerDay − posts de hoje − candidatos em montagem), nas janelas de pico
   * que ainda não passaram e que nenhum post nem montagem ocupa, e espera a
   * própria telemetria ser gravada — é por ela que a reposição seguinte sabe
   * em que janela está cada montagem.
   */
  somenteUserId?: string;
}

/** O motivo do slot vazio do dono sob X_TRENDS_ONLY (M-239). */
const MOTIVO_SEM_TWEET_REEL_DO_X = "X_TRENDS_ONLY: sem tweet-reel do X de IA (M-239)";

/**
 * Revisão do 1e → Fase 14 (1f) — PURA: o motivo do slot vazio do dono com o
 * que as regras do 1e tiraram da fila automática (idade real acima do teto,
 * falhas de legenda, duração). O /radar segue listando esses cards como 'new';
 * sem os números o slot vazio "com material no painel" não tem explicação.
 */
export function motivoDoSlotVazioDoDono(
  fora: ForaDaFilaDoDono,
  regras: RegrasDaFilaDoDono
): string {
  const contagem = linhaForaDaFila(fora, regras, "suprimento").replace(
    /^\[radar-autopilot\] /,
    ""
  );
  return `${MOTIVO_SEM_TWEET_REEL_DO_X} — ${contagem}`;
}

export const enqueueForActiveAccountsRunTask = task({
  id: "enqueue-for-active-accounts-run",
  maxDuration: 900,
  // Fase 14 (1f) — UM PLANEJAMENTO POR VEZ. Além do cron das 09:00 UTC e da
  // guarda, as varreduras do dia e o fechamento da guarda pedem a reposição do
  // dono — e duas reposições quase juntas (a da varredura das 22:30 e a do
  // fechamento das 23:00, ou duas varreduras em fila) leriam o mesmo dia antes
  // de qualquer montagem e poriam dois posts na mesma janela. Em fila, a
  // segunda começa depois que a primeira reivindicou os candidatos e gravou a
  // telemetria. (Mesmo recurso da varredura e do enqueue-content.)
  queue: { concurrencyLimit: 1 },
  run: async (payload?: EnqueueForActiveAccountsPayload) => {
    // Fase 14 (1f) — pedido de REPOSIÇÃO (só o dono, no regime X_TRENDS_ONLY).
    // Qualquer outra conta: nada é lido e nada muda — retorna aqui.
    let reposicao: { userId: string } | null = null;
    if (payload?.somenteUserId !== undefined) {
      const pedido =
        typeof payload.somenteUserId === "string" ? payload.somenteUserId.trim() : "";
      if (!xTrendsOnlyFor(pedido)) {
        logger.info(
          "enqueue-for-active-accounts: Fase 14 (1f) — reposição recusada: a conta pedida não é a do dono no regime X_TRENDS_ONLY (nenhuma conta lida)"
        );
        return {
          accountsProcessed: 0,
          enqueued: 0,
          skipped: 0,
          skippedNoPlan: 0,
          reposicao: "recusada" as const,
        };
      }
      reposicao = { userId: pedido };
    }

    // M-192 — grava a telemetria da conta (best-effort: recordEnqueueRun nunca
    // lança). Revisão do 1f — a REPOSIÇÃO espera a gravação em toda saída,
    // também nas antecipadas (sem horários, fora dos dias da agenda, config
    // inválida, erro inesperado): a reposição das 22:30 de Brasília cai todo
    // dia em "todas as janelas do dia já passaram" e o run termina logo
    // depois — sem esperar, o registro se perde (como em 5 dos 9 runs de
    // produção de 24/11 a 02/12). O planejamento de sempre segue sem esperar.
    const gravarTelemetria = async (
      registro: Parameters<typeof recordEnqueueRun>[0]
    ): Promise<void> => {
      const gravacao = recordEnqueueRun(registro);
      if (reposicao) await gravacao;
    };

    // v4.2: só contas INSTAGRAM geram conteúdo (a publicação multiplataforma
    // acontece no fan-out do publish-approved; conexões threads/youtube são
    // DESTINOS, não fontes de geração).
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram"),
          // Fase 14 (1f) — na reposição, só as contas do dono: nenhuma outra
          // conta é lida (sem reposição o filtro não existe e a consulta é a
          // de sempre).
          reposicao ? eq(socialAccounts.userId, reposicao.userId) : undefined
        )
      );

    logger.info("enqueue-for-active-accounts: contas ativas selecionadas", {
      accountsProcessed: accounts.length,
    });

    // ── PAYWALL (W-26): só gera para usuários com plano ATIVO ou trial válido.
    // "Pausar e preservar": contas de quem não tem plano são puladas (não
    // geram), mas seguem conectadas — retomam quando o dono assinar.
    const now = new Date();
    const ownerIds = [...new Set(accounts.map((a) => a.userId))];
    const subs = ownerIds.length
      ? await db
          .select({
            userId: subscriptions.userId,
            status: subscriptions.status,
            trialEndsAt: subscriptions.trialEndsAt,
            // M-109 #escada-de-formatos — o plano decide QUE formatos o autopilot
            // pode gerar (starter só imagem, agency reel, trial tudo).
            plan: subscriptions.plan,
          })
          .from(subscriptions)
          .where(inArray(subscriptions.userId, ownerIds))
      : [];
    const entitled = new Set(
      subs.filter((s) => hasActiveAccess(s, now)).map((s) => s.userId)
    );
    // M-109 #escada-de-formatos — formatos liberados POR DONO (vocabulário
    // produzido: image/carousel/reel). Alimenta o rodízio pra ele nunca gerar
    // um formato acima do plano. Dono sem linha aqui já foi barrado no `entitled`.
    // SÓ assinaturas ATIVAS entram no mapa: um dono com 2 linhas (trial
    // expirado + pago ativo) não pode ter o trial — que libera tudo — vencendo
    // o Map por ordem não-determinística (review adversarial do M-109).
    const allowedByOwner = new Map(
      subs
        .filter((s) => hasActiveAccess(s, now))
        .map((s) => [s.userId, allowedFormatsForPlan(s.plan)])
    );

    // AUD-F7 — formatos recentes em UMA query batch (antes: 1 query POR conta =
    // N+1). Busca os visuais recentes de TODAS as contas de uma vez e agrupa em
    // memória. PORQUÊ do limite generoso: `limit` corta o resultado TOTAL; se
    // uma conta muito ativa monopolizasse as primeiras linhas, contas menos
    // ativas ficariam sem histórico. Reservar RECENT_FORMATS_LIMIT por conta no
    // teto garante que cada conta receba sua janela cheia. Semântica preservada:
    // só VISUAIS (ne 'text'), ordem nova→antiga, RECENT_FORMATS_LIMIT por conta.
    const accountIds = accounts.map((a) => a.id);
    const recentByAccount = new Map<string, string[]>();
    if (accountIds.length > 0) {
      const recentRows = await db
        .select({
          socialAccountId: publications.socialAccountId,
          format: publications.format,
        })
        .from(publications)
        .where(
          and(
            inArray(publications.socialAccountId, accountIds),
            ne(publications.format, "text"),
            // review M-137 — o rodízio reflete o que SAIU/vai sair: as linhas
            // pending das tentativas reprovadas pelo Editor Visual (1ª + retry
            // do slot) não contam — antes elas consumiam a vez do formato sem
            // nenhum post publicado.
            inArray(publications.status, [
              "approved",
              "publishing",
              "published",
            ])
          )
        )
        .orderBy(desc(publications.createdAt))
        .limit(accountIds.length * RECENT_FORMATS_LIMIT);
      // Agrupa mantendo os RECENT_FORMATS_LIMIT mais recentes por conta (as linhas
      // já vêm nova→antiga, então basta parar quando a conta encher a janela).
      for (const row of recentRows) {
        const list = recentByAccount.get(row.socialAccountId);
        if (list) {
          if (list.length < RECENT_FORMATS_LIMIT) list.push(row.format);
        } else {
          recentByAccount.set(row.socialAccountId, [row.format]);
        }
      }
    }

    let enqueued = 0;
    let skipped = 0;
    let skippedNoPlan = 0;

    for (const account of accounts) {
      try {
        // PAYWALL: sem plano ativo → não gera (conta preservada).
        if (!entitled.has(account.userId)) {
          skippedNoPlan++;
          logger.info("enqueue-for-active-accounts: pulada (sem plano ativo)", {
            socialAccountId: account.id,
          });
          // M-192 — telemetria: conta pulada por ausência de plano ativo.
          await gravarTelemetria({
            socialAccountId: account.id,
            userId: account.userId,
            slots: [],
            skipReason: "sem plano ativo",
          });
          continue;
        }

        // v4.3 AGENDA: hoje é dia de publicar para esta conta?
        if (!isScheduledDay(account.scheduleDays)) {
          skipped++;
          logger.info("enqueue-for-active-accounts: fora dos dias da agenda", {
            socialAccountId: account.id,
          });
          // M-192 — telemetria: conta pulada por não ser dia de publicação.
          await gravarTelemetria({
            socialAccountId: account.id,
            userId: account.userId,
            slots: [],
            skipReason: "fora dos dias da agenda",
          });
          continue;
        }

        const { config, skipReason } = accountToClientConfig(account);

        if (!config) {
          skipped++;
          logger.warn("enqueue-for-active-accounts: conta pulada", {
            socialAccountId: account.id,
            reason: skipReason,
          });
          // M-192 — telemetria: conta pulada por erro de configuração (ClientConfig).
          await gravarTelemetria({
            socialAccountId: account.id,
            userId: account.userId,
            slots: [],
            skipReason: skipReason ?? "configuração inválida (accountToClientConfig)",
          });
          continue;
        }

        // Validação final do contrato antes de disparar.
        const parsed = ClientConfigSchema.safeParse(config);
        if (!parsed.success) {
          skipped++;
          logger.warn(
            "enqueue-for-active-accounts: ClientConfig inválido, conta pulada",
            {
              socialAccountId: account.id,
              error: parsed.error.message,
            }
          );
          // M-192 — telemetria: conta pulada por schema inválido.
          await gravarTelemetria({
            socialAccountId: account.id,
            userId: account.userId,
            slots: [],
            skipReason: `ClientConfig inválido: ${parsed.error.message}`,
          });
          continue;
        }

        // recentFormats: memória do rodízio M-69. Só VISUAIS (image/carousel/
        // reel) — o texto puro do Threads é outra lane (alta cadência) e, se
        // entrasse aqui, enchia a janela de 6 e o rodízio visual ficava cego ao
        // histórico real (caía sempre em carrossel, reel nunca saía — bug 2026-06-26).
        // AUD-F7 — lê do batch pré-carregado (recentByAccount), não mais 1 query
        // por conta. Ordem nova→antiga preservada.
        const recentFormats = recentByAccount.get(account.id) ?? [];
        // M-69 — rodízio: histórico em ordem antiga→nova (a query vem nova→antiga).
        // Avança DENTRO do dia (cada post gerado entra no histórico) pra os N
        // horários do dia também se alternarem, não só dia-a-dia.
        const rotationHistory = [...recentFormats].reverse();

        // M-109 #escada-de-formatos — formatos que o PLANO do dono libera. O
        // rodízio abaixo só escolhe dentro dessa lista (ex.: starter nunca gera
        // reel). Fallback ['image'] cobre o caso improvável de dono elegível sem
        // linha no mapa (mantém o piso do produto, nunca zera a geração).
        let allowedFormats = allowedByOwner.get(account.userId) ?? ["image"];
      // M-112a — FREIO DE QUALIDADE do reel automático (veredito do fundador:
      // o reel animado texto-first "tá inviável" — kicker fixo + cena sem
      // visual). REEL_AUTOPILOT=off tira o reel do RODÍZIO até o v5
      // visual-first sair; o "Gerar reel agora" manual continua (escolha
      // explícita do humano). Default on = comportamento atual.
      if (!envFlag("REEL_AUTOPILOT", true)) {
        allowedFormats = allowedFormats.filter((f) => f !== "reel");
      }

        // M-192 — filtra allowedFormats pelos formatos EFETIVAMENTE produzíveis:
        // kill-switches do M-187 + lanes radar-first + SUPRIMENTO REAL. Calculado
        // UMA VEZ por conta (não por slot); a consulta de suprimento é 1 query
        // por conta por run do cron (1x/dia), custo irrelevante.
        // PORQUÊ o suprimento importa: sem ele o filtro só sabia que a LANE
        // existe, e com RADAR_AUTOPILOT ligado (default) todo formato passava —
        // o filtro ficava inócuo. Foi assim que 31/07 virou um dia sem post:
        // o rodízio sorteou formato sem candidato e o M-187 devolveu 'none'.
        // M-239 — conta do dono sob X_TRENDS_ONLY: só tweet-reel do X de IA.
        // Calculado UMA vez por conta; contas de clientes → false (nada muda).
        const xOnly = xTrendsOnlyFor(account.userId);
        // P-0009 (09/12/2026) — ponte do tweet-reel desligada pelo dono: o
        // tweet-reel não é montado (antes era montado e virava 'skipped' em
        // todas as redes no publish). Fora do regime playbook → false.
        const ponteOff = ponteDesligada(
          playbookRegimeFor(account.userId, account.parametrosMarca)
        );

        // ── Fase 14 (1f) — REPOSIÇÃO DO MESMO DIA: quanto o dia comporta ──
        // Só no pedido de reposição do dono (a consulta de contas já trouxe só
        // as dele). Medido ANTES do suprimento: dia completo sai daqui sem ler
        // mais nada. Sem medir não há como garantir o teto do dia — falha da
        // medição pula a conta nesta reposição (a próxima tenta de novo).
        const repondo = reposicao !== null && xOnly;
        let postsDeHoje = 0;
        let emMontagem = 0;
        let vagas = 0;
        if (repondo) {
          try {
            ({ postsDeHoje, emMontagem } = await medirDiaDaConta(
              account.id,
              account.userId,
              new Date()
            ));
          } catch (err) {
            skipped++;
            const erro = err instanceof Error ? err.message : String(err);
            logger.warn(
              "enqueue-for-active-accounts: Fase 14 (1f) — reposição pulada: falha ao medir o dia",
              { socialAccountId: account.id, error: erro }
            );
            await recordEnqueueRun({
              socialAccountId: account.id,
              userId: account.userId,
              slots: [],
              skipReason: `Fase 14 (1f): reposição pulada — falha ao medir o dia (${erro})`,
            });
            continue;
          }
          vagas = slotsParaRepor({
            postsPerDay: account.postsPerDay,
            postsDeHoje,
            emMontagem,
          });
          logger.info("enqueue-for-active-accounts: Fase 14 (1f) — reposição do dono", {
            socialAccountId: account.id,
            postsPerDay: account.postsPerDay ?? 1,
            postsDeHoje,
            emMontagem,
            vagas,
          });
          if (vagas === 0) {
            await recordEnqueueRun({
              socialAccountId: account.id,
              userId: account.userId,
              slots: [],
              skipReason:
                `Fase 14 (1f): reposição sem vaga — o dia já tem ${postsDeHoje} post(s)` +
                ` e ${emMontagem} em montagem (${account.postsPerDay ?? 1} por dia)`,
            });
            continue;
          }
        }

        // Revisão do 1e → Fase 14 (1f) — o slot vazio do dono diz o que as
        // regras do 1e tiraram da fila (a mesma contagem da linha de log do
        // suprimento). Cliente: o suprimento nem recebe o pedido.
        let motivoVazioDoDono = MOTIVO_SEM_TWEET_REEL_DO_X;
        const radarSupply = await loadRadarSupply(
          account.userId,
          xOnly
            ? {
                xTrendsOnly: true,
                aoContarForaDaFila: (fora, regras) => {
                  motivoVazioDoDono = motivoDoSlotVazioDoDono(fora, regras);
                },
              }
            : undefined
        );
        const producibleFormats = producibleFromAllowed(allowedFormats, radarSupply);
        if (producibleFormats.length < allowedFormats.length) {
          logger.info(
            "enqueue-for-active-accounts: M-192 — formatos excluídos do rodízio (sem lane produzível ativa)",
            {
              socialAccountId: account.id,
              allowedByPlan: allowedFormats,
              producible: producibleFormats,
              excluidos: allowedFormats.filter(
                (f) => !producibleFormats.includes(f)
              ),
              dica: "ligue CAROUSEL_GENERATED=on / IMAGE_GENERATED=on ou mantenha RADAR_AUTOPILOT=on para reativar",
            }
          );
        }
        if (producibleFormats.length === 0) {
          // Proteção de último recurso: producibleFromAllowed nunca devolve []
          // (ela retorna o original quando o filtro zeraria tudo — veja a
          // proteção em format-rotation.ts). Se chegarmos aqui, a invariante
          // quebrou; logamos para investigação. O rodízio recebe producibleFormats
          // que, neste caso impossível, seria [] — e pickNextFormat cairia no
          // fallback 'image' (piso do produto).
          logger.warn(
            "enqueue-for-active-accounts: M-192 — NENHUM formato produzível encontrado (invariante quebrada em producibleFromAllowed; verifique os kill-switches)",
            { socialAccountId: account.id, allowedFormats }
          );
        }

        // v4.3 AGENDA: horários do dia — fixos do usuário OU janelas
        // APRENDIDAS do engajamento da conta (M-174) OU picos do nicho
        // (fallback frio). 1 post gerado POR HORÁRIO.
        const niche = account.nicho ?? "";
        // M-230 — ADAPTIVE_WINDOWS_V2: off | shadow (default: loga V1 e V2
        // lado a lado e usa o V1) | on (usa o V2 normalizado por formato).
        const learnedWindows = await loadLearnedWindows(
          account.id,
          windowsForNiche(niche),
          {
            mode: envEnum("ADAPTIVE_WINDOWS_V2", ADAPTIVE_WINDOWS_MODES, "shadow"),
          }
        );
        const publishTimes = planPublishTimes({
          niche,
          scheduleTimes: account.scheduleTimes,
          postsPerDay: account.postsPerDay ?? 1,
          windowsOverride: learnedWindows,
        });
        if (publishTimes.length === 0) {
          skipped++;
          // AUD-F7 — WARN EXPLÍCITO em vez de pular silenciosamente. Sem horários
          // = NENHUM post gerado hoje pra esta conta; o operador precisa saber
          // POR QUÊ. Duas causas comuns: (a) nicho fora do registro (cai no
          // perfil default, ainda tem janelas, mas sinalizamos pra investigar) e
          // (b) todas as janelas do dia já passaram / agenda vazia.
          const nicheKnown = isNicheKnown(niche);
          const noTimesReason = nicheKnown
            ? "todas as janelas do dia já passaram ou agenda vazia"
            : `nicho '${niche || "(vazio)"}' não reconhecido — perfil default e todas as janelas já passaram / agenda vazia`;
          // Fase 14 (1f) — na reposição do fim do dia (varredura das 22:30 de
          // Brasília) é o esperado: as janelas de hoje já passaram. Só informa.
          logger[repondo ? "info" : "warn"](
            "enqueue-for-active-accounts: conta SEM horários de publicação — nenhum post será gerado hoje",
            {
              socialAccountId: account.id,
              nicho: niche || "(vazio)",
              nichoReconhecido: nicheKnown,
              motivo: noTimesReason,
            }
          );
          // M-192 — telemetria: conta pulada por ausência de horários de publicação.
          // (Revisão do 1f: na reposição, esperada — ver gravarTelemetria.)
          await gravarTelemetria({
            socialAccountId: account.id,
            userId: account.userId,
            slots: [],
            skipReason: noTimesReason,
          });
          continue;
        }

        // v4.3 — redes-padrão do autopilot (seleção automática por post).
        const targetPlatforms = parseDefaultPlatforms(account.defaultPlatforms);

        // review M-138 — RESERVA BIDIRECIONAL: o radar (M-138) agenda reels
        // pra janelas futuras; sem esta checagem o cron da manhã agendaria o
        // post diário NA MESMA janela (2 posts colados). Slot planejado a
        // <30min de um post pending/approved existente é PULADO — a vaga do
        // dia já está ocupada (a quantidade configurada se mantém).
        const SLOT_GAP_MS = 30 * 60 * 1000;
        let occupied: Date[] = [];
        try {
          const occupiedRows = await db
            .select({ scheduledFor: publications.scheduledFor })
            .from(publications)
            .where(
              and(
                eq(publications.socialAccountId, account.id),
                inArray(publications.status, ["pending", "approved"]),
                isNotNull(publications.scheduledFor),
                gte(publications.scheduledFor, new Date())
              )
            );
          occupied = occupiedRows
            .map((r) => r.scheduledFor)
            .filter((d): d is Date => d instanceof Date);
        } catch {
          // falha na consulta nunca derruba o planejamento do dia
        }

        // M-119c (review) impôs TETO de 1 reel do radar por conta por dia, com
        // este motivo: "em modo auto, dois clipes de TERCEIROS publicados sem
        // revisão no mesmo dia. Conteúdo de terceiro é tempero, não prato."
        //
        // M-193 — A PREMISSA MUDOU e o teto virou o gargalo. Desde o M-187 o
        // motor NÃO produz mais nada do zero (carrossel e imagem gerados foram
        // desligados por darem 0-3 curtidas): hoje 100% do conteúdo publicado é
        // de terceiro com crédito. Terceiro deixou de ser tempero — virou o
        // prato. Manter teto 1 significava, na prática, teto de 1 POST por dia,
        // e foi o que deixou 9 candidatos com vídeo parados (um deles com
        // 1.500.784 de engajamento) enquanto o dia saía com dois carrosséis.
        //
        // Novo teto: RADAR_MAX_REELS_PER_RUN (default 3 = postsPerDay típico).
        // O que protege a qualidade agora NÃO é o teto, e sim o juiz do radar
        // (M-159, reprova grava judgeNote e sai da lane automática) e a trava
        // anti-repetição de assunto (M-185).
        const RADAR_MAX_REELS = Math.max(
          1,
          envInt("RADAR_MAX_REELS_PER_RUN", 3)
        );
        // Fase 14 (1f) — na reposição o teto vale por EXECUÇÃO e o limite do
        // dia é o que falta: nunca passa do postsPerDay, por mais reposições
        // que o dia tenha. Fora da reposição, o teto de sempre.
        const limiteDeReels = repondo
          ? Math.min(RADAR_MAX_REELS, vagas)
          : RADAR_MAX_REELS;
        // Fase 14 (1f) — janelas livres (sem post) em que um candidato do dia
        // está em montagem: a publicação dele ainda não existe, e a reposição
        // não pode pôr outro post ali. Só existe com montagem em andamento.
        let reservadas: ReadonlySet<Date> = new Set<Date>();
        if (repondo && emMontagem > 0) {
          const livres = publishTimes.filter(
            (t) => !occupied.some((o) => Math.abs(o.getTime() - t.getTime()) < SLOT_GAP_MS)
          );
          reservadas = new Set(
            janelasReservadasPorMontagem({
              janelasLivres: livres,
              registros: await lerTelemetriaDoDia(account.id, new Date()),
              emMontagem,
            })
          );
        }
        let radarReelsUsed = 0;
        let radarPrintsUsed = 0;

        // M-192 — acumula o detalhe de cada slot para gravar no banco ao final
        // da conta. A gravação (recordEnqueueRun) é best-effort: não pode
        // interromper o enqueue mesmo se o banco estiver indisponível.
        const slotRecords: SlotRecord[] = [];

        // M-185 — carrega ANTES do loop de slots: 1 query por conta, não por
        // slot. As legendas dos últimos 5 dias alimentam a trava de assunto das
        // 3 lanes (reel, print, carousel). Falha graciosa → []: as lanes não
        // travam candidato nenhum (conservador: melhor repetir raramente que
        // ficar sem conteúdo). Log [radar] M-185: prefixo auditável.
        let radarRecentCaptions: string[] = [];
        // M-193 — ASSUNTOS JÁ SERVIDOS NESTE RUN. A trava do M-185 compara o
        // candidato com posts JÁ NO BANCO — e um reel disparado há 2 segundos
        // ainda não está lá. Com o teto de reels subindo de 1 pra 3, dois
        // candidatos sobre o mesmo assunto passariam no mesmo dia, contra o
        // mandato do fundador ("sem repetir nenhuma notícia"). Este acumulador
        // fecha a janela: cada lane empurra o título do que serviu, e os slots
        // seguintes comparam contra ele também.
        const assuntosDesteRun: string[] = [];
        if (envFlag("RADAR_AUTOPILOT", true) && account.radarAutopilotEnabled !== false) {
          try {
            radarRecentCaptions = await loadRecentCaptionsForAccount(account.id);
            if (radarRecentCaptions.length > 0) {
              logger.info("[radar] M-185: legendas recentes carregadas para trava de assunto", {
                socialAccountId: account.id,
                count: radarRecentCaptions.length,
              });
            }
          } catch {
            // Falha de query: trava desativada nesta conta neste run.
            radarRecentCaptions = [];
          }
        }

        // P-0009/T-04 (§8.18.8, OR5) — ANTES do laço de slots: a vaga do
        // carrossel Demo do dono. Em `publica`, reserva a vaga e dispara a task;
        // o horário reservado vira ocupado (telemetria `produtor`) e 0
        // tweet-reel sai nele. Em `ensaio`, só dispara. NUNCA interrompe o
        // laço: dentro do gancho, toda falha vira 1 linha [produtor] no log.
        let reservasDoProdutor: Date[] = [];
        if (!repondo && isOwnerAccount(account.userId)) {
          try {
            const g = await ganchoProdutorCarrossel({
              agora: new Date(),
              conta: { id: account.id, userId: account.userId, parametrosMarca: account.parametrosMarca },
              async reservar(v) {
                const rows = await db
                  .insert(produtorVagas)
                  .values({ id: randomUUID(), ...v, status: "reservada" })
                  .onConflictDoNothing()
                  .returning({ id: produtorVagas.id });
                return rows.length > 0;
              },
              async disparar({ idempotencyKey, ...payload }) {
                await produtorPlaybook.trigger(payload, { idempotencyKey });
              },
              // grade v1.3 (P-0009/T-25): a vaga vazia do dia fica gravada com o motivo
              async marcarVazia(v) {
                await db
                  .insert(produtorVagas)
                  .values({ id: randomUUID(), ...v, status: "vazia" })
                  .onConflictDoNothing();
              },
              log: (linha) => logger.warn(linha),
            });
            reservasDoProdutor = g.reservas;
          } catch (err) {
            logger.warn(`[produtor] gancho do carrossel falhou fora do esperado, o laço segue: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        for (const scheduledFor of publishTimes) {
          if (slotDoProdutor(scheduledFor, reservasDoProdutor)) {
            slotRecords.push({
              scheduledFor,
              laneUsed: "produtor",
              emptyReason: "vaga reservada pelo produtor (carrossel Demo, P-0009)",
            });
            continue;
          }
          // Fase 14 (1f) — reposição: o que faltava no dia já foi posto.
          if (repondo && radarReelsUsed >= limiteDeReels) break;
          // review M-138 — janela já ocupada (ex.: reel do radar agendado) →
          // pula o slot; a vaga do dia está servida.
          const slotTaken = occupied.some(
            (t) => Math.abs(t.getTime() - scheduledFor.getTime()) < SLOT_GAP_MS
          );
          if (slotTaken) {
            logger.info(
              "enqueue-for-active-accounts: slot do dia já ocupado (radar/post agendado) — pulando",
              {
                socialAccountId: account.id,
                scheduledFor: scheduledFor.toISOString(),
              }
            );
            // M-192 — slot já ocupado: registra sem formato sorteado (o sorteio
            // ainda não aconteceu neste ponto do fluxo).
            slotRecords.push({
              scheduledFor,
              laneUsed: "slot-ocupado",
              emptyReason: "janela já ocupada por post agendado (M-138)",
            });
            continue;
          }
          // Fase 14 (1f) — reposição: janela de um candidato em montagem (a
          // publicação dele ainda não existe). Fora da reposição o conjunto é
          // vazio e nada muda.
          if (reservadas.has(scheduledFor)) {
            logger.info(
              "enqueue-for-active-accounts: Fase 14 (1f) — janela reservada por candidato em montagem — pulando",
              {
                socialAccountId: account.id,
                scheduledFor: scheduledFor.toISOString(),
              }
            );
            slotRecords.push({
              scheduledFor,
              laneUsed: "slot-ocupado",
              // A reserva segue valendo na reposição seguinte enquanto a
              // montagem não termina (ver MOTIVO_JANELA_EM_MONTAGEM).
              emptyReason: MOTIVO_JANELA_EM_MONTAGEM,
            });
            continue;
          }

          // ── M-193 — O MATERIAL ESCOLHE O FORMATO, NÃO O CONTRÁRIO ──────────
          //
          // Mandato do fundador (02/08/2026): "ele deveria postar as notícias
          // mais quentes por engajamento e priorizar a produção de vídeos".
          //
          // Caso real que motivou: naquela manhã o motor criou DOIS carrosséis
          // enquanto 9 candidatos com vídeo esperavam na fila — entre eles um
          // @GoogleDeepMind de 1.500.784 de engajamento sobre ROBÔ (o tema que
          // mais rende na conta). O rodízio carimbava "carrossel" no slot ANTES
          // de olhar o que havia disponível, e o vídeo nem era considerado.
          //
          // A ordem agora é: olha o material → escolhe o formato. O rodízio vira
          // DESEMPATE pra quando não há material do radar, não mais o dono da
          // decisão. Kill-switch: MATERIAL_FIRST=off volta ao rodízio puro.
          let forceFormat: string | undefined;
          const materialFirst = envFlag("MATERIAL_FIRST", true);
          // M-214 — a lane tweet-print (format 'image') está DESLIGADA por
          // padrão no piloto: alcance 4-7 em 7/7 posts da vida (mediana 5 vs
          // 145 do reel), e cada um gera 2 skips (Story + YouTube). Doutrina
          // M-187: slot vazio > post morto. TWEET_PRINT_LANE=on religa.
          const material = decideMaterialFormat({
            materialFirst,
            comVideo: radarSupply.comVideo,
            reelsUsed: radarReelsUsed,
            // Fase 14 (1f) — na reposição, o que falta no dia (ver acima).
            maxReels: limiteDeReels,
            xTextComFrase: radarSupply.xTextComFrase,
            printsUsed: radarPrintsUsed,
            allowed: allowedFormats,
            // M-239 — o print nunca é lane do dono sob X_TRENDS_ONLY.
            tweetPrintLane: tweetPrintLaneEnabled() && !xOnly,
          });
          const querVideo = material === "video";
          const querPrint = material === "image";

          if (querVideo) {
            forceFormat = "video";
            rotationHistory.push("reel");
          } else if (querPrint) {
            forceFormat = "image";
            rotationHistory.push("image");
          } else if (FORMAT_ROTATION_ON) {
            // Sem material do radar: cai no rodízio (M-69), restrito aos
            // formatos produzíveis (M-192) e à escada do plano (M-109).
            forceFormat = pickNextFormat(rotationHistory, allowedFormats, producibleFormats);
            rotationHistory.push(forceFormat === "video" ? "reel" : forceFormat);
          }

          // M-119c — RADAR NO PILOTO: no slot de REEL, se houver candidato
          // viral 'new' com vídeo BAIXÁVEL, o motor monta o tweet-reel (frase
          // de recontextualização + crédito da fonte na legenda) EM VEZ do reel
          // animado gerado do zero. Guarda-corpos: kill-switch global (env
          // RADAR_AUTOPILOT, default on) e gate por conta (coluna
          // radar_autopilot_enabled, default true). QUALQUER falha/ausência →
          // fallback pro fluxo atual logo abaixo (o slot nunca fica vazio).
          // O push de "reel" no rotationHistory acima vale igual: tweet-reel É
          // um reel pro rodízio. Curadoria manual em /radar segue existindo.
          if (
            forceFormat === "video" &&
            !ponteOff &&
            radarReelsUsed < limiteDeReels &&
            envFlag("RADAR_AUTOPILOT", true) &&
            account.radarAutopilotEnabled !== false
          ) {
            const usedRadar = await tryRadarAutopilotSlot({
              userId: account.userId,
              socialAccountId: account.id,
              autoPublishMode: account.autoPublishMode,
              scheduledFor,
              // M-208 — índice REAL do slot de reel neste run (0 = exploração).
              // Fase 14 (1f) — na reposição o run não é o primeiro do dia: o
              // índice conta os posts de hoje e as montagens em andamento, e
              // o slot de exploração continua sendo só o 1º do dia.
              slotIndex: repondo
                ? postsDeHoje + emMontagem + radarReelsUsed
                : radarReelsUsed,
              recentCaptions: [...radarRecentCaptions, ...assuntosDesteRun],
              registraAssunto: (t) => {
                if (t) assuntosDesteRun.push(t);
              },
              xTrendsOnly: xOnly,
            });
            if (usedRadar) {
              radarReelsUsed++;
              enqueued++;
              // M-192 — slot servido pelo radar de reel (tweet-reel M-119c).
              slotRecords.push({
                scheduledFor,
                formatPicked: forceFormat,
                laneUsed: "tweet-reel",
              });
              // Fase 14 (1f) — reposição: a janela que acabou de ser servida
              // passa a contar como ocupada, e a seguinte desta execução fica
              // a 30 min ou mais dela (a folga do M-138) — a reposição nunca
              // despeja dois posts juntos.
              if (repondo) occupied.push(scheduledFor);
              continue;
            }
          }

          // M-239 — X_TRENDS_ONLY (conta do dono): se o slot não virou
          // tweet-reel do X acima, NENHUMA outra lane roda — nem tweet-print,
          // nem carrossel do radar, nem geração do zero (reel animado b-roll,
          // imagem, carrossel). Corte ANTES de qualquer chamada de IA. Doutrina
          // M-187: slot vazio > post fora do pedido. Clientes não passam aqui.
          if (xOnly) {
            const lane = `slot ${forceFormat ?? "(sem formato)"} sem tweet-reel do X (geração/print/carrossel)`;
            logger.info(xTrendsSkipLine(lane), {
              socialAccountId: account.id,
              scheduledFor: scheduledFor.toISOString(),
              forceFormat,
            });
            slotRecords.push({
              scheduledFor,
              formatPicked: forceFormat,
              laneUsed: "vazio",
              // Revisão do 1e → Fase 14 (1f) — com o que as regras do 1e
              // tiraram da fila (idade real, falhas de legenda, duração).
              // P-0009 — com a ponte desligada, o motivo é a decisão do dono.
              emptyReason: ponteOff ? MOTIVO_PONTE_DESLIGADA : motivoVazioDoDono,
            });
            continue;
          }

          // M-167 — RADAR-FIRST NO SLOT DE IMAGEM: post de TEXTO do X colado/
          // descoberto ('x-text' com frase) vira TWEET-PRINT automático em vez
          // de imagem genérica gerada (dado de 14 dias: imagem gerada = 1 like
          // médio/alcance 8; conteúdo real curado = 15-150x). Mesmos guarda-
          // corpos do slot de reel; falha/ausência → geração normal abaixo.
          if (
            forceFormat === "image" &&
            tweetPrintLaneEnabled() && // M-214
            envFlag("RADAR_AUTOPILOT", true) &&
            account.radarAutopilotEnabled !== false
          ) {
            const usedPrint = await tryRadarPrintSlot({
              userId: account.userId,
              socialAccountId: account.id,
              autoPublishMode: account.autoPublishMode,
              scheduledFor,
              recentCaptions: [...radarRecentCaptions, ...assuntosDesteRun],
              registraAssunto: (t) => {
                if (t) assuntosDesteRun.push(t);
              },
            });
            if (usedPrint) {
              radarPrintsUsed++;
              enqueued++;
              // M-192 — slot servido pelo radar de imagem (tweet-print M-167).
              slotRecords.push({
                scheduledFor,
                formatPicked: forceFormat,
                laneUsed: "tweet-print",
              });
              continue;
            }
          }

          // M-179 — RADAR-FIRST NO SLOT DE CARROSSEL (follow-up do M-167): no
          // slot de CARROSSEL, se houver candidato x-text do radar que
          // re-resolva pra 2+ FOTOS REAIS UTILIZÁVEIS, o motor monta o tweet-
          // print CARROSSEL (card + fotos originais + take próprio + follow — o
          // formato M-172 que o fundador aprovou sem ressalva) EM VEZ do
          // carrossel tipográfico gerado do zero. GATE DE SUPRIMENTO EXPLÍCITO:
          // com candidato elegível → dispara assemble-tweet-print; SEM candidato
          // elegível → cai no fluxo normal abaixo (enqueue-content, que após o
          // M-179a gera o carrossel tipográfico). NUNCA regride pro tutorial
          // ilustrado, NUNCA fura o slot. Mesmos guarda-corpos do slot de imagem
          // (claim atômico, release no erro, radarStatusForMode, kill-switches).
          if (
            forceFormat === "carousel" &&
            envFlag("RADAR_AUTOPILOT", true) &&
            account.radarAutopilotEnabled !== false
          ) {
            const usedCarousel = await tryRadarCarouselSlot({
              userId: account.userId,
              socialAccountId: account.id,
              autoPublishMode: account.autoPublishMode,
              scheduledFor,
              recentCaptions: [...radarRecentCaptions, ...assuntosDesteRun],
              registraAssunto: (t) => {
                if (t) assuntosDesteRun.push(t);
              },
            });
            if (usedCarousel) {
              enqueued++;
              // M-192 — slot servido pelo radar de carrossel (M-179).
              slotRecords.push({
                scheduledFor,
                formatPicked: forceFormat,
                laneUsed: "carousel-radar",
              });
              continue;
            }
          }

          // M-220 — NÃO GERAR COM LLM O QUE NÃO SERÁ PRODUZIDO: se nenhuma lane
          // do radar serviu e o formato do slot é um que o M-187 desligou na
          // geração do zero (imagem/carrossel), o enqueue-content geraria o
          // post inteiro (várias chamadas de LLM) só pro produce-media devolver
          // 'none' no fim. O publicado é idêntico (nada); só corta o gasto — e
          // a telemetria passa a dizer o motivo real em vez de 'geracao-normal'.
          // PREGEN_PRODUCIBLE_CHECK=off volta a disparar.
          const pregenBlocked = pregenBlockedReason(forceFormat);
          if (pregenBlocked) {
            slotRecords.push({
              scheduledFor,
              formatPicked: forceFormat,
              laneUsed: "vazio",
              emptyReason: `sem material para o formato (M-220): ${pregenBlocked}`,
            });
            logger.info(
              "enqueue-for-active-accounts: M-220 — slot sem material; geração não disparada",
              {
                socialAccountId: account.id,
                scheduledFor: scheduledFor.toISOString(),
                forceFormat,
                motivo: pregenBlocked,
              }
            );
            continue;
          }

          // M-150 — concurrencyKey serializa a geração POR CONTA: o slot 2 só
          // gera depois do slot 1 inserir, e o anti-repetição enxerga o post
          // anterior (contas diferentes seguem paralelas).
          await enqueueContentTask.trigger(
            {
              clientConfig: parsed.data,
              recentFormats,
              scheduledFor: scheduledFor.toISOString(),
              targetPlatforms,
              forceFormat,
            },
            { concurrencyKey: parsed.data.clientId }
          );
          enqueued++;
          // M-192 — slot DISPARADO para geração normal (enqueue-content).
          // LIMITAÇÃO CONHECIDA: enqueueContentTask.trigger() é fire-and-forget
          // — o enqueue não aguarda o resultado. Se o M-187 devolver 'none'
          // dentro da task (sem material real), a telemetria registra
          // 'geracao-normal' mesmo que nenhuma publication seja criada.
          // Para saber se o slot virou post, cruze com a tabela publications
          // (scheduled_for + social_account_id). Corrigir exigiria tornar o
          // disparo síncrono — refatoração fora do escopo do M-188.
          slotRecords.push({
            scheduledFor,
            formatPicked: forceFormat,
            laneUsed: "geracao-normal",
          });
          logger.info("enqueue-for-active-accounts: conteúdo enfileirado", {
            socialAccountId: account.id,
            clientId: parsed.data.clientId,
            userId: parsed.data.userId,
            scheduledFor: scheduledFor.toISOString(),
            targetPlatforms,
            forceFormat: forceFormat ?? "(ia escolhe)",
          });
        }

        // M-192 — telemetria: grava o run completo da conta ao sair do loop de
        // slots. best-effort: recordEnqueueRun NUNCA lança (internamente captura
        // todas as exceções e loga como warn). Sem esperar — o cron não precisa
        // aguardar a gravação para avançar para a próxima conta.
        const gravacao = recordEnqueueRun({
          socialAccountId: account.id,
          userId: account.userId,
          slots: slotRecords,
        });
        // Fase 14 (1f) — a REPOSIÇÃO espera: é por esta telemetria que a
        // reposição seguinte sabe em que janela está cada montagem (ver
        // janelasReservadasPorMontagem). Sem esperar, o run pode acabar antes
        // de as linhas dos slots chegarem ao banco — em produção, 5 dos 9 runs
        // de 24/11 a 02/12 gravaram o cabeçalho sem os slots.
        if (repondo) await gravacao;
      } catch (error) {
        skipped++;
        logger.error("enqueue-for-active-accounts: falha ao processar conta", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
        // M-192 — telemetria: grava o run como falha catastrófica (erro não
        // antecipado no processamento da conta — raro, mas auditável).
        await gravarTelemetria({
          socialAccountId: account.id,
          userId: account.userId,
          slots: [],
          skipReason: `erro inesperado: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    const result = {
      accountsProcessed: accounts.length,
      enqueued,
      skipped,
      skippedNoPlan,
    };
    logger.info("enqueue-for-active-accounts: concluído", {
      ...result,
      ...(reposicao ? { reposicao: "dono" } : {}),
    });
    // Fase 14 (1f) — a reposição se identifica no resultado; o planejamento
    // de sempre devolve exatamente o que devolvia.
    return reposicao ? { ...result, reposicao: "dono" as const } : result;
  },
});

/**
 * Fase 14 (1f) — os posts de HOJE da conta e os candidatos do usuário em
 * montagem. "Posts de hoje" no padrão do M-138 (assemble-tweet-reel): pending,
 * approved, publishing e published, agendados do início ao fim do dia de
 * Brasília. Texto puro do Threads não conta (é outra lane, de alta cadência —
 * a mesma exclusão do histórico do rodízio). Lança se o banco falhar: quem
 * chama pula a reposição da conta.
 *
 * Revisão do 1f — as montagens são contadas ANTES dos posts. A montagem grava
 * a publicação e só depois tira o candidato de 'building'; se as duas escritas
 * caíssem entre as duas contagens na ordem inversa, o post não entraria em
 * nenhuma delas e a reposição abriria uma vaga a mais. Nesta ordem a corrida
 * só pode contá-lo duas vezes — o lado seguro (a vaga volta na rodada
 * seguinte).
 */
async function medirDiaDaConta(
  socialAccountId: string,
  userId: string,
  agora: Date
): Promise<{ postsDeHoje: number; emMontagem: number }> {
  const [montagem] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(viralCandidates)
    .where(and(eq(viralCandidates.userId, userId), eq(viralCandidates.status, "building")));
  const [posts] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(publications)
    .where(
      and(
        eq(publications.socialAccountId, socialAccountId),
        inArray(publications.status, ["pending", "approved", "publishing", "published"]),
        ne(publications.format, "text"),
        gte(publications.scheduledFor, startOfBrtDayUtc(agora, 0)),
        lt(publications.scheduledFor, startOfBrtDayUtc(agora, 1))
      )
    );
  return { postsDeHoje: Number(posts?.n ?? 0), emMontagem: Number(montagem?.n ?? 0) };
}

/**
 * Fase 14 (1f) — a telemetria do planejamento das janelas de HOJE da conta
 * (enqueue_run_slots, todas as execuções do dia). Sem unicidade por janela:
 * quem lê usa o último estado de cada janela (janelasReservadasPorMontagem).
 * Falha de leitura → lista vazia: as montagens em andamento reservam as
 * primeiras janelas livres, e a reposição segue.
 */
async function lerTelemetriaDoDia(
  socialAccountId: string,
  agora: Date
): Promise<RegistroDeSlot[]> {
  try {
    return await db
      .select({
        scheduledFor: enqueueRunSlots.scheduledFor,
        laneUsed: enqueueRunSlots.laneUsed,
        emptyReason: enqueueRunSlots.emptyReason,
        createdAt: enqueueRunSlots.createdAt,
      })
      .from(enqueueRunSlots)
      .innerJoin(enqueueRuns, eq(enqueueRuns.id, enqueueRunSlots.runId))
      .where(
        and(
          eq(enqueueRuns.socialAccountId, socialAccountId),
          gte(enqueueRunSlots.scheduledFor, startOfBrtDayUtc(agora, 0)),
          lt(enqueueRunSlots.scheduledFor, startOfBrtDayUtc(agora, 1))
        )
      );
  } catch (err) {
    logger.warn(
      "enqueue-for-active-accounts: Fase 14 (1f) — telemetria do dia indisponível; as montagens em andamento reservam as primeiras janelas livres",
      { socialAccountId, error: err instanceof Error ? err.message : String(err) }
    );
    return [];
  }
}

/**
 * M-167 — tenta preencher UM slot de IMAGEM do autopilot com um post de TEXTO
 * do X ('x-text') do radar: vira TWEET-PRINT automático (card dark + manchete
 * + crédito — o formato que os dados validaram) em vez de imagem genérica
 * gerada. true = disparado (slot servido); false = geração normal. NUNCA
 * lança. O ângulo/manchete usa a cascata do assemble (frase do juiz → 1ª
 * frase da copy) — a frase NÃO é obrigatória pro print (o texto do post É a
 * notícia), diferente do reel.
 *
 * M-185 — `recentCaptions` repassadas ao fetch para excluir candidatos com
 * mesmo assunto de posts recentes (trava determinística, sem IA).
 */
async function tryRadarPrintSlot(input: {
  userId: string;
  socialAccountId: string;
  autoPublishMode: string | null;
  scheduledFor: Date;
  recentCaptions: readonly string[];
  /** M-193 — a lane registra aqui o assunto servido, pra o próximo slot do
   *  MESMO run não escolher candidato sobre a mesma notícia. */
  registraAssunto?: (titulo: string) => void;
}): Promise<boolean> {
  try {
    const candidate = await fetchAutoRadarPrintCandidate(input.userId, input.recentCaptions);
    if (!candidate) {
      logger.info(
        // [radar] M-185: quando recentCaptions estava presente e todos os
        // candidatos colidiram com assunto recente, o fetch devolveu null e o
        // slot cai corretamente na geração normal (sem vazio, sem repetição).
        "radar-print: sem candidato x-text — geração normal de imagem",
        {
          socialAccountId: input.socialAccountId,
          recentCaptionsCount: input.recentCaptions.length,
        }
      );
      return false;
    }

    // Claim atômico 'new'→'building' (mesmo lock do reel/painel).
    const claimed = await claimRadarCandidate(candidate.id, input.userId);
    if (!claimed) {
      logger.info(
        "radar-print: candidato já reivindicado — geração normal de imagem",
        { candidateId: candidate.id }
      );
      return false;
    }

    const requestedStatus = radarStatusForMode(
      parseAutoPublishMode(input.autoPublishMode)
    );

    try {
      await assembleTweetPrint.trigger({
        candidateId: candidate.id,
        socialAccountId: input.socialAccountId,
        userId: input.userId,
        ...(candidate.suggestedPhrase
          ? { phrase: candidate.suggestedPhrase }
          : {}),
        requestedStatus,
        scheduledFor: input.scheduledFor.toISOString(),
      });
    } catch (err) {
      await releaseRadarCandidate(candidate.id, input.userId);
      logger.warn(
        "radar-print: disparo da montagem falhou — candidato devolvido, geração normal",
        {
          candidateId: candidate.id,
          error: err instanceof Error ? err.message : String(err),
        }
      );
      return false;
    }

    logger.info(
      `radar-print: candidato ${candidate.id} usado no slot de imagem (M-167)`,
      {
        candidateId: candidate.id,
        socialAccountId: input.socialAccountId,
        requestedStatus,
      }
    );
    input.registraAssunto?.(candidate.title ?? "");
    return true;
  } catch (err) {
    logger.warn("radar-print: falha inesperada — geração normal de imagem", {
      socialAccountId: input.socialAccountId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * M-179 — tenta preencher UM slot de CARROSSEL do autopilot com um post de
 * TEXTO do X ('x-text') do radar que tenha 2+ FOTOS REAIS UTILIZÁVEIS: vira
 * TWEET-PRINT CARROSSEL (card + fotos originais + take próprio + follow — o
 * formato M-172 aprovado sem ressalva) em vez do carrossel tipográfico gerado
 * do zero. true = disparado (slot servido); false = geração normal (o slot cai
 * no enqueue-content, que após o M-179a monta o carrossel tipográfico). NUNCA
 * lança.
 *
 * Espelha tryRadarPrintSlot (mesmos guarda-corpos: claim atômico, release no
 * erro, radarStatusForMode, scheduledFor do slot). A ÚNICA diferença é o GATE
 * DE SUPRIMENTO em fetchAutoRadarCarouselCandidate: o candidato só volta se
 * re-resolver pra 2+ fotos reais — o assemble então já monta o carrossel (a
 * mesma task decide image vs carousel pela contagem de fotos; com 2+ é
 * carrossel por construção).
 *
 * M-185 — `recentCaptions` repassadas ao fetch para excluir candidatos com
 * mesmo assunto de posts recentes (mesma trava das outras lanes).
 */
async function tryRadarCarouselSlot(input: {
  userId: string;
  socialAccountId: string;
  autoPublishMode: string | null;
  scheduledFor: Date;
  recentCaptions: readonly string[];
  /** M-193 — a lane registra aqui o assunto servido, pra o próximo slot do
   *  MESMO run não escolher candidato sobre a mesma notícia. */
  registraAssunto?: (titulo: string) => void;
}): Promise<boolean> {
  try {
    const candidate = await fetchAutoRadarCarouselCandidate(input.userId, input.recentCaptions);
    if (!candidate) {
      logger.info(
        "radar-carousel: sem candidato x-text com 2+ fotos — geração normal de carrossel",
        {
          socialAccountId: input.socialAccountId,
          // [radar] M-185: recentCaptionsCount indica se a trava de assunto estava ativa.
          recentCaptionsCount: input.recentCaptions.length,
        }
      );
      return false;
    }

    // Claim atômico 'new'→'building' (mesmo lock do reel/print/painel):
    // corrida com outro tick/slot do dia ou clique manual nunca monta 2x.
    const claimed = await claimRadarCandidate(candidate.id, input.userId);
    if (!claimed) {
      logger.info(
        "radar-carousel: candidato já reivindicado — geração normal de carrossel",
        { candidateId: candidate.id }
      );
      return false;
    }

    const requestedStatus = radarStatusForMode(
      parseAutoPublishMode(input.autoPublishMode)
    );

    try {
      await assembleTweetPrint.trigger({
        candidateId: candidate.id,
        socialAccountId: input.socialAccountId,
        userId: input.userId,
        ...(candidate.suggestedPhrase
          ? { phrase: candidate.suggestedPhrase }
          : {}),
        requestedStatus,
        scheduledFor: input.scheduledFor.toISOString(),
      });
    } catch (err) {
      await releaseRadarCandidate(candidate.id, input.userId);
      logger.warn(
        "radar-carousel: disparo da montagem falhou — candidato devolvido, geração normal",
        {
          candidateId: candidate.id,
          error: err instanceof Error ? err.message : String(err),
        }
      );
      return false;
    }

    logger.info(
      `radar-carousel: candidato ${candidate.id} usado no slot de carrossel (M-179)`,
      {
        candidateId: candidate.id,
        socialAccountId: input.socialAccountId,
        requestedStatus,
      }
    );
    input.registraAssunto?.(candidate.title ?? "");
    return true;
  } catch (err) {
    logger.warn(
      "radar-carousel: falha inesperada — geração normal de carrossel",
      {
        socialAccountId: input.socialAccountId,
        error: err instanceof Error ? err.message : String(err),
      }
    );
    return false;
  }
}

/**
 * M-119c — tenta preencher UM slot de reel do autopilot com um candidato do
 * radar. Retorna true quando o tweet-reel foi DISPARADO (slot servido); false =
 * o chamador segue o fluxo atual (reel animado v5). NUNCA lança: qualquer erro
 * vira fallback logado — o radar não pode derrubar a geração da conta.
 *
 * Ordem deliberada: frase ANTES do claim — se a frase falhar, o candidato
 * continua 'new' pra curadoria manual no painel (nada pra desfazer).
 *
 * M-185 — `recentCaptions` repassadas ao fetch para excluir candidatos com
 * mesmo assunto de posts recentes. Candidato sobre evento já coberto → null →
 * slot cai no reel animado (geração normal). Caso Jensen Huang / IA aberta.
 */
async function tryRadarAutopilotSlot(input: {
  userId: string;
  socialAccountId: string;
  autoPublishMode: string | null;
  scheduledFor: Date;
  recentCaptions: readonly string[];
  /**
   * M-208 — quantos slots de reel do radar já foram servidos NESTE run.
   * Vira o índice do slot: o primeiro (0) é o de EXPLORAÇÃO e ignora o sinal
   * de desempenho, para o motor não congelar no que já deu certo.
   */
  slotIndex: number;
  /** M-193 — a lane registra aqui o assunto servido, pra o próximo slot do
   *  MESMO run não escolher candidato sobre a mesma notícia. */
  registraAssunto?: (titulo: string) => void;
  /** M-239 — conta do dono sob X_TRENDS_ONLY: só candidato X + vídeo + IA. */
  xTrendsOnly?: boolean;
}): Promise<boolean> {
  try {
    const candidate = await fetchAutoRadarCandidate(
      input.userId,
      input.recentCaptions,
      input.slotIndex,
      input.socialAccountId,
      input.xTrendsOnly ? { xTrendsOnly: true } : undefined
    );
    if (!candidate) {
      logger.info("radar-autopilot: sem candidato utilizável — reel animado", {
        socialAccountId: input.socialAccountId,
        // [radar] M-185: indica se a trava de assunto estava ativa neste slot.
        recentCaptionsCount: input.recentCaptions.length,
      });
      return false;
    }

    // Frase = a sugerida da varredura; ausente (429 na descoberta) → gera UMA
    // agora com o MESMO juiz/prompt (withModelFallback por dentro). Sem frase
    // NUNCA publica clipe de terceiro (a recontextualização é o post).
    // M-159 — os ids fazem a reprova PERSISTIR a nota do juiz (judge_note):
    // o card do /radar mostra a opinião em vez de botão mudo.
    const phrase = await resolveRadarPhrase(candidate, {
      candidateId: candidate.id,
      userId: input.userId,
    });
    if (!phrase) {
      logger.warn(
        "radar-autopilot: candidato sem frase de recontextualização — reel animado",
        { candidateId: candidate.id }
      );
      return false;
    }

    // Claim atômico 'new'→'building' (mesmo lock otimista do painel /radar):
    // corrida com clique manual ou outro slot do dia nunca monta 2x.
    const claimed = await claimRadarCandidate(candidate.id, input.userId);
    if (!claimed) {
      logger.info(
        "radar-autopilot: candidato já reivindicado por outro fluxo — reel animado",
        { candidateId: candidate.id }
      );
      return false;
    }

    // O STATUS da publication respeita o autoPublishMode da conta: auto →
    // 'approved'; manual/gate → 'pending' (ver radarStatusForMode — o
    // quality-gate pontua conteúdo GERADO, não clipe de terceiro).
    const requestedStatus = radarStatusForMode(
      parseAutoPublishMode(input.autoPublishMode)
    );

    try {
      await assembleTweetReel.trigger({
        candidateId: candidate.id,
        phrase,
        socialAccountId: input.socialAccountId,
        userId: input.userId,
        requestedStatus,
        scheduledFor: input.scheduledFor.toISOString(),
      });
    } catch (err) {
      // Rollback do claim (o motor nem chegou a rodar) — mesmo padrão do painel.
      await releaseRadarCandidate(candidate.id, input.userId);
      logger.warn(
        "radar-autopilot: disparo da montagem falhou — candidato devolvido, reel animado",
        {
          candidateId: candidate.id,
          error: err instanceof Error ? err.message : String(err),
        }
      );
      return false;
    }

    logger.info(
      `radar-autopilot: candidato ${candidate.id} usado no slot de reel`,
      {
        candidateId: candidate.id,
        socialAccountId: input.socialAccountId,
        requestedStatus,
        scheduledFor: input.scheduledFor.toISOString(),
      }
    );
    input.registraAssunto?.(candidate.title ?? "");
    return true;
  } catch (err) {
    // Falha inesperada (query do radar etc.) → fallback, nunca derruba a conta.
    logger.warn("radar-autopilot: falha inesperada — reel animado", {
      socialAccountId: input.socialAccountId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

// ============================================================
// M-207 — CASCA DE CRON. O trabalho vive na task NORMAL acima; isto aqui só
// a invoca no horário. Ver o bloco do M-207 na definição da task para o
// porquê da separação (schedules.task não é disparável por API/task, e sem
// isso a guarda diária não conseguiria reexecutar o planejamento).
// ============================================================
export const enqueueForActiveAccountsTask = schedules.task({
  id: "enqueue-for-active-accounts",
  cron: "0 9 * * *", // 06:00 BRT
  run: async () => {
    // Fase 14 (1f) — payload vazio = o planejamento de sempre, para todas as
    // contas (a reposição só existe com `somenteUserId`).
    return await enqueueForActiveAccountsRunTask.triggerAndWait({}).unwrap();
  },
});
