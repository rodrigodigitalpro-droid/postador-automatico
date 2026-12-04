// trigger/assemble-tweet-print.ts
//
// M-151 — MONTADOR do "post modo print". Pega um candidato de TEXTO do X
// ('x-text', colado pelo fundador no radar), renderiza o tweet como CARD DE
// IMAGEM (template "thread" — o mesmo visual de print dos carrosséis em fio,
// com nome/handle/avatar REAIS do autor), gera a legenda contextualizada por
// IA (estilo referência diegoalmeida.ia: fato + contexto + implicação +
// pergunta) e ENFILEIRA uma publicação de IMAGEM como 'pending' (aprovação
// humana SEMPRE; a fonte é creditada deterministicamente na legenda).
//
// SEGURANÇA EDITORIAL (inegociável, herdada do tweet-reel):
//   • a publicação entra SEMPRE como 'pending' — o operador aprova no painel;
//   • o crédito ("💬 via @autor — X" + fonte original) NUNCA vem da IA;
//   • CTA honesta (nunca DM/link na bio) — a copy passa pelo mesmo gerador
//     validado do tweet-reel (tweet-reel-copy, com denylist de CTA).
//
// FALHA GRACIOSA: qualquer passo que falhe → candidato 'failed' com motivo
// claro. A task NUNCA lança pro caller.
import { task } from "@trigger.dev/sdk";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { db } from "../src/db/client.js";
import {
  socialAccounts,
  publications,
  viralCandidates,
} from "../src/db/schema.js";
import {
  nextFreeSlot,
  startOfBrtDayUtc,
  parseDefaultPlatforms,
} from "../src/scheduling/schedule-plan.js";
import { generateImage } from "../src/media/image-generator.js";
import { uploadToR2 } from "../src/r2-client.js";
import { makeR2Key } from "../src/media/r2-keys.js";
import { formatHashtags, fallbackHashtags } from "../src/orchestration/publication-row.js";
import { composeTweetReelCaption } from "../src/media/tweet-reel-caption.js";
import { generateTweetReelCopy } from "../src/generation/tweet-reel-copy.js";
// M-201 — mesmo loader das lanes do radar; aqui alimenta o anti-fórmula.
import { loadRecentCaptionsForAccount } from "../src/intelligence/radar-autopilot.js";
// M-172b — follow-card no fim do carrossel de print (identidade DA CONTA,
// mesmo slide de conversão do carrossel gerado — M-107 #1).
import { decryptToken } from "../src/crypto/token-crypto.js";
import {
  fetchInstagramProfile,
  downloadAvatarToTemp,
} from "../src/publish/instagram-profile.js";
import { envFlag } from "../src/config/env.js";
// M-174 — janelas adaptativas por conta no slot do radar.
import { loadLearnedWindows } from "../src/scheduling/adaptive-windows.js";
import { windowsForNiche } from "../src/scheduling/optimal-time.js";
// M-179 — resolvedor do post do X (texto + fotos) extraído pra src/media pra o
// GATE DE SUPRIMENTO do slot de carrossel (radar-autopilot) reusar a MESMA
// régua anti-SSRF do CDN do X sem duplicar o parser do fxtwitter.
import { fetchXPostForPrint, TWIMG_RE } from "../src/media/x-post-print.js";
// M-179 — take (análise própria PT-BR) do carrossel de print: a Meta corta o
// alcance de repost sem transformação desde jul/2025; a opinião/contexto conta
// como conteúdo original. Helper puro + fallback determinístico.
import { resolvePrintTake } from "../src/media/tweet-print-take.js";
// Fase 15 (M-272) — semente do post do radar (a linha não é chutada).
import { radarSeedMarks } from "../src/brand/post-marks.js";
// P-0009 — a última linha da marca na conta do bloco social_selling.
import { comLinhaFinalDaMarca } from "../src/media/tweet-reel-caption.js";
import { lerSocialSelling } from "../src/engagement/social-selling-config.js";

/** Baixa uma imagem do CDN oficial do X (pbs/video.twimg.com) pro temp.
 *  Falha → undefined (o card cai no monograma / o slide é pulado — nunca
 *  trava o print). maxBytes: avatar 5MB; foto de post 10MB (M-172 — foto
 *  "orig" de notícia passa de 5MB com frequência). */
async function downloadXImageToTemp(
  url: string,
  maxBytes: number = 5 * 1024 * 1024
): Promise<string | undefined> {
  try {
    if (!TWIMG_RE.test(new URL(url).hostname)) return undefined;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { "User-Agent": "Mozilla/5.0 (PostadorAutomatico tweet-print)" },
    });
    if (!res.ok) return undefined;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes) return undefined;
    const p = join(tmpdir(), `xavatar-${randomUUID()}.img`);
    await writeFile(p, bytes);
    return p;
  } catch {
    return undefined;
  }
}

export const assembleTweetPrint = task({
  id: "assemble-tweet-print",
  maxDuration: 300,
  retry: { maxAttempts: 1 },
  run: async (payload: {
    candidateId: string;
    socialAccountId: string;
    userId: string;
    /** Ângulo opcional da legenda (o campo de frase do card do radar). */
    phrase?: string;
    /**
     * M-167 — chamada pelo AUTOPILOT (slot de imagem radar-first): 'approved'
     * SÓ quando autoPublishMode='auto' (mesma regra do tweet-reel M-119c);
     * ausente = 'pending' (paste manual do painel, comportamento intacto).
     */
    requestedStatus?: "pending" | "approved";
    /** M-167 — slot do autopilot (ISO). Ausente = nextFreeSlot (fluxo manual). */
    scheduledFor?: string;
  }) => {
    const { candidateId, socialAccountId, userId } = payload;

    const markFailed = async (reason: string) => {
      await db
        .update(viralCandidates)
        .set({ status: "failed", failReason: reason.slice(0, 300) })
        .where(
          and(
            eq(viralCandidates.id, candidateId),
            eq(viralCandidates.userId, userId)
          )
        );
    };

    const [candidate] = await db
      .select()
      .from(viralCandidates)
      .where(
        and(
          eq(viralCandidates.id, candidateId),
          eq(viralCandidates.userId, userId)
        )
      )
      .limit(1);
    if (!candidate) {
      return { ok: false as const, reason: "candidato não encontrado" };
    }
    if (candidate.sourcePlatform !== "x-text") {
      await markFailed("candidato não é post de texto do X");
      return { ok: false as const, reason: "sourcePlatform inválido" };
    }

    // Idempotência: a action do painel já fez o claim 'building'; este UPDATE
    // é no-op sobre ele (mesmo padrão do assemble-tweet-reel).
    await db
      .update(viralCandidates)
      .set({ status: "building" })
      .where(
        and(
          eq(viralCandidates.id, candidateId),
          eq(viralCandidates.userId, userId)
        )
      );

    let avatarPath: string | undefined;
    let photoPath: string | undefined;
    // M-172 — caminhos temp das fotos EXTRAS (2ª em diante) do post.
    const extraPhotoPaths: string[] = [];
    // M-172b — avatar da CONTA (follow-card), limpo no finally.
    let accountAvatarTempPath: string | undefined;
    try {
      // ── Conta-âncora (nicho + agenda + redes-padrão) ─────────────────────
      const [acc] = await db
        .select({
          nicho: socialAccounts.nicho,
          scheduleTimes: socialAccounts.scheduleTimes,
          scheduleDays: socialAccounts.scheduleDays,
          postsPerDay: socialAccounts.postsPerDay,
          defaultPlatforms: socialAccounts.defaultPlatforms,
          // M-172b — identidade da CONTA pro follow-card do carrossel.
          accessToken: socialAccounts.accessToken,
          platformAccountId: socialAccounts.platformAccountId,
          platformUsername: socialAccounts.platformUsername,
          followSlideEnabled: socialAccounts.followSlideEnabled,
          // P-0009 — a conta da marca (bloco social_selling) leva a linha final.
          socialSelling: socialAccounts.socialSelling,
        })
        .from(socialAccounts)
        .where(
          and(
            eq(socialAccounts.id, socialAccountId),
            eq(socialAccounts.userId, userId)
          )
        )
        .limit(1);
      const niche = acc?.nicho ?? "";

      // Print é IMAGEM: YouTube/TikTok são reel-only e o publish já os pula
      // por formato — os defaults da conta seguem como estão (consistente com
      // o post de imagem do autopilot).
      const targetPlatforms = parseDefaultPlatforms(acc?.defaultPlatforms ?? null);

      // ── Dados FRESCOS do post (texto completo + identidade do autor) ─────
      // Fallback: title/author do candidato (texto pode estar truncado em 500).
      const fresh = await fetchXPostForPrint(candidate.sourceUrl);
      const tweetText = (fresh?.text ?? candidate.title ?? "").trim();
      if (!tweetText || tweetText === candidate.sourceUrl) {
        await markFailed("post sem texto utilizável pro print");
        return { ok: false as const, reason: "sem texto" };
      }
      const handle =
        fresh?.authorHandle ??
        (candidate.author ? candidate.author.replace(/^@/, "") : null);
      const authorName = fresh?.authorName ?? handle ?? "Autor";
      if (fresh?.avatarUrl) {
        avatarPath = await downloadXImageToTemp(fresh.avatarUrl);
      }
      // M-158 — a 1ª FOTO do post (quando há) vai EMBUTIDA no card do print
      // (cantos arredondados — o template thread já sabe renderizar).
      if (fresh?.photoUrl) {
        photoPath = await downloadXImageToTemp(fresh.photoUrl, 10 * 1024 * 1024);
      }
      // M-172 — as fotos EXTRAS (2ª em diante) viram SLIDES próprios: o post
      // com fio de imagens sai completo (queixa do fundador: notícia com 3
      // imagens publicava só 1). Falha de download de uma foto só a pula.
      for (const url of (fresh?.photoUrls ?? []).slice(1)) {
        const p = await downloadXImageToTemp(url, 10 * 1024 * 1024);
        if (p) extraPhotoPaths.push(p);
      }

      // ── Legenda PRIMEIRO (M-154): a copy gerada também alimenta a MANCHETE
      // da imagem. Mesmo gerador validado do tweet-reel (o texto do post É a
      // notícia; o phrase é o ângulo). Falha/quota → fallback determinístico
      // exato (frase ou texto + crédito). O crédito NUNCA vem da IA. ─────────
      const phrase = (payload.phrase ?? "").trim();
      // M-201 — a lane de PRINT usa o MESMO gerador de copy do reel, então
      // precisa das mesmas legendas recentes: sem elas o `recentCaptions ?? []`
      // lá dentro zera o anti-fórmula e esta lane publicaria com a mesma
      // abertura e a mesma pergunta final para sempre. É exatamente o bug do
      // M-192 — módulo ligado, recebendo entrada vazia, verde nos testes e
      // inerte em produção. A revisão adversarial pegou; eu não.
      let recentCaptions: string[] = [];
      try {
        recentCaptions = [
          ...(await loadRecentCaptionsForAccount(socialAccountId)),
        ];
      } catch (err) {
        console.warn(
          `[assemble-tweet-print] M-201: legendas recentes indisponíveis (segue sem anti-fórmula): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      }
      const generatedCopy = await generateTweetReelCopy({
        tweetText,
        phrase: phrase || tweetText.slice(0, 200),
        author: candidate.author,
        niche,
        recentCaptions,
      });

      // M-154 — MANCHETE PT-BR no topo da imagem (feedback do fundador: o
      // print sozinho não diz o que significa). Cascata sem custo extra:
      // ângulo do humano > frase que o radar sugeriu no paste (enrich) >
      // 1ª frase da legenda gerada. Vazio → card sem manchete (nunca trava).
      const firstCaptionSentence = generatedCopy
        ? (generatedCopy.caption.split(/(?<=[.!?])\s+/)[0] ?? "").trim()
        : "";
      const headline = (
        phrase ||
        (candidate.suggestedPhrase ?? "").trim() ||
        firstCaptionSentence
      ).slice(0, 220);

      // ── Render do CARD (template "thread" em DARK — o print) ─────────────
      // 1080x1350 (retrato 4:5, o formato de feed com maior área útil). O
      // card mostra o AUTOR ORIGINAL (nome + @handle + avatar real) — é um
      // print fiel, não um repost disfarçado.
      // M-172 — com fotos extras, o post vira CARROSSEL: o card é o slide 1
      // (com paginação) e cada foto original ganha um slide photo_slide.
      const totalSlides = 1 + extraPhotoPaths.length;
      const png = await generateImage({
        text: tweetText,
        width: 1080,
        height: 1350,
        niche,
        template: "thread",
        authorName,
        instagramHandle: handle ?? undefined,
        avatarPath,
        // M-158 — foto do post embutida no card (post texto+imagem).
        photoPath,
        dark: true,
        headline: headline || undefined,
        ...(totalSlides > 1 ? { slideNumber: 1, totalSlides } : {}),
      });
      if (!png || png.length < 10_000) {
        throw new Error("render do card veio vazio/suspeito");
      }

      // M-172 — slides das fotos originais (contain em fundo Nebula, crédito
      // + paginação). Um slide que falhe no render é PULADO (o carrossel sai
      // menor, nunca trava o print); a numeração usa o total planejado.
      const extraPngs: Buffer[] = [];
      for (let i = 0; i < extraPhotoPaths.length; i++) {
        try {
          const slidePng = await generateImage({
            text: "",
            width: 1080,
            height: 1350,
            niche,
            template: "photo_slide",
            instagramHandle: handle ?? undefined,
            // W-41 — backgroundPath pronto curto-circuita a seleção interna
            // de fundo (zero cascata/cota): a foto REAL do post é o slide.
            backgroundPath: extraPhotoPaths[i],
            slideNumber: i + 2,
            totalSlides,
          });
          if (slidePng && slidePng.length > 10_000) extraPngs.push(slidePng);
          else console.warn(`[assemble-tweet-print] M-172: slide de foto ${i + 2} veio vazio — pulado`);
        } catch (err) {
          console.warn(
            `[assemble-tweet-print] M-172: render do slide de foto ${i + 2} falhou (${
              err instanceof Error ? err.message : String(err)
            }) — pulado`
          );
        }
      }

      // M-179 — SLIDE DE TAKE PRÓPRIO (análise/opinião "e daí?") ANTES do
      // follow-card. PORQUÊ (inegociável): desde jul/2025 a Meta corta o
      // alcance de conta que reposta SEM transformação — card do tweet + fotos
      // originais é, pro algoritmo, um repost. Uma análise própria em PT-BR (1-3
      // frases) transforma o repost em conteúdo ORIGINAL e destrava o alcance.
      // Só no CARROSSEL (extraPngs > 0): print de 1 imagem segue imagem única.
      // O take reusa a copy JÁ gerada (generatedCopy = análise ancorada no
      // fato) — SEM chamada de IA extra; se a copy falhou (429/slop) o FALLBACK
      // DETERMINÍSTICO é a suggestedPhrase do candidato (recontextualização PT-BR
      // do radar) OU o ângulo humano. O take NUNCA é vazio: sem take viável o
      // slide é pulado (nunca um slide em branco). Render via _dramatic_text do
      // generate_image.py (template "dramatic" na posição penúltima ts-1 =
      // slide de texto limpo com chip da conta) — SEM depender do template novo
      // "typographic" (outro agente). Best-effort: falha no render → carrossel
      // segue sem o take.
      if (extraPngs.length > 0) {
        const take = resolvePrintTake({
          generatedCaption: generatedCopy?.caption ?? null,
          suggestedPhrase: candidate.suggestedPhrase,
          phrase: phrase || null,
        });
        if (take) {
          try {
            const takePos = 1 + extraPngs.length + 1; // card + fotos + take
            // totalSlides = takePos + 1 força o roteamento posicional do
            // _dramatic_text (sn == ts-1 → slide de texto limpo); a numeração
            // real do carrossel é reescrita no INSERT (mediaUrls), então esta
            // dica posicional é só pra escolher o layout do render.
            const takePng = await generateImage({
              text: take,
              width: 1080,
              height: 1350, // ratio idêntico aos demais slides (exigência do IG)
              niche,
              template: "dramatic",
              instagramHandle: (acc?.platformUsername ?? "").replace(/^@/, "") || undefined,
              slideNumber: takePos,
              totalSlides: takePos + 1,
            });
            if (takePng && takePng.length > 10_000) {
              extraPngs.push(takePng);
            } else {
              console.warn(
                "[assemble-tweet-print] M-179: slide de take veio vazio — carrossel segue sem ele"
              );
            }
          } catch (err) {
            console.warn(
              `[assemble-tweet-print] M-179: render do slide de take falhou (carrossel segue sem ele): ${
                err instanceof Error ? err.message : String(err)
              }`
            );
          }
        } else {
          console.warn(
            "[assemble-tweet-print] M-179: sem take viável (copy e frase vazias) — carrossel segue sem o slide de análise"
          );
        }
      }

      // M-172b — FOLLOW-CARD no fim do carrossel de print ("sempre após as
      // imagens", pedido do fundador 22/07): o MESMO slide de conversão do
      // carrossel gerado (M-107 #1 — avatar real + nome + botão Seguir), com
      // a identidade DA CONTA (nunca do autor do tweet). Mesmos gates
      // (followSlideEnabled da conta + CAROUSEL_FOLLOW_SLIDE global) e
      // best-effort: falha → carrossel segue sem ele. Só no multi-imagem
      // (print de 1 imagem segue post de imagem única, sem follow).
      if (
        extraPngs.length > 0 &&
        acc?.followSlideEnabled !== false &&
        envFlag("CAROUSEL_FOLLOW_SLIDE", true)
      ) {
        try {
          let accountName: string | undefined;
          if (acc?.accessToken && acc.platformAccountId) {
            const profile = await fetchInstagramProfile(
              acc.platformAccountId,
              decryptToken(acc.accessToken)
            );
            if (profile) {
              accountName = profile.name || profile.username;
              if (profile.profilePictureUrl) {
                accountAvatarTempPath = await downloadAvatarToTemp(
                  profile.profilePictureUrl
                );
              }
            }
          }
          const accountHandle = (acc?.platformUsername ?? "").replace(/^@/, "");
          const followTotal = 1 + extraPngs.length + 1; // card + fotos + follow
          const followPng = await generateImage({
            text: "__FOLLOW__", // ignorado pelo render (flag curto-circuita)
            width: 1080,
            height: 1350, // ratio idêntico aos demais slides (exigência do IG)
            niche,
            template: "dramatic",
            followSlide: true,
            instagramHandle: accountHandle || undefined,
            authorName: accountName ?? accountHandle ?? undefined,
            avatarPath: accountAvatarTempPath,
            slideNumber: followTotal,
            totalSlides: followTotal,
          });
          if (followPng && followPng.length > 10_000) {
            extraPngs.push(followPng);
          }
        } catch (err) {
          console.warn(
            `[assemble-tweet-print] M-172b: follow-card falhou (carrossel segue sem ele): ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }

      // ── Upload R2 (card + fotos + follow) ────────────────────────────────
      const clientId = userId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const key = makeR2Key(clientId, "png");
      const mediaUrl = await uploadToR2(key, png, "image/png");
      const extraUrls: string[] = [];
      for (const buf of extraPngs) {
        extraUrls.push(
          await uploadToR2(makeR2Key(clientId, "png"), buf, "image/png")
        );
      }
      let caption = composeTweetReelCaption(generatedCopy, {
        phrase: phrase || tweetText.slice(0, 200),
        author: candidate.author,
        sourcePlatform: candidate.sourcePlatform,
        sourceUrl: candidate.sourceUrl,
      });
      // P-0009 (Playbook §5.3) — a última linha da marca, só na conta do bloco.
      if (lerSocialSelling(acc?.socialSelling)) caption = comLinhaFinalDaMarca(caption);
      // M-215 — nicho transliterado + denylist (ver assemble-tweet-reel).
      const hashtags =
        generatedCopy && generatedCopy.hashtags.length > 0
          ? formatHashtags(generatedCopy.hashtags)
          : fallbackHashtags(niche, ["ia", "tecnologia"]);

      // ── Agenda (M-138: post do radar NUNCA "agora" — próximo slot livre) ──
      // M-167 — o AUTOPILOT passa o slot dele; o cálculo abaixo é só do manual.
      const now = new Date();
      let scheduledFor: Date | null = payload.scheduledFor
        ? new Date(payload.scheduledFor)
        : null;
      if (acc && !scheduledFor) {
        try {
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
            windowsForNiche(niche)
          );
          scheduledFor = nextFreeSlot({
            niche,
            scheduleTimes: acc.scheduleTimes,
            scheduleDays: acc.scheduleDays,
            postsPerDay: acc.postsPerDay ?? 1,
            taken: takenRows
              .map((r) => r.scheduledFor)
              .filter((d): d is Date => d instanceof Date),
            now,
            windowsOverride: learnedWindows,
          });
        } catch (err) {
          console.warn(
            `[assemble-tweet-print] cálculo do slot falhou (segue sem agendamento): ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }

      // ── Publicação: 'pending' no fluxo manual (curadoria humana); o
      // AUTOPILOT (M-167) pode pedir 'approved' SÓ com a conta em modo auto
      // (mesma regra do tweet-reel M-119c — o chamador resolve via
      // radarStatusForMode; default permanece 'pending').
      // M-172 — com fotos extras o post é um CARROSSEL (contrato do
      // publication-row: carousel → mediaUrls JSON; slides = [] porque os
      // "textos de slide" não existem — a mídia já está renderizada).
      const isCarousel = extraUrls.length > 0;
      const publicationId = randomUUID();
      await db.insert(publications).values({
        id: publicationId,
        userId,
        socialAccountId,
        format: isCarousel ? "carousel" : "image",
        caption,
        hashtags,
        ...(isCarousel
          ? {
              mediaUrls: JSON.stringify([mediaUrl, ...extraUrls]),
              slides: JSON.stringify([]),
            }
          : { mediaUrl }),
        status: payload.requestedStatus ?? "pending",
        scheduledFor,
        targetPlatforms: JSON.stringify(targetPlatforms),
        // Fase 15 (M-272) — semente: o post viral de terceiro (RB03:
        // semente, nunca fonte). Linha e molde ficam vazios de propósito.
        ...radarSeedMarks(candidate.sourceUrl),
        createdAt: now,
        updatedAt: now,
      });

      await db
        .update(viralCandidates)
        .set({ status: "used", usedPublicationId: publicationId })
        .where(
          and(
            eq(viralCandidates.id, candidateId),
            eq(viralCandidates.userId, userId)
          )
        );

      console.log(
        `[assemble-tweet-print] candidato ${candidateId} → post de print ${
          isCarousel ? `CARROSSEL ${1 + extraUrls.length} slides (M-172)` : "imagem"
        } ${payload.requestedStatus ?? "pending"} ${publicationId} (${mediaUrl})`
      );
      return { ok: true as const, publicationId, mediaUrl };
    } catch (e) {
      await markFailed(e instanceof Error ? e.message : String(e));
      return {
        ok: false as const,
        reason: e instanceof Error ? e.message : String(e),
      };
    } finally {
      if (avatarPath) await unlink(avatarPath).catch(() => {});
      if (photoPath) await unlink(photoPath).catch(() => {});
      for (const p of extraPhotoPaths) await unlink(p).catch(() => {});
      if (accountAvatarTempPath) await unlink(accountAvatarTempPath).catch(() => {});
    }
  },
});
