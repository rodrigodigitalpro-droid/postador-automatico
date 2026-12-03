// trigger/assemble-tweet-reel.ts
//
// M-111 — MONTADOR do "reel modo tweet". Pega um candidato viral (Reddit/YouTube)
// já descoberto pelo radar (tabela viral_candidates), baixa o clipe, renderiza o
// overlay de tweet (card + frase PT-BR recontextualizada), monta o reel
// letterboxed com áudio original e ENFILEIRA uma publicação (default 'pending' —
// aprovação humana; a fonte é creditada na legenda quando identificável).
//
// Contrato do payload: { candidateId, phrase, socialAccountId, userId } +
// opcionais do M-119c (requestedStatus, scheduledFor — ver o run abaixo). O
// shape base segue FIXO: o painel /radar chama sem os opcionais e nada muda.
//
// SEGURANÇA EDITORIAL (inegociável):
//   • DEFAULT: a publicação entra como 'pending' — o operador aprova no painel;
//     M-119c: o radar-autopilot pode pedir 'approved' SOMENTE quando o
//     autoPublishMode da conta é 'auto' (piloto total, escolha explícita do
//     dono; kill-switch RADAR_AUTOPILOT + radar_autopilot_enabled por conta);
//   • a legenda credita a fonte ("🎥 via <author> — <plataforma>") quando há autor;
//   • CTA aponta pra legenda (nunca promete DM/link na bio).
//
// FALHA GRACIOSA: qualquer passo que falhe → candidato marcado 'failed' com
// fail_reason claro. A task NUNCA lança pro cron (fonte fora do ar, download que
// estourou, ffmpeg quebrado — tudo vira 'failed', o radar segue).
import { task } from "@trigger.dev/sdk";
import { python } from "@trigger.dev/python";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts, publications, viralCandidates } from "../src/db/schema.js";
import {
  nextFreeSlot,
  startOfBrtDayUtc,
} from "../src/scheduling/schedule-plan.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import {
  fetchInstagramProfile,
  downloadAvatarToTemp,
} from "../src/publish/instagram-profile.js";
import {
  buildTweetReel,
  maxSeconds as tweetReelMaxSeconds,
} from "../src/media/tweet-reel-builder.js";
// Fase 14 (3a) — geometria v2 (legenda embaixo do vídeo), flag TWEET_REEL_LAYOUT.
import { geometriaDoTweetReel, geometriaComTituloBase } from "../src/media/tweet-reel-layout.js";
// Fase 14 (3b) — título grande: o overlay v2 devolve a base real do título.
import { lerOverlayDoTitulo, type OverlayDoTitulo } from "../src/media/tweet-reel-overlay.js";
// Fase 14 (3c) — abertura no resultado (flag TWEET_REEL_COLD_OPEN): o reel
// começa no quadro do resultado que a conferência visual apontou.
import {
  aberturaNoResultadoNaMontagem,
  capaDaAbertura,
  duracaoDoReel,
  formatarAbertura,
  inicioDoReel,
  notaDaAbertura,
  pedidoDeAbertura,
} from "../src/media/tweet-reel-abertura.js";
// M-235 — legenda PT-BR queimada da fala do clipe (flag TWEET_REEL_SUBTITLES).
import {
  prepareTweetReelSubtitles,
  destinoDaLegendaQueFalhou,
  tweetReelSubtitlesEnabled,
  type LegendaFalhaCausa,
  type LegendaFalhaDestino,
} from "../src/media/tweet-reel-subtitles.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { extractCoverFromVideo } from "../src/media/video-cover.js";
import {
  countHookWords,
  tweetReelHookMaxWords,
  // Fase 14 (3b) — gancho leigo da tela (flag TWEET_REEL_HOOK_STYLE).
  escolherGanchoDaTela,
  ganchoLeigoMaxPalavras,
  ganchoLeigoNaMontagem,
} from "../src/generation/tweet-reel-hook.js";
// M-204 — o Story recusa vídeo acima de 60s; o reel vai a 15min. Quando o
// reel passa do teto, geramos aqui uma variante cortada com a CTA queimada.
import {
  needsTrim,
  buildStoryVariant,
  STORY_TRIM_SECONDS,
} from "../src/media/story-variant.js";
import { formatHashtags, fallbackHashtags } from "../src/orchestration/publication-row.js";
import { composeTweetReelCaption } from "../src/media/tweet-reel-caption.js";
import {
  endCardQuestionFromCaption,
  tweetReelEndCardEnabled,
} from "../src/media/tweet-reel-end-card.js";
import { generateTweetReelCopy } from "../src/generation/tweet-reel-copy.js";
import { shouldOmitCta } from "../src/generation/formula-guard.js";
import {
  chooseCtaArmForAccount,
  ctaBanditMode,
  ctaDirectiveForArm,
  formatCtaArmStats,
} from "../src/intelligence/cta-bandit.js";
import { loadCtaArmStats } from "../src/orchestration/performance-loader.js";
// M-201 — mesmo loader que as lanes do radar já usam para o anti-repetição de
// assunto (M-185). Aqui as legendas servem ao anti-repetição de FORMA.
import { loadRecentCaptionsForAccount } from "../src/intelligence/radar-autopilot.js";
import { parseDefaultPlatforms } from "../src/scheduling/schedule-plan.js";
// M-174 — janelas adaptativas por conta no slot do radar.
import { loadLearnedWindows } from "../src/scheduling/adaptive-windows.js";
import { windowsForNiche } from "../src/scheduling/optimal-time.js";
// Fase 14 (2c) — conferência visual do clipe: só a conta do dono, atrás da flag
// RADAR_CLIP_CHECK (off | shadow | on).
import { conferirClipeDoRadar } from "../src/media/tweet-reel-keyframes.js";
import {
  destinoDoClipeConferido,
  formatRadarClipReview,
  radarClipCheckMode,
  type RadarClipDestino,
  type RadarClipOutcome,
} from "../src/generation/visual-qa.js";
import { isOwnerAccount } from "../src/orchestration/x-trends-only.js";

/** Teto de download do clipe (anti-abuso; DASH/mp4 de reels/short cabem folgados). */
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** M-119c (review) — ISO válido → Date; ausente/ilegível → null (o publish
 * pega no próximo ciclo, igual ao fluxo manual). PURA. */
function parseScheduledFor(raw: string | undefined): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Baixa uma URL de mídia para um arquivo temp, com timeout e TETO de bytes.
 * Retorna o caminho local, ou LANÇA com mensagem clara (o caller vira 'failed').
 * Aborta o stream assim que o teto é ultrapassado (não enche memória/disco).
 */
// M-111 (fix de review, SSRF) — o banco NÃO é fronteira de confiança: video_url
// pode um dia vir de candidato manual/admin. Só CDNs conhecidos de mídia passam;
// protocolo só http(s). Sem isto, um url tipo http://169.254.169.254/ viraria
// download interno subido pro R2.
const SAFE_MEDIA_HOSTS =
  // M-123 — twimg.com = CDN oficial de vídeo do X (candidatos colados pelo
  // fundador e resolvidos via fxtwitter no painel).
  /(^|\.)(v\.redd\.it|redd\.it|reddit\.com|redditmedia\.com|googlevideo\.com|ytimg\.com|twimg\.com)$/i;

function assertSafeMediaUrl(raw: string): void {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`url de mídia inválida`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`protocolo proibido no download: ${parsed.protocol}`);
  }
  if (!SAFE_MEDIA_HOSTS.test(parsed.hostname)) {
    throw new Error(`host de mídia não permitido: ${parsed.hostname}`);
  }
}

async function downloadToTemp(url: string, ext: string): Promise<string> {
  assertSafeMediaUrl(url);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    // UA de navegador — alguns CDNs (v.redd.it) recusam fetch sem UA.
    headers: { "User-Agent": "Mozilla/5.0 (PostadorAutomatico tweet-reel)" },
  });
  if (!res.ok) {
    throw new Error(`download ${url} respondeu ${res.status}`);
  }
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_VIDEO_BYTES) {
    throw new Error(
      `clipe grande demais (${declared} bytes > teto ${MAX_VIDEO_BYTES})`
    );
  }
  // Streaming com contador: o content-length pode mentir/faltar — aborta o
  // stream NO MEIO ao passar do teto, sem materializar 200MB+ na RAM (review).
  if (!res.body) throw new Error(`download ${url} sem corpo`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_VIDEO_BYTES) {
      await reader.cancel();
      throw new Error(
        `clipe grande demais (${total}+ bytes > teto ${MAX_VIDEO_BYTES})`
      );
    }
    chunks.push(value);
  }
  if (total === 0) throw new Error(`download ${url} veio vazio`);
  const bytes = Buffer.concat(chunks);
  const filePath = join(tmpdir(), `tweetreel-src-${randomUUID()}.${ext}`);
  await writeFile(filePath, bytes);
  return filePath;
}

/**
 * Renderiza o overlay do tweet (PNG RGBA transparente) via generate_image.py no
 * modo tweet_overlay. Devolve o Buffer PNG. LANÇA em falha (stdout vazio).
 * Fase 14 (3b) — e, no título grande, a base real do bloco do título.
 */
async function renderTweetOverlay(input: {
  authorName?: string;
  instagramHandle?: string;
  avatarPath?: string;
  phrase: string;
  niche?: string;
  showReadCaption: boolean;
  /** Fase 14 (3a) — base da faixa do título na geometria v2; ausente = a de sempre. */
  tituloBase?: number;
  /** Fase 14 (3b) — título grande (overlay v2) da geometria v2; ausente = o de sempre. */
  tituloGrande?: boolean;
}): Promise<OverlayDoTitulo> {
  const args = {
    tweet_overlay: true,
    width: 1080,
    height: 1920,
    niche: input.niche ?? "",
    author_name: input.authorName,
    instagram_handle: input.instagramHandle,
    avatar_path: input.avatarPath,
    phrase: input.phrase,
    show_read_caption: input.showReadCaption,
    tweet_card: true,
    ...(input.tituloBase !== undefined ? { title_bottom: input.tituloBase } : {}),
    ...(input.tituloGrande ? { overlay_v2: true } : {}),
  };
  const result = await python.runScript("./src/python/generate_image.py", [
    JSON.stringify(args),
  ]);
  // Fase 14 (3b) — o base64 de sempre; no título grande, o JSON com a base.
  return lerOverlayDoTitulo(result.stdout, result.stderr, input.tituloGrande === true);
}

/**
 * M-240 — a fala do clipe não pôde ser legendada (transcrição falhou 2×).
 * Não é defeito do candidato: ele volta à fila em vez de virar 'failed'.
 *
 * Fase 14 (2b, revisão) — com `causa` a falha NÃO é passageira (o detector
 * mediu fala e o Gemini insiste em "sem fala", ou a faixa de áudio não extrai):
 * a rodada seguinte daria o mesmo resultado, então o candidato não volta à fila
 * — vira 'failed' com o motivo (ver destinoDaLegendaQueFalhou).
 */
class LegendaIndisponivelError extends Error {
  constructor(
    motivo: string,
    readonly causa?: LegendaFalhaCausa
  ) {
    super(motivo);
  }
}

/**
 * Fase 14 (2c) — o juiz da conferência visual não respondeu, mesmo depois da
 * escada de sobrecarga do item 2a. Como a falha passageira da legenda (M-240),
 * não é defeito do candidato: ele volta à fila em vez de virar 'failed' — e não
 * vai ao ar sem conferir.
 */
class ConferenciaIndisponivelError extends Error {}

export const assembleTweetReel = task({
  id: "assemble-tweet-reel",
  // M-130 — MESMA máquina do video-task: esta task também processa VÍDEO
  // (download do MP4 + ffmpeg + overlay). Sem isso rodava na máquina default e
  // morreu com TASK_PROCESS_OOM_KILLED (caso real: reel do Fable, 2026-07-15) —
  // e o kill de OOM não passa pelo catch, deixando o candidato preso em
  // 'building' (o watchdog agora solta, mas a máquina certa evita o crash).
  machine: "large-1x",
  // M-164 — teto do vídeo subiu de 60s pra 300s (limite do Threads): re-encode
  // de até 5min + download 200MB + pot server (45s de boot) precisam de folga
  // além dos 300s default do config.
  maxDuration: 900,
  // Retry conservador: os passos de rede já tratam falha graciosamente marcando
  // 'failed'; um retry cobre só flakes transitórios de infra (não relança).
  retry: { maxAttempts: 2, factor: 2, minTimeoutInMs: 1000, maxTimeoutInMs: 8000 },
  run: async (payload: {
    candidateId: string;
    phrase: string;
    socialAccountId: string;
    userId: string;
    /**
     * M-119c — status inicial da publication. AUSENTE → 'pending' (fluxo
     * MANUAL do painel /radar: aprovação humana obrigatória — compat total).
     * O radar-autopilot passa 'approved' SOMENTE quando o autoPublishMode da
     * conta é 'auto' (o dono pediu piloto total; ver radarStatusForMode em
     * src/intelligence/radar-autopilot.ts). O crédito da fonte na legenda é
     * inegociável nos DOIS caminhos (buildTweetReelCaption, mais abaixo).
     */
    requestedStatus?: "pending" | "approved";
    /**
     * M-119c — horário do slot do autopilot (ISO 8601). Preenche scheduled_for
     * da publication pra o reel sair no horário planejado do dia (o
     * publish-approved só publica quando scheduledFor <= agora). Ausente
     * (painel manual) → null: comportamento atual (sai no próximo ciclo
     * após aprovação).
     */
    scheduledFor?: string;
  }) => {
    const { candidateId, phrase, socialAccountId, userId } = payload;

    // Busca o candidato (dono = userId; a coluna user_id do radar).
    const [candidate] = await db
      .select()
      .from(viralCandidates)
      .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
      .limit(1);

    if (!candidate) {
      // Sem candidato não há o que marcar 'failed' — só loga e sai (não lança).
      console.warn(
        `[assemble-tweet-reel] candidato ${candidateId} não encontrado; abortando`
      );
      return { ok: false as const, reason: "candidato não encontrado" };
    }

    /** Marca o candidato 'failed' com um motivo claro. NUNCA lança. */
    const markFailed = async (reason: string) => {
      console.warn(`[assemble-tweet-reel] candidato ${candidateId} falhou: ${reason}`);
      await db
        .update(viralCandidates)
        .set({ status: "failed", failReason: reason.slice(0, 500) })
        .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
        .catch((e) =>
          console.error(
            `[assemble-tweet-reel] não consegui marcar 'failed': ${
              e instanceof Error ? e.message : String(e)
            }`
          )
        );
    };

    /**
     * Fase 14 (2c) — a conferência visual dispensou o clipe. Não é falha: o
     * vídeo foi baixado e conferido, e não serve para ir ao ar sozinho. O
     * candidato vira 'dismissed' (some da triagem do /radar e o piloto
     * automático não o escolhe de novo) com o motivo em fail_reason. NUNCA
     * lança.
     */
    const markDismissed = async (reason: string) => {
      console.warn(`[assemble-tweet-reel] candidato ${candidateId} dispensado: ${reason}`);
      await db
        .update(viralCandidates)
        .set({ status: "dismissed", failReason: reason.slice(0, 500) })
        .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
        .catch((e) =>
          console.error(
            `[assemble-tweet-reel] não consegui marcar 'dismissed': ${
              e instanceof Error ? e.message : String(e)
            }`
          )
        );
    };

    // Sem clipe direto conhecido → falha clara — EXCETO YouTube (M-152): o
    // clipe é baixado ADIANTE via yt-dlp direto do sourceUrl.
    if (!candidate.videoUrl && candidate.sourcePlatform !== "youtube") {
      await markFailed("video_url ausente (clipe não resolvido)");
      return { ok: false as const, reason: "video_url ausente" };
    }

    // Marca 'building' (idempotência do radar: outro tick não pega o mesmo).
    await db
      .update(viralCandidates)
      .set({ status: "building" })
      .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)));

    let videoPath: string | undefined;
    let audioPath: string | undefined;
    let avatarPath: string | undefined;

    try {
      // ── Identidade do autor (nossa conta) — MESMO caminho do carousel-task ──
      // Best-effort: sem token/perfil → monograma + nome pelo handle.
      let authorName: string | undefined;
      let instagramHandle: string | undefined;
      let niche: string | undefined;
      const [acc] = await db
        .select({
          accessToken: socialAccounts.accessToken,
          platformAccountId: socialAccounts.platformAccountId,
          platformUsername: socialAccounts.platformUsername,
          nicho: socialAccounts.nicho,
          // M-138 — agenda da conta pro cálculo do próximo slot livre.
          scheduleTimes: socialAccounts.scheduleTimes,
          scheduleDays: socialAccounts.scheduleDays,
          postsPerDay: socialAccounts.postsPerDay,
          // M-128 — redes-padrão da conta: o reel do radar publica nas MESMAS
          // redes do post diário (fan-out do publish), sem seletor manual.
          defaultPlatforms: socialAccounts.defaultPlatforms,
        })
        .from(socialAccounts)
        .where(and(eq(socialAccounts.id, socialAccountId), eq(socialAccounts.userId, userId)))
        .limit(1);
      if (acc) {
        instagramHandle = acc.platformUsername ?? undefined;
        niche = acc.nicho ?? undefined;
        try {
          const token = decryptToken(acc.accessToken);
          const profile = await fetchInstagramProfile(
            acc.platformAccountId,
            token
          );
          if (profile) {
            authorName = profile.name || profile.username;
            if (!instagramHandle) instagramHandle = profile.username;
            if (profile.profilePictureUrl) {
              avatarPath = await downloadAvatarToTemp(profile.profilePictureUrl);
            }
          }
        } catch (e) {
          console.warn(
            `[assemble-tweet-reel] perfil/identidade best-effort falhou: ${
              e instanceof Error ? e.message : String(e)
            }`
          );
        }
      }
      if (!authorName) authorName = instagramHandle;

      // M-128 — o reel do radar segue o PADRÃO DO POSTADOR (pedido do fundador:
      // "sempre simplificar para o usuário"): publica nas redes-padrão da conta
      // (as mesmas do post diário; o fan-out do publish resolve compatibilidade
      // por rede e mostra "Publicado em X de Y"). Sem seletor manual.
      // M-165 — DECISÃO DO FUNDADOR (19/07: "podemos postar e dar os créditos...
      // pode desbloquear todos, se houver strike eu renovo depois"): clipe de
      // terceiro vai pra TODAS as redes-padrão, incluindo YouTube e TikTok,
      // SEMPRE com o crédito determinístico na legenda. A exclusão M-139/M-143
      // (cautela anti-strike) foi derrubada com o risco ASSUMIDO e registrado
      // — no YouTube, strikes de copyright podem derrubar o canal; o fundador
      // decidiu correr o risco e "renovar depois" se acontecer.
      const targetPlatforms = parseDefaultPlatforms(acc?.defaultPlatforms ?? null);
      if (targetPlatforms.length === 0) {
        await markFailed(
          "a conta não tem redes-padrão configuradas — configure em Configurações"
        );
        return {
          ok: false as const,
          reason: "sem rede-padrão configurada",
        };
      }

      // ── Download do clipe (teto 200MB + timeout) ──────────────────────────
      // M-152 — YouTube sem videoUrl direto: baixa via yt-dlp (container tem
      // python + yt-dlp via requirements). Erro do YouTube (bot check em IP de
      // datacenter acontece) → markFailed com o motivo REAL no card do radar.
      if (!candidate.videoUrl && candidate.sourcePlatform === "youtube") {
        const outPath = join(tmpdir(), `ytclip-${randomUUID()}.mp4`);
        const dlResult = await python.runScript(
          "./src/python/download_video.py",
          [JSON.stringify({ url: candidate.sourceUrl, out_path: outPath })]
        );
        let parsedDl: { ok?: boolean; path?: string; error?: string } = {};
        try {
          parsedDl = JSON.parse((dlResult.stdout ?? "").trim());
        } catch {
          parsedDl = { ok: false, error: "resposta ilegível do downloader" };
        }
        if (!parsedDl.ok || !parsedDl.path) {
          throw new Error(
            `download do YouTube falhou: ${parsedDl.error ?? "motivo desconhecido"}`
          );
        }
        videoPath = parsedDl.path;
        console.log(
          `[assemble-tweet-reel] M-152: clipe do YouTube baixado via yt-dlp (${videoPath})`
        );
      } else {
        videoPath = await downloadToTemp(candidate.videoUrl!, "mp4");
      }
      // Faixa DASH de áudio separada do Reddit (v.redd.it), quando conhecida.
      if (candidate.audioUrl) {
        try {
          audioPath = await downloadToTemp(candidate.audioUrl, "m4a");
        } catch (e) {
          // Áudio separado é opcional: sem ele o builder usa o embutido/mudo.
          console.warn(
            `[assemble-tweet-reel] áudio DASH separado falhou (segue com embutido/mudo): ${
              e instanceof Error ? e.message : String(e)
            }`
          );
        }
      }

      // Fase 14 (3a) — geometria v2 (flag TWEET_REEL_LAYOUT=v2, só a conta do
      // dono): título no topo, vídeo logo abaixo e a legenda embaixo do vídeo.
      // null = a geometria de sempre (v1); a sonda do clipe só roda na v2.
      const geometria = await geometriaDoTweetReel(videoPath, {
        dono: isOwnerAccount(userId),
      });

      // Montagem pedida pelo painel /radar: o payload vem sem requestedStatus
      // (o piloto automático sempre manda o status e o horário do slot).
      const manual = payload.requestedStatus === undefined;
      // Fase 14 (3b) — gancho leigo na tela (TWEET_REEL_HOOK_STYLE=leigo): só a
      // fila automática do dono. O clique manual mantém a frase do humano.
      const ganchoLeigo = ganchoLeigoNaMontagem({ dono: isOwnerAccount(userId), manual });

      // ── Fase 14 (2c) — conferência visual do clipe (só conta do dono) ─────
      // Antes de gastar overlay, ffmpeg e upload, um juiz multimodal olha até 8
      // quadros do vídeo baixado e diz o que se VÊ: tela de texto em inglês,
      // anúncio de empresa, novidade para programador, gente só falando — os
      // reels desse tipo ficaram entre 10 e 60 de alcance, e o dono não quer no
      // ar o que não se entende. Flag RADAR_CLIP_CHECK: off = nada roda (a
      // montagem é a de antes); shadow (o default, até o backtest fechar) =
      // confere e só registra no log o que faria; on = age
      // (destinoDoClipeConferido).
      // Dispara AQUI e corre em paralelo com a legenda (a máquina é large-1x:
      // os dois esperam o Gemini ao mesmo tempo). Nunca rejeita. Conta de
      // cliente e post manual de cliente não passam por aqui.
      const modoDaConferencia = isOwnerAccount(userId) ? radarClipCheckMode() : "off";
      const conferindo: Promise<RadarClipOutcome> | null =
        modoDaConferencia === "off"
          ? null
          : conferirClipeDoRadar({
              videoPath,
              temAudioSeparado: !!audioPath,
              jobId: candidateId,
              maxSeconds: tweetReelMaxSeconds(),
              // Texto de terceiros: entra no pedido como DADO delimitado.
              titulo: candidate.title,
              // Revisão do 2c — em shadow o resultado só vai para o log: UMA
              // requisição ao modelo da conferência, sem a reserva (o
              // gemini-2.5-flash, cuja cota diária é a da legenda queimada) e
              // sem as esperas de 15 s e 45 s da escada, que esta task pagaria
              // no timer. Com a flag em "on" vale a escada do item 2a.
              umaTentativa: modoDaConferencia === "shadow",
            });

      // ── Overlay do tweet (card + frase) ───────────────────────────────────
      // Fase 14 (3b) — `frase`: a da descoberta, ou o gancho leigo aprovado.
      const renderizarOverlay = (frase: string = phrase): Promise<OverlayDoTitulo> => {
        // M-236 — a frase é o gancho do frame 1; frase editada à mão no painel
        // pode passar do teto. Só AVISA (nunca corta a frase do humano).
        const hookMax = tweetReelHookMaxWords();
        const hookWords = countHookWords(frase);
        if (hookMax > 0 && hookWords > hookMax) {
          console.warn(
            `[assemble-tweet-reel] M-236: frase do overlay com ${hookWords} palavras (teto ${hookMax}) — gancho menos legível no 1º segundo`
          );
        }
        return renderTweetOverlay({
          authorName,
          instagramHandle,
          avatarPath,
          phrase: frase,
          niche,
          // A legenda sempre traz crédito/contexto extra. Fase 14 (3a) — na
          // geometria v2 a faixa do título é mais baixa: sem o chip "Leia a
          // legenda" (o overlay v2 do item 3b também o tira), a frase cabe
          // acima do vídeo sem encolher demais.
          showReadCaption: !geometria,
          tituloBase: geometria?.titulo.base,
          // Fase 14 (3b) — na geometria v2, o título grande (frase de 80–88 px,
          // avatar e @ pequenos), que devolve a base real do bloco.
          tituloGrande: geometria !== null,
        });
      };
      let conferencia: RadarClipOutcome | null = null;
      let overlayAntesDaLegenda: OverlayDoTitulo | null = null;
      let legenda: Awaited<ReturnType<typeof prepareTweetReelSubtitles>> | null;
      try {
        // Fase 14 (2c) — a ordem de sempre é overlay ANTES da legenda, e
        // continua assim em toda montagem que a conferência não pode barrar
        // (conta de cliente, flag off ou shadow). Só com a flag em "on" o
        // overlay espera o veredito: candidato dispensado ou devolvido à fila
        // não gasta o Python. Fase 14 (3b) — com o gancho leigo, o overlay
        // espera a legenda do post, que escreve o gancho.
        if (modoDaConferencia !== "on" && !ganchoLeigo) {
          overlayAntesDaLegenda = await renderizarOverlay();
        }

        // ── M-235 — legenda PT-BR do que é FALADO no clipe (sem narração) ───
        // Flag TWEET_REEL_SUBTITLES (default on). 1 chamada Gemini por reel
        // (log `gemini-quota`), 2 se a 1ª falhar.
        // M-240 — "sem fala" segue sem legenda; "falhou" NÃO publica: o reel
        // da OpenAI de 24/11 (2min46s de entrevistas em inglês) foi ao ar sem
        // legenda porque a falha virava null. O candidato volta à fila e a
        // guarda diária (M-213) repõe o slot. TWEET_REEL_SUBTITLES_REQUIRED=off
        // volta ao comportamento antigo.
        legenda = tweetReelSubtitlesEnabled()
          ? await prepareTweetReelSubtitles({
              videoPath,
              audioPath: audioPath ?? null,
              maxSeconds: tweetReelMaxSeconds(),
              jobId: candidateId,
              // Fase 14 (3a) — telas quebradas no teto da geometria v2 (24).
              ...(geometria ? { maxLineChars: geometria.legenda.maxChars } : {}),
            })
          : null;
      } finally {
        // A conferência lê o MESMO arquivo: aconteça o que acontecer com o
        // overlay ou com a legenda, a montagem só segue (ou desiste e apaga o
        // vídeo) depois que a conferência terminou.
        if (conferindo) conferencia = await conferindo;
      }

      // Fase 14 (2c) — o que a conferência manda fazer com o candidato. Em
      // "shadow" o destino é só registrado: a montagem segue como antes.
      let destinoDoClipe: RadarClipDestino = { acao: "seguir", classe: null, aviso: null };
      if (conferencia) {
        const diria = destinoDoClipeConferido(conferencia, { manual });
        console.info(
          `[assemble-tweet-reel] fase 14 (2c): conferência visual (${modoDaConferencia}) do candidato ${candidateId} — ${
            conferencia.kind === "conferido"
              ? `${formatRadarClipReview(conferencia.review)} | ${conferencia.review.motivo}`
              : conferencia.kind === "juiz-indisponivel"
                ? `${conferencia.kind} (${conferencia.causa})`
                : conferencia.kind
          } → ${diria.acao}${
            modoDaConferencia === "shadow" ? " (shadow: só registro, a montagem segue)" : ""
          }`
        );
        // PONTO DE INTEGRAÇÃO (Etapa 1, itens 1c/1e — depois do merge): gravar
        // aqui o resultado em viral_candidate_signals, nos dois modos, com
        //   saveSignals(candidateId, { clipCheck: conferencia.review,
        //                              clipClass: conferencia.review.classe })
        // quando conferencia.kind === "conferido" (o saveSignals já roda em
        // try/catch e não lança). Nesta branch a tabela não existe: o resultado
        // sai tipado (RadarClipOutcome) e fica no log acima.
        if (modoDaConferencia === "on") destinoDoClipe = diria;
      }
      // Dispensa primeiro: se o vídeo não serve, tanto faz o que a legenda deu.
      if (destinoDoClipe.acao === "dispensar") {
        await markDismissed(destinoDoClipe.motivo);
        return { ok: false as const, reason: destinoDoClipe.motivo };
      }

      // Fase 14 (2b, revisão) — nem todo "falhou" volta à fila. Falha da
      // transcrição (API, cota) é passageira e devolve o candidato, como no
      // M-240. As duas falhas que o detector de fala trouxe (fala medida que o
      // Gemini não legenda; faixa de áudio que não extrai) se repetem iguais a
      // cada rodada: na fila automática o candidato é encerrado com o motivo; no
      // clique manual do /radar (payload sem requestedStatus) o reel é montado
      // sem legenda e entra 'pending' com o aviso, para o humano decidir — o
      // que esse clique já fazia antes do 2b.
      const destinoDaLegenda: LegendaFalhaDestino = legenda
        ? destinoDaLegendaQueFalhou(legenda, { manual })
        : { acao: "seguir" };
      // Fase 14 (2c) — primeiro o que encerra o candidato, depois o que o
      // devolve à fila: uma falha que se repete a cada rodada não pode ficar
      // escondida atrás de uma passageira.
      if (destinoDaLegenda.acao === "encerrar") {
        throw new LegendaIndisponivelError(destinoDaLegenda.motivo, destinoDaLegenda.causa);
      }
      if (destinoDoClipe.acao === "encerrar") {
        // Nenhum quadro saiu do vídeo, ou o juiz respondeu sem veredito: a rodada
        // seguinte daria o mesmo. 'failed' com o motivo (o catch geral marca).
        throw new Error(destinoDoClipe.motivo);
      }
      if (destinoDaLegenda.acao === "devolver") {
        throw new LegendaIndisponivelError(destinoDaLegenda.motivo);
      }
      if (destinoDoClipe.acao === "devolver") {
        // Juiz indisponível depois da escada de sobrecarga (item 2a), ou sem cota
        // no dia: o vídeo não vai ao ar sem conferir, e o candidato volta a 'new'
        // para outra rodada. Custo desta volta: download + quadros + as esperas
        // do juiz — overlay, ffmpeg da montagem e upload não rodaram.
        // PONTO DE INTEGRAÇÃO (Etapa 1, itens 1c/1e — depois do merge): contar a
        // tentativa aqui (bumpLegendFailure(candidateId), ou um contador próprio
        // na mesma tabela) SÓ quando conferencia.causa === "erro-api". Com
        // "sem-cota" a falha não é do candidato: contar tiraria da fila, em três
        // rodadas, os melhores candidatos de um dia sem cota. O picker já
        // rebaixa com 2 falhas e tira da fila automática com 3; sem o contador,
        // o que limita as voltas é o número de rodadas do piloto automático por
        // dia.
        throw new ConferenciaIndisponivelError(destinoDoClipe.motivo);
      }
      let legendaNote: string | null = null;
      if (destinoDaLegenda.acao === "montar-com-aviso") {
        legendaNote = destinoDaLegenda.aviso;
        console.warn(
          `[assemble-tweet-reel] fase 14 (2b): legenda falhou (${destinoDaLegenda.causa}) — montagem manual segue SEM legenda, com o aviso no card`
        );
      }
      // Fase 14 (2c) — só existe na montagem manual do dono: a conferência não
      // recomenda o vídeo (ou não rodou) e o humano decide com o aviso na mão.
      const clipeNote = destinoDoClipe.aviso;
      if (clipeNote) {
        console.warn(
          "[assemble-tweet-reel] fase 14 (2c): montagem manual segue, com o aviso da conferência visual no card"
        );
      }
      const subtitles = legenda?.kind === "legendas" ? legenda.cues : null;
      if (subtitles) {
        console.log(
          `[assemble-tweet-reel] M-235: legenda PT-BR com ${subtitles.length} telas`
        );
      } else if (legenda?.kind === "sem-fala") {
        console.log("[assemble-tweet-reel] M-240: clipe sem fala — sem legenda (correto)");
      }

      // Fase 14 (2c) — com a conferência ligada, o overlay só é renderizado aqui,
      // depois de o clipe passar por ela e pela legenda. O PNG é o mesmo.
      // Fase 14 (3b) — com o gancho leigo, só depois da legenda do post.
      const overlayPng = ganchoLeigo ? null : (overlayAntesDaLegenda ?? (await renderizarOverlay()));

      // ── Legenda do post ───────────────────────────────────────────────────
      // M-237 — gerada ANTES da montagem: o card final do vídeo repete a
      // pergunta FECHADA desta legenda (a tela nunca pergunta outra coisa).
      // Nada nela depende do MP4; só a ordem mudou.
      // M-129 — LEGENDA ESPECÍFICA DA NOTÍCIA: o texto do tweet (candidate.title)
      // É a notícia — 1 chamada Gemini gera copy própria (gancho + o que
      // aconteceu + CTA de engajamento) + hashtags do assunto. generateTweetReelCopy
      // NUNCA lança: qualquer falha/quota/slop → null → fallback EXATO pra
      // legenda determinística de hoje (a montagem jamais trava pela copy). O
      // CRÉDITO da fonte NUNCA vem da IA — o composeTweetReelCaption appenda o
      // bloco determinístico (buildSourceCreditBlock) nos DOIS caminhos.
      // M-201 — legendas recentes da conta alimentam o anti-fórmula: o bloco
      // <anti_formula> lista as aberturas e as perguntas finais já usadas, e a
      // cota de 1-em-3 sem CTA (medida nos 42 posts manuais do dono, M-186) é
      // decidida a partir delas. Falha graciosa: erro no loader → [] → a copy
      // sai exatamente como saía antes.
      let recentCaptions: string[] = [];
      try {
        recentCaptions = [
          ...(await loadRecentCaptionsForAccount(socialAccountId)),
        ];
      } catch (err) {
        console.warn(
          `[assemble-tweet-reel] M-201: legendas recentes indisponíveis (segue sem anti-fórmula): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      // M-228 — bandit de Thompson por tipo de CTA. Só roda quando a cota
      // M-201 NÃO manda omitir a CTA. 'shadow' (default) só loga a escolha;
      // 'on' passa a diretiva do braço como ctaDirective. Falha graciosa:
      // loader devolve null → segue sem bandit (copy de antes).
      let ctaDirective: string | undefined;
      const banditMode = ctaBanditMode();
      if (banditMode !== "off" && !shouldOmitCta(recentCaptions)) {
        const stats = await loadCtaArmStats(socialAccountId);
        if (stats) {
          const escolha = chooseCtaArmForAccount(stats, socialAccountId);
          console.info(
            `[assemble-tweet-reel] M-228 cta-bandit mode=${banditMode} arm=${escolha.arm} reason=${escolha.reason} ${formatCtaArmStats(stats)}`
          );
          if (banditMode === "on") ctaDirective = ctaDirectiveForArm(escolha.arm);
        }
      }
      const generatedCopy = await generateTweetReelCopy({
        tweetText: candidate.title ?? "",
        phrase,
        author: candidate.author,
        niche,
        recentCaptions,
        ctaDirective,
        // Fase 14 (3b) — o gancho leigo da tela sai nesta MESMA chamada.
        ...(ganchoLeigo ? { ganchoNaTela: { maxPalavras: ganchoLeigoMaxPalavras() } } : {}),
      });
      const caption = composeTweetReelCaption(generatedCopy, {
        phrase,
        author: candidate.author,
        sourcePlatform: candidate.sourcePlatform,
        sourceUrl: candidate.sourceUrl,
      });

      // M-237 — card final com pergunta fácil + emenda do replay. Flag
      // TWEET_REEL_END_CARD (default on). Sem CTA fechada na legenda
      // (aberta, salvar ou cota M-201 sem CTA) → null → reel de antes.
      const endCardQuestion = tweetReelEndCardEnabled()
        ? endCardQuestionFromCaption(caption)
        : null;
      if (endCardQuestion) {
        console.log(
          `[assemble-tweet-reel] M-237: card final com a pergunta "${endCardQuestion}"`
        );
      }

      // ── Fase 14 (3b) — gancho leigo na tela ───────────────────────────────
      // A legenda do post trouxe até 3 opções de gancho (regra 3 do Cérebro
      // Viral); a 1ª que passa no validateHook — conferida contra o texto do
      // post e a fala legendada — vai para a tela. Nenhuma passou, ou a
      // legenda do post falhou: a frase da descoberta, como sempre.
      let fraseDaTela = phrase;
      if (ganchoLeigo) {
        const escolha = escolherGanchoDaTela({
          opcoes: generatedCopy?.ganchos ?? [],
          fraseDaDescoberta: phrase,
          fontes: {
            titulo: candidate.title,
            transcricao: subtitles?.map((tela) => tela.lines.join(" ")).join(" ") ?? null,
            autor: candidate.author,
          },
          maxPalavras: ganchoLeigoMaxPalavras(),
        });
        fraseDaTela = escolha.frase;
        console.info(
          `[assemble-tweet-reel] fase 14 (3b): ${
            escolha.origem === "leigo"
              ? `gancho leigo na tela: "${escolha.frase}"`
              : "nenhum gancho leigo passou — vai a frase da descoberta"
          }${escolha.recusas.length > 0 ? ` (recusados: ${escolha.recusas.join("; ")})` : ""}`
        );
      }
      const overlay = overlayPng ?? (await renderizarOverlay(fraseDaTela));
      // Fase 14 (3b) — título grande (geometria v2): o vídeo sobe até a base
      // real do título; card final e faixa do Story vêm juntos. v1: null.
      const geometriaDoReel = geometriaComTituloBase(geometria, overlay.tituloBase);
      if (geometriaDoReel && geometriaDoReel !== geometria) {
        console.info(
          `[assemble-tweet-reel] fase 14 (3b): título termina em y=${geometriaDoReel.titulo.base} — vídeo ${geometriaDoReel.video.largura}x${geometriaDoReel.video.altura} em y=${geometriaDoReel.video.y}, legenda ${geometriaDoReel.legenda.topo}–${geometriaDoReel.legenda.base}`
        );
      }

      // ── Fase 14 (3c) — abertura no resultado ──────────────────────────────
      // Com TWEET_REEL_COLD_OPEN=on, na fila automática do dono, o reel começa
      // no primeiro quadro em que a conferência visual (2c) viu o resultado,
      // recuando até 1,5 s para não partir uma fala medida pelo detector (2b).
      // Quem decide é o montador, com a duração do clipe; o FIM nunca é
      // cortado (M-164). Flag off, clique manual ou conta de cliente: null, e
      // o montador recebe exatamente o que recebia antes.
      const abertura = aberturaNoResultadoNaMontagem({ dono: isOwnerAccount(userId), manual })
        ? pedidoDeAbertura(conferencia, legenda)
        : null;

      // ── Monta o reel letterboxed ──────────────────────────────────────────
      const reelResult = await buildTweetReel({
        videoPath,
        audioPath: audioPath ?? null,
        overlayPng: overlay.png,
        jobId: candidateId,
        subtitles,
        endCardQuestion,
        geometria: geometriaDoReel,
        ...(abertura ? { abertura } : {}),
      });
      if (reelResult.abertura) {
        console.info(`[assemble-tweet-reel] ${formatarAbertura(reelResult.abertura)}`);
      }
      const mp4 = reelResult.buffer;
      // M-164 — corte NUNCA mais é surpresa no ar (caso real: final da copa
      // publicada incompleta): quando o fonte excede o teto, o card pendente
      // mostra o aviso e o humano decide aprovar mesmo assim ou descartar.
      const trimNote = reelResult.trimmed
        ? `[Editor de montagem] O vídeo original tem ~${Math.round(
            (reelResult.sourceSeconds ?? 0) / 60
          )}min e o reel foi cortado no teto de ${Math.round(
            reelResult.maxSeconds / 60
          )}min (limite das redes). Assista à prévia antes de aprovar — se o corte quebrar a história, descarte.`
        : null;
      // M-196 — o outro lado da régua: reel curto demais pra faixa que performa.
      // Não bloqueia (o piso duro do builder já barrou o inútil); informa.
      // Fase 14 (3c) — com a abertura no resultado, o reel tem o início a menos.
      const shortNote = reelResult.short
        ? `[Editor de montagem] O reel tem ~${Math.round(
            (reelResult.sourceSeconds ?? 0) - inicioDoReel(reelResult)
          )}s — abaixo da faixa de 35-55s que a pesquisa de outliers mostrou performar. Publique só se o clipe se sustentar sozinho.`
        : null;
      // Fase 14 (3c, revisão) — o corte da abertura também não é surpresa no
      // card (M-164): aviso informativo, como os dois de cima. null sem corte.
      const aberturaNote = notaDaAbertura(reelResult.abertura);
      // Fase 14 (2b, revisão) — o aviso da legenda vem primeiro: é o que decide
      // se o reel pode ir ao ar (só existe na montagem manual, sempre 'pending').
      // Fase 14 (2c) — o da conferência visual vem logo depois, pelo mesmo motivo.
      const qualityNote =
        [legendaNote, clipeNote, trimNote, shortNote, aberturaNote].filter(Boolean).join("\n\n") ||
        null;

      // ── Upload R2 ─────────────────────────────────────────────────────────
      const clientId = userId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const key = makeR2Key(clientId, "mp4");
      const mediaUrl = await uploadToR2(key, mp4, "video/mp4");

      // M-196 — CAPA A PARTIR DO PRÓPRIO VÍDEO. Caso real (03/08): 3 reels
      // agendados, nenhum abria na prévia do painel — o `cover_url` era NULL e
      // o player não tinha poster pra mostrar. O fundador não conseguia revisar
      // o que ia publicar ("não sei se são bons vídeos"). Um frame do próprio
      // material é grátis (ffmpeg local) e honesto — diferente da capa gerada
      // com Gemini image do talking-head, que custa por imagem e mostraria algo
      // que não está no vídeo. NUNCA lança: sem capa o reel sai igual.
      // A duração do REEL não é a do fonte: quando o clipe excede o teto, o
      // arquivo final tem `maxSeconds` — pegar a capa a 15% de um fonte de
      // 40min cairia fora do vídeo montado e o ffmpeg devolveria nada.
      // Fase 14 (3c) — com a abertura no resultado, o reel começa depois do
      // início do clipe e dura esse tanto a menos (o fim é o mesmo); a capa sai
      // logo depois do resultado, que agora abre o reel.
      const reelSeconds = duracaoDoReel(reelResult);
      let coverUrl: string | null = null;
      try {
        const coverPng = await extractCoverFromVideo(
          mp4,
          reelSeconds,
          capaDaAbertura(reelResult.abertura)
        );
        if (coverPng) {
          coverUrl = await uploadToR2(
            makeR2Key(`${clientId}-cover`, "png"),
            coverPng,
            "image/png"
          );
          console.log(`[assemble-tweet-reel] M-196: capa extraída do vídeo → ${coverUrl}`);
        }
      } catch (err) {
        console.warn(
          `[assemble-tweet-reel] M-196: capa indisponível (segue sem) — ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }

      // ── M-204/M-204b — VERSÃO DO REEL PARA O STORY ────────────────────────
      // O Story recusa vídeo acima de 60s (o Reel aceita 15min): o mesmo
      // arquivo passa no feed e falha no Story, e foi assim que a publicação
      // de 09/08 saiu em 5 redes e sem Story.
      //
      // M-204b — A VARIANTE É GERADA SEMPRE, não só quando o reel é longo.
      // Na 1ª versão a CTA só existia no vídeo cortado; o fundador viu o
      // primeiro Story sair sem chamada nenhuma e apontou o óbvio que me
      // escapou: se ela serve para levar gente do Story ao feed, tem de estar
      // em todo Story. O corte é acidente do vídeo longo, não a razão da CTA.
      //
      // Gerada AQUI, na montagem, e não na publicação: o MP4 já está local
      // (sem baixar de novo do R2), o ffmpeg já é usado nesta task, e uma
      // falha aparece cedo — não no minuto em que o post tem de sair.
      // Nunca lança: sem variante, vídeo curto cai no reel original (só perde
      // a CTA) e vídeo longo é pulado pelo guard de 60s do publish.
      let storyMediaUrl: string | null = null;
      {
        // O handle assina a faixa da CTA. Ausente (perfil não resolvido) →
        // a CTA sai sozinha; nunca inventamos um @.
        const assinatura = instagramHandle ? `@${instagramHandle.replace(/^@/, "")}` : null;
        // Fase 14 (3a) — na geometria v2, a faixa da CTA entre o título e a legenda.
        // Fase 14 (3b) — a da geometria com a base real do título.
        const storyMp4 = await buildStoryVariant(mp4, assinatura, reelSeconds, geometriaDoReel?.story);
        if (storyMp4) {
          try {
            storyMediaUrl = await uploadToR2(
              makeR2Key(`${clientId}-story`, "mp4"),
              storyMp4,
              "video/mp4"
            );
            const cortado = needsTrim(reelSeconds)
              ? `cortado em ${STORY_TRIM_SECONDS}s (reel tem ${Math.round(reelSeconds ?? 0)}s)`
              : "inteiro";
            console.log(
              `[assemble-tweet-reel] M-204b: Story com CTA, ${cortado} → ${storyMediaUrl}`
            );
          } catch (err) {
            console.warn(
              `[assemble-tweet-reel] M-204: upload da variante de Story falhou — ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          }
        }
      }

      // ── Publicação na fila (default 'pending' — revisão humana) ───────────
      // Hashtags: as GERADAS (específicas da notícia, já sanitizadas — denylist
      // + teto de 5 no tweet-reel-copy, M-233) quando a copy veio E sobrou tag após a
      // limpeza; senão o fallback do nicho.
      // M-215 — o fallback antigo apagava o acento ("#intelignciaartificial",
      // 11 posts) e trazia "viral"/"reels" — tags da denylist do próprio motor
      // (8 posts). Agora translitera e passa pela mesma sanitização da copy.
      const hashtags =
        generatedCopy && generatedCopy.hashtags.length > 0
          ? formatHashtags(generatedCopy.hashtags)
          : fallbackHashtags(niche, ["ia", "tecnologia"]);

      const publicationId = randomUUID();
      const now = new Date();

      // M-138 — REGRA DO FUNDADOR: post do radar NUNCA publica "agora" — entra
      // na AGENDA da conta (próxima janela de engajamento LIVRE, respeitando
      // dias, horários e postsPerDay). O scheduledFor do payload (slot do
      // autopilot M-119c) tem precedência; o cálculo cobre o fluxo MANUAL, que
      // nascia com null (= saía em até 10min após aprovar). Falha graciosa:
      // qualquer erro → null (comportamento antigo, nunca trava a montagem).
      let scheduledFor = parseScheduledFor(payload.scheduledFor);
      if (!scheduledFor && acc) {
        try {
          // review M-138 — "ocupado" inclui o que JÁ SAIU hoje (published/
          // publishing): sem isso o postsPerDay do dia furava quando o post
          // diário já tinha sido publicado (invisível pro filtro >= now).
          // Janela desde a meia-noite BRT de hoje.
          const takenRows = await db
            .select({ scheduledFor: publications.scheduledFor })
            .from(publications)
            .where(
              and(
                eq(publications.socialAccountId, socialAccountId),
                inArray(publications.status, [
                  "pending",
                  "approved",
                  "publishing",
                  "published",
                ]),
                isNotNull(publications.scheduledFor),
                gte(publications.scheduledFor, startOfBrtDayUtc(now, 0))
              )
            );
          // M-174 — janelas aprendidas do engajamento da conta (fallback:
          // picos do nicho; falha do loader → null → nicho).
          const learnedWindows = await loadLearnedWindows(
            socialAccountId,
            windowsForNiche(acc.nicho ?? "")
          );
          scheduledFor = nextFreeSlot({
            niche: acc.nicho ?? "",
            scheduleTimes: acc.scheduleTimes,
            scheduleDays: acc.scheduleDays,
            postsPerDay: acc.postsPerDay ?? 1,
            taken: takenRows
              .map((r) => r.scheduledFor)
              .filter((d): d is Date => d instanceof Date),
            now,
            windowsOverride: learnedWindows,
          });
          if (scheduledFor) {
            console.log(
              `[assemble-tweet-reel] M-138: agendado pro próximo slot livre da agenda — ${scheduledFor.toISOString()}`
            );
          } else {
            console.log(
              "[assemble-tweet-reel] M-138: sem janela livre no horizonte de 7 dias — sai no próximo ciclo após aprovação (fallback)"
            );
          }
        } catch (err) {
          console.warn(
            `[assemble-tweet-reel] M-138: cálculo do slot falhou (segue sem agendamento): ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }

      await db.insert(publications).values({
        id: publicationId,
        userId,
        socialAccountId,
        format: "reel",
        caption,
        hashtags,
        mediaUrl,
        // M-196 — poster da prévia (null quando o ffmpeg falhou; o painel já
        // trata cover_url ausente, só fica sem miniatura como era antes).
        coverUrl,
        // M-204 — variante cortada do Story (null = o reel cabe nos 60s e a
        // própria mediaUrl serve) e a duração medida, que é o dado que faltava
        // para o guard de 60s do publish deixar de ser decoração.
        storyMediaUrl,
        durationSeconds: reelSeconds,
        // SEGURANÇA EDITORIAL: default 'pending' (aprovação humana). 'approved'
        // só chega via radar-autopilot com a conta em modo 'auto' (M-119c).
        status: payload.requestedStatus ?? "pending",
        // M-119c/M-138 — slot do autopilot OU próximo slot livre da agenda
        // (fluxo manual); null só como fallback de erro.
        scheduledFor,
        // M-128 — redes-padrão da conta (mesmo contrato do post diário; o
        // publish faz o fan-out por rede e pula incompatíveis com aviso).
        targetPlatforms: JSON.stringify(targetPlatforms),
        // M-164/M-196 — avisos de duração visíveis no card pendente (prefixo
        // "[Editor" é o que o painel M-161 já exibe).
        qualityNotes: qualityNote,
        // Fase 14 (2c) — a classe que a conferência visual deu ao clipe vai para
        // o pilar (o /insights já agrupa por pilar; a Etapa 4 mede o alcance por
        // classe). Só existe em tweet-reel da conta do dono com RADAR_CLIP_CHECK
        // em "on"; nos outros casos a chave nem entra no INSERT (pilar NULL, como
        // sempre foi no tweet-reel).
        ...(destinoDoClipe.classe ? { pillar: destinoDoClipe.classe } : {}),
        createdAt: now,
        updatedAt: now,
      });

      // Candidato consumido: 'used' + id da publicação gerada.
      await db
        .update(viralCandidates)
        .set({ status: "used", usedPublicationId: publicationId })
        .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)));

      console.log(
        `[assemble-tweet-reel] candidato ${candidateId} → publicação ${
          payload.requestedStatus ?? "pending"
        } ${publicationId} (${mediaUrl})`
      );
      return { ok: true as const, publicationId, mediaUrl };
    } catch (e) {
      // Fase 14 (2b, revisão) — falha de legenda com `causa` se repete igual a
      // cada rodada (não depende de o Gemini voltar). Devolver o candidato a
      // 'new' fazia o picker escolhê-lo de novo para sempre, com o slot do dia
      // sem post: ele vira 'failed' com o motivo, que o card do /radar mostra.
      if (e instanceof LegendaIndisponivelError && e.causa) {
        await markFailed(e.message);
        return { ok: false as const, reason: `legenda indisponível: ${e.message}` };
      }
      // M-240 — legenda indisponível NÃO queima o candidato (o vídeo pode ser
      // bom; a falha foi do Gemini): volta a 'new' para outra tentativa.
      if (e instanceof LegendaIndisponivelError) {
        console.warn(
          `[assemble-tweet-reel] M-240: candidato ${candidateId} devolvido à fila — fala sem legenda não publica (${e.message})`
        );
        await db
          .update(viralCandidates)
          .set({ status: "new" })
          .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
          .catch((err) =>
            console.error(
              `[assemble-tweet-reel] M-240: não consegui devolver o candidato: ${
                err instanceof Error ? err.message : String(err)
              }`
            )
          );
        return { ok: false as const, reason: `legenda indisponível: ${e.message}` };
      }
      // Fase 14 (2c) — juiz da conferência visual indisponível: mesma regra da
      // legenda passageira. O candidato volta a 'new', sem motivo gravado (não
      // é defeito dele), e outra rodada tenta de novo.
      if (e instanceof ConferenciaIndisponivelError) {
        console.warn(
          `[assemble-tweet-reel] fase 14 (2c): candidato ${candidateId} devolvido à fila — ${e.message}`
        );
        await db
          .update(viralCandidates)
          .set({ status: "new" })
          .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
          .catch((err) =>
            console.error(
              `[assemble-tweet-reel] fase 14 (2c): não consegui devolver o candidato: ${
                err instanceof Error ? err.message : String(err)
              }`
            )
          );
        return { ok: false as const, reason: e.message };
      }
      // Qualquer falha do pipeline → candidato 'failed' com motivo claro.
      await markFailed(e instanceof Error ? e.message : String(e));
      return {
        ok: false as const,
        reason: e instanceof Error ? e.message : String(e),
      };
    } finally {
      // Cleanup dos temporários (aconteça o que acontecer).
      for (const p of [videoPath, audioPath, avatarPath]) {
        if (p) await unlink(p).catch(() => {});
      }
    }
  },
});
