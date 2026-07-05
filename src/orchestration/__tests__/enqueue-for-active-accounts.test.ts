import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { SocialAccount } from "../../db/schema.js";

// ---- vi.hoisted: mocks ANTES do hoisting de vi.mock ----
const { mockLogger, mockTrigger, dbState } = vi.hoisted(() => ({
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockTrigger: vi.fn(),
  // Estado controlável pelo teste: contas ativas, formatos recentes e
  // assinaturas (W-26 paywall).
  // AUD-F7 — recentFormats agora carrega socialAccountId: a query de formatos
  // recentes virou UMA batch (inArray) que agrupa em memória por conta, então
  // cada linha precisa dizer de qual conta é. Helper `recentFor` abaixo.
  dbState: {
    activeAccounts: [] as SocialAccount[],
    recentFormats: [] as { socialAccountId: string; format: string }[],
    subscriptions: [] as { userId: string; status: string; trialEndsAt: Date | null; plan?: string }[],
  },
}));

vi.mock("@trigger.dev/sdk", () => ({
  schedules: {
    task: vi.fn((config) => ({ ...config, id: config.id })),
  },
  logger: mockLogger,
}));

// Mock do client Drizzle. Três queries:
//   - contas ativas:      select() sem args        → .from().where() → activeAccounts
//   - assinaturas (W-26): select({userId,...})     → .from().where() (awaitável) → subscriptions
//   - formatos recentes:  select({socialAccountId,format}) → .from().where().orderBy().limit() → recentFormats
// AUD-F7 — formatos recentes agora é UMA query batch (inArray) fora do loop,
// agrupada em memória por conta; por isso cada linha tem socialAccountId.
// O `.where()` das queries com `cols` retorna um objeto que é AO MESMO TEMPO
// thenable (resolve subscriptions) e encadeável p/ .orderBy().limit() (recentFormats).
vi.mock("../../db/client.js", () => {
  const whereResult = {
    orderBy: () => ({ limit: () => Promise.resolve(dbState.recentFormats) }),
    // Cuidado: este thenable é compartilhado com o caminho recentFormats.
    // Funciona porque a query de assinaturas é `await`ada direto, enquanto
    // recentFormats sempre encadeia .orderBy().limit() (não aguarda aqui).
    then: (resolve: (v: unknown) => void) => resolve(dbState.subscriptions),
  };
  const colsBuilder = { from: () => ({ where: () => whereResult }) };
  const accountsBuilder = {
    from: () => ({ where: () => Promise.resolve(dbState.activeAccounts) }),
  };
  return {
    db: {
      select: (cols?: unknown) => (cols ? colsBuilder : accountsBuilder),
    },
  };
});

// Mock da task enqueue-content (3 níveis: __tests__ → orchestration → src → raiz → trigger)
vi.mock("../../../trigger/enqueue-content.js", () => ({
  enqueueContentTask: { trigger: mockTrigger },
}));

// Importar a task DEPOIS dos mocks.
import { enqueueForActiveAccountsTask } from "../../../trigger/enqueue-for-active-accounts.js";
// AUD-F1 — factory compartilhada (fixtures.ts): a cópia local divergia do
// schema a cada coluna nova e quebrava o typecheck nos dois testes.
import { makeAccount } from "./fixtures.js";

// schedules.task retorna o config; chamamos run() diretamente.
const run = (enqueueForActiveAccountsTask as unknown as {
  run: () => Promise<{
    accountsProcessed: number;
    enqueued: number;
    skipped: number;
    skippedNoPlan: number;
  }>;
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
    // W-26: por padrão o dono ("user-1") tem plano ativo (não bloqueia).
    // M-109 — plan "agency" no default: libera todos os formatos, então os
    // testes pré-gating (M-69 etc.) seguem exercitando o rodízio completo.
    // Sem o campo, allowedFormatsForPlan cai no fail-closed ['image'].
    dbState.subscriptions = [
      { userId: "user-1", status: "active", trialEndsAt: null, plan: "agency" },
    ];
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

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 2, skipped: 0, skippedNoPlan: 0 });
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

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 1, skipped: 1, skippedNoPlan: 0 });
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    const arg = mockTrigger.mock.calls[0][0];
    expect(arg.clientConfig.socialAccountId).toBe("acc-2");
  });

  it("inclui recentFormats e nunca vaza o accessToken no payload", async () => {
    dbState.activeAccounts = [makeAccount({ id: "acc-1" })];
    dbState.recentFormats = [
      { socialAccountId: "acc-1", format: "image" },
      { socialAccountId: "acc-1", format: "carousel" },
    ];

    await run();

    const arg = mockTrigger.mock.calls[0][0];
    expect(arg.recentFormats).toEqual(["image", "carousel"]);
    expect(JSON.stringify(arg)).not.toContain("SECRET-TOKEN");
  });

  it("M-69: histórico sem reel (só carrossel/imagem) força o autopilot a pedir um REEL", async () => {
    dbState.activeAccounts = [makeAccount({ id: "acc-1" })];
    // cenário REAL do fundador: carrossel dominando, alguma imagem, ZERO reel
    // → o rodízio força video (o único nunca usado).
    dbState.recentFormats = [
      { socialAccountId: "acc-1", format: "carousel" },
      { socialAccountId: "acc-1", format: "image" },
      { socialAccountId: "acc-1", format: "carousel" },
      { socialAccountId: "acc-1", format: "image" },
      { socialAccountId: "acc-1", format: "carousel" },
    ];

    await run();

    const arg = mockTrigger.mock.calls[0][0];
    expect(arg.forceFormat).toBe("video");
  });

  it("AUD-F7: batch de recentFormats agrupa o histórico por conta (sem vazar entre contas)", async () => {
    // Prova que a query única (batch) não mistura o histórico das contas: cada
    // conta recebe SÓ os seus formatos. acc-1 = [image], acc-2 = [carousel].
    dbState.activeAccounts = [
      makeAccount({ id: "acc-1", userId: "user-1" }),
      makeAccount({ id: "acc-2", userId: "user-1", platformAccountId: "ig-2" }),
    ];
    // A batch vem nova→antiga com linhas de AMBAS as contas intercaladas.
    dbState.recentFormats = [
      { socialAccountId: "acc-2", format: "carousel" },
      { socialAccountId: "acc-1", format: "image" },
    ];

    await run();

    const byAccount = new Map<string, string[]>(
      mockTrigger.mock.calls.map((c) => [
        c[0].clientConfig.socialAccountId as string,
        c[0].recentFormats as string[],
      ])
    );
    expect(byAccount.get("acc-1")).toEqual(["image"]);
    expect(byAccount.get("acc-2")).toEqual(["carousel"]);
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

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 1, skipped: 1, skippedNoPlan: 0 });
    expect(mockTrigger).toHaveBeenCalledTimes(2);
  });

  it("sem contas ativas retorna contadores zerados", async () => {
    const result = await run();
    expect(result).toEqual({ accountsProcessed: 0, enqueued: 0, skipped: 0, skippedNoPlan: 0 });
    expect(mockTrigger).not.toHaveBeenCalled();
  });

  it("W-26: pula conta de usuário sem plano ativo (não gera)", async () => {
    dbState.activeAccounts = [
      makeAccount({ id: "acc-1", userId: "user-1" }), // tem plano (default)
      makeAccount({ id: "acc-2", userId: "user-2", platformAccountId: "ig-2" }), // sem plano
    ];
    // user-2 com trial vencido; user-1 ativo (default do beforeEach).
    dbState.subscriptions = [
      { userId: "user-1", status: "active", trialEndsAt: null },
      { userId: "user-2", status: "trialing", trialEndsAt: new Date("2026-06-01T00:00:00Z") },
    ];

    const result = await run();

    expect(result).toEqual({ accountsProcessed: 2, enqueued: 1, skipped: 0, skippedNoPlan: 1 });
    expect(mockTrigger).toHaveBeenCalledTimes(1);
    expect(mockTrigger.mock.calls[0][0].clientConfig.socialAccountId).toBe("acc-1");
  });
});
