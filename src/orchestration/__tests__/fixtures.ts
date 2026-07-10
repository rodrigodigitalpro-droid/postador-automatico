/**
 * fixtures.ts (AUD-F1) — factory COMPARTILHADA de SocialAccount para testes.
 *
 * Por quê: a fixture estava duplicada em account-to-config.test.ts e
 * enqueue-for-active-accounts.test.ts; quando o schema ganhou colunas novas
 * (threadsTextIntervalHours M-60, monthlyCreditBudget/videosPerMonth M-53),
 * as cópias divergiram e o typecheck quebrou nos DOIS lugares. Uma factory
 * única = uma correção por mudança de schema, e o erro de tsc aponta pra cá.
 *
 * Ao adicionar coluna em src/db/schema.ts (espelho do canônico web/db/schema.ts),
 * adicione o default correspondente AQUI.
 */
import type { SocialAccount } from "../../db/schema.js";

export function makeAccount(
  overrides: Partial<SocialAccount> = {}
): SocialAccount {
  return {
    id: "acc-1",
    userId: "user-1",
    platform: "instagram",
    platformAccountId: "ig-1",
    platformUsername: "conta_1",
    accessToken: "SECRET-TOKEN",
    refreshToken: null,
    tokenExpiresAt: null,
    nicho: "fitness",
    tom: "casual",
    idioma: "pt-BR",
    frequencia: 3,
    modoAgendamento: "ia-sem-dados",
    autoPublishMode: "manual",
    scheduleDays: null,
    scheduleTimes: null,
    postsPerDay: 1,
    defaultPlatforms: null,
    // M-60 — cadência do texto do Threads (0 = fallback do env, desligado).
    threadsTextIntervalHours: 0,
    // M-109 — controles do conteúdo da marca (default = comportamento atual).
    trendjackingEnabled: true,
    followSlideEnabled: true,
    reelVoice: null,
    // M-114 — comment-to-DM é OPT-IN (default desligado).
    commentDmEnabled: false,
    // M-119c — radar no piloto (default LIGADO, espelha o default do schema).
    radarAutopilotEnabled: true,
    isActive: true,
    regenerationsUsedThisMonth: 0,
    regenerationsResetAt: null,
    // M-53 — orçamento do Roteirista (null = defaults em código).
    monthlyCreditBudget: null,
    videosPerMonth: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}
