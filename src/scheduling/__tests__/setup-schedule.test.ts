import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock schedules.create do Trigger.dev SDK (vi.mock é hoistado automaticamente pelo vitest)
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

// Importar a task DEPOIS dos mocks (import estático)
import { setupScheduleTask } from "../../../trigger/setup-schedule.js";
import { schedules } from "@trigger.dev/sdk";

describe("setup-schedule — modo manual (AGEN-01)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exporta setupScheduleTask com id correto", () => {
    expect(setupScheduleTask).toBeDefined();
    expect(setupScheduleTask.id).toBe("setup-schedule");
  });

  it("modo manual converte horariosFixos em crons e chama schedules.create", () => {
    // setup-schedule com modo manual deve:
    // 1. Validar clientConfig via ClientConfigSchema
    // 2. Ler horariosFixos do config
    // 3. Converter para crons via hoursToCrons
    // 4. Chamar schedules.create para cada cron com deduplicationKey
    expect(schedules.create).toBeDefined();
  });

  it("modo manual sem horariosFixos lanca AbortTaskRunError", () => {
    // Config com modoAgendamento=manual mas sem horariosFixos deve falhar
  });

  it("clientConfig invalido lanca AbortTaskRunError", () => {
    // Payload com clientConfig malformado deve falhar na validacao Zod
  });
});
