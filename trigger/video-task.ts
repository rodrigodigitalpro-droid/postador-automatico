import { task, AbortTaskRunError, logger } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { generateImage } from "../src/media/image-generator.js";
import {
  generateNarrationSegments,
  totalDurationMs,
  fitSegmentCount,
} from "../src/media/tts-generator.js";
import { fetchBackgroundMusic } from "../src/media/music-fetcher.js";
import {
  fetchBrollClip,
  fetchBrollClipCascade,
  buildBrollQueryCascade,
} from "../src/media/broll-fetcher.js";
import {
  assessReelCoverage,
  requireFullCoverage,
} from "../src/media/reel-coverage.js";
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
import { extractCoverFromVideo } from "../src/media/video-cover.js";
import { mixMusicIntoVideo } from "../src/media/music-mixer.js";
import { anyTargetWantsMusic } from "../src/publish/audio-policy.js";
import { extractReelFrames } from "../src/media/reel-frames.js";
import {
  reviewRenderedReel,
  visualQaEnabled,
  type VisualQaVerdict,
} from "../src/generation/visual-qa.js";
import { randomUUID } from "crypto";
import { writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// M-112 #degradação-dura — marcador do erro de PROVA VISUAL insuficiente do reel V5.
// O catch do render animado re-lança QUALQUER erro que comece com este prefixo (em
// vez de degradar pro slideshow), pra o produce-media.ts (M-86) trocar o post por
// imagem com o mesmo roteiro. Falhas de render (Chrome ausente etc.) NÃO têm o
// prefixo → o catch as absorve e cai no slideshow (comportamento M-95.1 preservado).
const PROOF_FAIL_PREFIX = "reelv5-proof-fail: ";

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
     * M-112 #rótulos-dinâmicos — RÓTULO (kicker) POR CENA, alinhado por índice
     * aos slides: 2-4 palavras ESPECÍFICAS do conteúdo da fala daquela cena
     * (ex.: "VAZAMENTO NA ANTHROPIC"). "" / genérico → cena SEM kicker (o
     * planner descarta rótulo genérico). Ausente → todas as cenas sem kicker.
     */
    sceneLabels?: string[];
    /**
     * M-66 — mood da trilha de fundo casado ao TOM deste vídeo (escolhido pela
     * IA que gerou o roteiro). 1ª preferência na busca da música; ausente/
     * inválido → cai na tendência do nicho (comportamento atual).
     */
    musicMood?: string;
    /**
     * M-127 — LEGENDA do post (opcional, vinda do produce-media). O editor-chefe
     * visual julga o REEL MONTADO (frames do MP4 + roteiro + legenda juntos):
     * promessa entregue? CTA única? Ausente → o juiz avalia com legenda vazia.
     */
    caption?: string;
    /**
     * M-139 (LEGADO, compat com payloads in-flight) — SEM trilha de fundo.
     * Substituído pelo M-140: passe `targetPlatforms` e a política por rede
     * decide. Presente e true sem targetPlatforms → nenhuma variante musical.
     */
    muteMusic?: boolean;
    /**
     * M-140 — redes-alvo do post. A trilha vira POLÍTICA POR REDE: o master
     * renderiza SEM música (serve YouTube/anti-Content ID) e, se alguma rede
     * aceita trilha (IG/Threads/TikTok), um pós-processo leve (-c:v copy)
     * gera a variante COM música. As duas sobem pro R2; o publicador entrega
     * a certa pra cada rede (resolvePublishMediaUrl). Ausente → cai no
     * muteMusic legado (true = sem música; false/ausente = com música, e
     * nesse caso a variante musical é a principal).
     */
    targetPlatforms?: string[];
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
    // M-140 — MÚSICA VIRA VARIANTE, não decisão global: o master renderiza
    // SEMPRE sem trilha (voz + SFX — serve o YouTube, que bloqueia música de
    // biblioteca via Content ID, M-139) e a trilha é mixada DEPOIS num
    // pós-processo leve, gerando a segunda variante pra IG/Threads/TikTok.
    // Uma rede nunca degrada a outra (decisão do fundador, 2026-07-16).
    // Busca a música só se alguma rede-alvo a aceita (targets ausentes →
    // muteMusic legado decide, compat com payloads in-flight do deploy).
    const wantsMusic = payload.targetPlatforms
      ? anyTargetWantsMusic(payload.targetPlatforms)
      : !payload.muteMusic;
    const musicTrackBuffer = wantsMusic
      ? await fetchBackgroundMusic(config.nicho, trendMood, payload.musicMood)
      : null;
    // M-140 — os builders recebem SEMPRE null: o master sai limpo (voz+SFX)
    // e a trilha (musicTrackBuffer) é mixada no pós-processo, virando a
    // segunda variante. Mantém o ducking/loudnorm idênticos (music-mixer
    // replica o filtergraph do anim-reel-builder).
    const musicBuffer = null;
    if (!wantsMusic) {
      console.log(
        "[video-task] M-140: nenhuma rede-alvo aceita trilha de biblioteca — só narração"
      );
    } else if (musicTrackBuffer) {
      console.log(
        `[video-task] musica encontrada: ${musicTrackBuffer.length} bytes (mix em pós-processo, M-140)`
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
    // M-112 #video-de-fundo — CLIPES de b-roll baixados pro temp nesta run
    // (scene.video = caminho absoluto). Guardados aqui pra CLEANUP no finally,
    // aconteça o que acontecer (sucesso, exceção do render, ou degradação).
    const tempBrollPaths: string[] = [];
    if (animEnabled && resolveChromePath()) {
      try {
        console.log("[video-task] modo ANIMADO (M-95): planejando cenas...");
        // O planner usa os MESMOS slides da narração → cenas alinhadas 1:1 com
        // narrationSegments (cada cena fala a frase completa; a tela mostra a
        // manchete distilada — mata a parede de texto).
        // M-112 #rótulos-dinâmicos — os RÓTULOS por cena (kickers específicos da
        // IA) fluem pro planner; cena sem label bom → sem kicker (nada de lista fixa).
        const scenes = planAnimScenes(slides, {
          hookFrase: payload.hookFrase,
          labels: payload.sceneLabels,
        });
        // M-99 — accent VIOLETA da marca (Nebula) por padrão; ROXO/ciano casa com
        // o gradiente do template, não o laranja antigo.
        const accent = (process.env.REEL_ANIM_ACCENT || "#7c5cff").trim();
        const handle = config.instagramHandle
          ? "@" + config.instagramHandle.replace(/^@+/, "")
          : "";
        // M-112 (reel v5) — ROTEADOR DE VISUAL POR CENA, arquitetura INVERTIDA:
        // a régua agora é "um claim = um visual de PROVA a cada cena". A cascata
        // por cena põe o 1º visual que funciona (o 1º nível é VÍDEO REAL de fundo,
        // full-bleed — mata o "texto sobre gradiente" vetado pelo fundador); tudo
        // em try/catch → qualquer falha/429 degrada UM nível sem quebrar o reel:
        //   0) VÍDEO de b-roll (Pexels/Pixabay, grátis) pela query da cena → scene.video
        //      (roda full-bleed atrás do texto — CONTRATO V5 da Leva 1);
        //   1) UI REAL (screenshot Microlink) quando a cena cita ferramenta nomeada
        //      (brollDomains) — mostra o ChatGPT/Canva de verdade;
        //   2) imagem Gemini SOB MEDIDA (grátis, on-brand via buildScenePrompt) pro
        //      conceito da fala (brollQueries) — não é stock genérico;
        //   3) WORDMARK (nome da ferramenta) ou ÍCONE Lucide → piso sem cota;
        //   4) senão → cena "plana" (gradiente da marca).
        // Orçamento: vídeo é GRÁTIS mas tem teto de REEL_BROLL_MAX clipes/reel
        // (default 5) — protege tempo de download/render. Cota Gemini protegida por
        // cap. Kill-switch REEL_ANIM_VISUALS=off = gradiente puro.
        if ((process.env.REEL_ANIM_VISUALS ?? "on").toLowerCase() !== "off") {
          let clipsUsed = 0;
          let shotsUsed = 0;
          let geminiUsed = 0;
          const MAX_SHOTS = 3;
          const MAX_GEMINI = Number(process.env.REEL_ANIM_GEMINI_MAX ?? 3);
          // M-112 — teto de clipes de VÍDEO por reel (grátis, mas download/seek
          // custam tempo). Env REEL_BROLL_MAX. M-127 #cobertura-total: default
          // sobe de 5 → 8 — com a régua exigindo vídeo/imagem em TODA cena de
          // conteúdo, o teto antigo estrangulava reels de 7+ cenas (capa e CTA
          // também consomem do teto) e forçava degradação desnecessária. O
          // fetch é grátis (Pixabay/Pexels); o custo é só tempo de download.
          const MAX_BROLL = Number(process.env.REEL_BROLL_MAX ?? 8);
          // M-106 #4 — ícones já usados neste reel (sem repetir entre cenas).
          const usedIcons = new Set<string>();
          for (let i = 0; i < scenes.length; i++) {
            try {
              // (0) VÍDEO de b-roll da CENA (prioridade máxima no V5). Reusa o
              // fetchBrollClip do caminho talking-head (Pexels/Pixabay, relevância
              // + denylist animal/natureza já embutidas). Baixa o Buffer, grava no
              // temp e aponta scene.video pro caminho ABSOLUTO (o builder copia e
              // reescreve pro nome relativo — contrato V5 da Leva 1).
              // M-127 #fallback-por-cena — antes de desistir do VÍDEO, a cena
              // tenta a CADEIA: query da cena → variação simplificada (2 palavras
              // principais) → query do tema do post. Uma query específica demais
              // pro acervo do Pixabay não pode mais condenar a cena ao gradiente
              // (com a cobertura total, cada cena sem vídeo/imagem degrada o reel
              // inteiro pra imagem — o fallback fundo evita degradar à toa).
              if (clipsUsed < MAX_BROLL) {
                const durSec = narrationSegments[i]
                  ? Math.min(8, Math.max(3, Math.ceil(narrationSegments[i].durationMs / 1000)))
                  : 4;
                const clip = await fetchBrollClipCascade(config.nicho, {
                  index: i,
                  minDurationSec: durSec,
                  queries: buildBrollQueryCascade(
                    payload.brollQueries?.[i],
                    payload.imageQuery
                  ),
                });
                if (clip) {
                  const clipPath = join(tmpdir(), `reel-broll-${jobId}-${i}.mp4`);
                  await writeFile(clipPath, clip);
                  tempBrollPaths.push(clipPath);
                  scenes[i].video = clipPath;
                  clipsUsed++;
                  continue;
                }
              }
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
                }) — piso`
              );
            }
            // M-102 — PISO CONFIÁVEL: sem vídeo/imagem/screenshot (teto batido,
            // cota esgotada, sem domínio/query), a cena ganha um WORDMARK ou um
            // ÍCONE Lucide on-brand derivado da fala. Nunca gasta cota, sempre ilustra.
            if (!scenes[i].video && !scenes[i].image) {
              // M-107 #4 — WORDMARK como prova visual (versão sem-cota): se a fala
              // desta cena CITA uma ferramenta (brollDomains[i] preenchido) mas não
              // houve vídeo/screenshot/imagem, o NOME da ferramenta vira o visual
              // central (âncora de reconhecimento > ícone genérico). O wordmark é
              // PURO (deriva do domínio, não busca nada na rede).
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
          const clipsInScenes = scenes.filter((s) => s.video).length;
          const iconsUsed = scenes.filter((s) => s.icon && !s.image && !s.video).length;
          const wmUsed = scenes.filter((s) => s.wordmark && !s.image && !s.video).length;
          console.log(
            `[video-task] reel v5: ${clipsInScenes} vídeos + ${shotsUsed} screenshots + ${geminiUsed} imagens Gemini + ${wmUsed} wordmarks + ${iconsUsed} ícones de ${scenes.length} cenas`
          );

          // M-127 #cobertura-total (endurece o M-112 #degradação-dura) — REGRA DE
          // PROVA VISUAL: a régua agora exige que TODA cena de CONTEÚDO (excluindo
          // capa=cena 0 e CTA=última) tenha mídia REAL (vídeo de b-roll OU imagem/
          // screenshot). Wordmark e ícone NÃO contam mais — texto sobre gradiente é
          // exatamente o "slide de carrossel virando vídeo" que o fundador vetou
          // (mandato 2026-07-15: reel fraco não publica; imagem boa > reel de
          // slides). QUALQUER cena sem prova → ABORTA com PROOF_FAIL. Diferente de
          // uma falha de render (Chrome ausente), que o catch abaixo degrada pro
          // slideshow: aqui NÃO queremos slideshow — queremos que o produce-media.ts
          // (M-86) troque o post por uma IMAGEM com o MESMO roteiro (o videoTask
          // retorna !ok → linha vira 'image', fallback REEL_IMAGE_FALLBACK, visível
          // no painel, nunca post vazio). Por isso o catch RE-LANÇA este erro.
          // n<=2 (só capa+CTA): não há claim a provar — régua não se aplica.
          // Kill-switch REEL_REQUIRE_FULL_COVERAGE=off religa a régua antiga
          // (< metade, wordmark contando) pra recuo rápido sem deploy.
          // Lógica pura e testada em src/media/reel-coverage.ts.
          const coverage = assessReelCoverage(scenes, requireFullCoverage());
          // M-127 (review) — log ESTRUTURADO em todo run (passou ou não): é a
          // métrica de calibração da régua total — se a taxa de degradação
          // reel→imagem subir demais, o fundador vê aqui antes de perder o
          // formato (e o recuo é 1 env: REEL_REQUIRE_FULL_COVERAGE=off).
          logger.info("reel-coverage", {
            ok: coverage.ok,
            withProof: coverage.withProof,
            total: coverage.total,
            rule: coverage.rule,
            missing: coverage.missing,
          });
          if (!coverage.ok) {
            const gaps =
              coverage.missing.length > 0
                ? `; sem visual real: cena(s) ${coverage.missing.join(", ")}`
                : "";
            throw new AbortTaskRunError(
              `${PROOF_FAIL_PREFIX}reel v5: cobertura visual insuficiente (${coverage.withProof}/${coverage.total} cenas de conteúdo com vídeo/imagem, régua=${coverage.rule}${gaps}) — degradando pra imagem (M-86)`
            );
          }
        }
        // M-107 #5 — NAME-REVEAL no frame final: nome da PRIMEIRA ferramenta citada
        // (primeiro domínio não-vazio → wordmark); sem domínio, cai no @handle. O
        // template renderiza esse texto GIGANTE acima da pill de CTA (memorização).
        // M-112d (feedback do fundador no demo) — o reveal só faz sentido pra
        // ferramenta de DESCOBERTA (Dreamina/Medeo, que o público não conhece).
        // Revelar MEGA-MARCA ("OPENAI" gigante num reel de notícia) é ruído sem
        // conexão com o CTA — nesses casos o que se memoriza é o PERFIL (@handle),
        // que é exatamente o que o CTA pede.
        const MEGA_BRANDS = new Set([
          "openai", "chatgpt", "sora", "google", "gemini", "anthropic",
          "claude", "meta", "microsoft", "copilot", "apple", "amazon",
          "nvidia", "youtube", "instagram", "tiktok", "x", "grok",
        ]);
        const firstDomain = (payload.brollDomains || []).find(
          (d) => !!d && d.trim().length > 0
        );
        const toolName = firstDomain ? toolWordmarkFromDomain(firstDomain) : "";
        const reveal =
          toolName && !MEGA_BRANDS.has(toolName.toLowerCase())
            ? toolName
            : handle
              ? `@${handle.replace(/^@/, "")}`
              : "";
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
        // M-112 #degradação-dura — PROVA VISUAL insuficiente NÃO degrada pro
        // slideshow: RE-LANÇA (o finally abaixo ainda limpa os temps) pra o
        // produce-media (M-86) trocar o post por imagem. Demais falhas
        // (render/Chrome) caem no slideshow como antes (M-95.1).
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.startsWith(PROOF_FAIL_PREFIX)) {
          console.warn(`[video-task] ${msg}`);
          throw err;
        }
        console.warn(
          `[video-task] reel animado falhou, caindo pro caminho padrão: ${msg}`
        );
        videoBuffer = undefined;
      } finally {
        // M-112 #video-de-fundo — CLEANUP dos clipes de b-roll baixados pro temp
        // nesta run (o builder já os COPIOU pro próprio dir antes do render, então
        // apagar aqui é seguro). Roda em QUALQUER saída (sucesso, exceção, ou
        // degradação por prova insuficiente). Falha ao apagar nunca quebra a task.
        for (const p of tempBrollPaths) {
          await rm(p, { force: true }).catch(() => {});
        }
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

    // === M-127: EDITOR-CHEFE VISUAL do REEL — frames do MP4 + roteiro + legenda ===
    // PONTO EXATO: depois do MP4 FINAL existir (qualquer caminho: animado,
    // b-roll ou slideshow) e ANTES do upload — o juiz vê exatamente o que o
    // seguidor veria. Mesmo kill-switch VISUAL_QA do M-126; desligado → nem
    // extrai frame (ffmpeg é trabalho à toa sem juiz). SEM retry dirigido no
    // v1 (re-render de vídeo é caro): reprovou → o veredito viaja no retorno,
    // o produce-media o anexa ao ProducedMedia e o enqueue-content força a
    // publication pra 'pending' com as notas. Extração/juiz indisponíveis →
    // null e o reel segue o fluxo atual intacto (NUNCA derruba a produção).
    let visualQa: VisualQaVerdict | null = null;
    if (visualQaEnabled()) {
      const frames = await extractReelFrames(videoBuffer, totalMs);
      if (frames.length > 0) {
        visualQa = await reviewRenderedReel({
          frames,
          script: slides.join("\n"),
          caption: payload.caption ?? "",
          niche: config.nicho,
        });
        if (visualQa && !visualQa.pass) {
          console.warn(
            `[video-task] visual-qa: reel REPROVADO (scroll-stopper ${
              visualQa.scrollStopper
            }/10) ${JSON.stringify(visualQa.issues)}`
          );
        } else if (visualQa) {
          console.log(
            `[video-task] visual-qa: reel aprovado (scroll-stopper ${visualQa.scrollStopper}/10)`
          );
        }
      } else {
        console.warn(
          "[video-task] visual-qa: sem frames extraídos — reel segue sem juiz visual"
        );
      }
    }

    // === M-140: variante COM música (pós-processo leve, -c:v copy) ===
    // O videoBuffer é o MASTER limpo (voz+SFX). Se há trilha, o mixer gera a
    // segunda variante com o MESMO ducking/loudnorm do render (filtergraph do
    // anim-reel-builder). Falha no mix NUNCA derruba o reel: warn e todas as
    // redes recebem o master limpo.
    let withMusicBuffer: Buffer | null = null;
    if (musicTrackBuffer) {
      try {
        withMusicBuffer = await mixMusicIntoVideo(
          videoBuffer,
          musicTrackBuffer,
          jobId
        );
        console.log(
          `[video-task] M-140: variante com trilha gerada (${(withMusicBuffer.length / 1024 / 1024).toFixed(1)}MB)`
        );
      } catch (err) {
        console.warn(
          `[video-task] M-140: mix da trilha falhou — todas as redes recebem o master limpo: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
    }

    // === Upload para R2 ===
    // review M-140 — o MASTER sobe PRIMEIRO e sem proteção (ele é necessário
    // em TODOS os cenários; falhar aqui deve falhar a task). A variante COM
    // música sobe em try/catch: qualquer falha ligada à trilha (mix ou o PUT
    // extra) degrada pro master limpo em todas as redes — o reel NUNCA deixa
    // de sair por causa da música.
    const masterKey = makeR2Key(config.clientId, "mp4");
    const masterUrl = await uploadToR2(masterKey, videoBuffer, "video/mp4");

    let url = masterUrl;
    let urlNoMusic: string | undefined;
    if (withMusicBuffer) {
      try {
        const musicKey = makeR2Key(config.clientId, "mp4");
        url = await uploadToR2(musicKey, withMusicBuffer, "video/mp4");
        urlNoMusic = masterUrl;
      } catch (err) {
        console.warn(
          `[video-task] M-140: upload da variante com trilha falhou — todas as redes recebem o master limpo: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        url = masterUrl;
        urlNoMusic = undefined;
      }
    }

    console.log(
      `[video-task] upload completo: ${url}${urlNoMusic ? ` (+ variante sem trilha: ${urlNoMusic})` : ""}`
    );

    // M-196 — CAPA do auto-reel: sem poster o card do painel não abre a prévia
    // e o dono aprova no escuro. Frame do MASTER (o com música é o mesmo vídeo,
    // só muda o áudio). Custo zero — ffmpeg local, nada de imagem gerada.
    let coverUrl: string | undefined;
    try {
      const frame = await extractCoverFromVideo(videoBuffer, totalMs / 1000);
      if (frame) {
        coverUrl = await uploadToR2(
          makeR2Key(`${config.clientId}-cover`, "png"),
          frame,
          "image/png"
        );
        console.log(`[video-task] M-196: capa extraída do vídeo → ${coverUrl}`);
      }
    } catch (err) {
      console.warn(
        `[video-task] M-196: capa indisponível (segue sem) — ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    // M-127 — o veredito viaja no retorno: produce-media anexa ao ProducedMedia
    // do reel e o enqueue-content (Step 3.7) decide status/notas da publication.
    return {
      url,
      urlNoMusic,
      coverUrl,
      durationMs: totalMs,
      visualQa: visualQa ?? undefined,
    };
  },
});
