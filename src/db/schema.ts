// Espelha web/db/schema.ts — manter em sincronia; fonte canônica é o web.
//
// Define APENAS as tabelas necessárias para o motor enfileirar e publicar:
// publications e social_accounts. Os nomes de tabela/coluna são idênticos aos
// do web (pgTable 'publications' e 'social_accounts'). users/sessions/etc. não
// são replicados aqui (o motor não os consulta).
import {
  pgTable,
  text,
  integer,
  real,
  boolean,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";

// Espelho 1:1 e READ-ONLY de web/db/schema.ts `users` (tabela 'user').
// O motor só LÊ email/name para o relatório semanal (send-weekly-report),
// mas o espelho reproduz TODAS as colunas do canônico (política de espelho
// 1:1 validada por scripts/check-schema-drift.mjs — ver docs/SCHEMA-SYNC.md).
// READ-ONLY: NUNCA modificar estas tabelas destas tasks nem dar drizzle-kit
// push a partir do motor. A fonte canônica é web/db/schema.ts.
export const users = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    onboardingCompleted: boolean("onboarding_completed")
      .default(false)
      .notNull(),
    // W-62 — preferências do onboarding (espelha web/db). Migração 0022.
    onboardingPrefs: text("onboarding_prefs"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index("users_created_at_idx").on(t.createdAt)]
);

// Espelho 1:1 e READ-ONLY de web/db/schema.ts `subscriptions` (W-26 — paywall).
// O motor só LÊ status/trialEndsAt para decidir elegibilidade (publicar só
// para quem tem plano ativo OU trial válido), MAS o espelho reproduz TODAS as
// colunas do canônico — inclusive as gerenciadas só pelo webhook do Stripe
// (stripeCustomerId, currentPeriodEnd, trialReminderSentAt, lastStripeEventAt).
// Política de espelho 1:1 validada por scripts/check-schema-drift.mjs.
// READ-ONLY: NUNCA modificar destas tasks nem dar drizzle-kit push do motor.
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    plan: text("plan").notNull().default("trial"),
    status: text("status").notNull().default("trialing"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    currentPeriodEnd: timestamp("current_period_end"),
    trialEndsAt: timestamp("trial_ends_at"),
    trialReminderSentAt: timestamp("trial_reminder_sent_at"),
    // AUD-F4 — guard de ordem do webhook do Stripe (event.created aplicado).
    lastStripeEventAt: timestamp("last_stripe_event_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    uniqueIndex("subscriptions_user_id_idx").on(t.userId),
    // W-62 — lookup do webhook do Stripe (espelha web/db). Migração 0022.
    index("subscriptions_stripe_subscription_id_idx").on(t.stripeSubscriptionId),
  ]
);

export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    platform: text("platform").notNull(),
    platformAccountId: text("platform_account_id").notNull(),
    platformUsername: text("platform_username"),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    tokenExpiresAt: timestamp("token_expires_at"),
    nicho: text("nicho"),
    tom: text("tom"),
    idioma: text("idioma").default("pt-BR"),
    frequencia: integer("frequencia").default(3),
    modoAgendamento: text("modo_agendamento").default("manual"),
    // v4.0 Sprint 2 — modo de publicação: 'manual' | 'gate' | 'auto'.
    autoPublishMode: text("auto_publish_mode").default("manual").notNull(),
    // v4.3 — agenda do piloto automático (espelha web/db/schema.ts).
    scheduleDays: text("schedule_days"),
    scheduleTimes: text("schedule_times"),
    postsPerDay: integer("posts_per_day").default(1).notNull(),
    defaultPlatforms: text("default_platforms"),
    // M-60 — cadência do texto puro do Threads, em horas (selecionável no painel).
    // F2 (M-108) — sentinela:
    //  -1 = DESLIGADO explícito pelo usuário (resolveThreadsTextIntervalHours NÃO
    //       cai no env — 'Desligado' desliga de fato).
    //   0 = 'padrão do sistema': usa o fallback do env THREADS_TEXT_INTERVAL_HOURS.
    //  >0 = gera 1 post de texto a cada N horas pra esta conta (enqueue-threads-text).
    threadsTextIntervalHours: integer("threads_text_interval_hours")
      .default(0)
      .notNull(),
    // M-109 #controle-de-marca — 3 controles do CLIENTE sobre o conteúdo da
    // própria marca (espelha web/db/schema.ts). Default = comportamento ATUAL:
    // conta existente não muda sem ação do cliente.
    //   trendjackingEnabled: pegar carona em assuntos em alta (news mode). false =
    //     só conteúdo atemporal. Brand-safety é SEMPRE ativa (sem toggle).
    //   followSlideEnabled: fechar o carrossel com o slide de convite pra seguir.
    //   reelVoice: preset de voz do reel ('masculina'|'feminina'). Null = padrão
    //     do sistema (envs GEMINI_TTS_VOICE / TTS_VOICE_* mandam).
    trendjackingEnabled: boolean("trendjacking_enabled").default(true).notNull(),
    followSlideEnabled: boolean("follow_slide_enabled").default(true).notNull(),
    reelVoice: text("reel_voice"),
    isActive: boolean("is_active").default(true).notNull(),
    regenerationsUsedThisMonth: integer("regenerations_used_this_month")
      .default(0)
      .notNull(),
    regenerationsResetAt: timestamp("regenerations_reset_at"),
    // M-53 (Roteirista) — orçamento de créditos do Omni Flash (espelha web).
    // Nullable; defaults em código (DEFAULT_MONTHLY_CREDIT_BUDGET / _VIDEOS_PER_MONTH).
    monthlyCreditBudget: integer("monthly_credit_budget"),
    videosPerMonth: integer("videos_per_month"),
    // M-114 #comment-to-DM — OPT-IN do funil comentário→direct (espelha web/db).
    // true = o MOTOR appenda a linha de convite na legenda dos posts COM link
    // rastreável e o cron comment-dm responde no direct quem comenta a keyword.
    // Default FALSE: conta existente não entra no funil sem ação do cliente.
    commentDmEnabled: boolean("comment_dm_enabled").default(false).notNull(),
    // ── P-0008/T-05 (Playbook §11.5, §8.17.3; migração 0028) — o bloco do
    // social selling POR CONTA (respostas, comment_dm, pauta_terceiros) e os
    // registros do robô (app_review_aprovada_em, entrega_confirmada_em,
    // papeis_lidos_em, desligado_em...). NULL = comportamento de hoje.
    // Lido e validado por src/engagement/social-selling-config.ts.
    socialSelling: jsonb("social_selling"),
    // ── P-0009/T-02 (Playbook §8.18.3; migração 0029) — o bloco de parâmetros
    // da marca (§8.10 + bloco do produtor). NULL = o robô como hoje. Lido e
    // validado por src/brand/parametros-marca.ts.
    parametrosMarca: jsonb("parametros_marca"),
    // M-119c #radar-no-piloto — reels do radar no piloto (espelha web/db).
    // true = no dia de reel, candidato 'new' do radar com vídeo baixável vira
    // tweet-reel automático (crédito da fonte na legenda); false = radar só
    // manual. Default TRUE: radar restrito ao fundador (VIRAL_RADAR_USER_ID),
    // coluna inerte sem candidato. Kill-switch global: env RADAR_AUTOPILOT.
    radarAutopilotEnabled: boolean("radar_autopilot_enabled")
      .default(true)
      .notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index("social_accounts_user_id_idx").on(t.userId),
    index("social_accounts_platform_idx").on(t.platform),
  ]
);

export const publications = pgTable(
  "publications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    format: text("format").notNull(),
    caption: text("caption"),
    hashtags: text("hashtags"),
    mediaUrl: text("media_url"),
    // M-140 — variante do reel SEM trilha de biblioteca (YouTube recebe esta;
    // resolvePublishMediaUrl decide por rede). null = uma variante só.
    mediaUrlNoMusic: text("media_url_no_music"),
    // M-204 — variante do reel CORTADA em 59s com a CTA queimada, para o
    // Story (teto de 60s da Meta; o Reel vai a 15min). null = o reel já cabe
    // no Story e a própria mediaUrl serve. Mesmo padrão do mediaUrlNoMusic.
    storyMediaUrl: text("story_media_url"),
    // M-204 — duração do reel em segundos, medida por ffprobe na montagem.
    // O M-199 declarou `durationSeconds` na interface do publish e decidiu NÃO
    // criar a coluna ("um caso que quase não ocorre"); o guard de 60s ficou
    // inerte por depender de um campo que nunca chegava e o Story de 09/08
    // falhou. Medindo o histórico: ~1 em 4 reels passa do teto.
    durationSeconds: real("duration_seconds"),
    // URLs das mídias produzidas (JSON array de strings). Carousel usa esta
    // coluna para guardar as URLs de cada imagem. image/reel usam mediaUrl.
    mediaUrls: text("media_urls"),
    // W-41 (talking-head) — CAPA/thumbnail do reel. Nullable; passada como
    // cover_url no createMediaContainer do REELS (fallback gracioso se nula).
    coverUrl: text("cover_url"),
    // Textos dos slides do carrossel (JSON array de strings). Só em carousel.
    slides: text("slides"),
    status: text("status").notNull().default("draft"),
    platformMediaId: text("platform_media_id"),
    publishedAt: timestamp("published_at"),
    scheduledFor: timestamp("scheduled_for"),
    failureReason: text("failure_reason"),
    triggerRunId: text("trigger_run_id"),
    notificationSentAt: timestamp("notification_sent_at"),
    // Fase 3 — atribuição editorial (espelha web/db/schema.ts).
    pillar: text("pillar"),
    funnelStage: text("funnel_stage"),
    intent: text("intent"),
    // Fase 3 — métricas de performance coletadas do Instagram.
    // AUD-F5: coluna `impressions` REMOVIDA (depreciada pela Meta na Graph API
    // v22; sempre null, nunca escrita — ver trigger/collect-insights.ts).
    reach: integer("reach"),
    likes: integer("likes"),
    comments: integer("comments"),
    saves: integer("saves"),
    shares: integer("shares"),
    engagementRate: real("engagement_rate"),
    metricsCollectedAt: timestamp("metrics_collected_at"),
    // M-229 — métricas de REEL (views + tempo médio assistido em ms), escritas
    // pelo collect-insights quando INSIGHTS_REEL_METRICS está ON. Migração 0022.
    views: integer("views"),
    avgWatchMs: integer("avg_watch_ms"),
    // M-110 #permalink — LINK REAL do post na rede de origem (espelha web/db).
    // Escrito pelo collect-insights (IG e Threads devolvem no GET de campos, sem
    // custo extra). O histórico usa este link em vez de montar a URL do
    // platformMediaId (id ≠ shortcode do IG → 404). Nullable.
    permalink: text("permalink"),
    // Fase 4 — instrumentação de conversão.
    shortCode: text("short_code"),
    trackedUrl: text("tracked_url"),
    // M-114 #comment-to-DM — KEYWORD do funil comentário→direct (espelha web/db).
    // Palavra que dispara o link no direct ('LINK' default, caps). NULL = post
    // SEM funil DM. Setada pelo MOTOR no enqueue-content (nunca pela IA), junto
    // com o append da linha de convite na legenda.
    dmKeyword: text("dm_keyword"),
    // v4.0 Sprint 2 — quality gate: nota 0-100 + resumo da avaliação da IA.
    qualityScore: integer("quality_score"),
    qualityNotes: text("quality_notes"),
    // v4.2 — multiplataforma: JSON array de plataformas-alvo (null = ["instagram"]).
    targetPlatforms: text("target_platforms"),
    // ── Fase 15 (M-272) — MARCAS DA MARCA POR POST (Playbook §8.11). Todas
    // opcionais; validadas em src/brand/post-marks.ts (espelho no painel em
    // web/lib/post-marks.ts). Migração 0026.
    // brandLine: demo | noticia | do_zero | por_tras.
    brandLine: text("brand_line"),
    // openingMold: D1 | D2 | N1 | N2 | Z1 | Z2 | P1 | P2 (Playbook §4.2).
    openingMold: text("opening_mold"),
    // seedType: noticia | lancamento | outlier_terceiro | bastidor; seedUrl:
    // endereço ou origem da semente (post viral é semente, nunca fonte — RB03).
    seedType: text("seed_type"),
    seedUrl: text("seed_url"),
    // sourceUrl: fonte PRIMÁRIA que vai na tela e na legenda (RB02).
    sourceUrl: text("source_url"),
    seriesName: text("series_name"),
    episodeNumber: integer("episode_number"),
    // hasAiAvatar: o avatar de IA aparece (vídeo, foto realista ou voz) — liga
    // o rótulo de IA pela API (M-273; RB23, RB53–RB55).
    hasAiAvatar: boolean("has_ai_avatar").notNull().default(false),
    // commercial: nenhum | afiliado | publi | recebido (+ o programa).
    commercial: text("commercial").notNull().default("nenhum"),
    affiliateProgram: text("affiliate_program"),
    // ── P-0008/T-05 (Playbook §8.17.3; migração 0028) — campos do post que o
    // social selling usa (RB76, RB80, RB82 a RB87). A fonte é sourceUrl; o
    // comercial e o programa são commercial e affiliateProgram (Fase 15).
    ferramenta: text("ferramenta"),
    custo: text("custo"),
    capturaEm: timestamp("captura_em", { withTimezone: true }),
    // cta_tipo: link | convite | comenta_area | segue (uma chamada só, §5.4).
    ctaTipo: text("cta_tipo"),
    // dm_material: o que a DM entrega ("o link da Submagic"); sem ele, sem convite.
    dmMaterial: text("dm_material"),
    // dm_confirmacao: o post de confirmação da entrega (RB82, RB83).
    dmConfirmacao: boolean("dm_confirmacao").notNull().default(false),
    // ── P-0009/T-02 (Playbook §8.18.4; migração 0029) — marcas do produtor.
    // origem: 'produtor' ou nulo (manual, tweet-reel e geradores antigos).
    origem: text("origem"),
    pautaId: text("pauta_id"),
    capturas: jsonb("capturas"),
    conferenciaMarca: jsonb("conferencia_marca"),
    marcasVideo: jsonb("marcas_video"),
    marcasImagem: jsonb("marcas_imagem"),
    faseVideo: text("fase_video"),
    vozLigada: boolean("voz_ligada"),
    vozId: text("voz_id"),
    aiLabelRequired: boolean("ai_label_required").notNull().default(false),
    // ── P-0009 (migração 0030) — o PORTÃO DO REVISOR (decisão do dono de
    // 06/12/2026). aguardando | aprovado | devolvido | expirado; NULL = fora do
    // portão (posts antigos e de clientes). Só publica o produtor com 'aprovado'.
    revisao: text("revisao"),
    revisaoPor: text("revisao_por"),
    revisaoEm: timestamp("revisao_em", { withTimezone: true }),
    revisaoMotivo: text("revisao_motivo"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index("publications_user_id_idx").on(t.userId),
    index("publications_social_account_id_idx").on(t.socialAccountId),
    index("publications_status_idx").on(t.status),
    index("publications_scheduled_for_idx").on(t.scheduledFor),
    index("publications_short_code_idx").on(t.shortCode),
    index("publications_user_status_idx").on(t.userId, t.status),
    // AUD-F5 — query quente do publish-approved (status='approved' AND
    // (scheduled_for IS NULL OR scheduled_for <= now)). Migração 0008.
    index("publications_status_scheduled_idx").on(t.status, t.scheduledFor),
    // W-62 — histórico/insights por usuário (espelha web/db). Migração 0022.
    index("publications_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("publications_user_status_published_idx").on(
      t.userId,
      t.status,
      t.publishedAt
    ),
  ]
);

// Espelha web/db/schema.ts (Fase 1A) — read-only no motor. A tabela já existe
// no banco (criada pela web); o motor apenas LÊ a estratégia ativa do usuário.
// NÃO dar drizzle-kit push a partir do motor.
export const brandStrategies = pgTable(
  "brand_strategies",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    // JSON string das respostas do briefing (7 blocos de texto livre).
    briefing: text("briefing"),
    // JSON string da estratégia sintetizada pela IA. Nullable até gerar.
    strategy: text("strategy"),
    // 'draft' | 'active'
    status: text("status").notNull().default("draft"),
    // W-62 — teto de gerações de estratégia por janela (espelha web/db).
    genCount: integer("gen_count").default(0).notNull(),
    genWindowStart: timestamp("gen_window_start", { withTimezone: true }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [uniqueIndex("brand_strategies_user_id_idx").on(t.userId)]
);

// Fase 2 — cache diário de inteligência de mercado por nicho.
// O motor LÊ e ESCREVE aqui (getOrCreateDailyBrief). Espelha web/db/schema.ts.
export const marketIntel = pgTable(
  "market_intel",
  {
    id: text("id").primaryKey(),
    niche: text("niche").notNull(),
    briefDate: text("brief_date").notNull(),
    brief: text("brief").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("market_intel_niche_date_idx").on(t.niche, t.briefDate)]
);

// Fase 4 — cliques no redirecionador (escrito pela web; motor não usa, mas
// espelhamos para manter o schema sincronizado). Read-only no motor.
export const linkClicks = pgTable(
  "link_clicks",
  {
    id: text("id").primaryKey(),
    shortCode: text("short_code").notNull(),
    publicationId: text("publication_id"),
    userId: text("user_id"),
    socialAccountId: text("social_account_id"),
    referrer: text("referrer"),
    userAgent: text("user_agent"),
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("link_clicks_short_code_idx").on(t.shortCode),
    index("link_clicks_publication_id_idx").on(t.publicationId),
    index("link_clicks_user_id_idx").on(t.userId),
    index("link_clicks_created_at_idx").on(t.createdAt),
  ]
);

// v4.2 — destinos multiplataforma (espelha web/db/schema.ts).
// O motor LÊ (alvos pendentes) e ESCREVE (status por plataforma).
export const publicationTargets = pgTable(
  "publication_targets",
  {
    id: text("id").primaryKey(),
    publicationId: text("publication_id").notNull(),
    platform: text("platform").notNull(),
    status: text("status").notNull().default("pending"),
    platformMediaId: text("platform_media_id"),
    failureReason: text("failure_reason"),
    publishedAt: timestamp("published_at"),
    // M-229 — métricas POR REDE (o Threads grava aqui também em post
    // multi-rede). Migração 0022.
    reach: integer("reach"),
    likes: integer("likes"),
    comments: integer("comments"),
    shares: integer("shares"),
    // Fase 15 (M-273) — rótulo de IA pela API: enviado no container (null =
    // post sem avatar, nada a enviar) e o que a rede devolveu na leitura:
    // ok | falso | nao_verificavel. Migração 0026.
    aiLabelSent: boolean("ai_label_sent"),
    aiLabelCheck: text("ai_label_check"),
    aiLabelCheckedAt: timestamp("ai_label_checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("publication_targets_pub_platform_idx").on(
      t.publicationId,
      t.platform
    ),
    index("publication_targets_publication_idx").on(t.publicationId),
  ]
);

// v4.5 (M-40) — snapshots diários de seguidores (espelha web/db/schema.ts).
export const followerSnapshots = pgTable(
  "follower_snapshots",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id").notNull(),
    followers: integer("followers").notNull(),
    capturedDate: text("captured_date").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("follower_snapshots_account_date_idx").on(
      t.socialAccountId,
      t.capturedDate
    ),
  ]
);

// v4.5 (M-39) — memória anti-repetição de cenas (espelha web/db/schema.ts).
// O motor ESCREVE (asset usado) e LÊ (exclusão por janela de dias).
export const mediaUsage = pgTable(
  "media_usage",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    assetId: text("asset_id").notNull(),
    niche: text("niche"),
    usedAt: timestamp("used_at").defaultNow().notNull(),
  },
  (t) => [
    index("media_usage_provider_used_idx").on(t.provider, t.usedAt),
    index("media_usage_asset_idx").on(t.assetId),
    // AUD-F5 — índice COVERING da checagem anti-repetição (getRecentAssetIds:
    // WHERE provider=? AND used_at>=? SELECT asset_id → index-only scan).
    // Nome distinto do 2-col acima para evitar colisão. Migração 0008.
    index("media_usage_provider_used_asset_idx").on(
      t.provider,
      t.usedAt,
      t.assetId
    ),
  ]
);

// v4.0 Sprint 3 — idempotência do reply-comments (espelha web/db/schema.ts).
// O motor LÊ (comentários já processados) e ESCREVE (replied/skipped).
export const commentReplies = pgTable(
  "comment_replies",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id").notNull(),
    publicationId: text("publication_id"),
    commentId: text("comment_id").notNull(),
    commentText: text("comment_text"),
    commentUsername: text("comment_username"),
    replyText: text("reply_text"),
    status: text("status").notNull().default("replied"),
    // ── P-0008/T-05 (RB72, RB77, RB78, RB80, RB103; migração 0028). Status
    // novos no mesmo texto: silencio | conferir_fonte | ao_dono.
    intencao: text("intencao"),
    motorUsado: text("motor_usado"),
    templateId: text("template_id"),
    conferencia: text("conferencia"),
    area: text("area"),
    replyCommentId: text("reply_comment_id"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("comment_replies_comment_id_idx").on(t.commentId),
    index("comment_replies_account_idx").on(t.socialAccountId),
  ]
);

// M-114 #comment-to-DM — idempotência do funil comentário→direct (espelha web).
// O motor LÊ (comentários já atendidos) e ESCREVE (sent/failed). Mesmo padrão do
// comment_replies: uniqueIndex em commentId trava 1 DM por comentário.
// status: 'enviando' (reserva gravada ANTES do envio, P-0008 D2/D9) | 'sent'
// (link enviado no direct) | 'failed' (fail_reason preenchido) | 'incerto'
// (reserva 'enviando' com mais de 1 h: nunca reenvia).
export const dmReplies = pgTable(
  "dm_replies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    commentId: text("comment_id").notNull().unique(),
    publicationId: text("publication_id").notNull(),
    userId: text("user_id").notNull(),
    status: text("status").notNull(),
    failReason: text("fail_reason"),
    // sent_at: quando a linha nasceu (desde o P-0008, a hora da RESERVA,
    // antes do envio; a D9 usa esta hora para achar reservas antigas).
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
    // ── P-0008/T-04 (Playbook §8.17.1; migração 0027) ──
    // D4 — os dois ids que a Meta devolve, separados (nunca um no lugar do
    // outro): message_id só vem do campo message_id da resposta.
    messageId: text("message_id"),
    recipientIgsid: text("recipient_igsid"),
    commentUsername: text("comment_username"),
    // D3/D5 — código e subcódigo do erro da Meta (null quando não houve erro).
    metaCode: integer("meta_code"),
    metaSubcode: integer("meta_subcode"),
    // Passos 5 e 6 (RB83, RB88, RB103) — ainda sem uso no passo 3.
    templateId: text("template_id"),
    publicReplyText: text("public_reply_text"),
    publicReplyId: text("public_reply_id"),
    publicReplyStatus: text("public_reply_status"),
    conferencia: text("conferencia"),
  },
  (t) => [
    index("dm_replies_publication_idx").on(t.publicationId),
    // D9 — varredura das reservas 'enviando' antigas.
    index("dm_replies_status_sent_at_idx").on(t.status, t.sentAt),
  ]
);

// M-53 — roteiros de vídeo (espelha web/db/schema.ts). O motor ESCREVE aqui
// (video-script-task) e LÊ para a contabilidade de créditos do mês civil.
export const videoScripts = pgTable(
  "video_scripts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    socialAccountId: text("social_account_id"),
    topic: text("topic").notNull(),
    // Roteirista v2 — formato editorial (espelha web; default cobre legados).
    format: text("format").default("ferramentas").notNull(),
    sceneCount: integer("scene_count").notNull(),
    sceneDurationS: integer("scene_duration_s").notNull(),
    creditsEstimated: integer("credits_estimated").notNull(),
    payload: text("payload").notNull(),
    // Roteirista v2 (MELHORIA 4) — contador "esperto": só used=true desconta
    // o orçamento mensal de créditos (espelha web/db/schema.ts).
    used: boolean("used").default(false).notNull(),
    usedAt: timestamp("used_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("video_scripts_user_id_idx").on(t.userId),
    index("video_scripts_social_account_id_idx").on(t.socialAccountId),
    index("video_scripts_user_created_idx").on(t.userId, t.createdAt),
  ]
);

// M-111 — RADAR DE VIRAIS (viral_candidates). Espelha web/db/schema.ts.
// O motor ESCREVE aqui (discover-viral-clips: descoberta diária) e LÊ (dedup +
// cap). Descoberta NÃO publica: conteúdo de terceiros entra como candidato
// 'new' e só vira reel/publication sob ação humana (segurança editorial).
// Contrato FIXO (outro executor depende): status/colunas EXATAS abaixo.
export const viralCandidates = pgTable(
  "viral_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    // 'reddit' | 'youtube' | 'manual'
    sourcePlatform: text("source_platform").notNull(),
    // Permalink/watch?v= da fonte — creditado na legenda + CHAVE DE DEDUP.
    sourceUrl: text("source_url").notNull(),
    // MP4 direto (Reddit fallback_url) quando conhecido; null = resolver depois.
    videoUrl: text("video_url"),
    // Trilha DASH separada do Reddit (o vídeo vem sem áudio), se derivável.
    audioUrl: text("audio_url"),
    title: text("title"),
    // 'u/fulano' (Reddit) ou nome do canal (YouTube).
    author: text("author"),
    // Upvotes (Reddit) / views (YouTube).
    score: integer("score").default(0),
    thumbnailUrl: text("thumbnail_url"),
    // Recontextualização PT-BR sugerida (null sob 429 — painel deixa escrever).
    suggestedPhrase: text("suggested_phrase"),
    // M-159 — opinião do juiz quando NÃO gera a frase: o card mostra a nota e
    // o humano decide (nunca recusa em silêncio). Limpa quando a frase entra.
    judgeNote: text("judge_note"),
    status: text("status").notNull().default("new"),
    failReason: text("fail_reason"),
    usedPublicationId: text("used_publication_id"),
    discoveredAt: timestamp("discovered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("viral_candidates_user_status_discovered_idx").on(
      t.userId,
      t.status,
      t.discoveredAt
    ),
    // Dedup no BANCO (review M-111): corrida entre runs/manual não duplica.
    uniqueIndex("viral_candidates_user_source_url_idx").on(
      t.userId,
      t.sourceUrl,
    ),
  ]
);

// M-183 — PERFIS DESCOBERTOS AUTONOMAMENTE (comment_targets). Espelha web/db/schema.ts.
// O motor descobre e VALIDA os perfis-alvo do nicho via Gemini + business_discovery
// (uma vez por semana) e persiste aqui. A pauta diária usa estes perfis em vez de
// exigir curadoria manual do fundador (mandato M-183: zero curadoria manual).
//
// Status: 'active' (aprovado e em uso) | 'rejected' (reprovado ou inativo).
//
// HONESTIDADE: só entra handle validado pela API real (business_discovery).
// Handle inventado pela IA SEM confirmação API NUNCA é persistido.
export const commentTargets = pgTable(
  "comment_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    platform: text("platform").notNull().default("instagram"),
    username: text("username").notNull(), // sem @
    followers: integer("followers"),
    status: text("status").notNull().default("active"), // 'active' | 'rejected'
    reason: text("reason"), // motivo de rejeição (quando status='rejected')
    discoveredAt: timestamp("discovered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Dedup: o mesmo handle não é inserido duas vezes para o mesmo usuário/plataforma.
    uniqueIndex("comment_targets_user_platform_username_idx").on(
      t.userId,
      t.platform,
      t.username
    ),
    index("comment_targets_user_status_idx").on(t.userId, t.status),
  ]
);

// M-182 — PAUTA DE COMENTÁRIOS (comment_drafts). Espelha web/db/schema.ts.
// DOUTRINA: o motor sugere, o humano comenta — automação de comentário em post
// de terceiro é proibida pela Meta e é gatilho de shadowban; esta tabela existe
// para dar a alavanca SEM o risco (lista curada + rascunho; fundador comenta
// manualmente). O motor ESCREVE aqui (mount-comment-agenda) e a web LÊ (UI).
//
// Status: 'new' (aguardando ação) | 'used' (fundador comentou) | 'dismissed'
// (fundador descartou) | 'expired' (passaram 3 dias sem ação — comentar em
// post velho não rende mais).
//
// Contrato FIXO (web/db/schema.ts + migration 0017 dependem deste shape —
// NÃO altere nomes de coluna sem sincronizar com o outro agente).
export const commentDrafts = pgTable(
  "comment_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    socialAccountId: text("social_account_id").notNull(),
    // Plataforma de origem: 'instagram' | 'x' | 'x-text'
    sourcePlatform: text("source_platform").notNull(),
    // Permalink/URL do post — CHAVE DE DEDUP (UNIQUE com user_id).
    sourceUrl: text("source_url").notNull(),
    // "@handle" do autor do post-alvo.
    sourceAuthor: text("source_author"),
    // Caption/texto do post truncado (para contexto na UI e no gerador).
    sourceTitle: text("source_title"),
    sourceLikes: integer("source_likes"),
    sourceComments: integer("source_comments"),
    thumbnailUrl: text("thumbnail_url"),
    // Rascunho gerado pelo motor — o fundador revisa e comenta manualmente.
    commentDraft: text("comment_draft").notNull(),
    // 'new' | 'used' | 'dismissed' | 'expired'
    status: text("status").notNull().default("new"),
    // Preenchido quando o fundador marcou como 'used'.
    usedAt: timestamp("used_at", { withTimezone: true }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("comment_drafts_user_status_discovered_idx").on(
      t.userId,
      t.status,
      t.discoveredAt
    ),
    // Dedup: mesma URL não entra duas vezes para o mesmo usuário.
    uniqueIndex("comment_drafts_user_source_url_idx").on(t.userId, t.sourceUrl),
  ]
);

// Tipos inferidos
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type NewSocialAccount = typeof socialAccounts.$inferInsert;
export type Publication = typeof publications.$inferSelect;
export type NewPublication = typeof publications.$inferInsert;
export type BrandStrategy = typeof brandStrategies.$inferSelect;
export type NewBrandStrategy = typeof brandStrategies.$inferInsert;
export type MarketIntel = typeof marketIntel.$inferSelect;
export type NewMarketIntel = typeof marketIntel.$inferInsert;
export type LinkClick = typeof linkClicks.$inferSelect;
export type NewLinkClick = typeof linkClicks.$inferInsert;
export type VideoScript = typeof videoScripts.$inferSelect;
export type NewVideoScript = typeof videoScripts.$inferInsert;
// M-114 — funil comentário→direct.
export type DmReply = typeof dmReplies.$inferSelect;
export type NewDmReply = typeof dmReplies.$inferInsert;
export type DmReplyStatus = "sent" | "failed";
export type ViralCandidate = typeof viralCandidates.$inferSelect;
export type NewViralCandidate = typeof viralCandidates.$inferInsert;
export type ViralCandidateStatus =
  | "new"
  | "building"
  | "used"
  | "dismissed"
  | "failed";
// M-183 — perfis descobertos para a pauta de comentários.
export type CommentTarget = typeof commentTargets.$inferSelect;
export type NewCommentTarget = typeof commentTargets.$inferInsert;
export type CommentTargetStatus = "active" | "rejected";
// M-182 — pauta de comentários.
export type CommentDraft = typeof commentDrafts.$inferSelect;
export type NewCommentDraft = typeof commentDrafts.$inferInsert;
export type CommentDraftStatus = "new" | "used" | "dismissed" | "expired";

// M-192 — TELEMETRIA DO ENQUEUE (enqueue_runs + enqueue_run_slots).
// O motor ESCREVE aqui (enqueue-for-active-accounts); a web e consultas SQL LÊM.
// Espelha web/db/schema.ts — manter em sincronia (mesmas colunas, mesmos índices).
// Retenção: 30 dias (limpeza best-effort no próprio cron, ANTES de gravar).
export const enqueueRuns = pgTable(
  "enqueue_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    socialAccountId: text("social_account_id").notNull(),
    userId: text("user_id").notNull(),
    ranAt: timestamp("ran_at", { withTimezone: true }).defaultNow().notNull(),
    slotsPlanned: integer("slots_planned").notNull().default(0),
    slotsEnqueued: integer("slots_enqueued").notNull().default(0),
    // null = conta não foi pulada; texto = motivo pelo qual foi pulada.
    skipReason: text("skip_reason"),
  },
  (t) => [
    index("enqueue_runs_account_ran_idx").on(t.socialAccountId, t.ranAt),
    index("enqueue_runs_user_ran_idx").on(t.userId, t.ranAt),
  ]
);

export const enqueueRunSlots = pgTable(
  "enqueue_run_slots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // FK lógica para enqueue_runs (sem constraint FK — zero risco de deadlock).
    runId: uuid("run_id").notNull(),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
    // Formato sorteado pelo rodízio: 'image' | 'carousel' | 'video'.
    // Null quando o slot foi pulado por slot já ocupado (sem sorteio).
    formatPicked: text("format_picked"),
    // Lane que serviu o slot:
    //   'tweet-reel'     → radar-autopilot (M-119c)
    //   'tweet-print'    → radar-print (M-167)
    //   'carousel-radar' → radar-carousel (M-179)
    //   'geracao-normal' → enqueue-content (geração do zero)
    //   'slot-ocupado'   → janela ocupada por post agendado (M-138)
    //   'vazio'          → nenhuma lane serviu (ver emptyReason)
    laneUsed: text("lane_used"),
    // Motivo legível PT-BR quando laneUsed = 'vazio' ou 'slot-ocupado'.
    // Coração da feature: responde "por que não saiu post?" sem logs do Trigger.
    emptyReason: text("empty_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("enqueue_run_slots_run_idx").on(t.runId)]
);

export type EnqueueRun = typeof enqueueRuns.$inferSelect;
export type NewEnqueueRun = typeof enqueueRuns.$inferInsert;
export type EnqueueRunSlot = typeof enqueueRunSlots.$inferSelect;
export type NewEnqueueRunSlot = typeof enqueueRunSlots.$inferInsert;
// Lane que serviu o slot — vocabulário canônico (espelha web/db/schema.ts).
export type EnqueueLane =
  | "tweet-reel"
  | "tweet-print"
  | "carousel-radar"
  | "geracao-normal"
  | "slot-ocupado"
  // P-0009/T-04 (OR5) — a vaga reservada pelo produtor (carrossel Demo)
  | "produtor"
  | "vazio";

// M-209 — LOG DE ALERTAS (system_alerts). O motor ESCREVE; o painel LÊ.
// Espelha web/db/schema.ts — manter em sincronia (mesmas colunas, mesmos índices).
// Regra: o alerta é GRAVADO antes de qualquer tentativa de entrega por e-mail.
export const systemAlerts = pgTable(
  "system_alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id"),
    source: text("source").notNull(),
    severity: text("severity").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    deliveredVia: text("delivered_via"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [
    index("system_alerts_created_idx").on(t.createdAt),
    index("system_alerts_user_created_idx").on(t.userId, t.createdAt),
  ]
);

export type SystemAlert = typeof systemAlerts.$inferSelect;
export type NewSystemAlert = typeof systemAlerts.$inferInsert;

// M-213 — TELEMETRIA DO RADAR (radar_runs): uma linha por execução do
// discover-viral-clips. Espelha web/db/schema.ts — manter em sincronia.
export const radarRuns = pgTable(
  "radar_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ranAt: timestamp("ran_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id").notNull(),
    trigger: text("trigger").notNull(),
    seed: integer("seed"),
    seedOffset: integer("seed_offset").notNull().default(0),
    found: integer("found").notNull().default(0),
    rejectedHeuristic: integer("rejected_heuristic").notNull().default(0),
    deduped: integer("deduped").notNull().default(0),
    rejectedJudge: integer("rejected_judge").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    expired: integer("expired").notNull().default(0),
    durationMs: integer("duration_ms"),
    error: text("error"),
  },
  (t) => [index("radar_runs_user_ran_idx").on(t.userId, t.ranAt)]
);

export type RadarRun = typeof radarRuns.$inferSelect;
export type NewRadarRun = typeof radarRuns.$inferInsert;

// ============================================================
// M-244 — CRESCIMENTO DIA A DIA (account_metrics_daily).
// Insights da CONTA na Graph API por dia BRT (alcance, views, contas que
// interagiram…), recoletados enquanto a Meta consolida (até 48 h).
// Seguidores por dia continuam em follower_snapshots.
// Espelha web/db/schema.ts — manter em sincronia.
// ============================================================
export const accountMetricsDaily = pgTable(
  "account_metrics_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    socialAccountId: text("social_account_id").notNull(),
    /** Dia BRT, "YYYY-MM-DD". */
    day: text("day").notNull(),
    reach: integer("reach"),
    views: integer("views"),
    accountsEngaged: integer("accounts_engaged"),
    totalInteractions: integer("total_interactions"),
    likes: integer("likes"),
    comments: integer("comments"),
    shares: integer("shares"),
    saves: integer("saves"),
    collectedAt: timestamp("collected_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("account_metrics_daily_account_day_idx").on(t.socialAccountId, t.day)],
);

export type AccountMetricsDaily = typeof accountMetricsDaily.$inferSelect;

// ============================================================
// Fase 14 (1b, revisão) — MEMÓRIA DA VARREDURA DO X (x_watchlist_sweeps): uma
// linha por varredura da watchlist do dono do radar. É o que deixa uma
// varredura saber da anterior: quais contas ficaram sem leitura (entram
// primeiro na seguinte), se a completa do dia já rodou e qual é a rodada.
// O motor ESCREVE e LÊ (src/intelligence/x-watchlist.ts), sempre em try/catch:
// sem a tabela a varredura segue completa e sem pendentes, como antes.
// Espelha web/db/schema.ts — manter em sincronia.
// ============================================================
export const xWatchlistSweeps = pgTable(
  "x_watchlist_sweeps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ranAt: timestamp("ran_at", { withTimezone: true }).defaultNow().notNull(),
    userId: text("user_id").notNull(),
    // true = varredura completa (a 1ª do dia); false = de rodízio.
    fullSweep: boolean("full_sweep").notNull(),
    seed: integer("seed"),
    // Contas planejadas, contas lidas e candidatos que a leitura rendeu.
    accounts: integer("accounts").notNull().default(0),
    accountsRead: integer("accounts_read").notNull().default(0),
    candidates: integer("candidates").notNull().default(0),
    durationMs: integer("duration_ms"),
    // Resumo da leitura (por passada e por endpoint) — a mesma linha do log.
    summary: text("summary"),
    // JSON com os handles sem leitura, na ordem em que entram na seguinte.
    pending: text("pending").notNull().default("[]"),
  },
  (t) => [index("x_watchlist_sweeps_user_ran_idx").on(t.userId, t.ranAt)]
);

export type XWatchlistSweep = typeof xWatchlistSweeps.$inferSelect;
export type NewXWatchlistSweep = typeof xWatchlistSweeps.$inferInsert;

// ============================================================
// Fase 14 (1c) — SINAIS DO CANDIDATO DO RADAR (viral_candidate_signals).
// Tabela de APOIO de viral_candidates, uma linha por candidato: o que a
// varredura mediu no post (data real, duração, números na 1ª e na última
// leitura, views por hora, razão contra a mediana do autor, pré-nota), a conta
// LIDA em que ele apareceu, o que o juiz e a conferência visual disseram e
// quantas vezes a legenda falhou na montagem.
//
// O motor ESCREVE e LÊ, e só por src/intelligence/radar-signals.ts — é lá que
// mora o try/catch: sem a tabela (migration 0024 não aplicada) o radar segue
// sem os sinais, na ordem antiga. Nenhuma task acessa esta tabela direto.
//
// No banco de dados, candidate_id tem FK para viral_candidates com ON DELETE
// CASCADE (a linha sai junto com o candidato). Como nas outras tabelas, o
// espelho não declara a FK — quem cria é a migration.
// Espelha web/db/schema.ts — manter em sincronia.
// ============================================================
export const viralCandidateSignals = pgTable("viral_candidate_signals", {
  candidateId: uuid("candidate_id").primaryKey(),
  // Conta LIDA da watchlist do X em cuja página o post apareceu (handle sem @).
  // No repost é diferente de viral_candidates.author (o autor original).
  // Gravada uma vez, na descoberta.
  sourceHandle: text("source_handle"),
  // Quando o autor postou — a idade REAL do post (discovered_at é a descoberta).
  postedAt: timestamp("posted_at", { withTimezone: true }),
  // Duração do vídeo em segundos (null em post de texto).
  durationS: real("duration_s"),
  authorFollowers: integer("author_followers"),
  // Números na 1ª leitura (a da descoberta): gravados uma vez, nunca sobrescritos.
  viewsFirst: integer("views_first"),
  likesFirst: integer("likes_first"),
  sampledFirstAt: timestamp("sampled_first_at", { withTimezone: true }),
  // Números na leitura mais recente (a montagem relê o post antes de montar).
  viewsLast: integer("views_last"),
  likesLast: integer("likes_last"),
  sampledLastAt: timestamp("sampled_last_at", { withTimezone: true }),
  // Views por hora de vida, razão contra a mediana do autor e pré-nota.
  vph: real("vph"),
  authorRatio: real("author_ratio"),
  preScore: real("pre_score"),
  // Juiz: classe do conteúdo e nota de 0 a 10.
  judgeClass: text("judge_class"),
  judgeScore: real("judge_score"),
  // Conferência visual dos quadros do clipe: a resposta (texto/JSON) e a classe.
  clipCheck: text("clip_check"),
  clipClass: text("clip_class"),
  // Montagens que falharam por falta de legenda.
  legendFailures: integer("legend_failures").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ViralCandidateSignals = typeof viralCandidateSignals.$inferSelect;
export type NewViralCandidateSignals = typeof viralCandidateSignals.$inferInsert;

// ============================================================
// Fase 15 (M-271) — RETRATOS FIXOS DE 24 h E 7 d POR POST E REDE
// O collect-insights sobrescreve as métricas a cada 6 h; aqui o número fica
// congelado no marco (regra em src/intelligence/metric-snapshots.ts). Uma
// linha por (post, rede, marco), nunca reescrita. Migração 0026.
// platform: instagram | threads | youtube · checkpoint: 24h | 7d
// ============================================================

export const publicationMetricSnapshots = pgTable(
  "publication_metric_snapshots",
  {
    id: text("id").primaryKey(),
    publicationId: text("publication_id").notNull(),
    platform: text("platform").notNull(),
    checkpoint: text("checkpoint").notNull(),
    views: integer("views"),
    reach: integer("reach"),
    likes: integer("likes"),
    comments: integer("comments"),
    saves: integer("saves"),
    shares: integer("shares"),
    avgWatchMs: integer("avg_watch_ms"),
    hoursAfterPublish: real("hours_after_publish").notNull(),
    collectedAt: timestamp("collected_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("publication_metric_snapshots_pub_platform_cp_idx").on(
      t.publicationId,
      t.platform,
      t.checkpoint,
    ),
  ],
);

export type PublicationMetricSnapshot = typeof publicationMetricSnapshots.$inferSelect;
export type NewPublicationMetricSnapshot = typeof publicationMetricSnapshots.$inferInsert;

// ============================================================
// P-0008/T-05 — ENSAIO DO SOCIAL SELLING (passos 4 e 6; migração 0028)
// Com SOCIAL_SELLING_ENSAIO ligado, o robô classifica, escolhe o modelo, monta
// a resposta, a DM e a resposta pública, confere (RB103) e grava AQUI, sem
// publicar e sem chamar a Meta. Nunca em comment_replies nem em dm_replies
// (o comment_id único delas bloquearia o comentário para sempre). Nada lê
// esta tabela para decidir envio. tipo: resposta | dm | resposta_publica
// ============================================================

export const ensaioSocialSelling = pgTable(
  "ensaio_social_selling",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id").notNull(),
    publicationId: text("publication_id"),
    commentId: text("comment_id").notNull(),
    tipo: text("tipo").notNull(),
    texto: text("texto"),
    templateId: text("template_id"),
    intencao: text("intencao"),
    conferencia: text("conferencia"),
    criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("ensaio_social_selling_comment_idx").on(t.commentId, t.tipo),
    index("ensaio_social_selling_account_idx").on(t.socialAccountId, t.criadoEm),
  ],
);

// ============================================================
// P-0009/T-02 — O PRODUTOR DO PLAYBOOK (§8.18.3 a §8.18.5; migração 0029)
// ============================================================

/** Uma vaga, um post (único em conta + rede + data + vaga). */
export const produtorVagas = pgTable(
  "produtor_vagas",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id").notNull(),
    rede: text("rede").notNull(),
    dataBrt: text("data_brt").notNull(),
    vaga: text("vaga").notNull(),
    /** reservada | montando | pronta | falhou */
    status: text("status").notNull(),
    publicationId: text("publication_id"),
    motivo: text("motivo"),
    criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("produtor_vagas_conta_rede_data_vaga_idx").on(
      t.socialAccountId,
      t.rede,
      t.dataBrt,
      t.vaga,
    ),
  ],
);

/** O Banco de Pautas legível pelo robô. */
export const brandPautas = pgTable("brand_pautas", {
  id: text("id").primaryKey(),
  linha: text("linha").notNull(),
  formatos: jsonb("formatos").notNull(),
  molde: text("molde"),
  gancho: text("gancho"),
  sementeTipo: text("semente_tipo"),
  sementeUrl: text("semente_url"),
  fontes: jsonb("fontes"),
  ferramenta: text("ferramenta"),
  textoThreads: text("texto_threads"),
  fecho: text("fecho"),
  /** ativa | pausada | aguarda_grade_b */
  status: text("status").notNull().default("ativa"),
  usadaEm: timestamp("usada_em", { withTimezone: true }),
  criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
});

/** O ensaio do produtor (§8.18.5). Nada lê esta tabela para decidir publicação. */
export const ensaioProdutor = pgTable(
  "ensaio_produtor",
  {
    id: text("id").primaryKey(),
    socialAccountId: text("social_account_id").notNull(),
    etapa: integer("etapa").notNull(),
    rede: text("rede").notNull(),
    formato: text("formato").notNull(),
    linha: text("linha").notNull(),
    molde: text("molde"),
    pautaId: text("pauta_id"),
    vagaData: text("vaga_data"),
    texto: text("texto"),
    legenda: text("legenda"),
    slides: jsonb("slides"),
    mediaCaminhos: jsonb("media_caminhos"),
    marcas: jsonb("marcas"),
    conferencia: jsonb("conferencia"),
    bloqueado: boolean("bloqueado").notNull().default(false),
    motivo: text("motivo"),
    geminiChamadas: integer("gemini_chamadas").notNull().default(0),
    duracaoMs: integer("duracao_ms"),
    criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("ensaio_produtor_conta_idx").on(t.socialAccountId, t.criadoEm)],
);

/** RB65 — toda mudança de parâmetro da marca. */
export const parametrosMarcaHistorico = pgTable("parametros_marca_historico", {
  id: text("id").primaryKey(),
  socialAccountId: text("social_account_id").notNull(),
  chave: text("chave").notNull(),
  antes: jsonb("antes"),
  depois: jsonb("depois"),
  regra: text("regra"),
  numero: text("numero"),
  quem: text("quem").notNull(),
  criadoEm: timestamp("criado_em", { withTimezone: true }).defaultNow().notNull(),
});
