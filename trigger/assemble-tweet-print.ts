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
import { formatHashtags } from "../src/orchestration/publication-row.js";
import { composeTweetReelCaption } from "../src/media/tweet-reel-caption.js";
import { generateTweetReelCopy } from "../src/generation/tweet-reel-copy.js";

/** Dados do post do X necessários pro PRINT (texto + identidade do autor). */
interface XPostForPrint {
  text: string;
  authorName: string | null;
  authorHandle: string | null;
  avatarUrl: string | null;
  /** M-158 — 1ª FOTO do post (post texto+imagem): embutida no card do print. */
  photoUrl: string | null;
}

/** Só CDN oficial do X (mesma régua anti-SSRF do resolvedor do painel). */
const TWIMG_RE = /(^|\.)twimg\.com$/i;

/**
 * Re-resolve o post no fxtwitter DIRETO do motor: o candidato guarda o texto
 * truncado em 500 chars e NÃO guarda nome/avatar do autor — o print precisa
 * dos três frescos. Falha → null (o caller cai no title/author do candidato).
 */
async function fetchXPostForPrint(
  sourceUrl: string
): Promise<XPostForPrint | null> {
  const m = /\/(?:[A-Za-z0-9_]{1,20}|i)\/status(?:es)?\/(\d{6,25})/.exec(
    (() => {
      try {
        return new URL(sourceUrl).pathname;
      } catch {
        return "";
      }
    })()
  );
  if (!m) return null;
  try {
    const res = await fetch(`https://api.fxtwitter.com/status/${m[1]}`, {
      signal: AbortSignal.timeout(10_000),
      headers: { "User-Agent": "PostadorAutomatico/1.0 (tweet-print)" },
    });
    if (!res.ok) return null;
    interface FxTweet {
      text?: string;
      author?: { screen_name?: string; name?: string; avatar_url?: string };
      media?: { photos?: Array<{ url?: string }> };
      quote?: FxTweet;
    }
    const json = (await res.json()) as { tweet?: FxTweet };
    const t = json.tweet;
    if (!t?.text) return null;
    let avatarUrl: string | null = null;
    if (t.author?.avatar_url) {
      try {
        if (TWIMG_RE.test(new URL(t.author.avatar_url).hostname)) {
          avatarUrl = t.author.avatar_url;
        }
      } catch {
        avatarUrl = null;
      }
    }
    // M-158 — 1ª foto do post (ou do citado), só do CDN oficial.
    let photoUrl: string | null = null;
    const rawPhoto =
      t.media?.photos?.find((p) => Boolean(p.url))?.url ??
      t.quote?.media?.photos?.find((p) => Boolean(p.url))?.url;
    if (rawPhoto) {
      try {
        if (TWIMG_RE.test(new URL(rawPhoto).hostname)) photoUrl = rawPhoto;
      } catch {
        photoUrl = null;
      }
    }
    return {
      text: t.text.trim(),
      authorName: t.author?.name ?? null,
      authorHandle: t.author?.screen_name ?? null,
      avatarUrl,
      photoUrl,
    };
  } catch {
    return null;
  }
}

/** Baixa o avatar do autor (pbs.twimg.com) pro temp. Falha → undefined
 *  (o card cai no monograma — nunca trava o print). */
async function downloadXAvatarToTemp(url: string): Promise<string | undefined> {
  try {
    if (!TWIMG_RE.test(new URL(url).hostname)) return undefined;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { "User-Agent": "Mozilla/5.0 (PostadorAutomatico tweet-print)" },
    });
    if (!res.ok) return undefined;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) return undefined;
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
    try {
      // ── Conta-âncora (nicho + agenda + redes-padrão) ─────────────────────
      const [acc] = await db
        .select({
          nicho: socialAccounts.nicho,
          scheduleTimes: socialAccounts.scheduleTimes,
          scheduleDays: socialAccounts.scheduleDays,
          postsPerDay: socialAccounts.postsPerDay,
          defaultPlatforms: socialAccounts.defaultPlatforms,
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
        avatarPath = await downloadXAvatarToTemp(fresh.avatarUrl);
      }
      // M-158 — a FOTO do post (quando há) vai EMBUTIDA no card do print
      // (cantos arredondados — o template thread já sabe renderizar). O
      // downloader de avatar serve (mesmo CDN twimg, mesmo teto).
      if (fresh?.photoUrl) {
        photoPath = await downloadXAvatarToTemp(fresh.photoUrl);
      }

      // ── Legenda PRIMEIRO (M-154): a copy gerada também alimenta a MANCHETE
      // da imagem. Mesmo gerador validado do tweet-reel (o texto do post É a
      // notícia; o phrase é o ângulo). Falha/quota → fallback determinístico
      // exato (frase ou texto + crédito). O crédito NUNCA vem da IA. ─────────
      const phrase = (payload.phrase ?? "").trim();
      const generatedCopy = await generateTweetReelCopy({
        tweetText,
        phrase: phrase || tweetText.slice(0, 200),
        author: candidate.author,
        niche,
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
      });
      if (!png || png.length < 10_000) {
        throw new Error("render do card veio vazio/suspeito");
      }

      // ── Upload R2 ────────────────────────────────────────────────────────
      const clientId = userId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const key = makeR2Key(clientId, "png");
      const mediaUrl = await uploadToR2(key, png, "image/png");
      const caption = composeTweetReelCaption(generatedCopy, {
        phrase: phrase || tweetText.slice(0, 200),
        author: candidate.author,
        sourcePlatform: candidate.sourcePlatform,
        sourceUrl: candidate.sourceUrl,
      });
      const nicheTag = (niche || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");
      const hashtags =
        generatedCopy && generatedCopy.hashtags.length > 0
          ? formatHashtags(generatedCopy.hashtags)
          : formatHashtags([nicheTag, "ia", "tecnologia"].filter(Boolean));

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
          scheduledFor = nextFreeSlot({
            niche,
            scheduleTimes: acc.scheduleTimes,
            scheduleDays: acc.scheduleDays,
            postsPerDay: acc.postsPerDay ?? 1,
            taken: takenRows
              .map((r) => r.scheduledFor)
              .filter((d): d is Date => d instanceof Date),
            now,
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
      const publicationId = randomUUID();
      await db.insert(publications).values({
        id: publicationId,
        userId,
        socialAccountId,
        format: "image",
        caption,
        hashtags,
        mediaUrl,
        status: payload.requestedStatus ?? "pending",
        scheduledFor,
        targetPlatforms: JSON.stringify(targetPlatforms),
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
        `[assemble-tweet-print] candidato ${candidateId} → post de print pending ${publicationId} (${mediaUrl})`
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
    }
  },
});
