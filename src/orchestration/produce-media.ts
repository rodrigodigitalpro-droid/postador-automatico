/**
 * produceMedia — Helper de produção de mídia por formato.
 *
 * Extraído de pipeline-run (Parte 4 do fluxo SaaS) para ser reutilizado por
 * pipeline-run (auto-publish single-client) e enqueue-content (fila do dashboard).
 *
 * Recebe o GeneratedContent + ClientConfig + os invocadores das tasks de
 * produção (image/carousel/video) e retorna a mídia produzida normalizada:
 *   { format: 'image'|'carousel'|'reel', mediaUrl?, mediaUrls?, slides?, durationMs? }
 *
 * Contratos de interface (docs/interface-contracts.md), preservados de pipeline-run:
 *   Contract 1: "video" → "reel" (tradução de formato)
 *   Contract 2: script:string → slides:string[] via scriptToSlides()
 *   Contract 3: url → mediaUrl, urls → mediaUrls (rename de campo)
 *
 * As tasks são injetadas como dependências (invokers) para manter o helper
 * testável sem o runtime do Trigger.dev.
 */
import type { GeneratedContent } from "../schemas/generated-content.js";
import type { ClientConfig } from "../schemas/client-config.js";
import { scriptToSlides } from "./script-to-slides.js";

/**
 * M-65 #3 — alinha os domínios de logo ao número de slides. A IA deve devolver
 * `slideDomains` alinhado por índice com `slides`; isto força o tamanho EXATO
 * (trunca excesso, completa faltantes com "") para um logo nunca cair no slide
 * errado por desalinhamento de comprimento. undefined/vazio → undefined (sem
 * logos, comportamento atual).
 */
export function normalizeToCount(
  arr: string[] | undefined,
  count: number
): string[] | undefined {
  if (!arr || arr.length === 0) return undefined;
  const out = arr.slice(0, count);
  while (out.length < count) out.push("");
  return out;
}

/** @deprecated alias — use `normalizeToCount`. Mantido p/ compat (M-65 #3, carrossel, testes). */
export const normalizeSlideDomains = normalizeToCount;

/** Resultado de uma task que retorna ok/output (espelha o triggerAndWait do Trigger.dev). */
export type TaskInvocationResult<T> =
  | { ok: true; output: T }
  | { ok: false; error: unknown };

/** Invocadores das tasks de produção (ex.: imageTask.triggerAndWait). */
export interface ProduceMediaTasks {
  imageTask: (payload: {
    script: string;
    clientConfig: unknown;
    /** M-45 — query da foto de fundo derivada do tema do post. */
    imageQuery?: string;
  }) => Promise<TaskInvocationResult<{ url: string }>>;
  carouselTask: (payload: {
    slides: string[];
    clientConfig: unknown;
    /** W-28 — molde visual: "default" | "thread" (fio estilo tweet). */
    template?: string;
    /** M-45 — query da foto de fundo derivada do tema do post. */
    imageQuery?: string;
    /** Logo real da ferramenta por slide (domínio alinhado a slides). */
    slideDomains?: string[];
  }) => Promise<TaskInvocationResult<{ urls: string[] }>>;
  videoTask: (payload: {
    slides: string[];
    clientConfig: unknown;
    /** M-45 — query da foto de fundo derivada do tema do post. */
    imageQuery?: string;
    /** M-54 — frase-âncora do hook (TARJA VERMELHA 0-3s) gerada pela IA. */
    hookFrase?: string;
    /** M-66 — mood da trilha de fundo casado ao tom do vídeo (escolhido pela IA). */
    musicMood?: string;
    /** M-75 — query de b-roll POR CENA (tema), alinhada por índice aos slides. */
    brollQueries?: string[];
    /** M-75 — domínio oficial por cena (ferramenta nomeada) p/ UI real, alinhado. */
    brollDomains?: string[];
  }) => Promise<TaskInvocationResult<{ url: string; durationMs: number }>>;
}

/** Mídia produzida, normalizada por formato. */
export type ProducedMedia =
  | { format: "image"; mediaUrl: string }
  | { format: "carousel"; mediaUrls: string[]; slides: string[] }
  | { format: "reel"; mediaUrl: string; durationMs: number }
  // Post de texto puro (Threads): sem mídia — o corpo é a caption.
  | { format: "text" };

/** Logger mínimo opcional (compatível com logger do Trigger.dev). */
export interface ProduceMediaLogger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

/**
 * Produz a mídia para o conteúdo gerado, roteando por formato.
 * O clientConfig já validado é passado como `rawClientConfig` para as tasks
 * (elas revalidam internamente via ClientConfigSchema).
 */
export async function produceMedia(
  generatedContent: GeneratedContent,
  clientConfig: ClientConfig,
  rawClientConfig: unknown,
  tasks: ProduceMediaTasks,
  logger?: ProduceMediaLogger
): Promise<ProducedMedia> {
  switch (generatedContent.format) {
    case "image": {
      logger?.info("produce-media: roteando para image-task", {
        clientId: clientConfig.clientId,
      });

      const imageResult = await tasks.imageTask({
        script: generatedContent.script,
        clientConfig: rawClientConfig,
        imageQuery: generatedContent.imageQuery,
      });

      if (!imageResult.ok) {
        logger?.error("produce-media: image-task falhou", {
          clientId: clientConfig.clientId,
          error: imageResult.error,
        });
        throw new Error(
          `image-task falhou: ${JSON.stringify(imageResult.error)}`
        );
      }

      // Contract 3: url → mediaUrl
      return { format: "image", mediaUrl: imageResult.output.url };
    }

    case "carousel": {
      logger?.info("produce-media: roteando para carousel-task", {
        clientId: clientConfig.clientId,
        slideCount: generatedContent.slides.length,
      });

      const carouselResult = await tasks.carouselTask({
        slides: generatedContent.slides,
        clientConfig: rawClientConfig,
        template: generatedContent.template,
        imageQuery: generatedContent.imageQuery,
        slideDomains: normalizeSlideDomains(
          generatedContent.slideDomains,
          generatedContent.slides.length
        ),
      });

      if (!carouselResult.ok) {
        logger?.error("produce-media: carousel-task falhou", {
          clientId: clientConfig.clientId,
          error: carouselResult.error,
        });
        throw new Error(
          `carousel-task falhou: ${JSON.stringify(carouselResult.error)}`
        );
      }

      // Contract 3: urls → mediaUrls. slides guarda os textos (preview/db).
      return {
        format: "carousel",
        mediaUrls: carouselResult.output.urls,
        slides: generatedContent.slides,
      };
    }

    case "video": {
      // Contract 2: script:string → slides:string[] via scriptToSlides()
      const slides = scriptToSlides(generatedContent.script);

      logger?.info("produce-media: roteando para video-task", {
        clientId: clientConfig.clientId,
        slideCount: slides.length,
      });

      const videoResult = await tasks.videoTask({
        slides,
        clientConfig: rawClientConfig,
        imageQuery: generatedContent.imageQuery,
        // M-54 — frase-âncora do hook (TARJA VERMELHA 0-3s). Ausente → o
        // video-task cai na 1ª frase do roteiro (fallback).
        hookFrase: generatedContent.hookFrase,
        // M-66 — mood da trilha casado ao tom do post; vira a 1ª preferência
        // do fetchBackgroundMusic (antes da tendência/nicho).
        musicMood: generatedContent.musicMood,
        // M-75 — b-roll POR CENA: alinha os arrays da IA ao nº de cenas pós-split
        // (scriptToSlides pode fundir/re-splitar frases). Faltantes → "" (cai pro
        // nicho naquela cena, gracioso); excesso → truncado.
        brollQueries: normalizeToCount(
          generatedContent.brollQueries,
          slides.length
        ),
        brollDomains: normalizeToCount(
          generatedContent.brollDomains,
          slides.length
        ),
      });

      if (!videoResult.ok) {
        logger?.error("produce-media: video-task falhou", {
          clientId: clientConfig.clientId,
          error: videoResult.error,
        });
        throw new Error(
          `video-task falhou: ${JSON.stringify(videoResult.error)}`
        );
      }

      // Contract 1: "video" → "reel" + Contract 3: url → mediaUrl
      return {
        format: "reel",
        mediaUrl: videoResult.output.url,
        durationMs: videoResult.output.durationMs,
      };
    }

    case "text": {
      // Post de TEXTO PURO (Threads): não há mídia a produzir — o corpo do post
      // é a própria caption. Apenas normaliza o formato.
      logger?.info("produce-media: formato text (sem mídia)", {
        clientId: clientConfig.clientId,
      });
      return { format: "text" };
    }
  }
}
