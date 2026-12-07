import {
  pgTable,
  text,
  integer,
  real,
  boolean,
  timestamp,
  uuid,
  bigint,
  index,
  uniqueIndex,
  jsonb,
} from 'drizzle-orm/pg-core';

// ============================================================
// TABELAS BETTER AUTH (user, session, account, verification)
// Schema compatível com Better Auth — NÃO modificar nomes de
// colunas sem verificar a documentação do Better Auth.
// ============================================================

export const users = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    // Adicionado na Fase 8 — espelha additionalFields.onboardingCompleted do Better Auth
    onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
    // W-62 — preferências do onboarding (JSON em texto). Migração 0022.
    onboardingPrefs: text('onboarding_prefs'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  // W-42 — ordenação do painel Admin (ORDER BY created_at DESC + paginação).
  (t) => [index('users_created_at_idx').on(t.createdAt)],
);

export const sessions = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const accounts = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    // Better Auth grava o id_token do OAuth (ex.: Google) aqui. Sem esta coluna,
    // o INSERT do account falhava no login social → "unable_to_create_user".
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('account_user_id_idx').on(t.userId)],
);

export const verifications = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').$onUpdate(() => new Date()),
  },
  // W-62 — o Better Auth busca a verificação por identifier. Migração 0022.
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

// W-62 — RATE LIMIT do Better Auth com storage "database" (model "rateLimit"
// do better-auth 1.6.x: key único, count, lastRequest em epoch ms/bigint).
// Sobrevive entre instâncias serverless, ao contrário do storage em memória.
// Web-only: o motor não lê esta tabela (sem espelho em src/db/schema.ts).
export const rateLimits = pgTable(
  'rate_limit',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    count: integer('count').notNull(),
    lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
  },
  (t) => [uniqueIndex('rate_limit_key_idx').on(t.key)],
);

// ============================================================
// TABELAS DE DOMÍNIO (social_accounts, publications)
// ============================================================

export const socialAccounts = pgTable(
  'social_accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    platformAccountId: text('platform_account_id').notNull(),
    platformUsername: text('platform_username'),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token'),
    tokenExpiresAt: timestamp('token_expires_at'),
    nicho: text('nicho'),
    tom: text('tom'),
    idioma: text('idioma').default('pt-BR'),
    frequencia: integer('frequencia').default(3),
    modoAgendamento: text('modo_agendamento').default('manual'),
    // ── v4.0 Sprint 2: modo de publicação do autopilot ──
    //   'manual' → todo conteúdo gerado espera aprovação humana (default)
    //   'gate'   → IA avalia a qualidade (quality-gate); nota >= threshold
    //              publica sozinho, abaixo disso cai para aprovação humana
    //   'auto'   → publica tudo sem aprovação (confiança total)
    autoPublishMode: text('auto_publish_mode').default('manual').notNull(),
    // ── v4.3: AGENDA DO PILOTO AUTOMÁTICO ──
    // scheduleDays:  JSON [0-6] (0=domingo) — dias em que o autopilot gera/
    //                publica. Null = todos os dias (comportamento original).
    // scheduleTimes: JSON ["HH:MM",...] em horário de Brasília — horários
    //                FIXOS escolhidos pelo usuário. Null = picos automáticos
    //                do nicho (optimal-time).
    // postsPerDay:   quantos posts por dia agendado (1-3) no modo de picos.
    // defaultPlatforms: JSON de redes usadas automaticamente pelo autopilot
    //                (e pré-seleção na aprovação manual). Null = ["instagram"].
    scheduleDays: text('schedule_days'),
    scheduleTimes: text('schedule_times'),
    postsPerDay: integer('posts_per_day').default(1).notNull(),
    defaultPlatforms: text('default_platforms'),
    // M-60 — cadência do texto puro do Threads, em horas (selecionável no painel).
    //   0 = usa o fallback do env THREADS_TEXT_INTERVAL_HOURS (default: desligado).
    //   >0 = gera 1 post de texto a cada N horas (enqueue-threads-text no motor).
    threadsTextIntervalHours: integer('threads_text_interval_hours').default(0).notNull(),
    // ── M-109 #controle-de-marca — 3 controles do CLIENTE sobre o conteúdo da
    // própria marca (antes eram env GLOBAIS do operador). Default = comportamento
    // ATUAL: nenhuma conta existente muda sem ação do cliente.
    //   trendjacking_enabled: pegar carona em assuntos em alta (news mode). false
    //     = só conteúdo atemporal (marcas que pedem evergreen). Brand-safety é
    //     SEMPRE ativa e NÃO tem toggle (inegociável).
    //   follow_slide_enabled: fechar o carrossel com o slide de convite pra seguir.
    //   reel_voice: preset de voz do reel — 'masculina' | 'feminina'. Null =
    //     padrão do sistema (envs GEMINI_TTS_VOICE / TTS_VOICE_* mandam).
    trendjackingEnabled: boolean('trendjacking_enabled').default(true).notNull(),
    followSlideEnabled: boolean('follow_slide_enabled').default(true).notNull(),
    reelVoice: text('reel_voice'),
    isActive: boolean('is_active').default(true).notNull(),
    regenerationsUsedThisMonth: integer('regenerations_used_this_month').default(0).notNull(),
    regenerationsResetAt: timestamp('regenerations_reset_at'),
    // ── M-53 (Roteirista credit-aware) — orçamento de créditos do Omni Flash ──
    // monthlyCreditBudget: teto de créditos/mês para gerar roteiros de vídeo.
    //   Nullable; default em código = 1000 (DEFAULT_MONTHLY_CREDIT_BUDGET).
    // videosPerMonth: quantos vídeos de avatar o usuário pretende fazer no mês
    //   (~2-3 reels/semana ≈ 10). Divide o orçamento restante entre os vídeos
    //   que faltam fazer. Default em código = 10 (DEFAULT_VIDEOS_PER_MONTH).
    monthlyCreditBudget: integer('monthly_credit_budget'),
    videosPerMonth: integer('videos_per_month'),
    // ── M-114 #comment-to-DM — OPT-IN do funil comentário→direct ──
    // Quando true, o MOTOR (não a IA) appenda a linha determinística de convite
    // ("Comenta LINK que eu te mando o link no direct") à legenda dos posts que
    // TÊM link rastreável real, e o cron comment-dm responde no direct quem
    // comenta a keyword. Default FALSE: nenhuma conta existente entra no funil
    // sem ação explícita do cliente (a promessa só nasce onde a entrega existe).
    // Exige a permissão instagram_manage_messages no OAuth do Instagram — se
    // faltar, o cron loga e segue (falha graciosa), sem quebrar o resto.
    commentDmEnabled: boolean('comment_dm_enabled').default(false).notNull(),
    // ── P-0008/T-05 (Playbook §11.5, §8.17.3; migração 0028) — o bloco do
    // social selling POR CONTA (respostas, comment_dm, pauta_terceiros) e os
    // registros do robô (app_review_aprovada_em, entrega_confirmada_em,
    // papeis_lidos_em, desligado_em...). NULL = comportamento de hoje.
    // Lido e validado por src/engagement/social-selling-config.ts.
    socialSelling: jsonb('social_selling'),
    // ── P-0009/T-02 (Playbook §8.18.3; migração 0029) — o bloco de parâmetros
    // da marca (§8.10 + bloco do produtor). NULL = o robô como hoje. Lido e
    // validado por src/brand/parametros-marca.ts.
    parametrosMarca: jsonb('parametros_marca'),
    // ── M-119c #radar-no-piloto — reels do radar no piloto automático ──
    // Quando true, no dia em que o rodízio escolhe reel e existe candidato 'new'
    // do Radar de Virais (M-111) com vídeo BAIXÁVEL, o motor monta o tweet-reel
    // sozinho (recontextualização por IA + crédito da fonte na legenda) em vez
    // de gerar o reel animado. false = radar só manual (página /radar).
    // Default TRUE (diferente do opt-in do comment-dm): o radar já é restrito ao
    // fundador via env VIRAL_RADAR_USER_ID — sem candidato a coluna é inerte,
    // blast radius mínimo. Kill-switch global por env RADAR_AUTOPILOT no motor.
    radarAutopilotEnabled: boolean('radar_autopilot_enabled').default(true).notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index('social_accounts_user_id_idx').on(t.userId),
    index('social_accounts_platform_idx').on(t.platform),
  ],
);

export const publications = pgTable(
  'publications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    socialAccountId: text('social_account_id')
      .notNull()
      .references(() => socialAccounts.id, { onDelete: 'cascade' }),
    format: text('format').notNull(),
    caption: text('caption'),
    hashtags: text('hashtags'),
    mediaUrl: text('media_url'),
    // M-140 — variante do reel SEM trilha de biblioteca (YouTube recebe esta;
    // o motor resolve por rede via resolvePublishMediaUrl). null = uma variante.
    mediaUrlNoMusic: text('media_url_no_music'),
    // M-204 — variante do reel CORTADA em 59s com a CTA "assista ao reel
    // completo no feed" queimada, para o Story (teto de 60s da Meta; o Reel
    // vai a 15min). null = o reel já cabe no Story e a mediaUrl serve.
    storyMediaUrl: text('story_media_url'),
    // M-204 — duração do reel em segundos (ffprobe na montagem). É o dado que
    // faltava para o guard de 60s do Story funcionar: o M-199 o declarou na
    // interface do publish mas nunca criou a coluna, então o guard nunca
    // disparou e um reel de 67s foi recusado pela Meta em 09/08.
    durationSeconds: real('duration_seconds'),
    // URLs das mídias produzidas, serializadas como JSON array de strings.
    // Nullable: só populado quando format === 'carousel' (precisamos das URLs
    // de cada imagem do carrossel para publicar). image/reel usam mediaUrl (single).
    mediaUrls: text('media_urls'),
    // W-41 (talking-head) — CAPA/thumbnail do reel (manchete dramática sobre
    // imagem IA), 1080x1920. Nullable: só populado quando a flag TALKINGHEAD_COVER
    // está ON e a capa foi gerada com sucesso. Passada como cover_url no
    // createMediaContainer do REELS (fallback gracioso quando ausente).
    coverUrl: text('cover_url'),
    // Textos dos slides do carrossel, serializados como JSON array de strings.
    // Nullable: só populado quando format === 'carousel'.
    slides: text('slides'),
    status: text('status').notNull().default('draft'),
    platformMediaId: text('platform_media_id'),
    publishedAt: timestamp('published_at'),
    scheduledFor: timestamp('scheduled_for'),
    failureReason: text('failure_reason'),
    triggerRunId: text('trigger_run_id'),
    // Fase 12 (NOTIF-01) — marca quando o email de falha foi enviado.
    // Idempotência: o envio só ocorre se for null, e é setado após enviar.
    notificationSentAt: timestamp('notification_sent_at'),
    // ── Fase 3 (Estrategista v3): atribuição editorial ──
    // Qual pilar / etapa de funil / intenção este post serviu (vindo do
    // editorial-planner). Nullable para publicações legadas / sem estratégia.
    pillar: text('pillar'),
    funnelStage: text('funnel_stage'),
    intent: text('intent'),
    // ── Fase 3: métricas de performance coletadas do Instagram ──
    // Populadas pela task collect-insights a partir de platformMediaId.
    // AUD-F5: coluna `impressions` REMOVIDA (depreciada pela Meta na Graph API
    // v22; sempre null, nunca escrita — ver trigger/collect-insights.ts). O
    // DROP COLUMN vive em web/drizzle/0008 (aplicar no Neon antes do deploy).
    reach: integer('reach'),
    likes: integer('likes'),
    comments: integer('comments'),
    saves: integer('saves'),
    shares: integer('shares'),
    // engagementRate = (likes+comments+saves+shares) / max(reach,1).
    engagementRate: real('engagement_rate'),
    metricsCollectedAt: timestamp('metrics_collected_at'),
    // ── M-229 — métricas de REEL (3ª chamada tolerante do collect-insights,
    // flag INSIGHTS_REEL_METRICS): views e tempo médio assistido em ms
    // (ig_reels_avg_watch_time). null = não é reel ou a Meta não devolveu.
    // Migração 0022.
    views: integer('views'),
    avgWatchMs: integer('avg_watch_ms'),
    // ── M-110 #permalink — LINK REAL do post na rede de origem ──
    // Coletado junto das métricas (collect-insights): IG e Threads devolvem o
    // permalink no MESMO GET de campos da mídia (sem chamada extra). O histórico
    // usa este link em vez de MONTAR a URL do platformMediaId (id numérico ≠
    // shortcode do IG → 404). Nullable: só populado após a coleta rodar; posts
    // do YouTube não precisam (a UI deriva youtube.com/shorts/{platformMediaId}).
    permalink: text('permalink'),
    // ── Fase 4 (instrumentação de conversão) ──
    // Short code do link rastreável (/r/<code>) e URL final com UTMs.
    // Populados apenas quando há destinationUrl na estratégia (ex.: fundo).
    shortCode: text('short_code'),
    trackedUrl: text('tracked_url'),
    // ── M-114 #comment-to-DM — KEYWORD do funil comentário→direct ──
    // Palavra que dispara o envio do link no direct (default 'LINK', caps). NULL
    // = post SEM funil DM (conta desligada OU post sem trackedUrl real). Setada
    // deterministicamente pelo MOTOR no enqueue-content, JUNTO com o append da
    // linha de convite na legenda — nunca escrita pela IA. O cron comment-dm só
    // olha posts com dm_keyword NOT NULL + trackedUrl + status published.
    dmKeyword: text('dm_keyword'),
    // ── v4.0 Sprint 2: quality gate (modo 'gate' do autopilot) ──
    // Nota 0-100 dada pela IA ao conteúdo antes de publicar + resumo da
    // avaliação. Null quando o gate não rodou (modo manual/auto).
    qualityScore: integer('quality_score'),
    qualityNotes: text('quality_notes'),
    // ── v4.2: MULTIPLATAFORMA ──
    // JSON array de plataformas-alvo escolhidas na aprovação (ex.:
    // ["instagram","threads"]). Null = ["instagram"] (compat. retroativa).
    // O resultado POR plataforma vive em publication_targets.
    targetPlatforms: text('target_platforms'),
    // ── Fase 15 (M-272) — MARCAS DA MARCA POR POST (Playbook §8.11). Todas
    // opcionais; validadas em src/brand/post-marks.ts (espelho no painel em
    // web/lib/post-marks.ts). Migração 0026.
    // brandLine: demo | noticia | do_zero | por_tras.
    brandLine: text('brand_line'),
    // openingMold: D1 | D2 | N1 | N2 | Z1 | Z2 | P1 | P2 (Playbook §4.2).
    openingMold: text('opening_mold'),
    // seedType: noticia | lancamento | outlier_terceiro | bastidor; seedUrl:
    // endereço ou origem da semente (post viral é semente, nunca fonte — RB03).
    seedType: text('seed_type'),
    seedUrl: text('seed_url'),
    // sourceUrl: fonte PRIMÁRIA que vai na tela e na legenda (RB02).
    sourceUrl: text('source_url'),
    seriesName: text('series_name'),
    episodeNumber: integer('episode_number'),
    // hasAiAvatar: o avatar de IA aparece (vídeo, foto realista ou voz) — liga
    // o rótulo de IA pela API (M-273; RB23, RB53–RB55).
    hasAiAvatar: boolean('has_ai_avatar').notNull().default(false),
    // commercial: nenhum | afiliado | publi | recebido (+ o programa).
    commercial: text('commercial').notNull().default('nenhum'),
    affiliateProgram: text('affiliate_program'),
    // ── P-0008/T-05 (Playbook §8.17.3; migração 0028) — campos do post que o
    // social selling usa (RB76, RB80, RB82 a RB87). A fonte é sourceUrl; o
    // comercial e o programa são commercial e affiliateProgram (Fase 15).
    ferramenta: text('ferramenta'),
    custo: text('custo'),
    capturaEm: timestamp('captura_em', { withTimezone: true }),
    // cta_tipo: link | convite | comenta_area | segue (uma chamada só, §5.4).
    ctaTipo: text('cta_tipo'),
    // dm_material: o que a DM entrega ("o link da Submagic"); sem ele, sem convite.
    dmMaterial: text('dm_material'),
    // dm_confirmacao: o post de confirmação da entrega (RB82, RB83).
    dmConfirmacao: boolean('dm_confirmacao').notNull().default(false),
    // ── P-0009/T-02 (Playbook §8.18.4; migração 0029) — marcas do produtor.
    // origem: 'produtor' ou nulo (manual, tweet-reel e geradores antigos).
    origem: text('origem'),
    pautaId: text('pauta_id'),
    capturas: jsonb('capturas'),
    conferenciaMarca: jsonb('conferencia_marca'),
    marcasVideo: jsonb('marcas_video'),
    marcasImagem: jsonb('marcas_imagem'),
    faseVideo: text('fase_video'),
    vozLigada: boolean('voz_ligada'),
    vozId: text('voz_id'),
    aiLabelRequired: boolean('ai_label_required').notNull().default(false),
    // ── P-0009 (migração 0030) — o PORTÃO DO REVISOR (decisão do dono de
    // 06/12/2026). aguardando | aprovado | devolvido | expirado; NULL = fora do
    // portão (posts antigos e de clientes). Só publica o produtor com 'aprovado'.
    revisao: text('revisao'),
    revisaoPor: text('revisao_por'),
    revisaoEm: timestamp('revisao_em', { withTimezone: true }),
    revisaoMotivo: text('revisao_motivo'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index('publications_user_id_idx').on(t.userId),
    index('publications_social_account_id_idx').on(t.socialAccountId),
    index('publications_status_idx').on(t.status),
    index('publications_scheduled_for_idx').on(t.scheduledFor),
    index('publications_short_code_idx').on(t.shortCode),
    // I-12 — cobre as queries quentes do painel (fila/histórico por usuário).
    index('publications_user_status_idx').on(t.userId, t.status),
    // AUD-F5 — query quente do publish-approved no motor (status='approved' AND
    // (scheduled_for IS NULL OR scheduled_for <= now)). Migração 0008.
    index('publications_status_scheduled_idx').on(t.status, t.scheduledFor),
    // W-62 — histórico por usuário (ORDER BY created_at DESC) e insights por
    // usuário/status/janela de publicação. Migração 0022.
    index('publications_user_created_idx').on(t.userId, t.createdAt.desc()),
    index('publications_user_status_published_idx').on(
      t.userId,
      t.status,
      t.publishedAt,
    ),
  ],
);

// ============================================================
// v4.2 — DESTINOS MULTIPLATAFORMA POR PUBLICAÇÃO
// Uma linha por (publicação, plataforma): status independente, mediaId e
// motivo de falha POR REDE — uma rede falhar não derruba as outras.
// status: 'pending' | 'published' | 'failed' | 'skipped'
// ============================================================

export const publicationTargets = pgTable(
  'publication_targets',
  {
    id: text('id').primaryKey(),
    publicationId: text('publication_id')
      .notNull()
      .references(() => publications.id, { onDelete: 'cascade' }),
    platform: text('platform').notNull(),
    status: text('status').notNull().default('pending'),
    platformMediaId: text('platform_media_id'),
    failureReason: text('failure_reason'),
    publishedAt: timestamp('published_at'),
    // M-229 — métricas POR REDE (ex.: Threads num post multi-rede, cujas
    // colunas de publications ficam com o IG). null = não coletado. Migração 0022.
    reach: integer('reach'),
    likes: integer('likes'),
    comments: integer('comments'),
    shares: integer('shares'),
    // Fase 15 (M-273) — rótulo de IA pela API: enviado no container (null =
    // post sem avatar, nada a enviar) e o que a rede devolveu na leitura:
    // ok | falso | nao_verificavel. Migração 0026.
    aiLabelSent: boolean('ai_label_sent'),
    aiLabelCheck: text('ai_label_check'),
    aiLabelCheckedAt: timestamp('ai_label_checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('publication_targets_pub_platform_idx').on(
      t.publicationId,
      t.platform,
    ),
    index('publication_targets_publication_idx').on(t.publicationId),
  ],
);

// ============================================================
// v4.5 (M-40) — SNAPSHOTS DIÁRIOS DE SEGUIDORES
// O collect-insights grava 1 foto/dia do followers_count por conta —
// alimenta "novos seguidores" no relatório semanal e futuras correlações
// (post X → salto de seguidores).
// ============================================================

export const followerSnapshots = pgTable(
  'follower_snapshots',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id')
      .notNull()
      .references(() => socialAccounts.id, { onDelete: 'cascade' }),
    followers: integer('followers').notNull(),
    /** YYYY-MM-DD (UTC) — 1 snapshot por conta/dia. */
    capturedDate: text('captured_date').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('follower_snapshots_account_date_idx').on(
      t.socialAccountId,
      t.capturedDate,
    ),
  ],
);

// ============================================================
// v4.5 (M-39) — MEMÓRIA ANTI-REPETIÇÃO DE CENAS
// O motor registra cada asset visual usado (foto/b-roll do banco de
// imagens) e o exclui das seleções por uma janela de dias — garante que
// o perfil não repita as mesmas cenas como conteúdo genérico.
// ============================================================

export const mediaUsage = pgTable(
  'media_usage',
  {
    id: text('id').primaryKey(),
    /** 'pixabay-photo' | 'pixabay-video' */
    provider: text('provider').notNull(),
    /** ID do asset no provedor. */
    assetId: text('asset_id').notNull(),
    niche: text('niche'),
    usedAt: timestamp('used_at').defaultNow().notNull(),
  },
  (t) => [
    index('media_usage_provider_used_idx').on(t.provider, t.usedAt),
    index('media_usage_asset_idx').on(t.assetId),
    // AUD-F5 — índice COVERING da checagem anti-repetição (getRecentAssetIds no
    // motor: WHERE provider=? AND used_at>=? SELECT asset_id → index-only scan).
    // Nome distinto do 2-col acima para evitar colisão. Migração 0008.
    index('media_usage_provider_used_asset_idx').on(
      t.provider,
      t.usedAt,
      t.assetId,
    ),
  ],
);

// ============================================================
// v4.0 Sprint 3 — RESPOSTAS AUTOMÁTICAS A COMENTÁRIOS
// Idempotência do reply-comments: cada comentário do Instagram é
// processado UMA vez (uniqueIndex em commentId). status:
//   'replied' → resposta publicada | 'skipped' → IA decidiu não responder
// ============================================================

export const commentReplies = pgTable(
  'comment_replies',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id')
      .notNull()
      .references(() => socialAccounts.id, { onDelete: 'cascade' }),
    publicationId: text('publication_id'),
    /** ID do comentário no Instagram (Graph API). */
    commentId: text('comment_id').notNull(),
    commentText: text('comment_text'),
    commentUsername: text('comment_username'),
    /** Texto da resposta publicada (null quando status='skipped'). */
    replyText: text('reply_text'),
    status: text('status').notNull().default('replied'),
    // ── P-0008/T-05 (RB72, RB77, RB78, RB80, RB103; migração 0028). Status
    // novos no mesmo texto: silencio | conferir_fonte | ao_dono.
    intencao: text('intencao'),
    motorUsado: text('motor_usado'),
    templateId: text('template_id'),
    conferencia: text('conferencia'),
    area: text('area'),
    replyCommentId: text('reply_comment_id'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('comment_replies_comment_id_idx').on(t.commentId),
    index('comment_replies_account_idx').on(t.socialAccountId),
  ],
);

// ============================================================
// M-114 #comment-to-DM — IDEMPOTÊNCIA DO FUNIL COMENTÁRIO→DIRECT (dm_replies)
// Mesmo padrão do comment_replies: cada comentário que casa a keyword é
// atendido UMA vez (uniqueIndex em commentId). O cron comment-dm consulta esta
// tabela antes de mandar o direct — comentário já com linha aqui NÃO recebe
// segundo DM. status:
//   'sent'   → private reply enviado com sucesso (link no direct)
//   'failed' → falha ao enviar (fail_reason, meta_code e meta_subcode).
// P-0008/T-04 (D1, D2, D9): a linha nasce como 'enviando' ANTES do envio e
// vira 'sent' ou 'failed'; QUALQUER linha exclui o comentário de novo envio;
// 'enviando' com mais de 1 h vira 'incerto' (nunca reenvia).
// ============================================================

export const dmReplies = pgTable(
  'dm_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** ID do comentário no Instagram — trava de idempotência (1 DM por comentário). */
    commentId: text('comment_id').notNull().unique(),
    publicationId: text('publication_id').notNull(),
    userId: text('user_id').notNull(),
    /** 'enviando' (reserva antes do envio) | 'sent' | 'failed' | 'incerto' (P-0008, D2/D9) */
    status: text('status').notNull(),
    /** Motivo da falha legível (null quando status='sent'). */
    failReason: text('fail_reason'),
    // sent_at: quando a linha nasceu (desde o P-0008, a hora da RESERVA,
    // antes do envio; a D9 usa esta hora para achar reservas antigas).
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
    // ── P-0008/T-04 (Playbook §8.17.1; migração 0027) ──
    // D4 — os dois ids que a Meta devolve, separados (nunca um no lugar do
    // outro): message_id só vem do campo message_id da resposta.
    messageId: text('message_id'),
    recipientIgsid: text('recipient_igsid'),
    commentUsername: text('comment_username'),
    // D3/D5 — código e subcódigo do erro da Meta (null quando não houve erro).
    metaCode: integer('meta_code'),
    metaSubcode: integer('meta_subcode'),
    // Passos 5 e 6 (RB83, RB88, RB103) — ainda sem uso no passo 3.
    templateId: text('template_id'),
    publicReplyText: text('public_reply_text'),
    publicReplyId: text('public_reply_id'),
    publicReplyStatus: text('public_reply_status'),
    conferencia: text('conferencia'),
  },
  (t) => [
    index('dm_replies_publication_idx').on(t.publicationId),
    // D9 — varredura das reservas 'enviando' antigas.
    index('dm_replies_status_sent_at_idx').on(t.status, t.sentAt),
  ],
);

// ============================================================
// M-53 — ROTEIROS DE VÍDEO (video_scripts)
// Cada linha é um roteiro gerado pelo Roteirista credit-aware (Omni Flash).
// payload guarda o objeto VideoScript completo (cenas + ferramentas) como
// JSON string. creditsEstimated alimenta a contabilidade mensal de créditos
// (remaining = monthlyCreditBudget - soma do mês civil atual).
// ============================================================

export const videoScripts = pgTable(
  'video_scripts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Nullable: o roteiro pode ser gerado sem amarrar a uma conta específica.
    socialAccountId: text('social_account_id').references(
      () => socialAccounts.id,
      { onDelete: 'set null' },
    ),
    topic: text('topic').notNull(),
    // Roteirista v2 — formato editorial usado (rotação determinística na task):
    // 'ferramentas' | 'tutorial' | 'erro' | 'mito' | 'noticia'. Default cobre
    // linhas legadas (todas eram "ferramentas").
    format: text('format').default('ferramentas').notNull(),
    sceneCount: integer('scene_count').notNull(),
    sceneDurationS: integer('scene_duration_s').notNull(),
    creditsEstimated: integer('credits_estimated').notNull(),
    // JSON string do objeto VideoScript completo (cenas + ferramentas).
    payload: text('payload').notNull(),
    // ── Roteirista v2 (MELHORIA 4) — contador de créditos "esperto" ──
    // used: marca quando o roteiro foi de fato USADO (virou vídeo). SÓ roteiros
    //   used=true descontam o orçamento mensal. usedAt: quando foi marcado.
    used: boolean('used').default(false).notNull(),
    usedAt: timestamp('used_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('video_scripts_user_id_idx').on(t.userId),
    index('video_scripts_social_account_id_idx').on(t.socialAccountId),
    // Cobre a contabilidade de créditos do mês civil (por usuário + data).
    index('video_scripts_user_created_idx').on(t.userId, t.createdAt),
  ],
);

// ============================================================
// TABELA DE BILLING (subscriptions) — Fase 11
// Um usuário tem uma subscription (índice unique em userId).
// ============================================================

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    plan: text('plan').notNull().default('trial'),
    status: text('status').notNull().default('trialing'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    currentPeriodEnd: timestamp('current_period_end'),
    trialEndsAt: timestamp('trial_ends_at'),
    // Fase 12 (NOTIF-02) — marca quando o lembrete de fim de trial foi enviado.
    // Idempotência: impede reenvio do email "trial expirando".
    trialReminderSentAt: timestamp('trial_reminder_sent_at'),
    // AUD-F4 — GUARD DE ORDEM do webhook do Stripe. Carimba o `event.created`
    // (epoch→Date) do ÚLTIMO evento do Stripe QUE FOI APLICADO nesta linha.
    // O Stripe NÃO garante ordem de entrega: um `subscription.updated` atrasado
    // pode chegar DEPOIS de um `subscription.deleted`. Sem este carimbo o evento
    // velho sobrescreveria 'canceled'→'active' e o paywall vazaria. Nullable:
    // linhas legadas / criadas no trial ainda não receberam nenhum evento.
    // AUD-F5: o espelho do motor (src/db/schema.ts) reproduz esta coluna também
    // (política de espelho 1:1 validada por scripts/check-schema-drift.mjs),
    // ainda que o motor só LEIA status/trialEndsAt.
    lastStripeEventAt: timestamp('last_stripe_event_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    uniqueIndex('subscriptions_user_id_idx').on(t.userId),
    // W-62 — o webhook do Stripe localiza a assinatura por este id. Migração 0022.
    index('subscriptions_stripe_subscription_id_idx').on(t.stripeSubscriptionId),
  ],
);

// ============================================================
// AUD-F4 — DEDUPE DE EVENTOS DO WEBHOOK DO STRIPE (stripe_webhook_events)
// O Stripe REENVIA o MESMO webhook (mesmo event.id) em qualquer resposta
// não-2xx OU por retry de rede — reprocessar cobra/cancela em duplicidade.
// Cada event.id é registrado UMA vez (id = PK). O INSERT com
// onConflictDoNothing().returning() é a trava atômica: linha voltou = 1º
// processamento (segue); nada voltou = duplicado (retorna 200 e ignora).
// Web-only: o motor NÃO lê esta tabela, portanto NÃO há espelho em
// src/db/schema.ts.
// ============================================================

export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  // event.id do Stripe (ex.: "evt_1Abc..."). PK = trava de idempotência.
  id: text('id').primaryKey(),
  // event.type (ex.: "customer.subscription.updated") — para auditoria/debug.
  type: text('type').notNull(),
  // event.created do Stripe (epoch→Date). Guardado para diagnóstico de ordem.
  eventCreatedAt: timestamp('event_created_at').notNull(),
  // Quando ESTE serviço registrou o evento (não é o created do Stripe).
  processedAt: timestamp('processed_at').defaultNow().notNull(),
});

// ============================================================
// TABELA DE ESTRATÉGIA (brand_strategies) — Fase 1A "Estrategista Digital"
// Um usuário tem UMA estratégia de marca (índice unique em userId no MVP).
// briefing e strategy são strings JSON (respostas cruas / estratégia sintetizada).
// ============================================================

export const brandStrategies = pgTable(
  'brand_strategies',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // JSON string das respostas do briefing (7 blocos de texto livre).
    briefing: text('briefing'),
    // JSON string da estratégia sintetizada pela IA. Nullable até gerar.
    strategy: text('strategy'),
    // 'draft' | 'active'
    status: text('status').notNull().default('draft'),
    // W-62 — teto de gerações de estratégia por janela (custo de IA):
    // gerações feitas na janela corrente e o início dela. Migração 0022.
    genCount: integer('gen_count').default(0).notNull(),
    genWindowStart: timestamp('gen_window_start', { withTimezone: true }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [uniqueIndex('brand_strategies_user_id_idx').on(t.userId)],
);

// ============================================================
// TABELA DE INTELIGÊNCIA DE MERCADO (market_intel) — Fase 2
// Cache diário de "pulso de mercado" por nicho: ângulos/tendências
// oportunas geradas pela IA, reaproveitadas por todas as contas do
// mesmo nicho no mesmo dia (1 chamada de IA por nicho/dia).
// brief é string JSON (MarketBrief — ver src/intelligence/market-intel.ts).
// ============================================================

export const marketIntel = pgTable(
  'market_intel',
  {
    id: text('id').primaryKey(),
    niche: text('niche').notNull(),
    // Data do brief no formato YYYY-MM-DD (UTC).
    briefDate: text('brief_date').notNull(),
    // JSON string do MarketBrief sintetizado pela IA.
    brief: text('brief').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [uniqueIndex('market_intel_niche_date_idx').on(t.niche, t.briefDate)],
);

// ============================================================
// TABELA DE CLIQUES (link_clicks) — Fase 4 (conversão/funil)
// Registra cada acesso ao redirecionador /r/<code>. Permite atribuir
// cliques a uma publicação/pilar/etapa e medir o funil pós-post.
// Sem PII: ipHash é um hash, não o IP cru.
// ============================================================

export const linkClicks = pgTable(
  'link_clicks',
  {
    id: text('id').primaryKey(),
    shortCode: text('short_code').notNull(),
    publicationId: text('publication_id'),
    userId: text('user_id'),
    socialAccountId: text('social_account_id'),
    referrer: text('referrer'),
    userAgent: text('user_agent'),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (t) => [
    index('link_clicks_short_code_idx').on(t.shortCode),
    index('link_clicks_publication_id_idx').on(t.publicationId),
    index('link_clicks_user_id_idx').on(t.userId),
    // I-12 — janelas temporais (relatório semanal, funil de conversão).
    index('link_clicks_created_at_idx').on(t.createdAt),
  ],
);

// ============================================================
// M-111 — RADAR DE VIRAIS (viral_candidates)
// Descoberta automática diária de vídeos virais de IA prontos pra
// RECONTEXTUALIZAR (tweet-reel). Cada linha é um CANDIDATO achado pelo radar
// (Reddit JSON / YouTube Data — ambos de graça).
//
// SEGURANÇA EDITORIAL (inegociável): conteúdo de TERCEIROS NUNCA é publicado
// automaticamente. O radar só DESCOBRE e enfileira candidatos 'new'; virar
// reel exige ação humana no painel (o assemble-tweet-reel roda sob aprovação),
// e a publicação resultante entra como 'pending'. A fonte é creditada na
// legenda quando identificável (source_url/author).
//
// status: 'new' (recém-descoberto, aguardando triagem humana)
//       | 'building' (humano mandou montar o reel)
//       | 'used' (virou uma publication)
//       | 'dismissed' (descartado — manual ou expirado pelo cap)
//       | 'failed' (falha ao resolver/baixar a mídia; ver fail_reason)
// ============================================================

export const viralCandidates = pgTable(
  'viral_candidates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Dono do radar (a quem este candidato pertence). v1: só o fundador roda o
    // radar (env VIRAL_RADAR_USER_ID) — nenhuma coluna nova por conta ainda.
    userId: text('user_id').notNull(),
    // 'reddit' | 'youtube' | 'manual'
    sourcePlatform: text('source_platform').notNull(),
    // Link da fonte (permalink do Reddit / watch?v= do YouTube) — creditado na
    // legenda quando identificável. É a CHAVE DE DEDUP (skip se já existe).
    sourceUrl: text('source_url').notNull(),
    // MP4 direto quando conhecido (fallback_url do Reddit). null = precisa
    // resolver depois (YouTube: download fica pro futuro; o card linka a fonte).
    videoUrl: text('video_url'),
    // Trilha DASH separada do Reddit (o fallback_url do vídeo vem SEM áudio),
    // se derivável. null quando não há/aplicável.
    audioUrl: text('audio_url'),
    title: text('title'),
    // Autor da fonte: 'u/fulano' (Reddit) ou nome do canal (YouTube).
    author: text('author'),
    // Upvotes (Reddit) / views (YouTube) — sinal de viralização.
    score: integer('score').default(0),
    thumbnailUrl: text('thumbnail_url'),
    // Recontextualização PT-BR sugerida pela IA (frase do tweet-reel). Pode
    // ficar null sob 429 do Gemini — o painel deixa o humano escrever.
    suggestedPhrase: text('suggested_phrase'),
    // M-159 — opinião do juiz quando NÃO gera a frase: o card mostra a nota
    // ("conexão fraca com o nicho porque X") e o humano decide. Nunca recusa
    // em silêncio. Limpa quando uma frase é gravada.
    judgeNote: text('judge_note'),
    status: text('status').notNull().default('new'),
    // Motivo da falha/descarte legível (ex.: 'expirado', erro de download).
    failReason: text('fail_reason'),
    // Preenchido quando o candidato vira uma publication (rastreabilidade).
    usedPublicationId: text('used_publication_id'),
    discoveredAt: timestamp('discovered_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Query quente do painel: candidatos de um usuário por status, mais
    // recentes primeiro (fila de triagem + aplicação do cap por idade).
    index('viral_candidates_user_status_discovered_idx').on(
      t.userId,
      t.status,
      t.discoveredAt,
    ),
    // Dedup no BANCO (review M-111): corrida entre runs/manual não duplica.
    uniqueIndex('viral_candidates_user_source_url_idx').on(
      t.userId,
      t.sourceUrl,
    ),
  ],
);

// ============================================================
// M-182 — PAUTA DE COMENTÁRIOS (comment_drafts)
// Motor descobre posts em alta do nicho, escreve um rascunho de comentário
// e entrega aqui. O FUNDADOR lê, ajusta, COPIA e comenta MANUALMENTE na rede.
// A automação de comentário é proibida pela Meta (shadowban): o Postador
// NUNCA comenta por ele — este produto é uma PAUTA, não um bot.
//
// status: 'new'       → rascunho novo, aguardando a rotina diária
//       | 'used'      → copiado e usado (marcado via server action)
//       | 'dismissed' → dispensado pelo fundador
// ============================================================

export const commentDrafts = pgTable(
  'comment_drafts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Dono da pauta — todos os dados são particionados por usuário (IDOR).
    userId: text('user_id').notNull(),
    // Conta social vinculada (o nicho da conta orienta a descoberta).
    socialAccountId: text('social_account_id').notNull(),
    // 'instagram' | 'x' — rede onde o post-fonte foi encontrado.
    sourcePlatform: text('source_platform').notNull(),
    // Link do post original (creditado na pauta; o fundador abre pra comentar).
    sourceUrl: text('source_url').notNull(),
    // @autor do post-fonte (ex.: '@diegoalmeida.ia').
    sourceAuthor: text('source_author'),
    // Título/trecho do post original (para contexto no card).
    sourceTitle: text('source_title'),
    // Curtidas do post-fonte (sinal de engajamento que justifica comentar).
    sourceLikes: integer('source_likes'),
    // Comentários do post-fonte.
    sourceComments: integer('source_comments'),
    // Thumbnail do post-fonte (imagem de capa do carrossel ou frame do reel).
    thumbnailUrl: text('thumbnail_url'),
    // Rascunho de comentário escrito pela IA — editável no card.
    // Regra de produto (M-182): comentário que agrega. Nunca "top!", nunca @.
    commentDraft: text('comment_draft').notNull(),
    // 'new' | 'used' | 'dismissed'
    status: text('status').notNull().default('new'),
    // Quando o rascunho foi copiado+usado (null enquanto 'new'/'dismissed').
    usedAt: timestamp('used_at', { withTimezone: true }),
    // Quando o motor descobriu este post — ordena a pauta diária.
    discoveredAt: timestamp('discovered_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Query quente da pauta: rascunhos 'new' do usuário, mais recentes/engajados.
    index('comment_drafts_user_status_discovered_idx').on(
      t.userId,
      t.status,
      t.discoveredAt,
    ),
    // Dedup: o motor não duplica o mesmo post-fonte pra um mesmo usuário.
    uniqueIndex('comment_drafts_user_source_url_idx').on(t.userId, t.sourceUrl),
  ],
);

// ============================================================
// M-183 — PERFIS DESCOBERTOS PARA A PAUTA DE COMENTÁRIOS (comment_targets)
// O motor descobre e valida perfis-alvo do nicho via Gemini + business_discovery
// 1× por semana. A pauta diária usa estes perfis sem curadoria manual.
// HONESTIDADE: só entra handle validado pela API real.
// status: 'active' (em uso) | 'rejected' (reprovado ou inativo)
// ============================================================

export const commentTargets = pgTable(
  'comment_targets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Dono da pauta — todos os dados são particionados por usuário (IDOR).
    userId: text('user_id').notNull(),
    // Rede social: 'instagram' por ora.
    platform: text('platform').notNull().default('instagram'),
    // @handle sem o @ (ex.: 'rowancheung').
    username: text('username').notNull(),
    // Seguidores no momento da descoberta/validação.
    followers: integer('followers'),
    // 'active' (aprovado e em uso) | 'rejected' (reprovado).
    status: text('status').notNull().default('active'),
    // Motivo de rejeição (legível; null quando status='active').
    reason: text('reason'),
    // Quando o motor descobriu este perfil.
    discoveredAt: timestamp('discovered_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Quando a descoberta/validação rodou pela última vez (controle semanal).
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Dedup: o mesmo handle não entra duas vezes pro mesmo usuário/plataforma.
    uniqueIndex('comment_targets_user_platform_username_idx').on(
      t.userId,
      t.platform,
      t.username,
    ),
    index('comment_targets_user_status_idx').on(t.userId, t.status),
  ],
);

// Tipos inferidos
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Session = typeof sessions.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Verification = typeof verifications.$inferSelect;
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type NewSocialAccount = typeof socialAccounts.$inferInsert;
export type Publication = typeof publications.$inferSelect;
export type NewPublication = typeof publications.$inferInsert;
// 'publishing' = status TRANSITÓRIO do motor (claim anti-duplicação no
// publish-approved): a linha foi reservada e está sendo enviada ao Instagram.
export type PublicationStatus =
  | 'draft'
  | 'pending'
  | 'approved'
  | 'publishing'
  | 'published'
  | 'failed'
  // W-36 — placeholder durável: o post está sendo regenerado IN-PLACE (o motor
  // reescreve a mesma linha). Vira 'pending'/'approved' quando termina.
  | 'regenerating';
export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type StripeWebhookEvent = typeof stripeWebhookEvents.$inferSelect;
export type NewStripeWebhookEvent = typeof stripeWebhookEvents.$inferInsert;
export type BrandStrategy = typeof brandStrategies.$inferSelect;
export type NewBrandStrategy = typeof brandStrategies.$inferInsert;
export type BrandStrategyStatus = 'draft' | 'active';
export type MarketIntel = typeof marketIntel.$inferSelect;
export type NewMarketIntel = typeof marketIntel.$inferInsert;
export type LinkClick = typeof linkClicks.$inferSelect;
export type NewLinkClick = typeof linkClicks.$inferInsert;
export type VideoScript = typeof videoScripts.$inferSelect;
export type NewVideoScript = typeof videoScripts.$inferInsert;
// M-114 — funil comentário→direct.
export type DmReply = typeof dmReplies.$inferSelect;
export type NewDmReply = typeof dmReplies.$inferInsert;
export type DmReplyStatus = 'sent' | 'failed';
export type ViralCandidate = typeof viralCandidates.$inferSelect;
export type NewViralCandidate = typeof viralCandidates.$inferInsert;
// M-111 — status do candidato do radar (ver comentário da tabela).
export type ViralCandidateStatus =
  | 'new'
  | 'building'
  | 'used'
  | 'dismissed'
  | 'failed';
// M-183 — Perfis descobertos para a pauta de comentários.
export type CommentTarget = typeof commentTargets.$inferSelect;
export type NewCommentTarget = typeof commentTargets.$inferInsert;
export type CommentTargetStatus = 'active' | 'rejected';
// M-182 — Pauta de comentários.
export type CommentDraft = typeof commentDrafts.$inferSelect;
export type NewCommentDraft = typeof commentDrafts.$inferInsert;
export type CommentDraftStatus = 'new' | 'used' | 'dismissed';

// ============================================================
// M-192 — TELEMETRIA DO ENQUEUE (enqueue_runs + enqueue_run_slots)
//
// Problema (31/07/2026): motor sem publicar é detectado apenas quando o
// fundador repara — o único registro fica nos logs do Trigger.dev, que exige
// credencial de produção. A causa (rodízio caindo em formatos desligados)
// passou despercebida por dias.
//
// Solução: cada execução do cron grava o cabeçalho (enqueue_runs) e o detalhe
// de CADA slot (enqueue_run_slots), com o MOTIVO LEGÍVEL em PT-BR quando o
// slot ficou vazio. O painel e qualquer SELECT SQL alcançam esses dados sem
// precisar de acesso ao Trigger.
//
// Retenção: 30 dias (limpeza best-effort no próprio cron, antes de gravar).
// Inserção: best-effort — falha na telemetria nunca para o enqueue.
// ============================================================

export const enqueueRuns = pgTable(
  'enqueue_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Conta social que foi processada (pode ser null quando o run está no nível
    // global, antes de entrar no loop de contas — ex.: erro de query inicial).
    socialAccountId: text('social_account_id').notNull(),
    // Dono da conta.
    userId: text('user_id').notNull(),
    // Quando o enqueue rodou (UTC).
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    // Quantos slots foram PLANEJADOS para este run (tamanho de publishTimes).
    slotsPlanned: integer('slots_planned').notNull().default(0),
    // Quantos slots viraram publication de fato (enqueued++ no loop).
    slotsEnqueued: integer('slots_enqueued').notNull().default(0),
    // Motivo pelo qual a CONTA foi pulada inteiramente (null = não foi pulada).
    // Ex.: "sem plano ativo", "fora dos dias da agenda", "ClientConfig inválido".
    skipReason: text('skip_reason'),
  },
  (t) => [
    // Query quente: runs recentes de uma conta (painel / diagnóstico SQL).
    index('enqueue_runs_account_ran_idx').on(t.socialAccountId, t.ranAt),
    // Query quente: runs recentes de um usuário.
    index('enqueue_runs_user_ran_idx').on(t.userId, t.ranAt),
  ],
);

export const enqueueRunSlots = pgTable(
  'enqueue_run_slots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // FK lógica para enqueue_runs (sem constraint FK para zero risco de deadlock
    // durante a limpeza; a integridade é garantida pela lógica da aplicação).
    runId: uuid('run_id').notNull(),
    // Horário que este slot deveria publicar (UTC).
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    // Formato que o rodízio sorteou: 'image' | 'carousel' | 'video'.
    // Null quando o slot foi pulado por slot ocupado (sem sorteio).
    formatPicked: text('format_picked'),
    // Lane que SERVIU o slot:
    //   'tweet-reel'       → radar-autopilot (M-119c)
    //   'tweet-print'      → radar-print (M-167)
    //   'carousel-radar'   → radar-carousel (M-179)
    //   'geracao-normal'   → enqueue-content (geração IA do zero)
    //   'slot-ocupado'     → janela já ocupada por post agendado (M-138)
    //   'vazio'            → nenhuma lane serviu (ver emptyReason)
    laneUsed: text('lane_used'),
    // Motivo legível em PT-BR quando laneUsed = 'vazio' ou 'slot-ocupado'.
    // É o coração desta feature: permite diagnóstico sem acessar logs do Trigger.
    emptyReason: text('empty_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Query quente: todos os slots de um run (join para diagnóstico detalhado).
    index('enqueue_run_slots_run_idx').on(t.runId),
  ],
);

export type EnqueueRun = typeof enqueueRuns.$inferSelect;
export type NewEnqueueRun = typeof enqueueRuns.$inferInsert;
export type EnqueueRunSlot = typeof enqueueRunSlots.$inferSelect;
export type NewEnqueueRunSlot = typeof enqueueRunSlots.$inferInsert;
// Lane que serviu o slot — vocabulário canônico usado pelo motor e pelo painel.
export type EnqueueLane =
  | 'tweet-reel'
  | 'tweet-print'
  | 'carousel-radar'
  | 'geracao-normal'
  | 'slot-ocupado'
  // P-0009/T-04 (OR5) — a vaga reservada pelo produtor (carrossel Demo)
  | 'produtor'
  | 'vazio';

// ============================================================
// M-209 — LOG DE ALERTAS (system_alerts).
// O motor ESCREVE (watchdog, daily-guard, send-weekly-report, collect-insights,
// publish-approved); o painel LÊ (card "Alertas" no dashboard).
//
// Por que existe: o Resend rejeitava todo e-mail com 403 (domínio não
// verificado) e NENHUM alerta chegou ao dono em 9 semanas — sem que nada no
// produto mostrasse isso. A regra: o alerta é GRAVADO antes de qualquer
// tentativa de entrega; a entrega é best-effort e registra como foi.
// Espelhado em src/db/schema.ts (motor) — manter em sincronia.
// ============================================================
export const systemAlerts = pgTable(
  'system_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    // Dono a quem o alerta diz respeito (null = operacional/global).
    userId: text('user_id'),
    // Quem gerou: 'watchdog' | 'daily-guard' | 'send-weekly-report' | ...
    source: text('source').notNull(),
    // 'info' | 'warn' | 'error'
    severity: text('severity').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    // 'domain' (remetente próprio) | 'sandbox' (onboarding@resend.dev) | null.
    deliveredVia: text('delivered_via'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    // Motivo da não-entrega.
    error: text('error'),
  },
  (t) => [
    index('system_alerts_created_idx').on(t.createdAt),
    index('system_alerts_user_created_idx').on(t.userId, t.createdAt),
  ],
);

export type SystemAlert = typeof systemAlerts.$inferSelect;
export type NewSystemAlert = typeof systemAlerts.$inferInsert;

// ============================================================
// M-213 — TELEMETRIA DO RADAR (radar_runs): uma linha por execução do
// discover-viral-clips (cron, resgate da guarda ou manual). Separa "rodou e
// achou 0" de "não rodou" — em 9 de 22 dias o radar inseriu 0 candidatos e
// o dado não permitia dizer qual dos dois aconteceu.
// Espelhado em src/db/schema.ts (motor) — manter em sincronia.
// ============================================================
export const radarRuns = pgTable(
  'radar_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    userId: text('user_id').notNull(),
    // 'cron' | 'guard' | 'manual'
    trigger: text('trigger').notNull(),
    seed: integer('seed'),
    seedOffset: integer('seed_offset').notNull().default(0),
    found: integer('found').notNull().default(0),
    rejectedHeuristic: integer('rejected_heuristic').notNull().default(0),
    deduped: integer('deduped').notNull().default(0),
    rejectedJudge: integer('rejected_judge').notNull().default(0),
    inserted: integer('inserted').notNull().default(0),
    expired: integer('expired').notNull().default(0),
    durationMs: integer('duration_ms'),
    error: text('error'),
  },
  (t) => [index('radar_runs_user_ran_idx').on(t.userId, t.ranAt)],
);

export type RadarRun = typeof radarRuns.$inferSelect;
export type NewRadarRun = typeof radarRuns.$inferInsert;

// ============================================================
// M-244 — CRESCIMENTO DIA A DIA (account_metrics_daily).
// Insights da CONTA na Graph API por dia BRT (alcance, views, contas que
// interagiram…), recoletados enquanto a Meta consolida (até 48 h).
// Seguidores por dia continuam em follower_snapshots.
// Espelhado em src/db/schema.ts (motor) — manter em sincronia.
// ============================================================
export const accountMetricsDaily = pgTable(
  'account_metrics_daily',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    socialAccountId: text('social_account_id').notNull(),
    /** Dia BRT, 'YYYY-MM-DD'. */
    day: text('day').notNull(),
    reach: integer('reach'),
    views: integer('views'),
    accountsEngaged: integer('accounts_engaged'),
    totalInteractions: integer('total_interactions'),
    likes: integer('likes'),
    comments: integer('comments'),
    shares: integer('shares'),
    saves: integer('saves'),
    collectedAt: timestamp('collected_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('account_metrics_daily_account_day_idx').on(t.socialAccountId, t.day)],
);

export type AccountMetricsDaily = typeof accountMetricsDaily.$inferSelect;

// ============================================================
// Fase 14 (1b, revisão) — MEMÓRIA DA VARREDURA DO X (x_watchlist_sweeps): uma
// linha por varredura da watchlist do dono do radar. É o que deixa uma
// varredura saber da anterior: quais contas ficaram sem leitura (entram
// primeiro na seguinte), se a completa do dia já rodou e qual é a rodada.
// Só o motor escreve e lê (src/intelligence/x-watchlist.ts); serve também
// para medir a duração real da leitura por varredura.
// Espelhado em src/db/schema.ts (motor) — manter em sincronia.
// ============================================================
export const xWatchlistSweeps = pgTable(
  'x_watchlist_sweeps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ranAt: timestamp('ran_at', { withTimezone: true }).defaultNow().notNull(),
    userId: text('user_id').notNull(),
    // true = varredura completa (a 1ª do dia); false = de rodízio.
    fullSweep: boolean('full_sweep').notNull(),
    seed: integer('seed'),
    // Contas planejadas, contas lidas e candidatos que a leitura rendeu.
    accounts: integer('accounts').notNull().default(0),
    accountsRead: integer('accounts_read').notNull().default(0),
    candidates: integer('candidates').notNull().default(0),
    durationMs: integer('duration_ms'),
    // Resumo da leitura (por passada e por endpoint) — a mesma linha do log.
    summary: text('summary'),
    // JSON com os handles sem leitura, na ordem em que entram na seguinte.
    pending: text('pending').notNull().default('[]'),
  },
  (t) => [index('x_watchlist_sweeps_user_ran_idx').on(t.userId, t.ranAt)],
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
// Por que tabela à parte: viral_candidates não pode ganhar coluna — há leitura
// sem lista de colunas (painel e motor) e o Drizzle lista todas as colunas em
// todo INSERT; coluna nova quebraria tudo se o deploy chegasse antes da
// migration. Aqui o motor lê e grava sempre em try/catch
// (src/intelligence/radar-signals.ts): sem a tabela, o radar segue sem os
// sinais, na ordem antiga.
//
// A FK com ON DELETE CASCADE leva a linha junto com o candidato: a exclusão de
// conta apaga os viral_candidates do usuário e não precisa citar esta tabela.
// Só o motor escreve e lê; o painel ainda não usa.
// Espelhado em src/db/schema.ts (motor) — manter em sincronia.
// ============================================================
export const viralCandidateSignals = pgTable('viral_candidate_signals', {
  candidateId: uuid('candidate_id')
    .primaryKey()
    .references(() => viralCandidates.id, { onDelete: 'cascade' }),
  // Conta LIDA da watchlist do X em cuja página o post apareceu (handle sem @).
  // No repost é diferente de viral_candidates.author (o autor original).
  // Gravada uma vez, na descoberta.
  sourceHandle: text('source_handle'),
  // Quando o autor postou — a idade REAL do post (discovered_at é a descoberta).
  postedAt: timestamp('posted_at', { withTimezone: true }),
  // Duração do vídeo em segundos (null em post de texto).
  durationS: real('duration_s'),
  authorFollowers: integer('author_followers'),
  // Números na 1ª leitura (a da descoberta): gravados uma vez, nunca sobrescritos.
  viewsFirst: integer('views_first'),
  likesFirst: integer('likes_first'),
  sampledFirstAt: timestamp('sampled_first_at', { withTimezone: true }),
  // Números na leitura mais recente (a montagem relê o post antes de montar).
  viewsLast: integer('views_last'),
  likesLast: integer('likes_last'),
  sampledLastAt: timestamp('sampled_last_at', { withTimezone: true }),
  // Views por hora de vida, razão contra a mediana do autor e pré-nota.
  vph: real('vph'),
  authorRatio: real('author_ratio'),
  preScore: real('pre_score'),
  // Juiz: classe do conteúdo e nota de 0 a 10.
  judgeClass: text('judge_class'),
  judgeScore: real('judge_score'),
  // Conferência visual dos quadros do clipe: a resposta (texto/JSON) e a classe.
  clipCheck: text('clip_check'),
  clipClass: text('clip_class'),
  // Montagens que falharam por falta de legenda.
  legendFailures: integer('legend_failures').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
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
  'publication_metric_snapshots',
  {
    id: text('id').primaryKey(),
    publicationId: text('publication_id').notNull(),
    platform: text('platform').notNull(),
    checkpoint: text('checkpoint').notNull(),
    views: integer('views'),
    reach: integer('reach'),
    likes: integer('likes'),
    comments: integer('comments'),
    saves: integer('saves'),
    shares: integer('shares'),
    avgWatchMs: integer('avg_watch_ms'),
    hoursAfterPublish: real('hours_after_publish').notNull(),
    collectedAt: timestamp('collected_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('publication_metric_snapshots_pub_platform_cp_idx').on(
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
  'ensaio_social_selling',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id').notNull(),
    publicationId: text('publication_id'),
    commentId: text('comment_id').notNull(),
    tipo: text('tipo').notNull(),
    texto: text('texto'),
    templateId: text('template_id'),
    intencao: text('intencao'),
    conferencia: text('conferencia'),
    criadoEm: timestamp('criado_em', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('ensaio_social_selling_comment_idx').on(t.commentId, t.tipo),
    index('ensaio_social_selling_account_idx').on(t.socialAccountId, t.criadoEm),
  ],
);

// ============================================================
// P-0009/T-02 — O PRODUTOR DO PLAYBOOK (§8.18.3 a §8.18.5; migração 0029)
// ============================================================

/** Uma vaga, um post (único em conta + rede + data + vaga). */
export const produtorVagas = pgTable(
  'produtor_vagas',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id').notNull(),
    rede: text('rede').notNull(),
    dataBrt: text('data_brt').notNull(),
    vaga: text('vaga').notNull(),
    /** reservada | montando | pronta | falhou */
    status: text('status').notNull(),
    publicationId: text('publication_id'),
    motivo: text('motivo'),
    criadoEm: timestamp('criado_em', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('produtor_vagas_conta_rede_data_vaga_idx').on(
      t.socialAccountId,
      t.rede,
      t.dataBrt,
      t.vaga,
    ),
  ],
);

/** O Banco de Pautas legível pelo robô. */
export const brandPautas = pgTable('brand_pautas', {
  id: text('id').primaryKey(),
  linha: text('linha').notNull(),
  formatos: jsonb('formatos').notNull(),
  molde: text('molde'),
  gancho: text('gancho'),
  sementeTipo: text('semente_tipo'),
  sementeUrl: text('semente_url'),
  fontes: jsonb('fontes'),
  ferramenta: text('ferramenta'),
  textoThreads: text('texto_threads'),
  fecho: text('fecho'),
  /** ativa | pausada | aguarda_grade_b */
  status: text('status').notNull().default('ativa'),
  usadaEm: timestamp('usada_em', { withTimezone: true }),
  criadoEm: timestamp('criado_em', { withTimezone: true }).defaultNow().notNull(),
});

/** O ensaio do produtor (§8.18.5). Nada lê esta tabela para decidir publicação. */
export const ensaioProdutor = pgTable(
  'ensaio_produtor',
  {
    id: text('id').primaryKey(),
    socialAccountId: text('social_account_id').notNull(),
    etapa: integer('etapa').notNull(),
    rede: text('rede').notNull(),
    formato: text('formato').notNull(),
    linha: text('linha').notNull(),
    molde: text('molde'),
    pautaId: text('pauta_id'),
    vagaData: text('vaga_data'),
    texto: text('texto'),
    legenda: text('legenda'),
    slides: jsonb('slides'),
    mediaCaminhos: jsonb('media_caminhos'),
    marcas: jsonb('marcas'),
    conferencia: jsonb('conferencia'),
    bloqueado: boolean('bloqueado').notNull().default(false),
    motivo: text('motivo'),
    geminiChamadas: integer('gemini_chamadas').notNull().default(0),
    duracaoMs: integer('duracao_ms'),
    criadoEm: timestamp('criado_em', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('ensaio_produtor_conta_idx').on(t.socialAccountId, t.criadoEm)],
);

/** RB65 — toda mudança de parâmetro da marca. */
export const parametrosMarcaHistorico = pgTable('parametros_marca_historico', {
  id: text('id').primaryKey(),
  socialAccountId: text('social_account_id').notNull(),
  chave: text('chave').notNull(),
  antes: jsonb('antes'),
  depois: jsonb('depois'),
  regra: text('regra'),
  numero: text('numero'),
  quem: text('quem').notNull(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).defaultNow().notNull(),
});
