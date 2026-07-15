// trigger/enqueue-content.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { GeneratedContentSchema } from "../src/schemas/generated-content.js";
import { produceMedia } from "../src/orchestration/produce-media.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
import { parseAutoPublishMode } from "../src/orchestration/auto-publish-mode.js";
import { buildTrackedLink } from "../src/intelligence/utm.js";
import { resolveDmFunnel } from "../src/engagement/comment-dm.js";
import {
  scoreContentQuality,
  QUALITY_GATE_THRESHOLD,
} from "../src/generation/quality-gate.js";
import {
  evaluateGeneratedContent,
  hasHardSlop,
  sanitizeHashtags,
} from "../src/generation/anti-slop-guard.js";
import { applyVisualQaToPublication } from "../src/generation/visual-qa.js";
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
export const enqueueContentTask = task({
  id: "enqueue-content",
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
          return { skipped: true as const, reason: "hard-slop" };
        }
      }
    }

    // === Step 2: Produção de mídia (helper reutilizável — Parte 4) ===
    const produced = await produceMedia(
      generatedContent,
      clientConfig,
      payload.clientConfig,
      {
        imageTask: (p) => imageTask.triggerAndWait(p),
        carouselTask: (p) => carouselTask.triggerAndWait(p),
        videoTask: (p) => videoTask.triggerAndWait(p),
      },
      logger
    );

    // === Step 3: INSERT na fila (status='pending') ===
    const scheduledFor = payload.scheduledFor
      ? new Date(payload.scheduledFor)
      : null;

    // W-36 — na regeneração in-place reaproveitamos o id do post existente.
    const publicationId = payload.replacePublicationId ?? randomUUID();

    // Fase 4: se a estratégia tem URL de destino, gera link rastreável (UTMs +
    // short code) para medir conversão. best-effort — nunca derruba o enqueue.
    let shortCode: string | null = null;
    let trackedUrl: string | null = null;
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
    if (trackedUrl) {
      const [dmAcct] = await db
        .select({ commentDmEnabled: socialAccounts.commentDmEnabled })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, clientConfig.socialAccountId))
        .limit(1);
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

    // === Step 3.5: MODO AUTOPILOT (v4.0 Sprint 2) ===
    // 'manual' → 'pending' (aprovação humana, default)
    // 'auto'   → 'approved' direto (confiança total)
    // 'gate'   → IA avalia (quality-gate): nota >= threshold publica sozinho;
    //            abaixo (ou gate indisponível) → 'pending' (caminho SEGURO).
    let status: "pending" | "approved" = "pending";
    let qualityScore: number | null = null;
    let qualityNotes: string | null = null;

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
      const mode = parseAutoPublishMode(account?.autoPublishMode);

      // M-70 — TRAVA ANTI-SLOP determinística: roda em TODO caminho de
      // auto-publicação (auto E gate). Violação DURA (CTA desonesta, clichê de
      // abertura, clichê de IA) NUNCA auto-publica → cai pra revisão humana
      // (pending). É o piso que falta debaixo do prompt e do juiz-LLM.
      const slop = evaluateGeneratedContent(
        captionBeforeDmAppend !== null
          ? { ...generatedContent, caption: captionBeforeDmAppend }
          : generatedContent
      );
      if (hasHardSlop(slop)) {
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
      await db.insert(publications).values(row);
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
