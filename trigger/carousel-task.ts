// trigger/carousel-task.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { unlink } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import { assertImageWithinMetaLimits } from "../src/media/meta-limits.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { db } from "../src/db/client.js";
import { socialAccounts } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import {
  fetchInstagramProfile,
  downloadAvatarToTemp,
} from "../src/publish/instagram-profile.js";

/**
 * carousel-task — Phase 3 Plan 2 task.
 *
 * Payload:
 *   slides: string[] — textos dos slides (gerados pelo generate-content, min 2, max 10)
 *   clientConfig: unknown — validado via ClientConfigSchema dentro da task
 *   returnBuffers?: boolean — se true, retorna slideBuffers (base64) para video-task (per D-09)
 *
 * Returns: { urls: string[], slideBuffers?: string[] }
 *   urls — URLs públicas R2 de cada slide PNG
 *   slideBuffers — base64 strings dos buffers PNG (apenas se returnBuffers=true, para video-task)
 *
 * Dimensões por slide: 1080x1080 (formato quadrado Instagram, per D-05)
 * Rodapé: @instagramHandle lido do ClientConfig (per D-07)
 * Key R2: {clientId}/{YYYY-MM-DD}/{uuid32}.png (per D-16)
 * Geração sequencial: evita pico de memória (sem paralelismo)
 *
 * Retry: 3 tentativas com backoff exponencial (1s–10s, randomizado)
 * Não retriável: payload inválido (AbortTaskRunError)
 */
export const carouselTask = task({
  id: "carousel-task",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    slides: string[];
    clientConfig: unknown;
    returnBuffers?: boolean;
    /** W-28 — "thread" renderiza cada slide como card de tweet (formato fio). */
    template?: string;
    /** M-45 — query da foto de fundo derivada do tema do post (fallback nicho). */
    imageQuery?: string;
    /**
     * Logo real da ferramenta por slide (template "dramatic"): domínio oficial
     * ALINHADO por índice com `slides` ("" sem ferramenta). Gated por
     * LOGO_DEV_TOKEN; ausente → slides sem logo (comportamento atual).
     */
    slideDomains?: string[];
  }) => {
    // Validar slides — mínimo 2, máximo 10 (threat model: memory exhaustion)
    if (!Array.isArray(payload.slides) || payload.slides.length < 2) {
      throw new AbortTaskRunError(
        "slides deve ser array com pelo menos 2 elementos"
      );
    }
    if (payload.slides.length > 10) {
      throw new AbortTaskRunError("máximo de 10 slides permitido");
    }

    // Validar clientConfig via Zod
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    console.log(
      `[carousel-task] client=${config.clientId} gerando ${payload.slides.length} slides...`
    );

    // W-28 — formato "fio": resolve a identidade do autor (nome + foto de perfil)
    // UMA vez para todos os slides. Best-effort: sem token/conta → monograma.
    const isThread = payload.template === "thread";
    let authorName: string | undefined;
    let avatarPath: string | undefined;
    if (isThread) {
      // O token fica no BANCO (criptografado) no fluxo SaaS; o env var só existe
      // no modo single-client. Tenta o banco primeiro (decripta), cai pro env.
      // Sem isso, o avatar do fio sempre caía no monograma no SaaS.
      let token: string | undefined;
      if (config.socialAccountId) {
        try {
          const [acc] = await db
            .select({ accessToken: socialAccounts.accessToken })
            .from(socialAccounts)
            .where(eq(socialAccounts.id, config.socialAccountId))
            .limit(1);
          if (acc?.accessToken) token = decryptToken(acc.accessToken);
        } catch (e) {
          console.warn(
            `[carousel-task] token do banco falhou p/ avatar do fio: ${
              e instanceof Error ? e.message : String(e)
            }`
          );
        }
      }
      if (!token && config.instagram.accessTokenEnvVar) {
        token = process.env[config.instagram.accessTokenEnvVar];
      }
      if (token) {
        const profile = await fetchInstagramProfile(
          config.instagram.pageId,
          token
        );
        if (profile) {
          authorName = profile.name || profile.username;
          if (profile.profilePictureUrl) {
            avatarPath = await downloadAvatarToTemp(profile.profilePictureUrl);
          }
        }
      }
      if (!authorName) authorName = config.instagramHandle;
      console.log(
        `[carousel-task] fio: autor=${authorName ?? "?"} avatar=${
          avatarPath ? "foto" : "monograma"
        }`
      );
    }

    const urls: string[] = [];
    const buffers: Buffer[] = [];

    try {
      // Gerar cada slide sequencialmente (evitar sobrecarga de memória, per threat model)
      for (let i = 0; i < payload.slides.length; i++) {
        const slideBuffer = await generateImage({
          text: payload.slides[i],
          width: 1080,
          height: 1080,
          niche: config.nicho,
          instagramHandle: config.instagramHandle,
          slideNumber: i + 1,
          totalSlides: payload.slides.length,
          template: payload.template,
          authorName,
          avatarPath,
          imageQuery: payload.imageQuery,
          // Logo real da ferramenta deste slide (domínio alinhado por índice).
          logoDomain: payload.slideDomains?.[i],
        });

        // M-12: falha LOCAL e clara se a imagem estourar o limite da Meta —
        // antes de gastar upload e chamada de API.
        assertImageWithinMetaLimits(slideBuffer, `slide ${i + 1}`);

        // ContentType hardcoded "image/png" — nunca derivado de input (threat model: XSS)
        const key = makeR2Key(config.clientId, "png");
        const url = await uploadToR2(key, slideBuffer, "image/png");
        urls.push(url);

        if (payload.returnBuffers) {
          buffers.push(slideBuffer);
        }

        console.log(
          `[carousel-task] slide ${i + 1}/${payload.slides.length} uploaded: ${url}`
        );
      }
    } finally {
      // Limpa o avatar temporário (se baixado), aconteça o que acontecer.
      if (avatarPath) {
        await unlink(avatarPath).catch(() => {});
      }
    }

    // Montar resultado
    const result: { urls: string[]; slideBuffers?: string[] } = { urls };

    // Buffers convertidos para base64 — JSON não suporta Buffer diretamente
    // video-task reconverte: Buffer.from(base64, "base64") (per D-09)
    if (payload.returnBuffers && buffers.length > 0) {
      result.slideBuffers = buffers.map((b) => b.toString("base64"));
    }

    return result;
  },
});
