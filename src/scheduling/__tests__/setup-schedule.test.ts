import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock schedules.create do Trigger.dev SDK
vi.mock("@trigger.dev/sdk", () => ({
  task: vi.fn((config) => ({ ...config, id: config.id })),
  schedules: {
    create: vi.fn().mockResolvedValue({ id: "sched_1" }),
    task: vi.fn((config) => ({ ...config, id: config.id })),
  },
  AbortTaskRunError: class AbortTaskRunError extends Error {
    constructor(msg: string) { super(msg); this.name = "AbortTaskRunError"; }
  },
  logger: { info: vi.fn(), error: vi.fn() },
}));

// 3 níveis: __tests__ → scheduling → src → raiz → trigger
vi.mock("../../../trigger/pipeline-scheduler.js", () => ({
  pipelineSchedulerTask: { id: "pipeline-scheduler" },
}));

vi.mock("../build-schedule-prompt.js", () => ({
  suggestSchedule: vi.fn().mockResolvedValue({
    suggested_times: ["10:00", "19:00"],
    justification: "Horarios otimos para fitness",
    timezone_recommendation: "America/Sao_Paulo",
  }),
}));

vi.mock("../meta-insights.js", () => ({
  fetchDailyInsights: vi.fn().mockResolvedValue([
    { date: "2026-03-15", reach: 500, interactions: 80 },
  ]),
}));

// Importar DEPOIS dos mocks (import estático)
import { setupScheduleTask } from "../../../trigger/setup-schedule.js";
import { schedules } from "@trigger.dev/sdk";
import { suggestSchedule } from "../build-schedule-prompt.js";
import { fetchDailyInsights } from "../meta-insights.js";

const BASE_CONFIG = {
  clientId: "test-client",
  nicho: "fitness",
  tom: "casual" as const,
  idioma: "pt-BR" as const,
  frequencia: 3,
  instagram: { pageId: "page123", accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST" },
};

describe("setup-schedule — modo manual (AGEN-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exporta setupScheduleTask com id correto", () => {
    expect(setupScheduleTask).toBeDefined();
    expect(setupScheduleTask.id).toBe("setup-schedule");
  });

  it("modo manual converte horariosFixos em crons e chama schedules.create", async () => {
    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "manual" as const,
      horariosFixos: ["09:00", "18:00"],
    };

    await setupScheduleTask.run({ clientConfig: config });

    expect(schedules.create).toHaveBeenCalledTimes(2);
    const firstCall = vi.mocked(schedules.create).mock.calls[0][0];
    expect(firstCall.cron).toBe("0 9 * * *");
    expect(firstCall.deduplicationKey).toBe("test-client-schedule-0");
  });

  it("modo manual sem horariosFixos lanca AbortTaskRunError", async () => {
    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "manual" as const,
    };

    await expect(
      setupScheduleTask.run({ clientConfig: config })
    ).rejects.toThrow("horariosFixos");
  });

  it("clientConfig invalido lanca AbortTaskRunError", async () => {
    await expect(
      setupScheduleTask.run({ clientConfig: { invalid: true } })
    ).rejects.toThrow();
  });
});

describe("setup-schedule — modo ia-sem-dados (AGEN-02)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(suggestSchedule).mockResolvedValue({
      suggested_times: ["10:00", "19:00"],
      justification: "Horarios otimos para fitness",
      timezone_recommendation: "America/Sao_Paulo",
    });
  });

  it("chama suggestSchedule com config e cria schedules com horarios sugeridos", async () => {
    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "ia-sem-dados" as const,
    };

    const result = await setupScheduleTask.run({ clientConfig: config });

    expect(suggestSchedule).toHaveBeenCalledWith(expect.objectContaining({
      clientId: "test-client",
      nicho: "fitness",
    }));
    // suggestSchedule sem insights (sem segundo argumento)
    expect(vi.mocked(suggestSchedule).mock.calls[0][1]).toBeUndefined();
    expect(schedules.create).toHaveBeenCalledTimes(2);
    expect(result.schedulesCreated).toBe(2);
  });
});

describe("setup-schedule — modo ia-com-dados (AGEN-03)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.INSTAGRAM_TOKEN_TEST;
    vi.mocked(suggestSchedule).mockResolvedValue({
      suggested_times: ["10:00", "19:00"],
      justification: "Baseado nos dados reais",
      timezone_recommendation: "America/Sao_Paulo",
    });
    vi.mocked(fetchDailyInsights).mockResolvedValue([
      { date: "2026-03-15", reach: 500, interactions: 80 },
    ]);
  });

  it("busca insights via fetchDailyInsights e passa para suggestSchedule", async () => {
    process.env.INSTAGRAM_TOKEN_TEST = "real-token-value";

    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "ia-com-dados" as const,
    };

    const result = await setupScheduleTask.run({ clientConfig: config });

    expect(fetchDailyInsights).toHaveBeenCalledWith("page123", "real-token-value");
    expect(suggestSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "test-client" }),
      [{ date: "2026-03-15", reach: 500, interactions: 80 }]
    );
    expect(result.schedulesCreated).toBe(2);
  });

  it("faz fallback para ia-sem-dados se token nao encontrado", async () => {
    // INSTAGRAM_TOKEN_TEST nao definida neste teste
    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "ia-com-dados" as const,
    };

    await setupScheduleTask.run({ clientConfig: config });

    // fetchDailyInsights NAO deve ser chamado (token ausente)
    expect(fetchDailyInsights).not.toHaveBeenCalled();
    // suggestSchedule chamado sem insights
    expect(suggestSchedule).toHaveBeenCalledTimes(1);
    expect(vi.mocked(suggestSchedule).mock.calls[0][1]).toBeUndefined();
  });

  it("faz fallback para ia-sem-dados se Meta API retorna erro", async () => {
    process.env.INSTAGRAM_TOKEN_TEST = "real-token-value";
    vi.mocked(fetchDailyInsights).mockRejectedValue(
      new Error("Meta Insights API error: 403 Forbidden")
    );

    const config = {
      ...BASE_CONFIG,
      modoAgendamento: "ia-com-dados" as const,
    };

    await setupScheduleTask.run({ clientConfig: config });

    // fetchDailyInsights foi chamado mas falhou
    expect(fetchDailyInsights).toHaveBeenCalledTimes(1);
    // suggestSchedule chamado no fallback, sem insights
    expect(suggestSchedule).toHaveBeenCalledTimes(1);
    expect(vi.mocked(suggestSchedule).mock.calls[0][1]).toBeUndefined();
    // schedules.create ainda deve ser chamado (fallback funcional)
    expect(schedules.create).toHaveBeenCalled();
  });
});
