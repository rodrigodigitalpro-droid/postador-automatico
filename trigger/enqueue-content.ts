// trigger/enqueue-content.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID, createHash } from "crypto";
import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { GeneratedContentSchema } from "../src/schemas/generated-content.js";
import { produceMedia } from "../src/orchestration/produce-media.js";
// M-220 — checagem pré-geração (mesmo veredito do 'none' do produce-media).
import { pregenBlockedReason } from "../src/orchestration/slot-material.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
import { parseAutoPublishMode } from "../src/orchestration/auto-publish-mode.js";
import { buildTrackedLink } from "../src/intelligence/utm.js";
import { resolveDmFunnel } from "../src/engagement/comment-dm.js";
// P-0008/T-05 (passo 6) — o convite da marca, por conta (RB82, RB84 a RB86).
import { lerSocialSelling } from "../src/engagement/social-selling-config.js";
import { resolverConvite } from "../src/engagement/dm-invite.js";
import {
  scoreContentQuality,
  QUALITY_GATE_THRESHOLD,
} from "../src/generation/quality-gate.js";
import {
  evaluateGeneratedContent,
  hasHardSlop,
  sanitizeHashtags,
} from "../src/generation/anti-slop-guard.js";
import {
  applyVisualQaToPublication,
  verdictHasBlockingIssue,
} from "../src/generation/visual-qa.js";
import { db } from "../src/db/client.js";
import { publications, socialAccounts, users } from "../src/db/schema.js";
import { sendEmail } from "../src/notifications/resend.js";
import {
  generateContentTask,
  type GenerateContentResult,
} from "./generate-content.js";
import { imageTask } from "./image-task.js";
import { carouselTask } from "./carousel-task.js";
import { videoTask } from "./video-task.js";

/**
 * enqueue-content — Fluxo SaaS: geração → FILA (pending).
 *
 * Gera conteúdo, produz a mídia (via helper produce-media) e INSERE uma linha
 * em `publications` com status='pending'. NÃO publica — a publicação ocorre
 * depois que o usuário aprova no dashboard (status='approved'), via
 * publish-approved.
 *
 * Payload:
 *   clientConfig: unknown — validado via ClientConfigSchema; exige userId e
 *     socialAccountId presentes (esta task é do fluxo SaaS multi-tenant).
 *   recentFormats?: string[] — hint de diversificação para generate-content.
 *   scheduledFor?: string — ISO 8601; quando publicar (gravado na linha).
 *
 * Returns: { publicationId, format }
 */
/**
 * review M-137 — id determinístico por RUN (estável entre attempts do retry do
 * Trigger.dev): um crash pós-INSERT re-executa o run inteiro e o randomUUID()
 * por attempt criava uma SEGUNDA linha pro mesmo slot (que em modo auto podia
 * virar publicação DUPLICADA). sha1(run id) no formato UUID +
 * onConflictDoNothing no INSERT = no máximo 1 linha por run, por construção.
 */
function stableUuidFromRunId(runId: string): string {
  const h = createHash("sha1").update(`publication:${runId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * review M-137 — flip GUARDADO da 1ª tentativa do slot pra 'approved':
 *   • só se ainda 'pending' (decisão humana NUNCA é sobrescrita);
 *   • só se a linha ainda é a MESMA da 1ª tentativa (fence por triggerRunId —
 *     o "Regenerar" in-place W-36 sobrescreve a coluna e o flip vira no-op,
 *     nunca aprovando conteúdo que o usuário pediu pra revisar).
 * Nunca lança (falha → a 1ª segue na fila humana, caminho seguro).
 */
async function flipFirstAttemptToApproved(
  first: { firstPublicationId: string; firstTriggerRunId: string },
  userId: string,
  why: string
): Promise<void> {
  try {
    const flipped = await db
      .update(publications)
      .set({
        status: "approved",
        qualityNotes: sql`COALESCE(${publications.qualityNotes}, '') || ' [Agenda nunca fura] aprovada como a melhor tentativa do slot.'`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(publications.id, first.firstPublicationId),
          eq(publications.userId, userId),
          eq(publications.status, "pending"),
          eq(publications.triggerRunId, first.firstTriggerRunId)
        )
      )
      .returning({ id: publications.id });
    logger.warn(
      `enqueue-content: M-137 — 1ª tentativa do slot aprovada (${why})`,
      {
        firstPublicationId: first.firstPublicationId,
        flipped: flipped.length > 0,
      }
    );
  } catch (err) {
    logger.error(
      "enqueue-content: M-137 — flip da 1ª tentativa falhou (fica na fila humana)",
      { error: err instanceof Error ? err.message : String(err) }
    );
  }
}

export const enqueueContentTask = task({
  id: "enqueue-content",
  // M-150 — GERAÇÃO SERIALIZADA POR CONTA: caso real 17/07, dois posts sobre
  // "resumir PDF com Gemini" nasceram com 36s de diferença em runs PARALELOS
  // — o anti-repetição (loadRecentContent) do 2º leu o banco ANTES do INSERT
  // do 1º. Com concurrencyLimit 1 + concurrencyKey por conta (passada pelos
  // callers), o 2º slot só gera depois do 1º inserir → o recentContent o vê.
  // Contas diferentes NÃO se bloqueiam (fila por key).
  queue: { concurrencyLimit: 1 },
  // M-136/M-137 (review) — o juiz agora tem escada de quota (45-165s de
  // backoff) e o run pode conter gate + juiz visual: o default de 300s ficou
  // borderline. Mesmo teto do generate-content.
  maxDuration: 600,
  retry: {
    maxAttempts: 2,
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (
    payload: {
      clientConfig: unknown;
      recentFormats?: string[];
      scheduledFor?: string;
      /** v4.3 — redes-padrão do autopilot para ESTE post (null → instagram). */
      targetPlatforms?: string[];
      /**
       * W-36 — regeneração IN-PLACE: quando presente, REESCREVE esta publicação
       * (UPDATE na mesma linha) em vez de inserir uma nova. Usado pelo botão
       * Regenerar via regenerate-for-account.
       */
      replacePublicationId?: string;
      /**
       * W-39 — geração sob demanda ("Gerar agora"): força status 'pending'
       * (pula o autopilot) pra o usuário SEMPRE revisar o que pediu, nunca
       * publicar sozinho.
       */
      forcePending?: boolean;
      /**
       * M-69 — formato decidido pelo autopilot (rodízio que garante reels).
       * Quando presente, força a geração nesse formato ("image"|"carousel"|
       * "video"); ausente = o modelo escolhe (regeneração / gerar-agora).
       */
      forceFormat?: string;
      /**
       * M-104b — POST SOB MEDIDA: rascunho já pronto (GeneratedContent válido).
       * Quando presente, PULA a geração por IA e usa este conteúdo direto — serve
       * o "poste ESTE assunto agora" (notícia quente verificada, aprovada pelo
       * fundador). Passa pela MESMA produção de mídia (fotos coerentes por slide)
       * e vai pra fila. Combina com forcePending (sempre 'pending' pra revisão).
       */
      providedContent?: unknown;
      /**
       * M-137 — RETRY DE SLOT (regra "agenda nunca fura"): presente quando este
       * run é a 2ª tentativa do MESMO slot do dia, disparada após o Editor
       * Visual reprovar a 1ª em modo auto. Carrega o contexto da 1ª pro
       * desempate terminal (melhor-de-2 por scroll-stopper). A retentativa
       * NUNCA dispara outra (bounded por construção).
       */
      visualRetry?: {
        firstPublicationId: string;
        firstScrollStopper: number;
        firstHadBlocking: boolean;
        /** review M-137 — a 1ª foi retida TAMBÉM pelo piso anti-slop (M-70)?
         *  Tratado como bloqueante no flip: slop duro nunca publica sozinho. */
        firstHadHardSlop: boolean;
        /** review M-137 — fence anti-corrida com o "Regenerar" (W-36): o flip
         *  só acontece se a linha ainda carrega o triggerRunId da 1ª tentativa
         *  (a regeneração in-place sobrescreve a coluna → flip vira no-op). */
        firstTriggerRunId: string;
      };
    },
    { ctx }
  ) => {
    // === Step 0: Validar clientConfig ===
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const clientConfig = configResult.data;

    // Fluxo SaaS exige identidade do dashboard.
    if (!clientConfig.userId || !clientConfig.socialAccountId) {
      throw new AbortTaskRunError(
        "enqueue-content requer clientConfig.userId e clientConfig.socialAccountId (fluxo SaaS)."
      );
    }

    logger.info("enqueue-content iniciado", {
      clientId: clientConfig.clientId,
      userId: clientConfig.userId,
      socialAccountId: clientConfig.socialAccountId,
    });

    // === Step 1: Geração de conteúdo (ou rascunho pronto — M-104b) ===
    let generatedContent: GenerateContentResult;
    if (payload.providedContent !== undefined) {
      // M-104b — POST SOB MEDIDA: valida o rascunho fornecido e pula a IA. O
      // conteúdo é responsabilidade do chamador (fundador aprovou); segue o MESMO
      // caminho de produção + fila. editorial/quality ficam ausentes (ok).
      const parsedProvided = GeneratedContentSchema.safeParse(
        payload.providedContent
      );
      if (!parsedProvided.success) {
        // AUD-F8 item 4 — o post SOB MEDIDA (M-104b) foi rejeitado na validação.
        // Além de abortar, AVISA o dono por e-mail: o fundador pediu "poste ESTE
        // assunto agora" e sem o e-mail a rejeição sumiria só no log do Trigger.
        // Best-effort e gated por RESEND_API_KEY (nunca derruba o abort abaixo).
        const errorSummary = parsedProvided.error.issues
          .map((i) => `${i.path.join(".") || "(raiz)"}: ${i.message}`)
          .join("; ");
        await notifyProvidedContentRejected(
          clientConfig.userId,
          clientConfig.clientId,
          errorSummary
        ).catch((e) => {
          logger.warn("enqueue-content: falha ao notificar rejeição por e-mail", {
            error: e instanceof Error ? e.message : String(e),
          });
        });
        throw new AbortTaskRunError(
          `providedContent inválido: ${parsedProvided.error.message}`
        );
      }
      // GeneratedContent é atribuível a GenerateContentResult (editorial/quality
      // são opcionais → ausentes aqui). O caminho forcePending pula o gate que
      // leria .quality, e buildPublicationRow trata editorial ausente como null.
      generatedContent = parsedProvided.data;
      logger.info("enqueue-content: usando providedContent (post sob medida)", {
        clientId: clientConfig.clientId,
        format: generatedContent.format,
      });
    } else {
      // M-220 — formato forçado que o produce-media vai recusar ('none' do
      // M-187) não chega a gastar LLM: cobre o "Gerar agora" do painel e as
      // retentativas que vêm com forceFormat. Mesmo resultado do 'none' de
      // hoje (nenhuma publicação), só que antes do generate-content.
      // PREGEN_PRODUCIBLE_CHECK=off volta a gerar antes de checar.
      const pregenBlocked = pregenBlockedReason(payload.forceFormat);
      if (pregenBlocked) {
        logger.info(
          "enqueue-content: M-220 — formato sem material real; geração não executada (nenhuma publicação criada)",
          {
            clientId: clientConfig.clientId,
            formatoPretendido: payload.forceFormat,
            motivo: pregenBlocked,
          }
        );
        return {
          ok: true as const,
          skipped: true as const,
          reason: pregenBlocked,
        };
      }

      const generateResult = await generateContentTask.triggerAndWait({
        clientConfig: payload.clientConfig,
        recentFormats: payload.recentFormats,
        forceFormat: payload.forceFormat,
      });

      if (!generateResult.ok) {
        logger.error("enqueue-content: generate-content falhou", {
          clientId: clientConfig.clientId,
          error: generateResult.error,
        });
        throw new Error(
          `generate-content falhou: ${JSON.stringify(generateResult.error)}`
        );
      }

      generatedContent = generateResult.output as GenerateContentResult;
    }
    const editorial = generatedContent.editorial;

    // === M-93: DESCARTE no piloto automático ANTES de gastar mídia ===
    // Conteúdo com violação DURA (oferta/material inexistente, URL inventada,
    // clichê de IA) NÃO é enfileirado no modo 'auto' — o fundador não quer a
    // fila com post falso e não revisa no piloto total. Manual/gate seguem o
    // fluxo normal (vão pra 'pending' e o humano revisa). Geração sob demanda
    // (forcePending) e regeneração (replacePublicationId) NÃO descartam.
    if (!payload.replacePublicationId && !payload.forcePending) {
      const [acctMode] = await db
        .select({ mode: socialAccounts.autoPublishMode })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, clientConfig.socialAccountId))
        .limit(1);
      // AUD-F8 — parser tipado: modo desconhecido na coluna → 'manual' + warn.
      if (parseAutoPublishMode(acctMode?.mode) === "auto") {
        const earlySlop = evaluateGeneratedContent(generatedContent);
        if (hasHardSlop(earlySlop)) {
          logger.warn(
            "enqueue-content: conteúdo DESCARTADO (slop duro no piloto automático) — não enfileira post falso",
            { clientId: clientConfig.clientId, violations: earlySlop.hardViolations }
          );
          // review M-137 — o descarte da RETENTATIVA não pode zerar o slot:
          // se a 1ª tentativa é elegível (sem issue bloqueante nem slop duro),
          // ela publica no lugar (mesmo flip guardado do desempate terminal).
          if (
            payload.visualRetry &&
            !payload.visualRetry.firstHadBlocking &&
            !payload.visualRetry.firstHadHardSlop
          ) {
            await flipFirstAttemptToApproved(
              payload.visualRetry,
              clientConfig.userId,
              "retentativa descartada por slop duro"
            );
          }
          return { skipped: true as const, reason: "hard-slop" };
        }
      }
    }

    // === Step 2: Produção de mídia (helper reutilizável — Parte 4) ===
    // M-140 — a trilha é POLÍTICA POR REDE (mata o "muteMusic global" do
    // M-139/M-143 que nivelava por baixo): o video-task renderiza o master
    // limpo (YouTube, anti-Content ID) e mixa a variante COM música em
    // pós-processo (IG/Threads/TikTok — decisão do fundador: uma rede nunca
    // degrada a outra). O publicador entrega a variante certa por alvo
    // (resolvePublishMediaUrl).
    const produced = await produceMedia(
      generatedContent,
      clientConfig,
      payload.clientConfig,
      {
        imageTask: (p) => imageTask.triggerAndWait(p),
        carouselTask: (p) => carouselTask.triggerAndWait(p),
        videoTask: (p) => videoTask.triggerAndWait(p),
      },
      logger,
      // targets ausentes OU vazios → o publish cai no fallback ["instagram"]
      // (parseTargetPlatforms); a produção usa o MESMO fallback pra política
      // de trilha não divergir do destino real (review M-140: [] atravessava
      // o ?? e produzia reel sem música que publicava no IG).
      {
        targetPlatforms: payload.targetPlatforms?.length
          ? payload.targetPlatforms
          : ["instagram"],
      }
    );

    // === Step 2.2 (M-187): SEM MATERIAL REAL → NÃO CRIA PUBLICAÇÃO ===
    // Mandato do fundador (27/07): "não quero mais esse modelo cru de
    // carrosséis e reels que já se provaram fracassados, não repita esse tipo
    // de criação genérica em hipótese alguma".
    //
    // O produce-media devolve 'none' quando o formato exigiria INVENTAR um
    // visual (carrossel tipográfico de gradiente, imagem gerada do zero, reel
    // sem vídeo real). Aqui o slot MORRE em silêncio deliberado: nenhuma
    // publication é criada, nada aparece na fila pro humano triar, e o log diz
    // o motivo. É a inversão consciente do "agenda nunca fura" (M-137) para
    // "qualidade nunca cai" — publicar genérico derruba o alcance médio da
    // conta (dados: 0-3 curtidas no genérico vs 25-38 no reel com vídeo real),
    // então o slot vazio é o resultado MELHOR, não uma falha.
    //
    // ONDE O SLOT AINDA É PREENCHIDO: o radar-first (M-167/M-179) roda ANTES
    // deste caminho no enqueue-for-active-accounts — quando há candidato com
    // material real, ele já virou post e este código nem executa.
    if (produced.format === "none") {
      logger.info(
        "enqueue-content: M-187 — slot sem material real; nenhuma publicação criada",
        {
          clientId: clientConfig.clientId,
          formatoPretendido: generatedContent.format,
          motivo: produced.reason,
        }
      );
      return {
        ok: true as const,
        skipped: true as const,
        reason: produced.reason,
      };
    }

    // === Step 2.5 (M-166): LEGENDA AUTO-CORRIGIDA pelo Editor Visual ===
    // O carousel-task pode ter reescrito a legenda aplicando as notas do juiz
    // (tease-sem-entrega/cta-dupla — o retry de imagem não as conserta). A
    // substituição acontece AQUI, antes dos appends do motor (DM/links), do
    // gate e do INSERT — todo o resto do fluxo enxerga a legenda final. As
    // guardas determinísticas (CTA/slop) já rodaram na reescrita; o Step 3.5
    // re-checa por cima (defesa dupla).
    if (
      produced.format === "carousel" &&
      produced.revisedCaption &&
      produced.revisedCaption.trim().length > 0
    ) {
      logger.info(
        "enqueue-content: M-166 — legenda substituída pela versão auto-corrigida do Editor Visual"
      );
      generatedContent = {
        ...generatedContent,
        caption: produced.revisedCaption,
      };
    }

    // === Step 3: INSERT na fila (status='pending') ===
    const scheduledFor = payload.scheduledFor
      ? new Date(payload.scheduledFor)
      : null;

    // W-36 — na regeneração in-place reaproveitamos o id do post existente.
    // review M-137 — id DETERMINÍSTICO por run (não por attempt): crash
    // pós-INSERT re-executa o run e o randomUUID() duplicava a linha do slot.
    const publicationId =
      payload.replacePublicationId ?? stableUuidFromRunId(ctx.run.id);

    // Fase 4: se a estratégia tem URL de destino, gera link rastreável (UTMs +
    // short code) para medir conversão. best-effort — nunca derruba o enqueue.
    let shortCode: string | null = null;
    let trackedUrl: string | null = null;
    // P-0008/T-05 (passo 6) — o /r/<código> que o convite escreve na legenda.
    let redirectUrl: string | null = null;
    if (editorial?.destinationUrl) {
      const appUrl =
        process.env.APP_URL ??
        process.env.NEXT_PUBLIC_APP_URL ??
        "http://localhost:3000";
      const link = buildTrackedLink({
        destinationUrl: editorial.destinationUrl,
        publicationId,
        appUrl,
        pillar: editorial.pillar,
        stage: editorial.stage,
      });
      if (link) {
        shortCode = link.shortCode;
        trackedUrl = link.trackedUrl;
        redirectUrl = /localhost|127\.0\.0\.1/i.test(link.redirectUrl) ? null : link.redirectUrl;
      }
    }

    // === Step 3.1 (M-114 #comment-to-DM): APPEND DETERMINÍSTICO do funil DM ===
    //
    // INVERSÃO DE HONESTIDADE — leitura obrigatória antes de mexer aqui:
    //   A IA está PROIBIDA de escrever promessa de entrega por DM — a trava
    //   DM_DELIVERY_RE no quality-gate (src/generation/quality-gate.ts) REPROVA
    //   (nota 0) qualquer legenda que prometa "te mando no direct". Isso porque
    //   HISTORICAMENTE a promessa era FALSA: não existia mecanismo de entrega.
    //   Agora o mecanismo NASCE (cron comment-dm), e a arquitetura inverte: quem
    //   escreve a linha "Comenta LINK que eu te mando o link no direct" é o
    //   MOTOR, aqui, deterministicamente — e SÓ quando a entrega está GARANTIDA:
    //     (a) a conta optou pelo funil (comment_dm_enabled=true) E
    //     (b) o post tem link rastreável REAL (trackedUrl != null).
    //   A promessa só existe onde a entrega existe. Por isso o append acontece
    //   DEPOIS do gate/trava (a IA nunca escreveu nada; o motor escreve porque é
    //   VERDADE). Sem trackedUrl OU conta desligada → NADA muda (nem keyword nem
    //   linha). O fundador VÊ a legenda final na fila de aprovação (inspeção
    //   humana antes do ar). NÃO tocar na trava DM_DELIVERY_RE — ela protege o
    //   caminho da IA; este append é o caminho do MOTOR, honesto por construção.
    let dmKeyword: string | null = null;
    let captionBeforeDmAppend: string | null = null;
    // P-0008/T-05 (passo 6) — campos do convite da marca a gravar no post.
    let dmConfirmacao = false;
    let ctaTipoConvite: string | null = null;
    if (trackedUrl) {
      const [dmAcct] = await db
        .select({
          commentDmEnabled: socialAccounts.commentDmEnabled,
          socialSelling: socialAccounts.socialSelling,
        })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, clientConfig.socialAccountId))
        .limit(1);
      const ss = lerSocialSelling(dmAcct?.socialSelling);
      if (ss) {
        // Conta com o bloco social_selling: o convite da marca (RB82 a RB86)
        // no lugar do "Comenta LINK" — só com a trava aberta, só em post só
        // do Instagram, até 2 por semana, com a palavra do material.
        const agora = Date.now();
        const semana = new Date(agora - 7 * 24 * 60 * 60 * 1000);
        const mes = new Date(agora - 30 * 24 * 60 * 60 * 1000);
        const comConvite = await db
          .select({
            dmKeyword: publications.dmKeyword,
            createdAt: publications.createdAt,
            dmConfirmacao: publications.dmConfirmacao,
            status: publications.status,
            publishedAt: publications.publishedAt,
          })
          .from(publications)
          .where(
            and(
              eq(publications.socialAccountId, clientConfig.socialAccountId),
              isNotNull(publications.dmKeyword),
              gte(publications.createdAt, mes)
            )
          );
        const decisao = resolverConvite({
          cfg: ss,
          caption: generatedContent.caption,
          commentDmEnabled: dmAcct?.commentDmEnabled ?? false,
          linkDestino: editorial?.destinationUrl ?? null,
          linkEscrito: redirectUrl,
          targetPlatforms: payload.targetPlatforms?.length ? payload.targetPlatforms : ["instagram"],
          // Os campos do material (dm_material, ferramenta...) ainda não são
          // preenchidos pela geração: sem eles, o post sai sem convite.
          post: { dmMaterial: null, ferramenta: null, commercial: null, affiliateProgram: null },
          convitesNaSemana: comConvite.filter((p) => p.createdAt >= semana).length,
          palavrasUsadas30d: comConvite.map((p) => p.dmKeyword ?? "").filter(Boolean),
          confirmacaoAberta: comConvite.some(
            (p) =>
              p.dmConfirmacao &&
              (p.status !== "published" ||
                (p.publishedAt !== null && p.publishedAt.getTime() >= semana.getTime()))
          ),
        });
        if (decisao.dmKeyword) {
          captionBeforeDmAppend = generatedContent.caption;
          generatedContent = { ...generatedContent, caption: decisao.caption };
          dmKeyword = decisao.dmKeyword;
          dmConfirmacao = decisao.dmConfirmacao;
          ctaTipoConvite = decisao.ctaTipo;
        }
        logger.info("enqueue-content: convite da marca (P-0008)", {
          socialAccountId: clientConfig.socialAccountId,
          dmKeyword: decisao.dmKeyword,
          motivo: decisao.motivo,
        });
      } else {
      // resolveDmFunnel é a DECISÃO pura (opt-in + trackedUrl → append+keyword;
      // senão legenda intacta + keyword null). Mantém a lógica testada idêntica
      // à de produção.
      const funnel = resolveDmFunnel({
        caption: generatedContent.caption,
        commentDmEnabled: dmAcct?.commentDmEnabled ?? false,
        trackedUrl,
      });
      dmKeyword = funnel.dmKeyword;
      if (dmKeyword) {
        // CRÍTICO (review M-114): a linha appendada casaria com a PRÓPRIA
        // DM_DELIVERY_RE no anti-slop do Step 3.5 e forçaria TODO post com
        // funil pra revisão manual. O gate avalia a legenda PRÉ-append (o que
        // a IA escreveu); a linha do motor é entrega garantida, não slop.
        captionBeforeDmAppend = generatedContent.caption;
        // Appenda a linha de convite à legenda (idempotente na regeneração).
        generatedContent = {
          ...generatedContent,
          caption: funnel.caption,
        };
        logger.info("enqueue-content: funil comentário→DM ativado (M-114)", {
          socialAccountId: clientConfig.socialAccountId,
          dmKeyword,
        });
      }
      }
    }

    // === Step 3.5: MODO AUTOPILOT (v4.0 Sprint 2) ===
    // 'manual' → 'pending' (aprovação humana, default)
    // 'auto'   → 'approved' direto (confiança total)
    // 'gate'   → IA avalia (quality-gate): nota >= threshold publica sozinho;
    //            abaixo (ou gate indisponível) → 'pending' (caminho SEGURO).
    let status: "pending" | "approved" = "pending";
    let qualityScore: number | null = null;
    let qualityNotes: string | null = null;
    // M-137 — o modo fica visível pro Step 3.7 (retry de slot só em 'auto').
    let mode: "manual" | "auto" | "gate" = "manual";
    // review M-137 — o piso anti-slop do conteúdo ATUAL fica visível pro
    // desempate terminal: melhor-de-2 NUNCA aprova conteúdo com slop duro.
    let hardSlopCurrent = false;

    // M-49/W-39 — regeneração (replacePublicationId) e geração sob demanda
    // (forcePending) SEMPRE voltam como 'pending': o usuário pediu pra REVISAR,
    // então nunca publica sozinho (pula o autopilot e economiza a chamada do gate).
    if (!payload.replacePublicationId && !payload.forcePending) {
      const [account] = await db
        .select({ autoPublishMode: socialAccounts.autoPublishMode })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, clientConfig.socialAccountId))
        .limit(1);
      // AUD-F8 — parser tipado: modo desconhecido na coluna → 'manual' + warn.
      mode = parseAutoPublishMode(account?.autoPublishMode);

      // M-70 — TRAVA ANTI-SLOP determinística: roda em TODO caminho de
      // auto-publicação (auto E gate). Violação DURA (CTA desonesta, clichê de
      // abertura, clichê de IA) NUNCA auto-publica → cai pra revisão humana
      // (pending). É o piso que falta debaixo do prompt e do juiz-LLM.
      const slop = evaluateGeneratedContent(
        captionBeforeDmAppend !== null
          ? { ...generatedContent, caption: captionBeforeDmAppend }
          : generatedContent
      );
      hardSlopCurrent = hasHardSlop(slop);
      if (hardSlopCurrent) {
        logger.warn("enqueue-content: anti-slop bloqueou auto-publicação", {
          publicationFormat: generatedContent.format,
          violations: slop.hardViolations,
          mode,
        });
      } else if (slop.softViolations.length > 0) {
        logger.info("enqueue-content: anti-slop sinais fracos (não bloqueia)", {
          soft: slop.softViolations,
        });
      }

      if (mode === "auto") {
        // auto publica sozinho — MAS nunca com slop duro.
        status = hasHardSlop(slop) ? "pending" : "approved";
      } else if (mode === "gate") {
        // M-65 #5: reaproveita a NOTA já calculada pelo otimizador na geração
        // (generatedContent.quality). Só re-avalia se ela não veio (refino
        // desligado OU gate indisponível na geração) — elimina a 2ª chamada
        // Gemini por post no modo gate.
        const verdict =
          generatedContent.quality ??
          (await scoreContentQuality(generatedContent, clientConfig.nicho));
        if (verdict) {
          qualityScore = verdict.score;
          qualityNotes = verdict.notes;
          // Piso determinístico (M-70) ABAIXO do juiz-LLM: nota alta NÃO basta se
          // houver slop duro (o juiz pode dar 76 num post com clichê/CTA proibida).
          if (verdict.score >= QUALITY_GATE_THRESHOLD && !hasHardSlop(slop)) {
            status = "approved";
          }
        }
        logger.info("enqueue-content: quality gate avaliado", {
          score: qualityScore,
          threshold: QUALITY_GATE_THRESHOLD,
          decision: status,
          gateAvailable: verdict !== null,
        });
      }
    }

    // === Step 3.6 (M-125): HASHTAGS SANEADAS NA PUBLICAÇÃO ===
    // O report anti-slop SEMPRE calculou cleanedHashtags, mas ninguém as
    // aplicava: buildPublicationRow gravava as hashtags CRUAS da IA — foi assim
    // que uma parede de ~20 tags genéricas chegou ao feed. Sanitiza em TODOS os
    // caminhos (autopilot, manual, regeneração, sob demanda): denylist de
    // genéricas + teto duro de 8, mantendo as primeiras (mais específicas por
    // contrato do prompt). Log do que caiu pra auditoria.
    const tagReport = sanitizeHashtags(generatedContent.hashtags ?? []);
    if (tagReport.removedGeneric.length > 0 || tagReport.overflow.length > 0) {
      logger.info("enqueue-content: hashtags saneadas (M-125)", {
        kept: tagReport.hashtags.length,
        removedGeneric: tagReport.removedGeneric,
        overflow: tagReport.overflow,
      });
      generatedContent = { ...generatedContent, hashtags: tagReport.hashtags };
    }

    // === Step 3.7 (M-126/M-127): VETO DO EDITOR-CHEFE VISUAL ===
    // O juiz multimodal (src/generation/visual-qa) viu o post MONTADO — os
    // PIXELS renderizados + a legenda juntos — coisa que o quality-gate (só
    // texto) e o anti-slop (determinístico) não enxergam. Foi essa cegueira que
    // deixou passar a foto de LIVRO físico no post "pare de ler PDF gigante".
    // M-127: REELS também chegam julgados (frames do MP4 + roteiro + legenda,
    // reviewRenderedReel no video-task) — o "reel-estatico" (slides de carrossel
    // virando vídeo, mandato 2026-07-15) reprova aqui pelo MESMO caminho.
    // Reprovado → NUNCA publica sozinho: força 'pending' (vale sobre 'auto' e
    // 'gate') e anexa as notas do juiz em qualityNotes (prefixo
    // "[Editor visual] ") pro humano saber O QUE corrigir na fila. pass ou
    // null/ausente (juiz indisponível ou formato sem juiz: text) → fluxo
    // intacto. A decisão é pura e testada (applyVisualQaToPublication).
    const visualQa = "visualQa" in produced ? produced.visualQa : undefined;
    if (visualQa && !visualQa.pass) {
      logger.warn(
        "enqueue-content: editor visual reprovou o post montado — forçando revisão humana",
        {
          publicationFormat: produced.format,
          scrollStopper: visualQa.scrollStopper,
          issues: visualQa.issues,
        }
      );
    }
    const visualApplied = applyVisualQaToPublication({
      status,
      qualityNotes,
      verdict: visualQa,
    });
    status = visualApplied.status;
    qualityNotes = visualApplied.qualityNotes;

    // === Step 3.8 (M-137): REGRA "AGENDA NUNCA FURA" (mandato do fundador) ===
    // No piloto automático, reprovação do Editor Visual não pode zerar o slot
    // do dia: "obrigatoriamente deve produzir algo novo para que seja
    // publicado". 1ª tentativa reprovada → esta linha fica pending (humano
    // ainda vê o diagnóstico) E disparamos UMA regeneração completa do slot
    // (bounded: a retentativa nunca dispara outra). 2ª também reprovada →
    // desempate terminal MELHOR-DE-2 por scroll-stopper — mas a LINHA DA
    // HONESTIDADE é absoluta: tentativa com issue BLOQUEANTE (marca de
    // terceiro/imagem incoerente/tease sem entrega/reel estático) NUNCA
    // publica sozinha; se AMBAS bloqueiam, o slot fica retido (raro, logado).
    let scheduleSlotRetry = false;
    if (
      visualQa &&
      !visualQa.pass &&
      mode === "auto" &&
      !payload.replacePublicationId &&
      !payload.forcePending
    ) {
      const secondBlocking = verdictHasBlockingIssue(visualQa);
      if (!payload.visualRetry) {
        if (produced.format === "carousel") {
          // M-166 — CARROSSEL: retentativa de post novo APOSENTADA (mandato
          // do fundador, 21/07: "corrigir a duplicidade" — 2 carrosséis quase
          // iguais pendentes no mesmo slot). O conserto é DENTRO do post
          // (carousel-task: retry de imagem M-126 + reescrita da legenda
          // M-166 + re-julgamento com merge de honestidade). O mandato M-137
          // não regride: reprovação SUBJETIVA (sem issue bloqueante, sem slop
          // duro) publica com a nota — era o que o melhor-de-2 fazia, agora
          // sem gêmeo. Issue BLOQUEANTE persistente → pending com diagnóstico
          // (linha da honestidade; 1 card, humano decide).
          if (!secondBlocking && !hardSlopCurrent) {
            status = "approved";
            qualityNotes =
              `${qualityNotes ?? ""} [Agenda nunca fura] publicada apesar da nota do Editor Visual (scroll-stopper ${visualQa.scrollStopper}/10) — sem issue bloqueante nem slop duro.`.trim();
            logger.warn(
              "enqueue-content: M-166 — reprovação subjetiva pós-conserto; publicando com nota (agenda nunca fura, sem retentativa)",
              { scrollStopper: visualQa.scrollStopper }
            );
          }
        } else {
          // M-166 (red-team) — reel/imagem NÃO têm conserto interno ainda:
          // mantêm a retentativa M-137 original (o problema de duplicidade
          // era específico do carrossel; estender o conserto interno a estes
          // formatos é follow-up registrado no MELHORIAS).
          scheduleSlotRetry = true;
        }
      } else {
        const first = payload.visualRetry;
        // review M-137 — se o humano JÁ aprovou a 1ª durante o voo da
        // retentativa, o slot está servido: esta linha fica pending (nunca
        // 2 posts auto-aprovados no mesmo slot).
        const [firstRow] = await db
          .select({ status: publications.status })
          .from(publications)
          .where(eq(publications.id, first.firstPublicationId))
          .limit(1);
        const firstAlreadyServed =
          firstRow?.status === "approved" ||
          firstRow?.status === "publishing" ||
          firstRow?.status === "published";
        const firstEligible =
          !first.firstHadBlocking &&
          !first.firstHadHardSlop &&
          firstRow?.status === "pending";
        // review M-137 — o desempate NUNCA aprova conteúdo com slop duro
        // (o piso M-70 vale por cima do melhor-de-2).
        const bestIsSecond =
          !secondBlocking &&
          !hardSlopCurrent &&
          !firstAlreadyServed &&
          (!firstEligible ||
            visualQa.scrollStopper >= first.firstScrollStopper);
        if (bestIsSecond) {
          status = "approved";
          qualityNotes =
            `${qualityNotes ?? ""} [Agenda nunca fura] publicada como a melhor das 2 tentativas do slot (scroll-stopper ${visualQa.scrollStopper}/10, sem issue bloqueante).`.trim();
          logger.warn(
            "enqueue-content: M-137 — 2ª tentativa reprovada SEM issue bloqueante; publicando a melhor (esta)",
            {
              scrollStopper: visualQa.scrollStopper,
              firstScrollStopper: first.firstScrollStopper,
            }
          );
        } else if (firstEligible && !firstAlreadyServed) {
          // A 1ª tentativa (reprovada só por scroll-stopper) é a melhor → ela
          // publica; esta linha fica pending. O flip é guardado por status
          // 'pending' E pelo fence de triggerRunId (corrida com "Regenerar").
          await flipFirstAttemptToApproved(
            first,
            clientConfig.userId,
            "2ª tentativa pior que a 1ª"
          );
        } else if (!firstAlreadyServed) {
          logger.error(
            "enqueue-content: M-137 — nenhuma tentativa elegível (issues bloqueantes/slop duro); slot retido pra revisão humana (linha da honestidade)",
            { issues: visualQa.issues.map((i) => i.type) }
          );
        }
      }
    }

    const row = buildPublicationRow({
      id: publicationId,
      userId: clientConfig.userId,
      socialAccountId: clientConfig.socialAccountId,
      generatedContent,
      produced,
      scheduledFor,
      triggerRunId: ctx.run.id,
      pillar: editorial?.pillar ?? null,
      funnelStage: editorial?.stage ?? null,
      intent: editorial?.intent ?? null,
      shortCode,
      trackedUrl,
      status,
      qualityScore,
      qualityNotes,
      targetPlatforms: payload.targetPlatforms ?? null,
      // M-114 — keyword do funil DM (null quando conta desligada / sem trackedUrl).
      dmKeyword,
    });

    if (payload.replacePublicationId) {
      // W-36 — regeneração IN-PLACE: troca conteúdo/mídia/status da MESMA linha.
      // Preserva id, dono e createdAt (a posição do post na fila não muda).
      const updateFields: Partial<typeof row> = { ...row };
      delete updateFields.id;
      delete updateFields.userId;
      delete updateFields.socialAccountId;
      delete updateFields.createdAt;
      // updatedAt fresco (o `now` do row foi fixado antes da geração, que pode
      // ter levado minutos) — reflete o momento real da reescrita.
      updateFields.updatedAt = new Date();
      // M-108 #A5 — LIMPEZA de campos herdados do post antigo. buildPublicationRow
      // NÃO escreve estas colunas, então o { ...row } as omite e o UPDATE in-place
      // deixaria os valores ANTIGOS na linha (mídia/ids/estado de outro conteúdo
      // que não existe mais). Zeramos explicitamente: capa do reel anterior,
      // id de mídia na plataforma (o post nunca foi publicado nessa versão nova),
      // data de publicação e motivo de falha (regenerar limpa o erro anterior).
      updateFields.coverUrl = null;
      updateFields.platformMediaId = null;
      updateFields.publishedAt = null;
      updateFields.failureReason = null;
      await db
        .update(publications)
        .set(updateFields)
        .where(
          and(
            eq(publications.id, payload.replacePublicationId),
            eq(publications.userId, clientConfig.userId)
          )
        );
    } else {
      // review M-137 — id determinístico por run + onConflictDoNothing: o
      // attempt-retry do Trigger nunca cria uma 2ª linha pro mesmo slot.
      await db.insert(publications).values(row).onConflictDoNothing();
    }

    // P-0008/T-05 (passo 6) — o post com o convite da marca: chamada única
    // (cta_tipo = convite) e, antes da entrega confirmada, post de confirmação.
    if (ctaTipoConvite) {
      await db
        .update(publications)
        .set({ ctaTipo: ctaTipoConvite, dmConfirmacao })
        .where(eq(publications.id, payload.replacePublicationId ?? publicationId));
    }

    // M-137/M-166 — retentativa ÚNICA do slot SÓ pra formatos SEM conserto
    // interno (reel/imagem — o carrossel usa a autocorreção e nunca dispara,
    // matando a duplicata do caso real de 21/07). Fire-and-forget.
    if (scheduleSlotRetry && visualQa) {
      try {
        const retryFormat =
          payload.forceFormat ??
          (produced.format === "reel"
            ? "video"
            : produced.format === "text"
              ? undefined
              : produced.format);
        await enqueueContentTask.trigger(
          {
            clientConfig: payload.clientConfig,
            recentFormats: payload.recentFormats,
            scheduledFor: payload.scheduledFor,
            targetPlatforms: payload.targetPlatforms,
            forceFormat: retryFormat,
            visualRetry: {
              firstPublicationId: publicationId,
              firstScrollStopper: visualQa.scrollStopper,
              firstHadBlocking: verdictHasBlockingIssue(visualQa),
              firstHadHardSlop: hardSlopCurrent,
              firstTriggerRunId: ctx.run.id,
            },
          },
          // review M-137 — idempotência entre ATTEMPTS do retry do Trigger.
          { idempotencyKey: `${ctx.run.id}:slot-retry` }
        );
        logger.warn(
          "enqueue-content: M-137 — Editor Visual reprovou a 1ª tentativa (formato sem conserto interno); regeneração ÚNICA do slot disparada",
          { firstPublicationId: publicationId, retryFormat: retryFormat ?? "(livre)" }
        );
      } catch (err) {
        logger.error(
          "enqueue-content: M-137 — falha ao disparar a retentativa do slot (1ª segue na fila humana)",
          { error: err instanceof Error ? err.message : String(err) }
        );
      }
    }

    logger.info("enqueue-content: publicação enfileirada", {
      publicationId: row.id,
      format: produced.format,
      status,
      replaced: Boolean(payload.replacePublicationId),
    });

    return {
      publicationId: row.id,
      format: produced.format,
      // M-104b — devolve as URLs da mídia produzida para inspeção pós-run (sem
      // precisar de acesso ao banco a partir do chamador).
      mediaUrl: "mediaUrl" in produced ? produced.mediaUrl : undefined,
      mediaUrls: "mediaUrls" in produced ? produced.mediaUrls : undefined,
    };
  },
});

/**
 * AUD-F8 item 4 — avisa o dono por e-mail que o POST SOB MEDIDA foi rejeitado
 * na validação (GeneratedContentSchema). Reusa o padrão Resend do motor
 * (send-weekly-report / watchdog): gated por RESEND_API_KEY (ausente → pula
 * sem erro) e busca o e-mail do dono pelo espelho `users`. Best-effort: o
 * chamador já protege com .catch — este helper não deve lançar por conta
 * própria (apenas loga e retorna).
 */
async function notifyProvidedContentRejected(
  userId: string,
  clientId: string,
  errorSummary: string
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    logger.info(
      "enqueue-content: RESEND_API_KEY ausente — pulando aviso de rejeição do post sob medida"
    );
    return;
  }

  const [owner] = await db
    .select({ email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!owner?.email) {
    logger.warn(
      "enqueue-content: dono sem e-mail — não foi possível avisar da rejeição",
      { userId }
    );
    return;
  }

  // Escapa o resumo (vem de mensagens de erro do Zod, texto controlado, mas
  // interpolado em HTML) para não quebrar a marcação.
  const safeSummary = errorSummary
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  await sendEmail(apiKey, {
    to: owner.email,
    subject: "Seu post sob medida foi rejeitado na validação ⚠️",
    html:
      `<p>Olá ${owner.name || "tudo bem"},</p>` +
      `<p>O post sob medida que você pediu para a conta <strong>${clientId}</strong> ` +
      `não passou na validação e <strong>não entrou na fila</strong>.</p>` +
      `<p>Motivos:</p><pre style="white-space:pre-wrap;font-size:13px;background:#f5f5f5;padding:12px;border-radius:8px">${safeSummary}</pre>` +
      `<p>Ajuste o conteúdo e tente novamente.</p>`,
  });

  logger.info("enqueue-content: dono avisado da rejeição do post sob medida", {
    userId,
    clientId,
  });
}
