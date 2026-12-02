// trigger/mount-comment-agenda.ts
//
// M-182 — TAREFA DIÁRIA: MONTAGEM DA PAUTA DE COMENTÁRIOS.
// M-183 — UPGRADE: 3 FONTES, ZERO CURADORIA MANUAL.
// M-184 — CORREÇÃO DE DESIGN: X desligado por default + checagem de conta ativa por fonte.
//
// DOUTRINA (mandato do fundador): o motor sugere, o humano comenta — automação
// de comentário em post de terceiro É PROIBIDA pela Meta e é gatilho de
// shadowban. Esta task existe para dar a alavanca SEM o risco: busca posts em
// alta do nicho em 3 fontes (IG hashtag discovery + IG perfis descobertos +
// X via fxtwitter), gera rascunhos com a voz da marca, e entrega a lista ao
// fundador comentar MANUALMENTE. Nada publica sozinho, nunca.
//
// M-184 — PRINCÍPIO DE DESIGN (mandato do fundador, verbatim):
//   "Por que tá buscando no X se as contas que a gente tem no postador são
//    Instagram, TikTok e página do Facebook? Qual o sentido disso?"
//   → A pauta só deve trazer post de rede onde o fundador TEM CONTA ATIVA pra
//     comentar. O X era reusado por conveniência técnica do radar (M-168), onde
//     serve como FONTE de conteúdo viral pra transformar em post DELE. Na pauta
//     ele é DESTINO de comentário — e o fundador não tem conta lá.
//   → REGRA: antes de rodar cada fonte, verificar que existe conta ATIVA daquela
//     plataforma para o usuário (tabela social_accounts). Fonte sem conta ativa
//     é pulada com log claro. Evita que o erro se repita ao adicionar nova fonte.
//
// FONTES (ordem de prioridade):
//   (a) Hashtag discovery (M-183): busca top_media de hashtags fixas do nicho
//       — não depende de nenhum perfil-alvo; é a ESPINHA DORSAL.
//   (b) business_discovery de perfis da tabela comment_targets (M-183): perfis
//       descobertos e validados semanalmente pelo motor (sem curadoria manual).
//   (c) business_discovery de perfis da env COMMENT_AGENDA_IG_PROFILES (M-182):
//       watchlist manual opcional — continua funcionando como ADIÇÃO, mas nunca
//       mais é OBRIGATÓRIA. Sistema roda 100% sem ela.
//   (d) Watchlist do X (M-182): DESLIGADA POR DEFAULT (M-184). Liga via
//       COMMENT_AGENDA_X=on SOMENTE se o fundador tiver conta ativa no X.
//       Veja comentário detalhado antes da FONTE (d) abaixo.
//
// DESCOBERTA SEMANAL DE PERFIS: antes de montar a pauta, se a última descoberta
// de perfis (comment_targets.last_checked_at) for > 7 dias, dispara-a. Isso é
// uma operação CARA (Gemini + N chamadas IG), portanto só 1×/semana.
//
// MOLDE: segue discover-viral-clips.ts — mesma estrutura de:
//   1. kill-switch de env
//   2. fetch multi-fonte com falha isolada por item
//   3. dedup por sourceUrl contra o que já existe no banco
//   4. geração de rascunho por item (skip → não insere)
//   5. INSERT em lote com onConflictDoNothing
//   6. expiração de itens 'new' com mais de 3 dias
//
// AGENDAMENTO: sem cron próprio (M-182b) — disparada no fim do
// discover-viral-clips. Desde a Fase 14 (1d) a varredura roda várias vezes por
// dia e a pauta sai SÓ da varredura completa do dia (08:30 UTC / 05:30 BRT) e
// do "Vasculhar agora" do painel: segue diária, como era às 07:00 UTC.
//
// KILL-SWITCH: env COMMENT_AGENDA=0 desliga a task completamente (default on).
//
// ENVS:
//   COMMENT_AGENDA              — on/off/1/0/true/false (default on)
//   COMMENT_AGENDA_MAX          — máx. itens na pauta por run (default 10)
//   COMMENT_AGENDA_IG_PROFILES  — CSV de @handles IG adicionais (opcional, M-182 legacy)
//   COMMENT_AGENDA_IG_HASHTAGS  — CSV de hashtags que sobrepõe o default (opcional)
//   COMMENT_AGENDA_X            — liga a fonte X (default OFF — M-184; só ligar se tiver conta no X)
//   COMMENT_AGENDA_X_PROFILES   — CSV de @handles X (padrão: DEFAULT_X_WATCHLIST)
//   COMMENT_AGENDA_X_MIN_VIEWS  — piso de views X (default 15000)
//   COMMENT_AGENDA_X_MIN_LIKES  — piso de likes X (default 300)
//   COMMENT_AGENDA_IG_MIN_LIKES — piso de curtidas IG (default 50 para hashtag, 200 para biz — M-184)
//   COMMENT_AGENDA_IG_WINDOW_HOURS — janela IG em horas (default 72 — M-184, era 48)
//   COMMENT_AGENDA_IG_MAX_PER_PROFILE — máx. posts IG por perfil biz (default 6)
//   COMMENT_AGENDA_IG_MAX_PER_HASHTAG — máx. posts por hashtag (default 15 — M-184, era 10)

import { task, logger } from "@trigger.dev/sdk";
import { and, eq, lt, desc, max } from "drizzle-orm";
import { db } from "../src/db/client.js";
import { socialAccounts, commentDrafts, commentTargets } from "../src/db/schema.js";
import { decryptToken } from "../src/crypto/token-crypto.js";
import { envFlag, envInt } from "../src/config/env.js";
import { fetchIgCommentTargets } from "../src/intelligence/ig-comment-targets.js";
import {
  fetchXAgendaCandidates,
  DEFAULT_X_WATCHLIST,
} from "../src/intelligence/x-watchlist.js";
import {
  generateCommentDraft,
  type CommentDraftInput,
} from "../src/engagement/comment-draft-writer.js";
import { loadActiveStrategy } from "../src/orchestration/strategy-loader.js";
import { parseCsvEnv } from "../src/intelligence/viral-radar.js";
import {
  deriveNicheHashtags,
  fetchIgHashtagPosts,
} from "../src/intelligence/ig-hashtag-discovery.js";
import {
  discoverNicheProfiles,
  validateProfiles,
  deriveFollowerRange,
  isDiscoveryStale,
} from "../src/intelligence/ig-profile-discovery.js";

/** Janela de expiração: itens 'new' com mais de N dias viram 'expired'. */
const EXPIRY_DAYS = 3;

/** Janela de descoberta semanal de perfis. */
const PROFILE_DISCOVERY_WINDOW_DAYS = 7;

/**
 * mount-comment-agenda — M-182/M-183: pauta diária de comentários.
 *
 * Fluxo:
 *   0. Se descoberta semanal de perfis vencida (>7 dias), dispara-a.
 *   1. Busca 3 fontes IG (hashtags + perfis descobertos + perfis manuais) + X.
 *   2. Dedup por sourceUrl contra comment_drafts existentes.
 *   3. Ordena por engajamento, corta no teto COMMENT_AGENDA_MAX.
 *   4. Gera rascunho pra cada item (skip ou unavailable → não insere).
 *   5. INSERT em comment_drafts status 'new' (onConflictDoNothing).
 *   6. Expira itens 'new' com mais de 3 dias.
 *
 * Returns: { enabled, hashtagFound, profilesFound, xFound, drafted, skipped, expired }
 */
// M-182b — SEM CRON PRÓPRIO, DE PROPÓSITO: o plano do Trigger tem teto de 10
// schedules e ele já estava cheio. Disparada no fim do discover-viral-clips.
export const mountCommentAgendaTask = task({
  id: "mount-comment-agenda",
  // M-242 — a leitura do X ficou compassada (2,5 s entre contas + retentativa):
  // ~+75 s por run. Sem teto próprio a task herdava 300 s e já rodava com
  // mediana de 163 s (auditoria de 14/09) — estouraria.
  // Fase 14 (1b, revisão) — com a fonte X ligada (COMMENT_AGENDA_X=on), a
  // leitura do X da pauta tem orçamento PRÓPRIO de 120 s e modo fixo
  // (X_AGENDA_BUDGET_MS / X_AGENDA_READ_MODE em x-watchlist.ts): as flags do
  // radar (VIRAL_X_SWEEP_BUDGET_MS de 300 s, VIRAL_X_READ_MODE) não mexem aqui.
  maxDuration: 600,
  run: async () => {
    // ── Kill-switch (COMMENT_AGENDA=0 desliga completamente) ──
    if (!envFlag("COMMENT_AGENDA", true)) {
      logger.info(
        "[comment-agenda] M-183: COMMENT_AGENDA=0 — pauta desligada (no-op)"
      );
      return { enabled: false, hashtagFound: 0, profilesFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    const userId = process.env.VIRAL_RADAR_USER_ID?.trim();
    if (!userId) {
      logger.info(
        "[comment-agenda] M-183: VIRAL_RADAR_USER_ID ausente — pauta desligada (no-op)"
      );
      return { enabled: false, hashtagFound: 0, profilesFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    // ── Resolve a conta IG ativa do usuário ──
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.userId, userId),
          eq(socialAccounts.platform, "instagram"),
          eq(socialAccounts.isActive, true)
        )
      )
      .limit(1);

    if (!account) {
      logger.info(
        "[comment-agenda] M-183: sem conta Instagram ativa — pauta desligada (no-op)"
      );
      return { enabled: false, hashtagFound: 0, profilesFound: 0, xFound: 0, drafted: 0, skipped: 0, expired: 0 };
    }

    const accessToken = decryptToken(account.accessToken);
    const igUserId = account.platformAccountId;
    const niche = account.nicho ?? "inteligência artificial";

    // ── Carrega estratégia de marca ──
    const strategy = await loadActiveStrategy(userId);

    // ── 0. DESCOBERTA SEMANAL DE PERFIS (se vencida) ─────────────────────
    // Verifica o last_checked_at mais antigo dos perfis ativos do usuário.
    // Se vencer (>7 dias) ou nunca ter rodado, dispara a descoberta.
    let profileDiscoveryRan = false;
    try {
      const [maxCheckRow] = await db
        .select({ lastChecked: max(commentTargets.lastCheckedAt) })
        .from(commentTargets)
        .where(
          and(
            eq(commentTargets.userId, userId),
            eq(commentTargets.platform, "instagram")
          )
        );

      const lastChecked = maxCheckRow?.lastChecked ?? null;
      const stale = isDiscoveryStale(lastChecked, Date.now(), PROFILE_DISCOVERY_WINDOW_DAYS);

      if (stale) {
        logger.info(
          "[comment-agenda] M-183: descoberta semanal de perfis vencida — iniciando",
          { lastChecked: lastChecked?.toISOString() ?? "nunca" }
        );

        // Lê o tamanho da própria conta para derivar a faixa de porte.
        // Usamos followers_count da própria conta via API (não temos em banco).
        let foundersFollowers = 0;
        try {
          const selfUrl =
            `${(await import("../src/publish/meta-api-version.js")).META_GRAPH_BASE}/${igUserId}` +
            `?fields=followers_count` +
            `&access_token=${encodeURIComponent(accessToken)}`;
          const selfRes = await fetch(selfUrl, { signal: AbortSignal.timeout(10_000) });
          const selfData = (await selfRes.json()) as { followers_count?: number };
          foundersFollowers = selfData.followers_count ?? 0;
        } catch (err) {
          logger.warn("[comment-agenda] M-183: não foi possível ler followers_count da conta — usando faixa absoluta", {
            error: err instanceof Error ? err.message : String(err),
          });
        }

        // Descobre candidatos via Gemini.
        const candidates = await discoverNicheProfiles({
          nicho: niche,
          idioma: account.idioma ?? "pt-BR",
          alvoSeguidores: foundersFollowers,
        });

        if (candidates.length > 0) {
          const { min, max: maxF } = deriveFollowerRange(foundersFollowers);

          // Valida os candidatos via business_discovery.
          const validated = await validateProfiles({
            igUserId,
            accessToken,
            handles: candidates,
            minFollowers: min,
            maxFollowers: maxF,
          });

          logger.info("[comment-agenda] M-183: validação de perfis concluída", {
            candidates: candidates.length,
            approved: validated.length,
          });

          // Upsert: aprovados ficam 'active', não duplica.
          const now = new Date();
          for (const profile of validated) {
            await db
              .insert(commentTargets)
              .values({
                userId,
                platform: "instagram",
                username: profile.username,
                followers: profile.followersCount,
                status: "active",
                discoveredAt: now,
                lastCheckedAt: now,
              })
              .onConflictDoUpdate({
                target: [
                  commentTargets.userId,
                  commentTargets.platform,
                  commentTargets.username,
                ],
                set: {
                  followers: profile.followersCount,
                  status: "active",
                  reason: null as unknown as string,
                  lastCheckedAt: now,
                },
              });
          }

          profileDiscoveryRan = true;
          logger.info("[comment-agenda] M-183: perfis descobertos e persistidos", {
            count: validated.length,
          });
        } else {
          logger.info(
            "[comment-agenda] M-183: Gemini não retornou candidatos — perfis da semana anterior mantidos"
          );
        }
      } else {
        logger.info("[comment-agenda] M-183: descoberta semanal ainda válida — pulando", {
          lastChecked: lastChecked?.toISOString(),
        });
      }
    } catch (err) {
      // Falha na descoberta semanal não derruba a pauta diária.
      logger.warn("[comment-agenda] M-183: descoberta semanal de perfis falhou — seguindo sem ela", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // ── 1. FETCH das fontes ───────────────────────────────────────────────

    // FONTE (a): Hashtag discovery — espinha dorsal, sem dependência de perfil.
    // M-191: log do tamanho da lista de hashtags antes da chamada para confirmar
    // que deriveNicheHashtags está retornando corretamente (causa candidata #1
    // do zero absoluto: lista vazia faz fetchIgHashtagPosts retornar [] silencioso).
    const hashtags = deriveNicheHashtags(niche);
    logger.info("[comment-agenda] M-191: fonte hashtag — iniciando", {
      hashtagCount: hashtags.length,
      hashtags: hashtags.slice(0, 5).join(", ") + (hashtags.length > 5 ? "…" : ""),
      igUserId,
    });
    let hashtagTargets: Awaited<ReturnType<typeof fetchIgHashtagPosts>> = [];
    let hashtagError: string | null = null;
    try {
      hashtagTargets = await fetchIgHashtagPosts({
        igUserId,
        accessToken,
        hashtags,
      });
    } catch (err) {
      hashtagError = err instanceof Error ? err.message : String(err);
      logger.warn("[comment-agenda] M-183: fonte hashtag falhou — seguindo sem ela", {
        error: hashtagError,
      });
    }
    // M-191: se a espinha dorsal retornou vazio, loga contexto suficiente para
    // diagnosticar em produção sem novo deploy (hipóteses: cota esgotada, token
    // sem permissão instagram_manage_insights, ou ig_hashtag_search fora do plano).
    if (hashtagTargets.length === 0 && !hashtagError) {
      logger.warn(
        "[comment-agenda] M-191: ATENÇÃO — fonte hashtag retornou 0 posts SEM erro de catch. " +
        "Hipóteses por ordem de probabilidade: " +
        "(1) todos os posts das 12 hashtags foram filtrados pela janela/piso (windowHours=72h, minLikes=50); " +
        "(2) ig_hashtag_search retornou erro que foi engolido internamente (verifique stdout); " +
        "(3) token sem permissão business_basic/instagram_manage_insights para hashtag API.",
        { hashtagCount: hashtags.length, igUserId }
      );
    } else if (hashtagTargets.length > 0) {
      logger.info("[comment-agenda] M-191: fonte hashtag OK", { posts: hashtagTargets.length });
    }

    // FONTE (b): Perfis descobertos na tabela comment_targets (status 'active').
    let profileTargets: Awaited<ReturnType<typeof fetchIgCommentTargets>> = [];
    try {
      const activeProfiles = await db
        .select({ username: commentTargets.username })
        .from(commentTargets)
        .where(
          and(
            eq(commentTargets.userId, userId),
            eq(commentTargets.platform, "instagram"),
            eq(commentTargets.status, "active")
          )
        );

      const profileHandles = activeProfiles.map((r) => r.username);
      if (profileHandles.length > 0) {
        profileTargets = await fetchIgCommentTargets({
          igUserId,
          accessToken,
          usernames: profileHandles,
        });
        logger.info("[comment-agenda] M-183: fonte perfis descobertos", {
          handles: profileHandles.length,
          posts: profileTargets.length,
        });
      } else {
        logger.info("[comment-agenda] M-183: sem perfis descobertos na tabela — fonte (b) não roda");
      }
    } catch (err) {
      logger.warn("[comment-agenda] M-183: fonte perfis descobertos falhou — seguindo sem ela", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // FONTE (c): Perfis manuais via env COMMENT_AGENDA_IG_PROFILES (opcional, legacy M-182).
    const igProfilesEnv = (process.env.COMMENT_AGENDA_IG_PROFILES ?? "").trim();
    let manualProfileTargets: Awaited<ReturnType<typeof fetchIgCommentTargets>> = [];
    if (igProfilesEnv) {
      const igHandles = parseCsvEnv(igProfilesEnv, []);
      if (igHandles.length > 0) {
        try {
          manualProfileTargets = await fetchIgCommentTargets({
            igUserId,
            accessToken,
            usernames: igHandles,
          });
          logger.info("[comment-agenda] M-183: fonte perfis manuais (legacy)", {
            handles: igHandles.length,
            posts: manualProfileTargets.length,
          });
        } catch (err) {
          logger.warn("[comment-agenda] M-183: fonte perfis manuais falhou — seguindo sem ela", {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    // FONTE (d): Watchlist do X — DESLIGADA POR DEFAULT (M-184).
    //
    // POR QUÊ DESLIGADA: a pauta serve pra o fundador COMENTAR posts de terceiros.
    // Ele só pode comentar onde TEM CONTA ATIVA. As contas conectadas ao Postador
    // são Instagram, TikTok e página do Facebook — não X. Com a fonte X ligada, os
    // 28 posts do X dominaram as 10 vagas da pauta (engajamento muito maior), que
    // saiu 100% em inglês num lugar onde ele não pode comentar de jeito nenhum.
    //
    // O X CONTINUA EXISTINDO como fonte de CONTEÚDO no radar (M-168), onde faz
    // sentido: pega post viral e transforma em conteúdo DELE. Na pauta é destino
    // de COMENTÁRIO — papel diferente, conta diferente.
    //
    // COMO RELIGAR: se um dia o fundador abrir conta no X e conectar ao Postador,
    // setar COMMENT_AGENDA_X=on na env do Trigger. O código aqui não muda.
    //
    // PRINCÍPIO GERAL (M-184): cada fonte deve checar se existe conta ATIVA da
    // plataforma antes de rodar. Isso evita que o erro se repita ao adicionar
    // uma fonte nova no futuro.
    const xEnabled = envFlag("COMMENT_AGENDA_X", false); // M-184: default OFF
    let xCandidates: Awaited<ReturnType<typeof fetchXAgendaCandidates>> = [];
    if (!xEnabled) {
      logger.info(
        "[comment-agenda] M-184: fonte X desligada por default — fundador não tem conta no X para comentar. " +
        "Setar COMMENT_AGENDA_X=on para religar (apenas quando houver conta ativa no X)."
      );
    } else {
      // Mesmo com X ligado via env, aplicamos o princípio geral M-184:
      // a pauta só traz rede onde existe conta ATIVA do usuário.
      // O X não está na tabela social_accounts (plataforma não suportada para
      // publicação), então não há como verificar via banco. A env COMMENT_AGENDA_X=on
      // serve como afirmação explícita do operador de que a conta existe.
      logger.info(
        "[comment-agenda] M-184: fonte X ligada via COMMENT_AGENDA_X=on — assumindo conta X ativa (operador confirma)"
      );
      const xHandles = parseCsvEnv(
        process.env.COMMENT_AGENDA_X_PROFILES,
        DEFAULT_X_WATCHLIST
      );
      try {
        xCandidates = await fetchXAgendaCandidates({ handles: xHandles });
      } catch (err) {
        logger.warn("[comment-agenda] M-183: fonte X falhou — seguindo sem ela", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const hashtagFound = hashtagTargets.length;
    const profilesFound = profileTargets.length + manualProfileTargets.length;
    const xFound = xCandidates.length;
    logger.info("[comment-agenda] M-183: fontes coletadas", {
      hashtagFound,
      profilesFound,
      xFound,
    });

    // ── 2. DEDUP por sourceUrl contra o que já existe na tabela ──
    const existingRows = await db
      .select({ sourceUrl: commentDrafts.sourceUrl })
      .from(commentDrafts)
      .where(eq(commentDrafts.userId, userId));
    const knownUrls = new Set(existingRows.map((r) => r.sourceUrl));

    type AgendaItem = {
      sourceUrl: string;
      author: string;
      title: string | null;
      likes: number;
      comments: number;
      thumbnailUrl: string | null;
      platform: "instagram" | "x" | "x-text";
    };

    // Combina todas as fontes IG (hashtag + perfis descobertos + perfis manuais).
    const combined: AgendaItem[] = [
      ...hashtagTargets.map((t) => ({
        sourceUrl: t.sourceUrl,
        author: t.author,
        title: t.title,
        likes: t.likes,
        comments: t.comments,
        thumbnailUrl: t.thumbnailUrl,
        platform: "instagram" as const,
      })),
      ...profileTargets.map((t) => ({
        sourceUrl: t.sourceUrl,
        author: t.author,
        title: t.title,
        likes: t.likes,
        comments: t.comments,
        thumbnailUrl: t.thumbnailUrl,
        platform: "instagram" as const,
      })),
      ...manualProfileTargets.map((t) => ({
        sourceUrl: t.sourceUrl,
        author: t.author,
        title: t.title,
        likes: t.likes,
        comments: t.comments,
        thumbnailUrl: t.thumbnailUrl,
        platform: "instagram" as const,
      })),
      ...xCandidates.map((c) => ({
        sourceUrl: c.sourceUrl,
        author: c.author ?? "",
        title: c.title,
        likes: typeof c.score === "number" ? c.score : 0,
        comments: 0,
        thumbnailUrl: c.thumbnailUrl ?? null,
        platform: (c.sourcePlatform === "x-text" ? "x-text" : "x") as "x" | "x-text",
      })),
    ];

    // Dedup por URL dentro do lote combinado (fontes sobrepostas).
    const seenUrls = new Set<string>();
    const uniqueCombined = combined.filter((item) => {
      if (seenUrls.has(item.sourceUrl)) return false;
      seenUrls.add(item.sourceUrl);
      return true;
    });

    // Remove URLs já conhecidas no banco.
    const fresh = uniqueCombined.filter((item) => !knownUrls.has(item.sourceUrl));

    // Ordena por engajamento (likes + comments), maior primeiro.
    fresh.sort((a, b) => b.likes + b.comments - (a.likes + a.comments));

    // Corta no teto da pauta.
    const maxItems = envInt("COMMENT_AGENDA_MAX", 10);
    const candidates = fresh.slice(0, maxItems);

    logger.info("[comment-agenda] M-183: candidatos após dedup e teto", {
      total: combined.length,
      unique: uniqueCombined.length,
      fresh: fresh.length,
      candidates: candidates.length,
      profileDiscoveryRan,
    });

    // ── 3. GERA rascunho e insere (try/catch POR ITEM) ──
    let drafted = 0;
    let skipped = 0;

    for (const item of candidates) {
      try {
        const draftInput: CommentDraftInput = {
          postTitle: item.title,
          postUrl: item.sourceUrl,
          postAuthor: item.author,
          platform: item.platform,
          niche,
          strategy,
        };

        const result = await generateCommentDraft(draftInput);

        if (result.kind !== "draft") {
          skipped++;
          logger.info("[comment-agenda] M-183: rascunho omitido", {
            kind: result.kind,
            sourceUrl: item.sourceUrl,
          });
          continue;
        }

        await db
          .insert(commentDrafts)
          .values({
            userId,
            socialAccountId: account.id,
            sourcePlatform: item.platform,
            sourceUrl: item.sourceUrl,
            sourceAuthor: item.author,
            sourceTitle: item.title,
            sourceLikes: item.likes,
            sourceComments: item.comments,
            thumbnailUrl: item.thumbnailUrl,
            commentDraft: result.text,
            status: "new",
          })
          .onConflictDoNothing();

        drafted++;
        logger.info("[comment-agenda] M-183: rascunho inserido", {
          sourceUrl: item.sourceUrl,
          author: item.author,
        });
      } catch (err) {
        skipped++;
        logger.warn("[comment-agenda] M-183: item falhou — pulando", {
          sourceUrl: item.sourceUrl,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // ── 4. EXPIRAÇÃO: itens 'new' com mais de 3 dias viram 'expired' ──
    let expired = 0;
    try {
      const expiryThreshold = new Date(
        Date.now() - EXPIRY_DAYS * 24 * 3_600_000
      );

      const toExpire = await db
        .select({ id: commentDrafts.id })
        .from(commentDrafts)
        .where(
          and(
            eq(commentDrafts.userId, userId),
            eq(commentDrafts.status, "new"),
            lt(commentDrafts.discoveredAt, expiryThreshold)
          )
        );

      for (const row of toExpire) {
        await db
          .update(commentDrafts)
          .set({ status: "expired" })
          .where(eq(commentDrafts.id, row.id));
        expired++;
      }

      if (expired > 0) {
        logger.info("[comment-agenda] M-183: itens expirados", { expired });
      }
    } catch (err) {
      logger.warn("[comment-agenda] M-183: expiração falhou (não crítico)", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const result = {
      enabled: true,
      hashtagFound,
      profilesFound,
      xFound,
      drafted,
      skipped,
      expired,
    };
    logger.info("[comment-agenda] M-183: concluído", result);
    return result;
  },
});
