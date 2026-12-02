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
// M-235 — legenda PT-BR queimada da fala do clipe (flag TWEET_REEL_SUBTITLES).
import {
  prepareTweetReelSubtitles,
  deveSegurarSemLegenda,
  tweetReelSubtitlesEnabled,
} from "../src/media/tweet-reel-subtitles.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { extractCoverFromVideo } from "../src/media/video-cover.js";
import {
  countHookWords,
  tweetReelHookMaxWords,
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
// Fase 14 (1g) — conferência na montagem (conta do dono no regime
// X_TRENDS_ONLY, flag RADAR_PRECHECK): a releitura do post por id (pela
// ponte), a régua de idade da fila do dono (item 1e), os números novos nos
// sinais do radar e a janela conferida na hora do INSERT. Cada uso fica DENTRO
// do `if` da guarda do dono (contratos de escopo em
// src/intelligence/__tests__/radar-signals.test.ts e x-watchlist.test.ts).
import {
  destinoDaConferencia,
  radarPrecheckEnabled,
  relerPostDoX,
} from "../src/intelligence/external-candidates.js";
import {
  idadeNaFilaH,
  referenciaDeIdade,
  regrasDaFilaDoDono,
} from "../src/intelligence/radar-autopilot.js";
import { saveSignals } from "../src/intelligence/radar-signals.js";
import { xTrendsOnlyFor } from "../src/orchestration/x-trends-only.js";
import { slotOcupado } from "../src/scheduling/schedule-plan.js";
import { parseDefaultPlatforms } from "../src/scheduling/schedule-plan.js";
// M-174 — janelas adaptativas por conta no slot do radar.
import { loadLearnedWindows } from "../src/scheduling/adaptive-windows.js";
import { windowsForNiche } from "../src/scheduling/optimal-time.js";
// Fase 14 (revisão do 1f) — a falha de legenda do candidato do DONO é contada
// nos sinais do radar (só dentro da guarda do dono: contrato de escopo em
// src/intelligence/__tests__/radar-signals.test.ts).
import { bumpLegendFailure } from "../src/intelligence/radar-signals.js";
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
 */
async function renderTweetOverlay(input: {
  authorName?: string;
  instagramHandle?: string;
  avatarPath?: string;
  phrase: string;
  niche?: string;
  showReadCaption: boolean;
}): Promise<Buffer> {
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
  };
  const result = await python.runScript("./src/python/generate_image.py", [
    JSON.stringify(args),
  ]);
  const base64Data = result.stdout.trim();
  if (!base64Data) {
    throw new Error(
      `overlay do tweet retornou stdout vazio. stderr: ${result.stderr}`
    );
  }
  return Buffer.from(base64Data, "base64");
}

/**
 * M-240 — a fala do clipe não pôde ser legendada (transcrição falhou 2×).
 * Não é defeito do candidato: ele volta à fila em vez de virar 'failed'.
 */
class LegendaIndisponivelError extends Error {}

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

      // ── Fase 14 (1g) — conferência do post antes do download (só dono) ────
      // Entre a descoberta e a montagem passam horas, às vezes dias: o vídeo
      // do X pode ter ficado velho na fila ou saído do ar. Antes de pagar o
      // download e o resto da montagem, a conta do dono no regime
      // X_TRENDS_ONLY confere a idade REAL do post (data do id do link) contra
      // o teto da fila automática — a régua do picker, item 1e — e relê o post
      // por id (até ~10 s). Fora do ar só conta com o "não existe"/"privado"
      // explícito nas duas rotas do fxtwitter (/status e /2/status) CONFIRMADO
      // pelo syndication do X — as duas rotas falham juntas, com o mesmo 404,
      // quando o fxtwitter não consegue ler o X (revisão do 1g): falha de
      // leitura nunca dispensa. Velho demais ou fora do ar: o
      // candidato vira 'dismissed' com o motivo e a montagem para aqui. O
      // clique em /radar (payload sem requestedStatus) nunca é dispensado: só
      // registra no log. Os números da releitura vão para os sinais do radar.
      // RADAR_PRECHECK=off: nada disto roda. Cliente: nada muda.
      if (xTrendsOnlyFor(userId) && candidate.sourcePlatform === "x") {
        if (radarPrecheckEnabled()) {
          const regrasDaIdade = regrasDaFilaDoDono();
          const conferenciaDaIdade = {
            manual: payload.requestedStatus === undefined,
            idadeH: idadeNaFilaH(
              referenciaDeIdade(candidate, undefined, regrasDaIdade.idadeReal),
              new Date()
            ),
            // RADAR_REAL_AGE=off: idade pela descoberta e sem teto (item 1e).
            idadeMaximaH: regrasDaIdade.idadeReal ? regrasDaIdade.idadeMaximaH : 0,
          };
          // Velho demais na fila automática: dispensa sem gastar a releitura.
          let destinoDoPost = destinoDaConferencia({ ...conferenciaDaIdade, releitura: null });
          if (destinoDoPost.acao === "seguir") {
            const releitura = await relerPostDoX(candidate.sourceUrl);
            if (
              releitura.estado === "no-ar" &&
              (releitura.views !== null || releitura.likes !== null)
            ) {
              // views_last / likes_last (a 1ª leitura, da descoberta, fica).
              await saveSignals(candidateId, {
                sample: { views: releitura.views, likes: releitura.likes, at: new Date() },
              });
            }
            destinoDoPost = destinoDaConferencia({ ...conferenciaDaIdade, releitura });
          }
          console.log(`[assemble-tweet-reel] ${destinoDoPost.linha} (candidato ${candidateId})`);
          if (destinoDoPost.acao === "dispensar") {
            await db
              .update(viralCandidates)
              .set({ status: "dismissed", failReason: destinoDoPost.motivo.slice(0, 500) })
              .where(and(eq(viralCandidates.id, candidateId), eq(viralCandidates.userId, userId)))
              .catch((e) =>
                console.error(
                  `[assemble-tweet-reel] Fase 14 (1g): não consegui marcar 'dismissed': ${
                    e instanceof Error ? e.message : String(e)
                  }`
                )
              );
            return { ok: false as const, reason: destinoDoPost.motivo };
          }
        }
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

      // ── Overlay do tweet (card + frase) ───────────────────────────────────
      // M-236 — a frase é o gancho do frame 1; frase editada à mão no painel
      // pode passar do teto. Só AVISA (nunca corta a frase do humano).
      const hookMax = tweetReelHookMaxWords();
      const hookWords = countHookWords(phrase);
      if (hookMax > 0 && hookWords > hookMax) {
        console.warn(
          `[assemble-tweet-reel] M-236: frase do overlay com ${hookWords} palavras (teto ${hookMax}) — gancho menos legível no 1º segundo`
        );
      }
      const overlayPng = await renderTweetOverlay({
        authorName,
        instagramHandle,
        avatarPath,
        phrase,
        niche,
        showReadCaption: true, // a legenda sempre traz crédito/contexto extra
      });

      // ── M-235 — legenda PT-BR do que é FALADO no clipe (sem narração) ─────
      // Flag TWEET_REEL_SUBTITLES (default on). 1 chamada Gemini por reel
      // (log `gemini-quota`), 2 se a 1ª falhar.
      // M-240 — "sem fala" segue sem legenda; "falhou" NÃO publica: o reel
      // da OpenAI de 24/11 (2min46s de entrevistas em inglês) foi ao ar sem
      // legenda porque a falha virava null. O candidato volta à fila e a
      // guarda diária (M-213) repõe o slot. TWEET_REEL_SUBTITLES_REQUIRED=off
      // volta ao comportamento antigo.
      const legenda = tweetReelSubtitlesEnabled()
        ? await prepareTweetReelSubtitles({
            videoPath,
            audioPath: audioPath ?? null,
            maxSeconds: tweetReelMaxSeconds(),
            jobId: candidateId,
          })
        : null;
      if (legenda && deveSegurarSemLegenda(legenda)) {
        throw new LegendaIndisponivelError(
          legenda.kind === "falhou" ? legenda.motivo : "legenda indisponível"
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

      // ── Monta o reel letterboxed ──────────────────────────────────────────
      const reelResult = await buildTweetReel({
        videoPath,
        audioPath: audioPath ?? null,
        overlayPng,
        jobId: candidateId,
        subtitles,
        endCardQuestion,
      });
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
      const shortNote = reelResult.short
        ? `[Editor de montagem] O reel tem ~${Math.round(
            reelResult.sourceSeconds ?? 0
          )}s — abaixo da faixa de 35-55s que a pesquisa de outliers mostrou performar. Publique só se o clipe se sustentar sozinho.`
        : null;
      const qualityNote = [trimNote, shortNote].filter(Boolean).join("\n\n") || null;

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
      const reelSeconds = reelResult.trimmed
        ? reelResult.maxSeconds
        : reelResult.sourceSeconds;
      let coverUrl: string | null = null;
      try {
        const coverPng = await extractCoverFromVideo(mp4, reelSeconds);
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
        const storyMp4 = await buildStoryVariant(mp4, assinatura, reelSeconds);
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

      // ── Fase 14 (1g) — a janela conferida na hora do INSERT (só dono) ─────
      // O M-138 não enxerga montagem em andamento ('building' ainda não tem
      // publication), e a reposição do dono (item 1f) pode contar como
      // reservada a janela de uma montagem que já falhou: o card montado no
      // /radar e o post reposto podiam cair na MESMA janela. Quem chega por
      // último ao INSERT confere: horário a menos de 30 min de outro post
      // pending/approved da conta vai para a próxima janela livre da agenda
      // (nextFreeSlot, a régua do M-138, com o postsPerDay). Sem janela livre
      // em 7 dias, ou com o banco de dados fora, fica o horário que veio.
      if (scheduledFor && acc && xTrendsOnlyFor(userId)) {
        if (radarPrecheckEnabled()) {
          const horarioPedido = scheduledFor;
          try {
            const postsDaAgenda = await db
              .select({ scheduledFor: publications.scheduledFor, status: publications.status })
              .from(publications)
              .where(
                and(
                  eq(publications.socialAccountId, socialAccountId),
                  inArray(publications.status, ["pending", "approved", "publishing", "published"]),
                  isNotNull(publications.scheduledFor),
                  gte(publications.scheduledFor, startOfBrtDayUtc(now, 0))
                )
              );
            const horariosCom = (status: readonly string[]) =>
              postsDaAgenda
                .filter((p) => status.includes(p.status))
                .map((p) => p.scheduledFor)
                .filter((d): d is Date => d instanceof Date);
            if (slotOcupado(horarioPedido, horariosCom(["pending", "approved"]))) {
              const outraJanela = nextFreeSlot({
                niche: acc.nicho ?? "",
                scheduleTimes: acc.scheduleTimes,
                scheduleDays: acc.scheduleDays,
                postsPerDay: acc.postsPerDay ?? 1,
                taken: horariosCom(["pending", "approved", "publishing", "published"]),
                now,
                windowsOverride: await loadLearnedWindows(
                  socialAccountId,
                  windowsForNiche(acc.nicho ?? "")
                ),
              });
              if (outraJanela) scheduledFor = outraJanela;
              console.warn(
                `[assemble-tweet-reel] Fase 14 (1g): ${horarioPedido.toISOString()} já tem post da conta a menos de 30 min — ${
                  outraJanela
                    ? `reagendado para ${outraJanela.toISOString()}`
                    : "sem outra janela livre em 7 dias, fica o horário que veio"
                }`
              );
            }
          } catch (err) {
            console.warn(
              `[assemble-tweet-reel] Fase 14 (1g): conferência da janela falhou (fica o horário que veio): ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          }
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
      // M-240 — legenda indisponível NÃO queima o candidato (o vídeo pode ser
      // bom; a falha foi do Gemini): volta a 'new' para outra tentativa.
      if (e instanceof LegendaIndisponivelError) {
        // Fase 14 (revisão do 1f) — A FALHA É CONTADA, só na conta do dono.
        // Com as reposições do mesmo dia (1f), o candidato devolvido voltava
        // à montagem em toda rodada — segue o 1º da fila — e, com uma vaga
        // só, tomava a janela de quem tem legenda (cada tentativa paga
        // download, overlay, duas chamadas ao Gemini e a espera de 20 s). A
        // regra é do picker (1e): 2 falhas = metade da prioridade; 3 = fora
        // da fila automática (o clique no /radar continua podendo). Contada
        // ANTES da volta a 'new': a reposição seguinte nunca o vê de volta
        // sem a falha somada. Sem a tabela de apoio (migration 0024) ou com
        // a flag dos sinais desligada nada é contado e a devolução é a de
        // antes. Cliente: nada muda.
        if (isOwnerAccount(userId)) {
          const falhas = await bumpLegendFailure(candidateId);
          if (falhas !== null) {
            console.warn(
              `[assemble-tweet-reel] Fase 14: candidato ${candidateId} com ${falhas} falha(s) de legenda (com 3 ou mais sai da fila automática)`
            );
          }
        }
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
