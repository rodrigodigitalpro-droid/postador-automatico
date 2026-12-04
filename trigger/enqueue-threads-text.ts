// trigger/enqueue-threads-text.ts
import { schedules, logger } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { and, eq, desc, inArray } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, subscriptions } from "../src/db/schema.js";
import { hasActiveAccess } from "../src/billing/access.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { accountToClientConfig } from "../src/orchestration/account-to-config.js";
import { generateThreadsTextPost } from "../src/generation/gemini-client.js";
import {
  loadRecentContent,
  summarizeRecentContentForPrompt,
} from "../src/generation/recent-content.js";
import {
  getOrCreateDailyBrief,
  formatMarketBriefForPrompt,
  isStrongNewsBrief,
  todayUTC,
} from "../src/intelligence/market-intel.js";
import {
  scoreContentQuality,
  QUALITY_GATE_THRESHOLD,
  type QualityVerdict,
} from "../src/generation/quality-gate.js";
import { loadThreadsTextPerformance } from "../src/orchestration/performance-loader.js";
import { findNearClonedWinner } from "../src/intelligence/threads-performance.js";
import { decideThreadsTextStatus } from "../src/orchestration/threads-text-gatekeeper.js";
import {
  evaluateGeneratedContent,
  hasHardSlop,
} from "../src/generation/anti-slop-guard.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
// P-0009/T-02 (Playbook §8.18.7) — o gancho do produtor, sem relógio novo.
import { ganchoProdutorThreads } from "../src/brand/gancho-threads.js";
import { produtorPlaybook } from "./produtor-playbook.js";
import { produtorVagas } from "../src/db/schema.js";
import { radarOwnerId } from "../src/orchestration/x-trends-only.js";
import {
  resolveThreadsTextIntervalHours,
  isThreadsTextDue,
  parseThreadsWindow,
  isWithinThreadsWindow,
  THREADS_DUE_SLACK_MS,
} from "../src/orchestration/threads-text-cadence.js";
import { isScheduledDay } from "../src/scheduling/schedule-plan.js";
import {
  xTrendsOnlyFor,
  xTrendsSkipLine,
} from "../src/orchestration/x-trends-only.js";

/**
 * enqueue-threads-text — Opção 2: posts de TEXTO PURO nativos do Threads.
 *
 * Threads é text-first; o fundador quer cadência ALTA de frases de impacto curtas
 * (mais frequente que os posts visuais). Esta task agendada roda DE HORA EM HORA,
 * mas o intervalo EFETIVO é POR CONTA (M-60):
 *   - coluna `threadsTextIntervalHours` do painel (>0) → MANDA (selecionável em /settings)
 *   - senão, fallback global do env `THREADS_TEXT_INTERVAL_HOURS`
 *   - ambos <=0 / ausentes → DESLIGADO (default seguro: nenhum post, nenhum custo)
 * Como o cron roda toda hora, "a cada N horas" é decidido por conta comparando o
 * ÚLTIMO post de texto: só gera se faz >= N horas (controle fino sem redeploy).
 *
 * Elegibilidade (por conta): Instagram ativo (fonte do tom de marca) + dono com
 * plano ativo/trial (paywall) + dono com conta Threads ativa (destino real). O
 * post entra com targetPlatforms=["threads"]; o fan-out (publish-approved) já
 * PULA redes que não aceitam "text" e resolve a conta Threads do dono.
 *
 * Status segue o autoPublishMode da conta com o PORTEIRO M-135 por cima: o
 * quality-gate roda em auto E gate (manual = humano revisa tudo); reprovado
 * ganha 1 auto-conserto dirigido e, se continuar abaixo do teto, NUNCA publica
 * sozinho (pending com notas "[Editor de texto]"). O prompt recebe o bloco
 * <threads_performance> (ganchos reais de melhor/pior engajamento da conta —
 * loop de melhoria contínua). Erros são isolados POR CONTA.
 */
export const enqueueThreadsTextTask = schedules.task({
  id: "enqueue-threads-text",
  cron: "0 * * * *", // toda hora; o intervalo real vem da conta (painel) + env + último post
  // M-135/M-137 (review) — o pior caso da escada (gera → julga → conserta →
  // re-julga → fresca → julga) sob backoff de 429 (até ~165s por chamada)
  // estoura 600s. 900s + orçamento de tempo por run (abaixo): os passos
  // OPCIONAIS da escada são pulados quando o run já consumiu muito relógio —
  // a decisão terminal continua acontecendo com o que já foi produzido.
  maxDuration: 900,
  run: async () => {
    const runStartMs = Date.now();

    // P-0009/T-02 (Playbook §8.18.7) — O GANCHO DO PRODUTOR vem ANTES da
    // janela, da saída sem cadência e do pulo da conta sem cadência: a vaga
    // de Threads Demo (terça e quinta, 8 h) dispara a task produtor-playbook
    // até 1 h antes. Só a conta do dono, com OWNER_REGIME=playbook e
    // parametros_marca válido. NUNCA interrompe o run: dentro do gancho, toda
    // falha vira 1 linha [produtor] no log.
    try {
      await ganchoProdutorThreads({
        agora: new Date(),
        async listarContas() {
          const dono = radarOwnerId();
          if (!dono) return [];
          return db
            .select({ id: socialAccounts.id, userId: socialAccounts.userId, parametrosMarca: socialAccounts.parametrosMarca })
            .from(socialAccounts)
            .where(
              and(
                eq(socialAccounts.userId, dono),
                eq(socialAccounts.platform, "instagram"),
                eq(socialAccounts.isActive, true)
              )
            );
        },
        async vagaExiste(socialAccountId, rede, dataBrt, vaga) {
          const [v] = await db
            .select({ id: produtorVagas.id })
            .from(produtorVagas)
            .where(
              and(
                eq(produtorVagas.socialAccountId, socialAccountId),
                eq(produtorVagas.rede, rede),
                eq(produtorVagas.dataBrt, dataBrt),
                eq(produtorVagas.vaga, vaga)
              )
            )
            .limit(1);
          return Boolean(v);
        },
        async disparar({ idempotencyKey, ...payload }) {
          await produtorPlaybook.trigger(payload, { idempotencyKey });
        },
        log: (linha) => logger.warn(linha),
      });
    } catch (err) {
      logger.warn(`[produtor] gancho falhou fora do esperado, o run segue: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Passos opcionais da escada só rodam com folga de relógio (review):
    // conserto (2 chamadas) até 8min de run; fresca (2 chamadas) até 6min.
    const elapsedMs = () => Date.now() - runStartMs;
    const CONSERTO_DEADLINE_MS = 8 * 60 * 1000;
    const FRESH_DEADLINE_MS = 6 * 60 * 1000;

    // M-141 (cérebro viral) — JANELA DE MANHÃ do Threads: fora dela o cron
    // inteiro pula (o post sai na manhã seguinte). Medido: noite underperforma
    // TODOS os dias no Threads (inverso do IG) e post >24h some do For You.
    // Override: env THREADS_TEXT_WINDOW="H-H" em BRT ("0-24" desliga o gate).
    const window = parseThreadsWindow(process.env.THREADS_TEXT_WINDOW);
    if (!isWithinThreadsWindow(new Date(), window)) {
      logger.info(
        "enqueue-threads-text: fora da janela de manhã do Threads (M-141) — pulando o ciclo",
        { janelaBRT: `${window[0]}h-${window[1]}h` }
      );
      return { disabled: false, enqueued: 0, skipped: 0, outsideWindow: true };
    }
    const envInterval = Number(process.env.THREADS_TEXT_INTERVAL_HOURS ?? 0);

    // Fontes do tom de marca = contas Instagram ativas.
    const accounts = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "instagram")
        )
      );
    if (accounts.length === 0) {
      return { disabled: false, enqueued: 0, skipped: 0 };
    }

    // Intervalo efetivo por conta (coluna do painel > 0, senão env). 0 = desligada.
    const intervalByAccount = new Map<string, number>();
    for (const a of accounts) {
      const hrs = resolveThreadsTextIntervalHours(
        a.threadsTextIntervalHours,
        envInterval
      );
      if (hrs > 0) intervalByAccount.set(a.id, hrs);
    }
    if (intervalByAccount.size === 0) {
      logger.info(
        "enqueue-threads-text: desligado (nenhuma conta com cadência no painel nem env)"
      );
      return { disabled: true, enqueued: 0, skipped: 0 };
    }

    const ownerIds = [...new Set(accounts.map((a) => a.userId))];

    // Paywall: só donos com plano ativo/trial.
    const now = new Date();
    const subs = await db
      .select({
        userId: subscriptions.userId,
        status: subscriptions.status,
        trialEndsAt: subscriptions.trialEndsAt,
      })
      .from(subscriptions)
      .where(inArray(subscriptions.userId, ownerIds));
    const entitled = new Set(
      subs.filter((s) => hasActiveAccess(s, now)).map((s) => s.userId)
    );

    // Destino: donos que têm conta Threads ATIVA (senão não há onde publicar).
    const threadsAccounts = await db
      .select({ userId: socialAccounts.userId })
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.isActive, true),
          eq(socialAccounts.platform, "threads")
        )
      );
    const hasThreads = new Set(threadsAccounts.map((a) => a.userId));

    let enqueued = 0;
    let skipped = 0;

    for (const account of accounts) {
      try {
        const intervalHours = intervalByAccount.get(account.id);
        if (!intervalHours) {
          skipped++; // cadência de texto desligada nesta conta
          continue;
        }
        if (!entitled.has(account.userId)) {
          skipped++;
          continue;
        }
        // M-239 — X_TRENDS_ONLY: a conta do dono não gera Threads texto
        // automático (o tweet-reel do X continua indo ao Threads pelo fan-out
        // do publish-approved — é o mesmo post). Corte antes da chamada de IA.
        if (xTrendsOnlyFor(account.userId)) {
          skipped++;
          logger.info(xTrendsSkipLine("threads-texto"), {
            socialAccountId: account.id,
          });
          continue;
        }
        if (!hasThreads.has(account.userId)) {
          skipped++; // dono não conectou o Threads → nada a fazer
          continue;
        }
        // M-68 #3 — respeita os DIAS da agenda (igual ao autopilot visual em
        // enqueue-for-active-accounts). Sem isto, o texto puro saía em dias que
        // o usuário pausou via scheduleDays.
        if (!isScheduledDay(account.scheduleDays)) {
          skipped++;
          continue;
        }

        // AUD-F7 — âncora da cadência = último post PUBLICADO (publishedAt), não
        // createdAt. PORQUÊ: um post aprovado com ATRASO (criado 8h, publicado
        // 14h) contava como "8h" e o próximo texto saía colado no das 14h. Ancorar
        // no publishedAt real espaça de fato os posts. Posts nunca publicados
        // (status != 'published', logo publishedAt NULL) NÃO contam pra cadência —
        // por isso filtramos status='published' e ordenamos por desc(publishedAt).
        const [last] = await db
          .select({ publishedAt: publications.publishedAt })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              eq(publications.format, "text"),
              eq(publications.status, "published")
            )
          )
          .orderBy(desc(publications.publishedAt))
          .limit(1);
        // Decisão pura (testável) — ver isThreadsTextDue em threads-text-cadence.
        // review M-141 — folga de 55min mata o drift de +1h/dia do cron horário
        // (sem ela, intervalo 24h + janela da manhã furava 1 dia a cada ~10).
        if (
          !isThreadsTextDue(
            last?.publishedAt,
            intervalHours,
            now,
            THREADS_DUE_SLACK_MS
          )
        ) {
          skipped++;
          continue;
        }

        // M-135 (review, achado ALTO) — post de texto CRIADO recentemente
        // também conta pro intervalo, qualquer que seja o status. Sem isto, um
        // post SEGURADO pelo porteiro (pending, nunca publica → publishedAt
        // null) re-armava o cron TODA hora: até 4 chamadas Gemini/hora/conta
        // (~19% da cota/dia) + fila inundada de pendings. 1 SELECT, custo zero
        // de IA. A âncora de publishedAt (AUD-F7) segue valendo por cima.
        const [lastCreated] = await db
          .select({ createdAt: publications.createdAt })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, account.id),
              eq(publications.format, "text")
            )
          )
          .orderBy(desc(publications.createdAt))
          .limit(1);
        if (
          !isThreadsTextDue(
            lastCreated?.createdAt,
            intervalHours,
            now,
            THREADS_DUE_SLACK_MS
          )
        ) {
          skipped++;
          continue;
        }

        const { config, skipReason } = accountToClientConfig(account);
        if (!config) {
          skipped++;
          logger.warn("enqueue-threads-text: conta pulada", {
            socialAccountId: account.id,
            reason: skipReason,
          });
          continue;
        }
        const parsed = ClientConfigSchema.safeParse(config);
        if (!parsed.success) {
          skipped++;
          continue;
        }

        // Anti-repetição de tópico: ganchos recentes da conta → não repetir
        // (essencial na cadência alta do texto puro). Degradação graciosa.
        const recentContent = summarizeRecentContentForPrompt(
          await loadRecentContent(account.id)
        );

        // M-72 — PULSO DE MERCADO (grounded, M-34): ancora o post no que está
        // acontecendo HOJE na IA (mata o "2024"/genérico). Mesma infra do visual,
        // CACHEADA por nicho/dia (quase sempre cache hit = custo zero). best-effort.
        let marketPulse: string | undefined;
        let newsMode = false;
        try {
          const brief = await getOrCreateDailyBrief(parsed.data.nicho);
          if (brief) {
            // M-90 — quando há NOTÍCIA REAL quente (lançamento/evento/treta), ela
            // é o TEMA do post (newsMode), não tempero — mata o "Verão da IA". O
            // getOrCreateDailyBrief já reusa um brief recente com fato real quando
            // o do dia caiu no fallback sazonal, então newsMode volta a ligar.
            // M-109 #controle-de-marca — o CLIENTE controla o trendjacking. Este
            // caminho ligava o newsMode SEM gate nenhum (ao contrário do visual em
            // generate-content); agora respeita trendjackingEnabled da conta:
            // desligado → sem news mode E sem os ângulos de trend amplo (filtro no
            // format, pois o brief é cacheado por nicho). Brand-safety segue sempre.
            const trendjackingOn = parsed.data.trendjackingEnabled !== false;
            newsMode = trendjackingOn && isStrongNewsBrief(brief);
            marketPulse = formatMarketBriefForPrompt(brief, newsMode, {
              allowBroadTrends: trendjackingOn,
            });
          }
        } catch {
          // pulso nunca derruba o cron — sem ele, o prompt cai no modo "sem data/sem número inventado"
        }

        // M-135 — LOOP DE ENGAJAMENTO: ganchos REAIS de melhor/pior desempenho
        // da conta calibram o próximo post (bloco <threads_performance>). Só
        // emite com amostra suficiente; nunca lança (null = sem bloco).
        const threadsPerformance = await loadThreadsTextPerformance(account.id);

        // Geração do post de texto (1 chamada; o refino só acontece se o
        // porteiro reprovar — auto-conserto abaixo). M-72: dateISO mata o ano
        // de memória; variationSeed varia ângulo+molde entre posts/dia.
        // M-90: newsMode liga o <news_directive> (notícia = tema).
        let content = await generateThreadsTextPost(
          parsed.data,
          marketPulse,
          recentContent || undefined,
          { dateISO: todayUTC(now), variationSeed: now.getTime() },
          newsMode,
          threadsPerformance?.block
        );

        // M-70 — TRAVA ANTI-SLOP: o texto puro é a cadência MAIS ALTA → o piso
        // determinístico é ainda mais importante aqui. Violação dura (CTA
        // desonesta / clichê) nunca auto-publica.
        let slop = evaluateGeneratedContent(content);

        const mode = account.autoPublishMode ?? "manual";

        // M-93 — piloto automático NÃO enfileira post com violação DURA
        // (oferta/material/URL inventados): DESCARTA antes de gastar o juiz (o
        // fundador não revisa no piloto total e não quer post falso na fila).
        if (mode === "auto" && hasHardSlop(slop)) {
          logger.warn(
            "enqueue-threads-text: post DESCARTADO (slop duro no piloto automático)",
            { socialAccountId: account.id, violations: slop.hardViolations }
          );
          skipped++;
          continue;
        }

        // M-135 — PORTEIRO UNIVERSAL: o quality-gate agora roda em auto E gate
        // (antes: só gate — em auto NENHUM juiz de IA olhava o post que ia pro
        // ar sozinho). Manual segue sem juiz (humano revisa tudo, poupa cota).
        let verdict: QualityVerdict | null = null;
        if (mode === "auto" || mode === "gate") {
          verdict = await scoreContentQuality(content, parsed.data.nicho);

          // M-135 — AUTO-CONSERTO 1x (espelho do retry dirigido do Editor
          // Visual): reprovou → UMA reescrita com o texto reprovado + as notas
          // acionáveis do juiz → re-julga → fica com a MELHOR versão. Falha em
          // qualquer passo mantém a original (a reescrita é bônus, nunca risco).
          // Sem notas acionáveis (parse tolerante pode devolver ""), a
          // reescrita seria um regen às cegas — pula e poupa 2 chamadas (review).
          if (
            verdict &&
            verdict.score < QUALITY_GATE_THRESHOLD &&
            verdict.notes.trim().length > 0 &&
            elapsedMs() < CONSERTO_DEADLINE_MS
          ) {
            try {
              const rewritten = await generateThreadsTextPost(
                parsed.data,
                marketPulse,
                recentContent || undefined,
                {
                  dateISO: todayUTC(now),
                  variationSeed: now.getTime() + 1,
                  critique: {
                    notes: verdict.notes,
                    previousCaption: content.caption,
                  },
                },
                newsMode,
                threadsPerformance?.block
              );
              const rewrittenSlop = evaluateGeneratedContent(rewritten);
              // Reescrita com slop duro nunca substitui (piso determinístico);
              // reescrita IDÊNTICA à original não merece re-julgamento (review).
              if (
                !hasHardSlop(rewrittenSlop) &&
                rewritten.caption.trim() !== content.caption.trim()
              ) {
                const second = await scoreContentQuality(
                  rewritten,
                  parsed.data.nicho
                );
                if (second && second.score > verdict.score) {
                  logger.info(
                    "enqueue-threads-text: auto-conserto MELHOROU a nota",
                    {
                      socialAccountId: account.id,
                      before: verdict.score,
                      after: second.score,
                    }
                  );
                  content = rewritten;
                  slop = rewrittenSlop;
                  verdict = second;
                }
              }
            } catch (err) {
              logger.warn(
                "enqueue-threads-text: auto-conserto falhou (mantém a versão original)",
                {
                  socialAccountId: account.id,
                  error: err instanceof Error ? err.message : String(err),
                }
              );
            }
          }

          // M-137 — AGENDA NUNCA FURA (mandato do fundador): no piloto
          // automático, ainda abaixo do teto após o conserto → UMA geração
          // FRESCA (ângulo/molde novos, seed diferente) e fica a MELHOR das
          // tentativas. Modo gate NÃO entra aqui: o gate é a escolha explícita
          // do usuário de revisar pessoalmente o que ficou abaixo do teto.
          if (
            mode === "auto" &&
            verdict &&
            verdict.score < QUALITY_GATE_THRESHOLD &&
            elapsedMs() < FRESH_DEADLINE_MS
          ) {
            try {
              const fresh = await generateThreadsTextPost(
                parsed.data,
                marketPulse,
                recentContent || undefined,
                { dateISO: todayUTC(now), variationSeed: now.getTime() + 2 },
                newsMode,
                threadsPerformance?.block
              );
              const freshSlop = evaluateGeneratedContent(fresh);
              if (
                !hasHardSlop(freshSlop) &&
                fresh.caption.trim() !== content.caption.trim()
              ) {
                const freshVerdict = await scoreContentQuality(
                  fresh,
                  parsed.data.nicho
                );
                if (freshVerdict && freshVerdict.score > verdict.score) {
                  logger.info(
                    "enqueue-threads-text: M-137 — geração fresca MELHOROU a nota",
                    {
                      socialAccountId: account.id,
                      before: verdict.score,
                      after: freshVerdict.score,
                    }
                  );
                  content = fresh;
                  slop = freshSlop;
                  verdict = freshVerdict;
                }
              }
            } catch (err) {
              logger.warn(
                "enqueue-threads-text: M-137 — geração fresca falhou (segue com a melhor até aqui)",
                {
                  socialAccountId: account.id,
                  error: err instanceof Error ? err.message : String(err),
                }
              );
            }
          }
        }

        // Decisão de status PURA (testável) — reprovado nunca publica sozinho;
        // juiz indisponível: fail-open no auto, fail-closed no gate.
        const decision = decideThreadsTextStatus({
          mode,
          verdictScore: verdict?.score ?? null,
          threshold: QUALITY_GATE_THRESHOLD,
          hardSlop: hasHardSlop(slop),
        });
        let status = decision.status;
        const qualityScore = verdict?.score ?? null;
        let qualityNotes = verdict
          ? decision.heldByEditor
            ? `[Editor de texto] ${verdict.notes}`
            : verdict.notes
          : null;
        if (decision.heldByEditor && !hasHardSlop(slop)) {
          // M-137 — AGENDA NUNCA FURA: a melhor das até 3 tentativas PUBLICA
          // mesmo abaixo do teto (o piso determinístico anti-slop cada
          // candidata mantida já passou). O juiz vira SELETOR do melhor, não
          // bloqueador — regra do fundador: "em hipótese alguma o postador
          // pode deixar de postar o número de postagens definidas". A guarda
          // anti-clone (abaixo) ainda pode reter (linha da diversidade).
          status = "approved";
          qualityNotes =
            `[Editor de texto] nota ${verdict?.score ?? "?"}/100 abaixo do teto — publicada a MELHOR de até 3 tentativas (agenda nunca fura). ${verdict?.notes ?? ""}`.trim();
          logger.warn(
            "enqueue-threads-text: M-137 — publicando a melhor tentativa mesmo abaixo do teto (agenda nunca fura)",
            { socialAccountId: account.id, score: verdict?.score ?? null }
          );
        } else if (decision.heldByEditor) {
          logger.warn(
            "enqueue-threads-text: post SEGURADO pelo porteiro (slop duro residual)",
            { socialAccountId: account.id, score: verdict?.score ?? null }
          );
        }

        // M-135 (review) — GUARDA ANTI-CLONE determinística: os vencedores do
        // <threads_performance> são re-injetados em TODA geração (alvo
        // permanente de cópia, e o <recent_content> só cobre os ~10 últimos
        // por recência). Se o modelo desobedecer o "NEVER copy" e devolver um
        // quase-clone de vencedor, o post nunca sobe sozinho — fila humana.
        if (status === "approved" && threadsPerformance) {
          const cloned = findNearClonedWinner(
            content.caption,
            threadsPerformance.winnerCaptions
          );
          if (cloned) {
            status = "pending";
            qualityNotes =
              `[Editor de texto] quase-clone de um post vencedor anterior — reformule o ângulo. ${qualityNotes ?? ""}`.trim();
            logger.warn(
              "enqueue-threads-text: post SEGURADO (quase-clone de post vencedor)",
              { socialAccountId: account.id }
            );
          }
        }

        // M-125 — aplica as hashtags saneadas (genéricas fora + teto, M-233: 5) na
        // linha publicada. O report sempre as calculou, mas era só consultivo:
        // a linha gravava as tags CRUAS da IA. Texto do Threads raramente tem
        // hashtag, mas quando tem, a mesma política vale.
        const publishContent =
          slop.removedHashtags.length > 0 || slop.overflowHashtags.length > 0
            ? { ...content, hashtags: slop.cleanedHashtags }
            : content;

        const row = buildPublicationRow({
          id: randomUUID(),
          userId: parsed.data.userId!,
          socialAccountId: parsed.data.socialAccountId!,
          generatedContent: publishContent,
          produced: { format: "text" },
          status,
          qualityScore,
          qualityNotes,
          targetPlatforms: ["threads"], // texto puro só vai pro Threads
        });
        await db.insert(publications).values(row);
        enqueued++;
        logger.info("enqueue-threads-text: post de texto enfileirado", {
          socialAccountId: account.id,
          status,
        });
      } catch (error) {
        skipped++;
        logger.error("enqueue-threads-text: falha ao processar conta", {
          socialAccountId: account.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const result = { disabled: false, accountsProcessed: accounts.length, enqueued, skipped };
    logger.info("enqueue-threads-text: concluído", result);
    return result;
  },
});
