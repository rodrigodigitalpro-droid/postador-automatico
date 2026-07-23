// trigger/carousel-task.ts
import { task, AbortTaskRunError, logger } from "@trigger.dev/sdk";
import { unlink } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { envFlag, envInt } from "../src/config/env.js";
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
import {
  reviewRenderedPost,
  selectImageRetryTargets,
  selectCaptionCritique,
  mergeUnfixedBlockingImageIssues,
  type VisualQaVerdict,
} from "../src/generation/visual-qa.js";
import { rewriteCaptionFromEditorNotes } from "../src/generation/caption-rewrite.js";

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
  // M-166 (red-team) — o caminho de reprovação encadeia até 3 withModelFallback
  // em SÉRIE (juiz + reescrita + re-julgamento): sob 429-storm o backoff soma
  // ~360s e os 300s default matavam a task no exato cenário em que a degradação
  // graciosa deveria salvar o post. Mesma régua do enqueue/generate-content.
  maxDuration: 600,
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
    /**
     * M-103 — query de IMAGEM DE FUNDO por slide (tema do PRÓPRIO slide), ALINHADA
     * por índice com `slides`. Cada slide recebe a foto casada com seu texto ("" na
     * capa/texto/CTA). Ausente → cai no `imageQuery` global (comportamento pré-M-103).
     */
    slideQueries?: string[];
    /**
     * M-110 — REFERÊNCIA de prova documental JÁ VALIDADA pelo motor (generate-content
     * cross-checou a url contra o brief). Quando presente E template dramatic, gera
     * um slide SINTÉTICO de fonte na POSIÇÃO 2 (índice 1 do array, logo após a capa).
     * Ausente → nenhum slide de prova (comportamento atual).
     */
    sourceProof?: {
      publisher: string;
      headline: string;
      dateISO?: string;
      url: string;
    };
    /**
     * M-126 — LEGENDA do post (opcional, vinda do produce-media). O editor-chefe
     * visual julga o POST MONTADO (imagem+texto juntos): promessa entregue? CTA
     * única? Ausente → o juiz avalia só as imagens (legenda vazia).
     */
    caption?: string;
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
    // M-107 #2 — o DRAMATIC também usa a identidade agora: chip completo
    // (avatar+nome+handle) em todo slide + slide de conversão com avatar real
    // (régua dos 11 concorrentes: 7/8 têm chip completo; 5/5 fecham com
    // follow-card). Sem avatar/nome → chip antigo (losango+handle), gracioso.
    const isThread = payload.template === "thread";
    const isDramatic = payload.template === "dramatic";
    // M-179 — template TIPOGRÁFICO (tweet em slides, ZERO foto). Usa a mesma
    // identidade (chip completo) e os mesmos slides sintéticos (prova/follow) do
    // dramatic — mas NÃO consome orçamento de imagem (sem cascata de fundo).
    const isTypographic = payload.template === "typographic";
    let authorName: string | undefined;
    let avatarPath: string | undefined;
    if (isThread || isDramatic || isTypographic) {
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
        `[carousel-task] identidade (${payload.template}): autor=${authorName ?? "?"} avatar=${
          avatarPath ? "foto" : "monograma"
        }`
      );
    }

    const urls: string[] = [];
    const buffers: Buffer[] = [];
    // M-126 — buffers dos slides de CONTEÚDO mantidos pro juiz visual (sempre,
    // independente de returnBuffers): é o único momento em que os pixels ainda
    // existem em memória. Índices alinhados 1:1 com payload.slides (o juiz roda
    // ANTES dos slides sintéticos de prova/follow).
    const qaBuffers: Buffer[] = [];
    // M-126 — veredito do editor-chefe visual (null = juiz indisponível/desligado).
    // Declarado aqui pra sobreviver ao finally e viajar no retorno da task.
    let visualQa: VisualQaVerdict | null = null;
    // M-166 — legenda auto-corrigida pelas notas do Editor Visual (null = a
    // original segue valendo). Viaja no retorno pro enqueue usar na fila.
    let revisedCaption: string | null = null;

    // M-103 — ORÇAMENTO de imagem COMPARTILHADO pelo carrossel inteiro (protege a
    // cota Gemini free, apertada e compartilhada com texto/TTS/reels). Espelha o
    // padrão MAX_SHOTS/MAX_GEMINI do reel v2 (video-task). Fontes grátis primeiro
    // (screenshot real), Gemini só até o teto; a CAPA é a 1ª do loop → ganha
    // prioridade natural de orçamento. Kill-switches por env, sem redeploy.
    //   CAROUSEL_SLIDE_IMAGES=off → miolo volta ao gradiente (estado M-102b)
    //   CAROUSEL_GEMINI_MAX (default 3; =0 → só-capa como antes) — teto de cota
    //   CAROUSEL_SHOTS_MAX (default 3) — teto de screenshots grátis por carrossel
    // OFF = rollback ao M-102b (SÓ a capa ganha imagem): tetos vão a 0 shots / 1
    // Gemini, e como a capa é o 1º slide do loop ela consome o único crédito → o
    // miolo cai no gradiente. O budget é SEMPRE passado (nunca undefined) senão a
    // cascata rodaria sem teto (ramo !budget). CAROUSEL_COVER_IMAGE=off derruba a
    // cascata inteira no image-generator (estado M-98, tudo gradiente).
    // AUD-F8 — leituras de env via helpers centrais (src/config/env): envFlag
    // avisa em typo (antes qualquer valor != "off" ligava silenciosamente) e
    // envInt cai no default em NaN/negativo com warn (antes capEnv silenciava).
    // Comportamento preservado: caps ainda clampam a inteiro >= 0; off zera tudo.
    const slideImagesOn = envFlag("CAROUSEL_SLIDE_IMAGES", true);
    const carouselBudget = {
      maxShots: slideImagesOn ? envInt("CAROUSEL_SHOTS_MAX", 3) : 0,
      shotsUsed: { n: 0 },
      maxGemini: slideImagesOn ? envInt("CAROUSEL_GEMINI_MAX", 3) : 1,
      geminiUsed: { n: 0 },
      // M-105 — teto de fotos de STOCK grátis (Pexels/Pixabay COM relevância+piso)
      // por carrossel. Generoso (12) porque é grátis e independe de cota Gemini —
      // é o que garante imagem coerente no miolo mesmo em 429-storm. slideImages
      // off → 0 (miolo volta ao gradiente, junto com os outros degraus).
      maxStock: slideImagesOn ? envInt("CAROUSEL_STOCK_MAX", 12) : 0,
      stockUsed: { n: 0 },
      // M-170 — dedup de visual de ferramenta: o MESMO domínio (screenshot ou
      // selo de logo) só aparece em UM slide do carrossel (caso real 21/07:
      // 3 selos idênticos da OpenAI em sequência, reprovados em bloco).
      toolVisualDomains: new Set<string>(),
    };
    // M-179 — no TIPOGRÁFICO não há foto: o loop NÃO passa carouselBudget (é o
    // que dispara a cascata no image-generator — sem ele, o Python renderiza o
    // slide tipográfico direto, sem screenshot/stock/Gemini/gradiente-de-foto).
    // O orçamento fica RESTRITO aos templates legados (dramatic/thread com foto).
    const budgetForCascade = isTypographic ? undefined : carouselBudget;
    // M-179 — SEED da composição tipográfica = texto do slide 1, compartilhado
    // por TODOS os slides → o carrossel inteiro tem uma "família" visual coerente
    // e determinística. Só o template typographic o consome.
    const compSeedText = isTypographic ? payload.slides[0] : undefined;
    // M-103 — a IA emite `slideQueries` alinhado a slides ("" = capa/texto/CTA).
    // Regra por slide: capa (i=0) prefere a query ICÔNICA dela (M-118a: o objeto
    // que identifica o tema — "world cup trophy", nunca metáfora tipo xadrez) e
    // cai no TEMA global quando a IA marcou ""; slide de conteúdo usa a query
    // DELE; "" explícito = a IA marcou "sem imagem" (texto/CTA) → gradiente (o
    // renderer já os desenha sem foto → não gasta crédito). Campo AUSENTE (a IA
    // desobedeceu) → cai no tema global (mantém imagem, coerente por vir do Gemini).
    const hasPerSlideQueries =
      Array.isArray(payload.slideQueries) && payload.slideQueries.length > 0;

    // M-122 — TRAVA do selo de logo na CAPA: post-ROUNDUP (2+ ferramentas
    // distintas no miolo) não tem marca central única, então a capa NÃO ganha
    // selo — caso real: post "o erro é usar SÓ o ChatGPT" saiu com o selo da
    // OpenAI (a marca que o texto critica). Determinístico, vale mesmo quando
    // a IA desobedece o contrato do slideDomains[0].
    const distinctContentDomains = new Set(
      (payload.slideDomains ?? [])
        .slice(1)
        .map((d) => (d ?? "").trim().toLowerCase())
        .filter(Boolean)
    );
    const coverLogoBlocked = distinctContentDomains.size >= 2;
    if (coverLogoBlocked && payload.slideDomains?.[0]?.trim()) {
      logger.info(
        "carousel-task: selo da capa SUPRIMIDO (roundup com 2+ ferramentas — sem marca central)",
        { domains: [...distinctContentDomains] }
      );
    }

    // M-126 — render de UM slide de conteúdo, reutilizado pelo loop principal e
    // pelo RETRY DIRIGIDO do juiz visual (mesmos parâmetros; só a imageQuery
    // muda no retry — o fix do juiz substitui a query condenada).
    const renderContentSlide = (i: number, imageQuery: string | undefined) =>
      generateImage({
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
        // M-179 — no tipográfico não há foto: sem imageQuery e sem logoDomain (o
        // renderer só desenha texto sobre a identidade Nebula). Nos legados, a
        // query/logo por slide seguem valendo.
        imageQuery: isTypographic ? undefined : imageQuery,
        // Logo real da ferramenta deste slide (domínio alinhado por índice).
        // M-122 — capa de roundup nunca leva selo (ver trava acima).
        logoDomain: isTypographic
          ? undefined
          : i === 0 && coverLogoBlocked
            ? undefined
            : payload.slideDomains?.[i],
        // M-179 — seed da composição tipográfica (mesmo pra todos os slides).
        compSeedText,
        // M-103 — orçamento compartilhado do carrossel (nos legados dispara a
        // cascata respeitando o teto; NO TIPOGRÁFICO é undefined → sem cascata).
        carouselBudget: budgetForCascade,
      });

    try {
      // Gerar cada slide sequencialmente (evitar sobrecarga de memória, per threat model)
      for (let i = 0; i < payload.slides.length; i++) {
        // M-103 — resolve a query de imagem DESTE slide (ver regra acima).
        let slideImageQuery: string | undefined;
        if (i === 0) {
          // M-118a — capa com ENTIDADE icônica quando a IA emitiu; senão tema.
          const coverQ = hasPerSlideQueries
            ? payload.slideQueries?.[0]?.trim()
            : undefined;
          slideImageQuery = coverQ ? coverQ : payload.imageQuery;
        } else if (hasPerSlideQueries) {
          const q = payload.slideQueries?.[i]?.trim();
          slideImageQuery = q ? q : undefined; // "" = sem imagem (texto/CTA)
        } else {
          slideImageQuery = payload.imageQuery; // sem sinal por-slide → tema global
        }

        const slideBuffer = await renderContentSlide(i, slideImageQuery);

        // M-12: falha LOCAL e clara se a imagem estourar o limite da Meta —
        // antes de gastar upload e chamada de API.
        assertImageWithinMetaLimits(slideBuffer, `slide ${i + 1}`);

        // ContentType hardcoded "image/png" — nunca derivado de input (threat model: XSS)
        const key = makeR2Key(config.clientId, "png");
        const url = await uploadToR2(key, slideBuffer, "image/png");
        urls.push(url);
        qaBuffers.push(slideBuffer);

        if (payload.returnBuffers) {
          buffers.push(slideBuffer);
        }

        console.log(
          `[carousel-task] slide ${i + 1}/${payload.slides.length} uploaded: ${url}`
        );
      }

      // === M-126: EDITOR-CHEFE VISUAL — revisão multimodal do carrossel MONTADO ===
      // PONTO EXATO: depois do loop de conteúdo (os buffers ainda existem) e ANTES
      // dos slides sintéticos de prova/follow — assim o slideIndex do juiz fica
      // alinhado 1:1 com payload.slides, e os cards sintéticos (arte determinística
      // da marca, sem foto pra errar) ficam fora do julgamento.
      // FAIL com fix de imagem → UMA retentativa dirigida: re-renderiza SÓ os
      // slides apontados com a query do fix (respeitando o carouselBudget — se os
      // tetos já estouraram, o retry só produziria gradiente: pula) e re-julga UMA
      // vez. FAIL persistente NÃO derruba a produção: o veredito viaja no retorno
      // e o enqueue-content força a publication pra 'pending' com as notas.
      visualQa = await reviewRenderedPost({
        images: qaBuffers,
        caption: payload.caption ?? "",
        format: "carousel",
        niche: config.nicho,
        // M-179 — o juiz precisa saber que o carrossel é TIPOGRÁFICO (sem foto):
        // não exige coerência de foto, julga legibilidade/hierarquia/entrega/CTA.
        template: payload.template,
      });
      if (visualQa && !visualQa.pass) {
        logger.warn("carousel-task: visual-qa: reprovado", {
          scrollStopper: visualQa.scrollStopper,
          issues: visualQa.issues,
        });
        const targets = selectImageRetryTargets(visualQa, payload.slides.length);
        // M-166 — AUTOCORREÇÃO DA LEGENDA junto do retry de imagem: as issues
        // TEXTUAIS (tease-sem-entrega/cta-dupla) eram o buraco — o retry só
        // consertava imagem, o re-julgamento reprovava de novo pelas mesmas
        // notas de copy, e o M-137 duplicava o slot com um post novo.
        const captionCritique = selectCaptionCritique(visualQa);
        let didTextRewrite = false;
        if (captionCritique && (payload.caption ?? "").trim().length > 0) {
          const rewritten = await rewriteCaptionFromEditorNotes({
            caption: payload.caption ?? "",
            critique: captionCritique,
            niche: config.nicho,
          });
          if (rewritten) {
            revisedCaption = rewritten;
            didTextRewrite = true;
            logger.info(
              "[carousel-task] M-166: legenda auto-corrigida pelas notas do Editor Visual"
            );
          } else {
            logger.info(
              "[carousel-task] M-166: reescrita da legenda indisponível/rejeitada pelas guardas — mantendo original"
            );
          }
        }
        // Orçamento esgotado em TODOS os degraus (stock/Gemini/screenshot) → o
        // re-render cairia no gradiente e não consertaria nada: pula o retry.
        const budgetExhausted =
          carouselBudget.stockUsed.n >= carouselBudget.maxStock &&
          carouselBudget.geminiUsed.n >= carouselBudget.maxGemini &&
          carouselBudget.shotsUsed.n >= carouselBudget.maxShots;
        const willRetryImages = targets.length > 0 && !budgetExhausted;
        if (targets.length === 0) {
          logger.info(
            "[carousel-task] visual-qa: sem fix acionável de imagem — veredito segue pro chamador"
          );
        } else if (budgetExhausted) {
          logger.info(
            "[carousel-task] visual-qa: orçamento de imagem esgotado — pulando retry dirigido"
          );
        }
        // M-166 (red-team) — slides EFETIVAMENTE re-renderizados: o merge de
        // honestidade abaixo só absolve issue bloqueante de imagem cujo slide
        // realmente ganhou imagem nova.
        const retriedSlides = new Set<number>();
        if (willRetryImages) {
          for (const t of targets) {
            try {
              const retryBuffer = await renderContentSlide(t.slideIndex, t.query);
              assertImageWithinMetaLimits(
                retryBuffer,
                `slide ${t.slideIndex + 1} (retry visual)`
              );
              const retryKey = makeR2Key(config.clientId, "png");
              const retryUrl = await uploadToR2(retryKey, retryBuffer, "image/png");
              urls[t.slideIndex] = retryUrl;
              qaBuffers[t.slideIndex] = retryBuffer;
              if (payload.returnBuffers) buffers[t.slideIndex] = retryBuffer;
              retriedSlides.add(t.slideIndex);
              logger.info(
                `[carousel-task] visual-qa: slide ${t.slideIndex + 1} re-renderizado com query do juiz ("${t.query}"): ${retryUrl}`
              );
            } catch (e) {
              // Retry é best-effort: falhou → o slide original permanece.
              logger.warn(
                `[carousel-task] visual-qa: retry do slide ${t.slideIndex + 1} falhou (mantendo original): ${
                  e instanceof Error ? e.message : String(e)
                }`
              );
            }
          }
        }
        // M-166 — re-julga UMA vez se HOUVE conserto (imagem OU legenda);
        // antes só o retry de imagem re-julgava. Juiz indisponível → mantém
        // o veredito REPROVADO original (caminho seguro: vira 'pending').
        if (willRetryImages || didTextRewrite) {
          const reJudge = await reviewRenderedPost({
            images: qaBuffers,
            caption: revisedCaption ?? payload.caption ?? "",
            format: "carousel",
            niche: config.nicho,
            // M-179 — mesma régua tipográfica no re-julgamento.
            template: payload.template,
          });
          if (reJudge) {
            // M-166 (red-team, linha da honestidade) — issue BLOQUEANTE de
            // imagem cujo slide NÃO foi re-renderizado nunca é absolvida por
            // variância do re-julgamento: o merge a re-injeta (força pending).
            visualQa = mergeUnfixedBlockingImageIssues(
              visualQa,
              reJudge,
              retriedSlides
            );
            logger.info(
              `[carousel-task] visual-qa: re-julgamento pós-conserto: ${
                visualQa.pass ? "aprovado" : "reprovado"
              } (scroll-stopper ${visualQa.scrollStopper}/10)`
            );
          } else {
            // M-166 (red-team) — reescrita SEM re-julgamento é texto que
            // nenhum juiz viu: descarta (a legenda ORIGINAL, que foi a
            // julgada, segue com o veredito original — estado coerente).
            if (didTextRewrite) {
              revisedCaption = null;
              logger.info(
                "[carousel-task] M-166: re-julgamento indisponível — descartando a reescrita (legenda julgada segue)"
              );
            }
            logger.info(
              "[carousel-task] visual-qa: re-julgamento indisponível — mantendo veredito reprovado"
            );
          }
        }
      } else if (visualQa) {
        logger.info(
          `[carousel-task] visual-qa: aprovado (scroll-stopper ${visualQa.scrollStopper}/10)`
        );
      }

      // M-110 — SLIDE DE PROVA DOCUMENTAL: quando o motor validou uma fonte real
      // (payload.sourceProof) E o template é dramatic, insere um slide SINTÉTICO
      // recriando o card da fonte (publisher + manchete + data + URL real) na
      // POSIÇÃO 2 do carrossel (índice 1 do array) — logo APÓS a capa: a evidência
      // valida o hook antes do miolo. ATENÇÃO: diferente do follow-slide (que é
      // APPEND), este entra no MEIO do array via splice — a numeração dos slides da
      // IA (capa=1, 1ª ferramenta=2...) fica intacta porque o render posicional do
      // dramatic é curto-circuitado pela flag proofSlide (não usa slideNumber). O
      // flag proofSlide também pula a cascata de fundo (o card tem arte própria).
      // Best-effort: falha NÃO derruba o carrossel. Kill-switch CAROUSEL_PROOF_SLIDE.
      // Teto da Meta: no máx. 10 imagens — sem espaço (já com 10) → pula com log.
      // M-179 — o slide de prova também vale no tipográfico (o card sintético é
      // arte própria, sem foto de fundo — o router typographic delega ao mesmo
      // _dramatic_proof, mantendo a identidade da fonte).
      if (
        (isDramatic || isTypographic) &&
        payload.sourceProof &&
        envFlag("CAROUSEL_PROOF_SLIDE", true)
      ) {
        if (urls.length >= 10) {
          console.log(
            "[carousel-task] proof-slide pulado: carrossel já tem 10 imagens (teto Meta)"
          );
        } else {
          try {
            const proofBuffer = await generateImage({
              text: "__PROOF__", // ignorado pelo render (flag curto-circuita)
              width: 1080,
              height: 1080,
              niche: config.nicho,
              instagramHandle: config.instagramHandle,
              // slideNumber/totalSlides são irrelevantes p/ o render (a flag
              // proofSlide curto-circuita o roteamento posicional); só descritivos.
              slideNumber: 2,
              totalSlides: payload.slides.length + 1,
              template: payload.template,
              proofSlide: payload.sourceProof,
              authorName,
              avatarPath,
            });
            assertImageWithinMetaLimits(proofBuffer, "slide prova");
            const proofKey = makeR2Key(config.clientId, "png");
            const proofUrl = await uploadToR2(proofKey, proofBuffer, "image/png");
            // splice na POSIÇÃO 1 (após a capa) — NÃO append. urls e buffers
            // andam juntos, então o splice tem de espelhar em ambos p/ não
            // desalinhar o retorno base64 (video-task reconstrói por índice).
            urls.splice(1, 0, proofUrl);
            if (payload.returnBuffers) buffers.splice(1, 0, proofBuffer);
            console.log(
              `[carousel-task] proof-slide inserido na posição 2: ${proofUrl}`
            );
          } catch (e) {
            console.warn(
              `[carousel-task] proof-slide falhou (carrossel segue sem ele): ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        }
      }

      // M-107 #10 — SLIDE DE CONVERSÃO ("siga pra não perder"): 5/5 carrosséis da
      // régua fecham com um follow-card (avatar + nome + botão Seguir). Slide
      // SINTÉTICO appendado após os da IA — não conta pro numerador dos slides de
      // conteúdo (o flag followSlide curto-circuita o render, sem cascata/foto).
      // Guarda do teto: a Meta aceita no máx. 10 imagens por carrossel — com 10
      // slides de conteúdo o follow é pulado (nunca degrada o post inteiro).
      // Best-effort: falha no follow NÃO derruba o carrossel (os slides já subiram).
      // M-109 #controle-de-marca — PRECEDÊNCIA do gate do slide de conversão:
      //   1) followSlideEnabled === false na conta → DESLIGA só esta conta
      //      (controle do cliente; ausente/true = mantém o comportamento atual).
      //   2) env CAROUSEL_FOLLOW_SLIDE=off → kill-switch GLOBAL do operador
      //      (desliga pra todo mundo, ganha de tudo).
      // Ou seja: sai o slide de conversão quando o template é dramatic/typographic
      // (M-179 — o follow-card é arte própria sem foto, delegado ao mesmo
      // _dramatic_follow) E o cliente não desligou E o operador não matou global.
      const followSlideOnForAccount = config.followSlideEnabled !== false;
      if (
        (isDramatic || isTypographic) &&
        followSlideOnForAccount &&
        envFlag("CAROUSEL_FOLLOW_SLIDE", true)
      ) {
        if (urls.length >= 10) {
          console.log(
            "[carousel-task] follow-slide pulado: carrossel já tem 10 imagens (teto Meta)"
          );
        } else {
          try {
            const followBuffer = await generateImage({
              text: "__FOLLOW__", // ignorado pelo render (flag curto-circuita)
              width: 1080,
              height: 1080,
              niche: config.nicho,
              instagramHandle: config.instagramHandle,
              slideNumber: payload.slides.length + 1,
              totalSlides: payload.slides.length + 1,
              template: payload.template,
              followSlide: true,
              authorName,
              avatarPath,
            });
            assertImageWithinMetaLimits(followBuffer, "slide follow");
            const followKey = makeR2Key(config.clientId, "png");
            const followUrl = await uploadToR2(followKey, followBuffer, "image/png");
            urls.push(followUrl);
            if (payload.returnBuffers) buffers.push(followBuffer);
            console.log(`[carousel-task] follow-slide uploaded: ${followUrl}`);
          } catch (e) {
            console.warn(
              `[carousel-task] follow-slide falhou (carrossel segue sem ele): ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        }
      }

      // M-103 — resumo da coerência visual (diagnóstico). shotsUsed = screenshots
      // REAIS aplicados (conta no sucesso); geminiUsed = TENTATIVAS Gemini (conta
      // no attempt, p/ o teto de cota) — pode incluir um 429 que caiu no gradiente.
      console.log(
        `[carousel-task] visuais: ${carouselBudget.shotsUsed.n} screenshot(s) + ` +
          `${carouselBudget.geminiUsed.n} tentativa(s) Gemini + ` +
          `${carouselBudget.stockUsed.n} stock em ${payload.slides.length} ` +
          `slides (demais → gradiente da marca)`
      );
    } finally {
      // Limpa o avatar temporário (se baixado), aconteça o que acontecer.
      if (avatarPath) {
        await unlink(avatarPath).catch(() => {});
      }
    }

    // Montar resultado
    // M-126 — o veredito do juiz visual viaja no retorno: produce-media o anexa
    // ao ProducedMedia e o enqueue-content decide status/notas da publication.
    // M-166 — revisedCaption idem: a legenda auto-corrigida vira a legenda da
    // fila (o enqueue substitui ANTES dos appends/travas/insert).
    const result: {
      urls: string[];
      slideBuffers?: string[];
      visualQa?: VisualQaVerdict;
      revisedCaption?: string;
    } = { urls };
    if (visualQa) {
      result.visualQa = visualQa;
    }
    if (revisedCaption) {
      result.revisedCaption = revisedCaption;
    }

    // Buffers convertidos para base64 — JSON não suporta Buffer diretamente
    // video-task reconverte: Buffer.from(base64, "base64") (per D-09)
    //
    // AUD-F9 — TODO (slides via R2, NÃO implementado nesta fase): hoje os slides
    // intermediários viajam como base64 no payload de retorno (7-13MB), o que é
    // pesado. A ideia seria subir os buffers ao R2 (uploadToR2 já existe aqui) e
    // devolver KEYS/URLs em vez de base64; o video-task baixaria das URLs.
    //
    // DECISÃO (AUD-F9): NÃO fazer agora. Motivos:
    //   1) CAMINHO DORMENTE — nenhum orquestrador de produção passa
    //      `returnBuffers: true`. Veja src/orchestration/produce-media.ts: o case
    //      "carousel" chama carouselTask SEM returnBuffers (slides 1080x1080), e o
    //      case "video" chama videoTask SEM preRenderedSlides (o reel gera os
    //      próprios slides 1080x1920). Ou seja, este ramo base64 NÃO roda em prod
    //      hoje — trocar o formato do payload traria RISCO sem benefício vivo.
    //   2) ACOPLAMENTO DE CONTRATO — migrar exigiria mudar (a) o RETORNO daqui
    //      (slideBuffers:string[] base64 → keys/URLs), (b) o consumo em
    //      video-task (preRenderedSlides), E (c) o contrato do ORQUESTRADOR em
    //      produce-media.ts (fora do escopo desta fase). Fazer só 2 dos 3 lados
    //      deixaria um contrato incoerente.
    // COMO RETOMAR com segurança: mudar os 3 lados juntos, num único PR, com o
    // fluxo carousel→video REALMENTE ativado (returnBuffers=true) e testado
    // ponta-a-ponta; e limpar as keys R2 intermediárias após o consumo.
    if (payload.returnBuffers && buffers.length > 0) {
      result.slideBuffers = buffers.map((b) => b.toString("base64"));
    }

    return result;
  },
});
