// trigger/enqueue-content.ts
import { task, logger, AbortTaskRunError } from "@trigger.dev/sdk";
import { randomUUID } from "crypto";
import { and, eq } from "drizzle-orm";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { produceMedia } from "../src/orchestration/produce-media.js";
import { buildPublicationRow } from "../src/orchestration/publication-row.js";
import { buildTrackedLink } from "../src/intelligence/utm.js";
import {
  scoreContentQuality,
  QUALITY_GATE_THRESHOLD,
} from "../src/generation/quality-gate.js";
import {
  evaluateGeneratedContent,
  hasHardSlop,
} from "../src/generation/anti-slop-guard.js";
import { db } from "../src/db/client.js";
import { publications, socialAccounts } from "../src/db/schema.js";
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

    // === Step 1: Geração de conteúdo ===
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

    const generatedContent = generateResult.output as GenerateContentResult;
    const editorial = generatedContent.editorial;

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
      const mode = account?.autoPublishMode ?? "manual";

      // M-70 — TRAVA ANTI-SLOP determinística: roda em TODO caminho de
      // auto-publicação (auto E gate). Violação DURA (CTA desonesta, clichê de
      // abertura, clichê de IA) NUNCA auto-publica → cai pra revisão humana
      // (pending). É o piso que falta debaixo do prompt e do juiz-LLM.
      const slop = evaluateGeneratedContent(generatedContent);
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

    return { publicationId: row.id, format: produced.format };
  },
});
