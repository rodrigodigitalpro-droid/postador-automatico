import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import {
  generateNarrationSegments,
  totalDurationMs,
  fitSegmentCount,
} from "../src/media/tts-generator.js";
import { fetchBackgroundMusic } from "../src/media/music-fetcher.js";
import { fetchBrollClip } from "../src/media/broll-fetcher.js";
import {
  fetchToolScreenshot,
  toolScreenshotEnabled,
} from "../src/media/tool-image-fetcher.js";
import { getCachedMusicTrend } from "../src/intelligence/market-intel.js";
import {
  buildVideo,
  buildBrollVideo,
  toRedHook,
} from "../src/media/video-builder.js";
import {
  planAnimScenes,
  toolWordmarkFromDomain,
} from "../src/generation/anim-scene-planner.js";
import {
  buildAnimatedReel,
  resolveChromePath,
} from "../src/media/anim-reel-builder.js";
import { tryGeminiImage, buildScenePrompt } from "../src/media/image-generator.js";
import { iconForText } from "../src/media/reel-icons.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { randomUUID } from "crypto";

/**
 * video-task — Phase 3 Plan 3 task.
 *
 * Payload:
 *   slides: string[] — textos dos slides (um por slide), usados para narracao e imagens
 *   clientConfig: unknown — validado via ClientConfigSchema dentro da task
 *   preRenderedSlides?: string[] — base64 de slides ja gerados pelo carousel-task (per D-09)
 *
 * Returns: { url: string, durationMs: number }
 *   url — URL publica R2 do video MP4
 *   durationMs — duracao total do video em ms
 *
 * Formato: MP4 H.264, 1080x1920 (9:16), AAC audio (per MEDIA-04)
 * Duracao: 5-90 segundos (per MEDIA-04)
 * Tamanho: < 100MB (per MEDIA-04)
 *
 * Retry: 2 tentativas (video e caro de gerar)
 * Nao retriavel: payload invalido, duracao fora do range (AbortTaskRunError)
 */
export const videoTask = task({
  id: "video-task",
  // Render pesado (ffmpeg + TTS + b-roll): precisa de mais tempo e CPU do
  // que o global de 300s / small-1x comporta.
  maxDuration: 900,
  machine: "large-1x",
  retry: {
    maxAttempts: 2, // Menos retries — video e caro de gerar
    factor: 2,
    minTimeoutInMs: 5000,
    maxTimeoutInMs: 30000,
    randomize: true,
  },
  run: async (payload: {
    /** Textos dos slides (um por slide) — usados para narracao E para gerar imagens */
    slides: string[];
    /** Config do cliente — validado via ClientConfigSchema */
    clientConfig: unknown;
    /** Buffers base64 de slides ja gerados pelo carousel-task (opcional, per D-09) */
    preRenderedSlides?: string[];
    /** M-45 — query da foto de fundo derivada do tema do post (fallback nicho). */
    imageQuery?: string;
    /**
     * M-54 (doutrina @odanilogato) — frase-âncora do HOOK gerada pela IA
     * (caixa alta, 5-9 palavras). Vira a TARJA VERMELHA dos 0-3s. Ausente/vazio
     * → cai na 1ª frase do roteiro (fallback) — nunca fica sem hook.
     */
    hookFrase?: string;
    /**
     * M-75 — b-roll POR CENA (alinhado por índice aos slides): query do tema da
     * cena (o QUE mostrar) e domínio oficial quando a cena cita ferramenta
     * nomeada (p/ UI real). Ausentes → b-roll cai na query genérica do nicho.
     */
    brollQueries?: string[];
    brollDomains?: string[];
    /**
     * M-66 — mood da trilha de fundo casado ao TOM deste vídeo (escolhido pela
     * IA que gerou o roteiro). 1ª preferência na busca da música; ausente/
     * inválido → cai na tendência do nicho (comportamento atual).
     */
    musicMood?: string;
  }) => {
    // === Validacao ===

    if (!Array.isArray(payload.slides) || payload.slides.length === 0) {
      throw new AbortTaskRunError("slides deve ser array nao-vazio");
    }

    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    console.log(
      `[video-task] client=${config.clientId} slides=${payload.slides.length}`
    );

    // === Gerar narracao por slide (D-10) ===

    console.log("[video-task] gerando narracao...");
    // M-87 — slides/preRendered viram LOCAIS mutáveis: se a narração estourar
    // 90s, aparamos as cenas finais (e os arrays alinhados) em vez de abortar.
    let slides = payload.slides;
    let preRendered = payload.preRenderedSlides;
    // AUD-F9 — 1 RETRY do CAMINHO INTEIRO da narração antes de falhar o vídeo.
    // PORQUÊ: gerar TTS é o 1º passo caro e uma falha TRANSIENTE aqui (timeout de
    // rede no Edge, hiccup pontual) matava o reel inteiro — desperdiçando slides já
    // renderizados e a fila do autopilot. Um retry com backoff 10-30s recupera o
    // blip. NÃO duplica o retry interno do tts-generator: aquele é só do 429 do
    // Gemini TTS POR SEGMENTO (all-or-nothing → Edge); este cobre a falha do
    // caminho TODO (inclusive quando o próprio Edge estoura). Só 1 retentativa —
    // vídeo é caro e o retry da task (maxAttempts:2) ainda é a rede de segurança final.
    let narrationSegments: Awaited<ReturnType<typeof generateNarrationSegments>>;
    // M-109 #controle-de-marca — preset de voz do reel escolhido pela conta
    // (config.reelVoice). Ausente → padrão do sistema (envs mandam no tts-generator).
    const voicePreset = config.reelVoice;
    try {
      narrationSegments = await generateNarrationSegments(
        slides,
        config.idioma,
        voicePreset
      );
    } catch (err) {
      const waitMs = 10_000 + Math.floor(Math.random() * 20_000); // backoff 10-30s
      console.warn(
        `[video-task] narração falhou (${
          err instanceof Error ? err.message.slice(0, 90) : String(err)
        }) — 1 retry em ${Math.round(waitMs / 1000)}s`
      );
      await new Promise((r) => setTimeout(r, waitMs));
      narrationSegments = await generateNarrationSegments(
        slides,
        config.idioma,
        voicePreset
      );
    }

    let totalMs = totalDurationMs(narrationSegments);
    console.log(`[video-task] duracao total narracao: ${totalMs}ms`);

    // M-87 — narração acima do teto: em vez de ABORTAR o reel inteiro (o
    // autopilot perdia o reel — erro real em prod: "Narracao muito longa
    // 107328ms"), apara as cenas FINAIS até caber. Reel mais curto, mas EXISTE.
    const MAX_REEL_MS = 90_000;
    if (totalMs > MAX_REEL_MS) {
      const keep = fitSegmentCount(narrationSegments, MAX_REEL_MS);
      if (keep < narrationSegments.length) {
        console.log(
          `[video-task] narracao ${totalMs}ms > 90s — aparando de ${narrationSegments.length} p/ ${keep} cenas`
        );
        narrationSegments = narrationSegments.slice(0, keep);
        slides = slides.slice(0, keep);
        if (preRendered) preRendered = preRendered.slice(0, keep);
        totalMs = totalDurationMs(narrationSegments);
      }
    }

    if (totalMs < 5_000) {
      throw new AbortTaskRunError(
        `Narracao muito curta (${totalMs}ms). Minimo 5 segundos para Reels.`
      );
    }
    if (totalMs > MAX_REEL_MS) {
      // Mesmo após aparar ainda passa (1 cena sozinha > 90s) — caso anômalo.
      throw new AbortTaskRunError(
        `Narracao muito longa (${totalMs}ms) mesmo após aparar. Maximo 90s para Reels.`
      );
    }

    // === Gerar ou reusar slides (D-09) ===

    let slideBuffers: Buffer[];

    // AUD-F9 — TODO (slides via R2, NÃO implementado nesta fase): o
    // `preRenderedSlides` chega como base64 no payload (7-13MB) vindo do
    // carousel-task. A ideia seria receber KEYS/URLs do R2 e BAIXAR daqui, em vez
    // de inflar o payload entre tasks. DECISÃO (AUD-F9): NÃO fazer agora — este
    // caminho está DORMENTE em produção (produce-media.ts nunca passa
    // preRenderedSlides; o reel gera os próprios slides 1080x1920 no ramo `else`).
    // Migrar exigiria mudar carousel-task (retorno), este consumo E o contrato do
    // orquestrador produce-media.ts (fora do escopo). Ver o TODO gêmeo detalhado
    // em trigger/carousel-task.ts (bloco returnBuffers).
    if (preRendered && preRendered.length === slides.length) {
      // Reusar slides ja gerados pelo carousel-task
      console.log("[video-task] reusando slides pre-renderizados");
      slideBuffers = preRendered.map((b64) => Buffer.from(b64, "base64"));
    } else {
      // Gerar slides frescos em formato 1080x1920 (9:16, per D-05)
      console.log("[video-task] gerando slides 9:16...");
      slideBuffers = [];
      for (let i = 0; i < slides.length; i++) {
        const buf = await generateImage({
          text: slides[i],
          width: 1080,
          height: 1920, // 9:16 para video
          niche: config.nicho,
          instagramHandle: config.instagramHandle,
          slideNumber: i + 1,
          totalSlides: slides.length,
          imageQuery: payload.imageQuery,
        });
        slideBuffers.push(buf);
      }
    }

    // === Buscar musica de fundo (D-12) ===

    console.log("[video-task] buscando musica de fundo...");
    // M-41: mood de trilha em alta hoje no nicho (cache do pulso de mercado —
    // leitura pura, zero chamada de IA). Sem cache → mood padrão do nicho.
    const trendMood = await getCachedMusicTrend(config.nicho);
    if (trendMood) {
      console.log(`[video-task] mood de trilha em alta hoje: ${trendMood}`);
    }
    const musicBuffer = await fetchBackgroundMusic(
      config.nicho,
      trendMood,
      payload.musicMood
    );
    if (musicBuffer) {
      console.log(
        `[video-task] musica encontrada: ${musicBuffer.length} bytes`
      );
    } else {
      console.log(
        "[video-task] sem musica de fundo — continuando apenas com narracao"
      );
    }

    // === Montar video (D-13, D-14, D-15) ===
    // Caminho PREMIUM (M-01): cenas de b-roll reais por segmento, com
    // fallback por-cena para o still e fallback TOTAL para o slideshow em
    // qualquer falha. Desligável com VIDEO_STYLE=slideshow.
    console.log("[video-task] montando video...");
    const jobId = randomUUID().replace(/-/g, "");
    // M-54 — HOOK VERMELHO (doutrina @odanilogato): a frase-âncora gerada pela
    // IA (payload.hookFrase) vira a TARJA VERMELHA dos 0-3s. Fallback: a 1ª
    // frase do roteiro (primeiro slide) — nunca fica sem hook. toRedHook
    // normaliza (caixa alta, sem pontuação, truncado) e devolve null se vazio.
    const hookFrase =
      toRedHook(payload.hookFrase) ?? toRedHook(payload.slides[0]);
    if (!payload.hookFrase) {
      console.log(
        "[video-task] hookFrase ausente — usando 1ª frase do roteiro como hook"
      );
    }
    let videoBuffer: Buffer | undefined;

    // === Reel ANIMADO (M-95) — gated VIDEO_STYLE=animated ===
    // Template HTML "seekável" + Chrome headless + ffmpeg: visual ESTRUTURADO
    // (stat/list/cta), legenda EMBUTIDA no design (zero drift), fundo grátis por
    // cena (Pixabay). Custo ZERO. Qualquer falha (Chrome ausente em prod sem a
    // extensão puppeteer, erro de render) cai GRACIOSO pro caminho padrão
    // (b-roll/slideshow) — o reel nunca deixa de sair.
    const animEnabled =
      (process.env.VIDEO_STYLE ?? "").toLowerCase() === "animated";
    if (animEnabled && resolveChromePath()) {
      try {
        console.log("[video-task] modo ANIMADO (M-95): planejando cenas...");
        // O planner usa os MESMOS slides da narração → cenas alinhadas 1:1 com
        // narrationSegments (cada cena fala a frase completa; a tela mostra a
        // manchete distilada — mata a parede de texto).
        const scenes = planAnimScenes(slides, { hookFrase: payload.hookFrase });
        // M-99 — accent VIOLETA da marca (Nebula) por padrão; ROXO/ciano casa com
        // o gradiente do template, não o laranja antigo.
        const accent = (process.env.REEL_ANIM_ACCENT || "#7c5cff").trim();
        const handle = config.instagramHandle
          ? "@" + config.instagramHandle.replace(/^@+/, "")
          : "";
        // M-102 (reel v2) — ROTEADOR DE VISUAL POR CENA: cada cena ganha uma imagem
        // que ILUSTRA a fala (mata o "só texto sobre gradiente" — queixa do fundador
        // "não tem cenas de acordo com o roteiro"). Cascata por cena, o 1º que
        // funciona vence, tudo em try/catch → qualquer falha/429 cai no gradiente:
        //   1) UI REAL (screenshot Microlink) quando a cena cita ferramenta nomeada
        //      (brollDomains) — mostra o ChatGPT/Canva de verdade;
        //   2) imagem Gemini SOB MEDIDA (grátis, on-brand via buildScenePrompt) pro
        //      conceito da fala (brollQueries) — não é stock genérico;
        //   3) senão → gradiente da marca (piso já aprovado).
        // Cota Gemini (500/dia, 10/min) protegida: cap por reel + a CAPA (cena 0) tem
        // prioridade (é a 1ª do loop). Kill-switch REEL_ANIM_VISUALS=off = gradiente puro.
        if ((process.env.REEL_ANIM_VISUALS ?? "on").toLowerCase() !== "off") {
          let shotsUsed = 0;
          let geminiUsed = 0;
          const MAX_SHOTS = 3;
          const MAX_GEMINI = Number(process.env.REEL_ANIM_GEMINI_MAX ?? 3);
          // M-106 #4 — ícones já usados neste reel (sem repetir entre cenas).
          const usedIcons = new Set<string>();
          for (let i = 0; i < scenes.length; i++) {
            try {
              const domain = payload.brollDomains?.[i];
              if (domain && shotsUsed < MAX_SHOTS && toolScreenshotEnabled()) {
                const shot = await fetchToolScreenshot(domain, { vertical: true });
                if (shot) {
                  scenes[i].image = `data:image/png;base64,${shot.toString("base64")}`;
                  shotsUsed++;
                  continue;
                }
              }
              const query = payload.brollQueries?.[i] || payload.imageQuery;
              if (query && geminiUsed < MAX_GEMINI) {
                const img = await tryGeminiImage(buildScenePrompt(query), 1080, 1920);
                if (img) {
                  scenes[i].image = `data:image/png;base64,${img.toString("base64")}`;
                  geminiUsed++;
                  continue;
                }
              }
            } catch (e) {
              console.warn(
                `[video-task] visual da cena ${i} falhou (${
                  e instanceof Error ? e.message.slice(0, 60) : String(e)
                }) — gradiente`
              );
            }
            // M-102 — PISO CONFIÁVEL: sem imagem/screenshot (cota esgotada, sem
            // domínio/query), a cena ganha um ÍCONE Lucide on-brand derivado da fala.
            // Nunca gasta cota, sempre ilustra o conceito.
            if (!scenes[i].image) {
              // M-107 #4 — WORDMARK como prova visual (versão sem-cota): se a fala
              // desta cena CITA uma ferramenta (brollDomains[i] preenchido) mas não
              // houve screenshot nem imagem Gemini, o NOME da ferramenta vira o
              // visual central (âncora de reconhecimento > ícone genérico). O
              // wordmark é PURO (deriva do domínio, não busca nada na rede).
              const wmDomain = payload.brollDomains?.[i];
              const wordmark = wmDomain ? toolWordmarkFromDomain(wmDomain) : "";
              if (wordmark) {
                scenes[i].wordmark = wordmark;
              } else {
                // M-106 #4 — passa o Set de usados: o demo repetiu `sparkles` em
                // 2 de 4 cenas; agora cada cena ganha um ícone inédito no reel.
                scenes[i].icon = iconForText(
                  slides[i] || payload.brollQueries?.[i] || "",
                  usedIcons
                );
                if (scenes[i].icon) usedIcons.add(scenes[i].icon as string);
              }
            }
          }
          const iconsUsed = scenes.filter((s) => s.icon && !s.image).length;
          const wmUsed = scenes.filter((s) => s.wordmark && !s.image).length;
          console.log(
            `[video-task] reel v2: ${shotsUsed} screenshots + ${geminiUsed} imagens Gemini + ${wmUsed} wordmarks + ${iconsUsed} ícones de ${scenes.length} cenas`
          );
        }
        // M-107 #5 — NAME-REVEAL no frame final: nome da PRIMEIRA ferramenta citada
        // (primeiro domínio não-vazio → wordmark); sem domínio, cai no @handle. O
        // template renderiza esse texto GIGANTE acima da pill de CTA (memorização).
        const firstDomain = (payload.brollDomains || []).find(
          (d) => !!d && d.trim().length > 0
        );
        const reveal =
          (firstDomain && toolWordmarkFromDomain(firstDomain)) || handle || "";
        videoBuffer = await buildAnimatedReel({
          scenes,
          narrationSegments,
          accent,
          handle,
          musicBuffer,
          jobId: `${jobId}a`,
          reveal,
        });
        console.log(
          `[video-task] reel ANIMADO gerado: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
        );
      } catch (err) {
        console.warn(
          `[video-task] reel animado falhou, caindo pro caminho padrão: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        videoBuffer = undefined;
      }
    }

    // M-95.1 — SEGURANÇA: no modo animado, se o render animado falhar, NÃO cai
    // no b-roll (que dava tela preta) — cai no slideshow limpo (`else if` abaixo).
    // Sem `!animEnabled`, VIDEO_STYLE=animated habilitaria o b-roll no fallback.
    const brollEnabled =
      !videoBuffer &&
      !animEnabled &&
      process.env.VIDEO_STYLE !== "slideshow" &&
      !!process.env.PIXABAY_API_KEY;

    if (brollEnabled) {
      console.log("[video-task] buscando cenas de b-roll...");
      const clipBuffers: (Buffer | null)[] = [];
      // M-75 — b-roll POR CENA: cada cena tenta (a) a UI REAL da ferramenta (se a
      // IA deu o domínio e o screenshot está ligado — gated F-22), entrando como
      // STILL daquela cena; senão (b) um clipe Pixabay RELEVANTE ao tema da cena
      // (brollQueries). Cap de screenshots/reel protege o free tier do Microlink.
      // Tudo cai gracioso pro clipe do nicho → still → slideshow (nada quebra).
      let shotsUsed = 0;
      const MAX_SHOTS = 3;
      for (let i = 0; i < narrationSegments.length; i++) {
        const minDurationSec = Math.min(
          8,
          Math.ceil(narrationSegments[i].durationMs / 1000)
        );
        const domain = payload.brollDomains?.[i];
        if (domain && shotsUsed < MAX_SHOTS && toolScreenshotEnabled()) {
          const shot = await fetchToolScreenshot(domain, { vertical: true });
          if (shot) {
            slideBuffers[i] = shot; // a cena mostra a UI real (still + caption)
            clipBuffers.push(null); // sem clipe → o builder usa o still desta cena
            shotsUsed++;
            continue;
          }
        }
        clipBuffers.push(
          await fetchBrollClip(config.nicho, {
            index: i,
            minDurationSec,
            query: payload.brollQueries?.[i], // M-75 — tema desta cena
          })
        );
      }
      const found = clipBuffers.filter(Boolean).length;
      console.log(
        `[video-task] b-roll: ${found}/${clipBuffers.length} cenas encontradas`
      );

      if (found > 0) {
        try {
          videoBuffer = await buildBrollVideo({
            clipBuffers,
            slideBuffers,
            narrationSegments,
            musicBuffer,
            jobId,
            hookFrase,
          });
        } catch (err) {
          console.warn(
            `[video-task] b-roll falhou, caindo para slideshow: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
          videoBuffer = await buildVideo({
            slideBuffers,
            narrationSegments,
            musicBuffer,
            jobId: `${jobId}f`,
            hookFrase,
          });
        }
      } else {
        videoBuffer = await buildVideo({
          slideBuffers,
          narrationSegments,
          musicBuffer,
          jobId,
          hookFrase,
        });
      }
    } else if (!videoBuffer) {
      // Sem b-roll E sem reel animado → slideshow (caminho base).
      videoBuffer = await buildVideo({
        slideBuffers,
        narrationSegments,
        musicBuffer,
        jobId,
        hookFrase,
      });
    }

    // Rede de segurança de tipo: todos os caminhos acima atribuem videoBuffer.
    if (!videoBuffer) {
      throw new AbortTaskRunError("video-task: nenhum buffer de vídeo gerado");
    }

    console.log(
      `[video-task] video gerado: ${(videoBuffer.length / 1024 / 1024).toFixed(1)}MB`
    );

    // === Upload para R2 ===

    const key = makeR2Key(config.clientId, "mp4");
    const url = await uploadToR2(key, videoBuffer, "video/mp4");

    console.log(`[video-task] upload completo: ${url}`);

    return { url, durationMs: totalMs };
  },
});
