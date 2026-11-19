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
import { fixHookAnglicisms } from "../generation/anti-slop-guard.js";
import type { VisualQaVerdict } from "../generation/visual-qa.js";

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

/**
 * M-89/Item-A (SINCRONIA cena↔fala) — re-alinha um array da IA (1 entrada por
 * FRASE) ao nº de CENAS pós-`scriptToSlides` (que funde/re-splita frases,
 * mudando a contagem). `normalizeToCount` só truncava/preenchia → a query da
 * cena saía DESLOCADA (queixa do fundador: "a UI do ChatGPT aparece ANTES da
 * narração falar dele"). Aqui mapeia por POSIÇÃO PROPORCIONAL: cena i recebe a
 * entrada da fração equivalente no array de origem. Quando as contagens batem
 * (caso comum) é identidade. undefined/vazio → undefined (cai pro nicho).
 */
/** M-112 (review) — o remap PROPORCIONAL pode duplicar um label em cenas
 * vizinhas ("VAZAMENTO NA ANTHROPIC" 2x seguidas = cara de template). Zera a
 * repetição consecutiva (cena fica sem pill, que é o comportamento correto). */
function dedupeConsecutive(arr: string[] | undefined): string[] | undefined {
  if (!arr) return arr;
  const out = arr.slice();
  for (let i = 1; i < out.length; i++) {
    if (out[i] && out[i] === out[i - 1]) out[i] = "";
  }
  return out;
}

export function remapToCount(
  arr: string[] | undefined,
  count: number
): string[] | undefined {
  if (!arr || arr.length === 0 || count <= 0) return undefined;
  if (arr.length === count) return arr.slice();
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0 : i / (count - 1);
    const srcIdx = Math.round(frac * (arr.length - 1));
    out.push(arr[srcIdx] ?? "");
  }
  return out;
}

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
    /** M-126 — legenda do post: o juiz visual julga imagem+texto MONTADOS. */
    caption?: string;
  }) => Promise<
    TaskInvocationResult<{ url: string; visualQa?: VisualQaVerdict | null }>
  >;
  carouselTask: (payload: {
    slides: string[];
    clientConfig: unknown;
    /** W-28 — molde visual: "default" | "thread" (fio estilo tweet). */
    template?: string;
    /** M-45 — query da foto de fundo derivada do tema do post. */
    imageQuery?: string;
    /** Logo real da ferramenta por slide (domínio alinhado a slides). */
    slideDomains?: string[];
    /** M-103 — query de imagem de fundo POR SLIDE (tema do slide), alinhada a slides. */
    slideQueries?: string[];
    /** M-110 — referência de prova documental JÁ VALIDADA (gera slide sintético de fonte). */
    sourceProof?: {
      publisher: string;
      headline: string;
      dateISO?: string;
      url: string;
    };
    /** M-126 — legenda do post: o juiz visual julga imagem+texto MONTADOS. */
    caption?: string;
  }) => Promise<
    TaskInvocationResult<{
      urls: string[];
      visualQa?: VisualQaVerdict | null;
      /** M-166 — legenda auto-corrigida pelas notas do Editor Visual. */
      revisedCaption?: string;
    }>
  >;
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
    /** M-112 — rótulo (kicker) POR CENA, específico do conteúdo, alinhado aos slides. */
    sceneLabels?: string[];
    /** M-127 — legenda do post: o juiz visual julga frames+roteiro+legenda MONTADOS. */
    caption?: string;
    /** M-139 (LEGADO) — SEM trilha de fundo. Substituído por targetPlatforms
     *  (M-140): a política por rede decide, e o reel sai em DUAS variantes. */
    muteMusic?: boolean;
    /** M-140 — redes-alvo do post: master limpo (YouTube) + variante com
     *  trilha (IG/Threads/TikTok) mixada em pós-processo. */
    targetPlatforms?: string[];
  }) => Promise<
    TaskInvocationResult<{
      url: string;
      /** M-140 — variante SEM trilha (YouTube). Ausente = uma variante só. */
      urlNoMusic?: string;
      /** M-196 — poster do reel (frame do próprio vídeo). Ausente = sem capa. */
      coverUrl?: string;
      durationMs: number;
      /** M-127 — veredito do editor-chefe visual do REEL (null/ausente = juiz indisponível). */
      visualQa?: VisualQaVerdict | null;
    }>
  >;
}

/** Mídia produzida, normalizada por formato.
 * M-126/M-127 — image/carousel/reel carregam o veredito do EDITOR-CHEFE VISUAL
 * (visualQa): o enqueue-content o usa pra forçar 'pending' + notas quando o
 * juiz reprova. undefined/null = juiz indisponível/desligado (fluxo intacto). */
export type ProducedMedia =
  | { format: "image"; mediaUrl: string; visualQa?: VisualQaVerdict | null }
  | {
      format: "carousel";
      mediaUrls: string[];
      slides: string[];
      visualQa?: VisualQaVerdict | null;
      /** M-166 — legenda AUTO-CORRIGIDA pelas notas do Editor Visual (o
       *  enqueue a usa no lugar da original quando presente). */
      revisedCaption?: string | null;
    }
  | {
      format: "reel";
      mediaUrl: string;
      /** M-140 — variante SEM trilha de biblioteca (o YouTube recebe esta). */
      mediaUrlNoMusic?: string;
      /** M-196 — poster do reel; sem ele a prévia do painel abre vazia. */
      coverUrl?: string;
      durationMs: number;
      visualQa?: VisualQaVerdict | null;
    }
  // Post de texto puro (Threads): sem mídia — o corpo é a caption.
  | { format: "text" }
  /**
   * M-187 — SEM MATERIAL REAL, NÃO PRODUZ (mandato do fundador 27/07, verbatim:
   * "não quero mais esse modelo cru de carrosséis e reels que já se provaram
   * fracassados, não repita esse tipo de criação genérica em hipótese alguma").
   *
   * CONTEXTO: dois posts na fila motivaram isto — um carrossel TIPOGRÁFICO
   * (gradiente + texto, sem foto) e um reel de SLIDES ESTÁTICOS (o juiz visual
   * deu 3/10: "sem cenas de vídeo reais ou movimento"). Os dois são a mesma
   * doença: sem matéria-prima real (vídeo/foto de verdade), o motor INVENTAVA
   * um visual — e os dados da conta dizem que isso rende 0-3 curtidas, contra
   * 25-38 do reel de notícia com vídeo real.
   *
   * HISTÓRICO QUE NÃO PODE SE REPETIR: o carrossel gradiente já tinha sido
   * feito (M-98) e revertido pelo fundador; o reel de slides já tinha sido
   * vetado (M-127, "os mesmos slides dos carrosséis formando um vídeo não têm
   * fundamento"). O M-179 recriou o primeiro com outro nome. Este retorno
   * existe pra que a decisão seja ESTRUTURAL, não uma regra de prompt que a
   * próxima refatoração esquece.
   *
   * O chamador NÃO cria publication: o slot fica vazio (ou vira texto puro no
   * Threads, que dispensa visual). Publicar genérico é pior que não publicar —
   * post ruim derruba o alcance médio da conta e não constrói audiência.
   */
  | { format: "none"; reason: string };

/** Logger mínimo opcional (compatível com logger do Trigger.dev). */
export interface ProduceMediaLogger {
  info: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
}

/**
 * M-220 — PURA: o formato GERADO pedido está bloqueado pelos kill-switches do
 * M-187? Devolve o motivo legível (o MESMO que o 'none' do produceMedia
 * carrega) ou null quando o formato pode ser produzido.
 *
 * Existe para o dispatcher e o enqueue-content checarem ANTES de gastar as
 * chamadas de LLM do generate-content: antes, o motor gerava o post inteiro e
 * só aqui descobria que imagem/carrossel do zero estavam desligados. O reel
 * não entra: o 'none' dele depende do video-task falhar (sem vídeo real), o
 * que só se sabe depois de tentar.
 */
export function generatedFormatBlockedReason(
  format: string | undefined,
  env: Record<string, string | undefined> = process.env
): string | null {
  if (format === "image" && (env.IMAGE_GENERATED ?? "").toLowerCase() !== "on") {
    return "imagem gerada do zero não tem material real (M-187) — só o radar atende este formato";
  }
  if (
    format === "carousel" &&
    (env.CAROUSEL_GENERATED ?? "").toLowerCase() !== "on"
  ) {
    return "carrossel gerado do zero não tem material real (M-187) — só o radar atende este formato";
  }
  return null;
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
  logger?: ProduceMediaLogger,
  /** M-139/M-140 — conformidade por destino: targetPlatforms ativa a variante
   *  de mídia POR REDE (com/sem trilha); muteMusic é o legado. Opcional:
   *  chamadas antigas seguem intactas. */
  opts?: { muteMusic?: boolean; targetPlatforms?: string[] }
): Promise<ProducedMedia> {
  switch (generatedContent.format) {
    case "image": {
      // M-187 — IMAGEM GERADA DO ZERO TAMBÉM NÃO EXISTE MAIS.
      // Mesma doença do carrossel tipográfico: sem foto real, a image-task
      // monta texto sobre gradiente/stock — "criação genérica" vetada pelo
      // fundador em 27/07. O slot de IMAGEM já tem quem o atenda com material
      // REAL desde o M-167: o radar-first monta o tweet-print (card real de um
      // post real do X, com o texto e o avatar verdadeiros). Sem candidato do
      // radar, o slot fica vazio. Kill-switch: IMAGE_GENERATED=on reabre.
      // M-220 — a decisão mora em generatedFormatBlockedReason (reusada antes
      // da geração pelo dispatcher/enqueue-content).
      const imageBlocked = generatedFormatBlockedReason("image");
      if (imageBlocked) {
        logger?.info(
          "produce-media: M-187 — imagem gerada do zero está desativada (sem material real); o slot só é atendido pelo radar (tweet-print)",
          { clientId: clientConfig.clientId }
        );
        return { format: "none", reason: imageBlocked };
      }

      logger?.info("produce-media: roteando para image-task", {
        clientId: clientConfig.clientId,
      });

      const imageResult = await tasks.imageTask({
        script: generatedContent.script,
        clientConfig: rawClientConfig,
        imageQuery: generatedContent.imageQuery,
        // M-126 — o juiz visual precisa da legenda pra julgar o post MONTADO.
        caption: generatedContent.caption,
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

      // Contract 3: url → mediaUrl. M-126: veredito do juiz visual acompanha.
      return {
        format: "image",
        mediaUrl: imageResult.output.url,
        visualQa: imageResult.output.visualQa,
      };
    }

    case "carousel": {
      logger?.info("produce-media: roteando para carousel-task", {
        clientId: clientConfig.clientId,
        slideCount: generatedContent.slides.length,
      });

      // M-179 — MORTE AO TUTORIAL ILUSTRADO: o carrossel gerado é agora 100%
      // TIPOGRÁFICO ("tweet em slides", ZERO foto, identidade Nebula da casa). O
      // template default vira "typographic" (era "dramatic" no M-98). No fluxo
      // tipográfico NÃO há foto, então slideQueries/slideDomains/imageQuery não
      // são passados (o carousel-task nem chama a cascata de imagem). O env
      // CAROUSEL_TEMPLATE continua permitindo override (ex.: voltar ao "dramatic"
      // legado com foto, ou "thread") — nesse caso os campos de imagem voltam a
      // viajar, pra não quebrar o caminho legado.
      const carouselTemplate = process.env.CAROUSEL_TEMPLATE || "typographic";
      const isTypographic = carouselTemplate === "typographic";

      // M-187 — CARROSSEL GERADO DO ZERO NÃO EXISTE MAIS.
      // O typographic (M-179) é gradiente + texto: material INVENTADO. O
      // fundador rejeitou ao ver na prática ("modelo cru... já se provaram
      // fracassados") — e ele tinha rejeitado o equivalente antes (M-98,
      // carrossel 100% gradiente). O caminho legado com foto de banco também
      // não volta: a cascata de stock foi banida no M-179 justamente por
      // entregar foto tangencial.
      // O QUE SOBRA (e é o que funciona): o slot de carrossel é atendido pelo
      // RADAR — post real com 2+ fotos REAIS da fonte (M-172/M-179), o único
      // carrossel que o fundador aprovou sem ressalva. Sem candidato do radar,
      // o slot fica vazio em vez de virar gradiente.
      // Kill-switch de emergência: CAROUSEL_GENERATED=on reabre o caminho.
      // M-220 — mesma decisão do generatedFormatBlockedReason.
      const carouselBlocked = generatedFormatBlockedReason("carousel");
      if (carouselBlocked) {
        logger?.info(
          "produce-media: M-187 — carrossel gerado do zero está desativado (sem material real); o slot só é atendido pelo radar",
          { clientId: clientConfig.clientId, template: carouselTemplate }
        );
        return { format: "none", reason: carouselBlocked };
      }
      const carouselResult = await tasks.carouselTask({
        slides: generatedContent.slides,
        clientConfig: rawClientConfig,
        template: carouselTemplate,
        // M-179 — sem foto no fluxo tipográfico: os campos de imagem só viajam
        // nos templates LEGADOS (dramatic/thread com foto), via override do env.
        imageQuery: isTypographic ? undefined : generatedContent.imageQuery,
        slideDomains: isTypographic
          ? undefined
          : normalizeSlideDomains(
              generatedContent.slideDomains,
              generatedContent.slides.length
            ),
        // M-103 — query de imagem POR SLIDE (só legado). No typographic → undefined.
        slideQueries: isTypographic
          ? undefined
          : normalizeToCount(
              generatedContent.slideQueries,
              generatedContent.slides.length
            ),
        // M-110 — prova documental já validada pelo motor (generate-content). O
        // carousel-task decide se insere o slide (dramatic/typographic + kill-switch).
        sourceProof: generatedContent.sourceProof,
        // M-126 — o juiz visual precisa da legenda pra julgar o post MONTADO.
        caption: generatedContent.caption,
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
      // M-126: veredito do juiz visual acompanha. M-166: legenda corrigida idem.
      return {
        format: "carousel",
        mediaUrls: carouselResult.output.urls,
        slides: generatedContent.slides,
        visualQa: carouselResult.output.visualQa,
        revisedCaption: carouselResult.output.revisedCaption ?? null,
      };
    }

    case "video": {
      // Contract 2: script:string → slides:string[] via scriptToSlides()
      const slides = scriptToSlides(generatedContent.script);

      // M-89/Item-C — sonda de desalinhamento: discrimina se a IA emitiu o nº
      // ERRADO de queries ou se o scriptToSlides MUDOU a contagem (funde/splita).
      if (
        generatedContent.brollQueries &&
        generatedContent.brollQueries.length !== slides.length
      ) {
        logger?.info("produce-media: brollQueries desalinhado de slides (remap)", {
          clientId: clientConfig.clientId,
          queries: generatedContent.brollQueries.length,
          slides: slides.length,
        });
      }

      logger?.info("produce-media: roteando para video-task", {
        clientId: clientConfig.clientId,
        slideCount: slides.length,
      });

      const videoResult = await tasks.videoTask({
        slides,
        clientConfig: rawClientConfig,
        imageQuery: generatedContent.imageQuery,
        // M-140 — a política de trilha é POR REDE: o video-task renderiza o
        // master limpo (YouTube/anti-Content ID) e mixa a variante com música
        // (IG/Threads/TikTok) em pós-processo. muteMusic segue como legado.
        muteMusic: opts?.muteMusic,
        targetPlatforms: opts?.targetPlatforms,
        // M-54 — frase-âncora do hook (TARJA VERMELHA 0-3s). Ausente → o
        // video-task cai na 1ª frase do roteiro (fallback).
        // M-79 — rede de segurança: corrige anglicismos vazados ("AGENTS"→"AGENTES")
        // mesmo se a IA desobedecer o lock de idioma do prompt.
        hookFrase: generatedContent.hookFrase
          ? fixHookAnglicisms(generatedContent.hookFrase)
          : generatedContent.hookFrase,
        // M-66 — mood da trilha casado ao tom do post; vira a 1ª preferência
        // do fetchBackgroundMusic (antes da tendência/nicho).
        musicMood: generatedContent.musicMood,
        // M-75 — b-roll POR CENA: alinha os arrays da IA ao nº de cenas pós-split
        // (scriptToSlides pode fundir/re-splitar frases). Faltantes → "" (cai pro
        // nicho naquela cena, gracioso); excesso → truncado.
        // M-89/Item-A — remap PROPORCIONAL (não truncate/pad) p/ a query da cena
        // casar com a fala daquela cena mesmo quando o scriptToSlides muda a
        // contagem de frases → mata o "UI aparece antes da narração falar dela".
        brollQueries: remapToCount(generatedContent.brollQueries, slides.length),
        brollDomains: remapToCount(generatedContent.brollDomains, slides.length),
        // M-112 #rótulos-dinâmicos — RÓTULO por cena alinhado ao nº de cenas
        // pós-split (mesmo remap PROPORCIONAL das queries/domínios: o kicker tem
        // que casar com a fala daquela cena, não deslizar). Ausente → undefined
        // (o planner deixa TODAS as cenas sem kicker — nunca cai numa lista fixa).
        sceneLabels: dedupeConsecutive(
          remapToCount(generatedContent.sceneLabels, slides.length)
        ),
        // M-127 — o juiz visual do reel precisa da legenda pra julgar o post
        // MONTADO (frames + roteiro + legenda juntos).
        caption: generatedContent.caption,
      });

      if (!videoResult.ok) {
        logger?.error("produce-media: video-task falhou", {
          clientId: clientConfig.clientId,
          error: videoResult.error,
        });
        // M-86 — REDE DE SEGURANÇA: o reel automático falhou. Em vez de derrubar
        // o slot inteiro (Instagram SEM post naquele horário), caímos pra uma
        // IMAGEM com o MESMO roteiro. Foi isso que secou o IG: o rodízio (M-69)
        // força 1 slot/dia pra vídeo, e o video-task NUNCA produziu 1 reel em
        // prod (provável: máquina large-1x não provisiona) → o slot morria e
        // sobrava 1 post/dia. NÃO é degradação silenciosa: logamos como erro e a
        // linha entra como 'image' (visível no painel). Kill-switch:
        // REEL_IMAGE_FALLBACK=off volta a falhar o slot (comportamento antigo).
        // M-187 — a rede de segurança M-86 vira OPT-IN (default OFF).
        // O reel falhou = não há vídeo real. Cair pra IMAGEM significa gerar um
        // visual do zero (gradiente/stock) — exatamente a "criação genérica"
        // que o fundador vetou em 27/07. O motivo original do M-86 (o slot
        // morria e sobrava 1 post/dia) foi resolvido por outro caminho: hoje o
        // radar abastece os slots com material REAL. Melhor slot vazio que post
        // que derruba o alcance. REEL_IMAGE_FALLBACK=on reabre se necessário.
        const fallbackEnabled =
          (process.env.REEL_IMAGE_FALLBACK ?? "").toLowerCase() === "on";
        if (fallbackEnabled) {
          logger?.error(
            "produce-media: rede de segurança M-86 — caindo de reel → imagem",
            { clientId: clientConfig.clientId }
          );
          const imageFallback = await tasks.imageTask({
            // M-92 — usa o HOOK curto (não a narração longa do reel), senão a
            // imagem do fallback vira parede de texto. generate_image também
            // trava (1ª frase), mas o hook é um título deliberado melhor.
            script: generatedContent.hookFrase
              ? fixHookAnglicisms(generatedContent.hookFrase)
              : generatedContent.script,
            clientConfig: rawClientConfig,
            imageQuery: generatedContent.imageQuery,
            // M-126 — o juiz visual também cobre o fallback reel→imagem.
            caption: generatedContent.caption,
          });
          if (imageFallback.ok) {
            return {
              format: "image",
              mediaUrl: imageFallback.output.url,
              visualQa: imageFallback.output.visualQa,
            };
          }
          logger?.error(
            "produce-media: fallback de imagem TAMBÉM falhou — slot perdido",
            { clientId: clientConfig.clientId, error: imageFallback.error }
          );
        }
        // M-187 — reel sem vídeo real não vira post: devolve 'none' (slot
        // vazio, decisão consciente e logada) em vez de LANÇAR. Lançar aqui
        // fazia o erro subir como falha de infra e disparava a escada de
        // regeneração do M-137 — que tentava de novo e acabava produzindo o
        // genérico. 'none' é um resultado LEGÍTIMO: "não havia material".
        logger?.info(
          "produce-media: M-187 — reel sem vídeo real; slot fica vazio (nada de imagem genérica)",
          { clientId: clientConfig.clientId }
        );
        return {
          format: "none",
          reason: "reel sem material de vídeo real (M-187) — slot vazio",
        };
      }

      // Contract 1: "video" → "reel" + Contract 3: url → mediaUrl
      // M-127: veredito do juiz visual do reel acompanha (Step 3.7 o aplica).
      // M-140: a variante sem trilha (YouTube) viaja junto.
      return {
        format: "reel",
        mediaUrl: videoResult.output.url,
        mediaUrlNoMusic: videoResult.output.urlNoMusic,
        // M-196: a capa viaja junto até o enqueue gravar em cover_url.
        coverUrl: videoResult.output.coverUrl,
        durationMs: videoResult.output.durationMs,
        visualQa: videoResult.output.visualQa,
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
