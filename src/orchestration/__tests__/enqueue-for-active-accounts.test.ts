import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SocialAccount } from "../../db/schema.js";

// ---- vi.hoisted: mocks ANTES do hoisting de vi.mock ----
const { mockLogger, mockTrigger, dbState } = vi.hoisted(() => ({
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockTrigger: vi.fn(),
  // Estado controlável pelo teste: contas ativas e formatos recentes.
  dbState: {
    activeAccounts: [] as SocialAccount[],
    recentFormats: [] as { format: string }[],
  },
}));

vi.mock("@trigger.dev/sdk", () => ({
  schedules: {
    task: vi.fn((config) => ({ ...config, id: config.id })),
  },
  logger: mockLogger,
}));

// Mock do client Drizzle: distingue a query de contas (select() sem args) da
// query de formatos recentes (select({ format }) com orderBy().limit()).
vi.mock("../../db/client.js", () => {
  const recentBuilder = {
    from: () => recentBuilder,
    where: () => recentBuilder,
    orderBy: () => recentBuilder,
    limit: () => Promise.resolve(dbState.recentFormats),
  };
  const accountsBuilder = {
    from: () => ({
      where: () => Promise.resolve(dbState.activeAccounts),
    }),
  };
  return {
    db: {
      select: (cols?: unknown) => (cols ? recentBuilder : accountsBuilder),
    },
  };
});

// Mock da task enqueue-content (3 níveis: __tests__ → orchestration → src → raiz → trigger)
vi.mock("../../../trigger/enqueue-content.js", () => ({
  enqueueContentTask: { trigger: mockTrigger },
}));

// Importar a task DEPOIS dos mocks.
import { enqueueForActiveAccountsTask } from "../../../trigger/enqueue-for-active-accounts.js";

function makeAccount(overrides: Partial<SocialAccount>): SocialAccount {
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
    isActive: true,
    regenerationsUsedThisMonth: 0,
    regenerationsResetAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// schedules.task retorna o config; chamamos run() diretamente.
const run = (enqueueForActiveAccountsTask as unknown as {
  run: () => Promise<{ accountsProcessed: number; enqueued: number; skipped: number }>;
}).run;

describe("enqueue-for-active-accounts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // v4.3: a agenda calcula horários DE HOJE — congela o relógio às
    // 06:00 BRT (horário real do cron) para as janelas estarem no futuro.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T09:00:00Z"));
    dbState.activeAccounts = [];
    dbState.recentFormats = [];
    mockTrigger.mockResolvedValue({ id: "run-x" });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("dispara uma vez por conta ativa válida", async () => {
    dbState.activeAccounts = [
      makeAccount({ id: "acc-1" }),
      makeAccount({ id: "acc-2", platformAccountId: "ig-2" }),
    ];

    const result = await run();

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 2, skipped: 0 });
    expect(mockTrigger).toHaveBeenCalledTimes(2);

    const firstArg = mockTrigger.mock.calls[0][0];
    expect(firstArg.clientConfig).toMatchObject({
      clientId: "saas-acc-1",
      socialAccountId: "acc-1",
      instagram: { pageId: "ig-1", accessTokenEnvVar: "UNUSED_SAAS_TOKEN" },
    });
  });

  it("pula conta sem nicho e não a dispara", async () => {
    dbState.activeAccounts = [
      makeAccount({ id: "acc-1", nicho: null }),
      makeAccount({ id: "acc-2", platformAccountId: "ig-2" }),
    ];

    const result = await run();

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 1, skipped: 1 });
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    const arg = mockTrigger.mock.calls[0][0];
    expect(arg.clientConfig.socialAccountId).toBe("acc-2");
  });

  it("inclui recentFormats e nunca vaza o accessToken no payload", async () => {
    dbState.activeAccounts = [makeAccount({ id: "acc-1" })];
    dbState.recentFormats = [{ format: "image" }, { format: "carousel" }];

    await run();

    const arg = mockTrigger.mock.calls[0][0];
    expect(arg.recentFormats).toEqual(["image", "carousel"]);
    expect(JSON.stringify(arg)).not.toContain("SECRET-TOKEN");
  });

  it("uma conta com erro ao disparar não aborta as demais", async () => {
    dbState.activeAccounts = [
      makeAccount({ id: "acc-1" }),
      makeAccount({ id: "acc-2", platformAccountId: "ig-2" }),
    ];
    mockTrigger
      .mockRejectedValueOnce(new Error("falha trigger"))
      .mockResolvedValueOnce({ id: "run-ok" });

    const result = await run();

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 1, skipped: 1 });
    expect(mockTrigger).toHaveBeenCalledTimes(2);
  });

  it("sem contas ativas retorna contadores zerados", async () => {
    const result = await run();
    expect(result).toEqual({ accountsProcessed: 0, enqueued: 0, skipped: 0 });
    expect(mockTrigger).not.toHaveBeenCalled();
  });
});
