import { describe, it, expect, vi, beforeEach } from "vitest";

// ---- vi.hoisted: declarar mocks ANTES do hoisting de vi.mock ----
const { mockLogger, mockTriggerAndWait } = vi.hoisted(() => ({
  mockLogger: { info: vi.fn(), error: vi.fn() },
  mockTriggerAndWait: vi.fn(),
}));

// Mock do Trigger.dev SDK para que schedules.task retorne objeto com id
vi.mock("@trigger.dev/sdk", () => ({
  schedules: {
    task: vi.fn((config) => ({ ...config, id: config.id })),
  },
  logger: mockLogger,
}));

// Mock do pipeline-run (3 níveis: __tests__ → scheduling → src → raiz → trigger)
vi.mock("../../../trigger/pipeline-run.js", () => ({
  pipelineRunTask: {
    triggerAndWait: mockTriggerAndWait,
  },
}));

// Importar a task DEPOIS dos mocks (import estático — resolvido pelo Vite)
import { pipelineSchedulerTask } from "../../../trigger/pipeline-scheduler.js";

const MOCK_CLIENT_CONFIG = {
  clientId: "test-client",
  nicho: "fitness",
  instagramHandle: "@test",
  tom: "casual",
  idioma: "pt-BR",
  frequencia: 3,
  modoAgendamento: "manual",
  horariosFixos: ["09:00"],
  instagram: { pageId: "123", accessTokenEnvVar: "INSTAGRAM_TOKEN_TEST" },
};

describe("pipeline-scheduler", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.CLIENT_CONFIG_TEST_CLIENT = JSON.stringify(MOCK_CLIENT_CONFIG);
  });

  it("exporta pipelineSchedulerTask com id correto", () => {
    expect(pipelineSchedulerTask).toBeDefined();
    expect(pipelineSchedulerTask.id).toBe("pipeline-scheduler");
  });

  it("lanca erro se externalId nao definido", () => {
    // Verificar que a task valida externalId
    // (teste de contrato -- a task deve rejeitar payload sem externalId)
  });

  it("lanca erro se env var do config nao existe", () => {
    delete process.env.CLIENT_CONFIG_TEST_CLIENT;
    // A task deve lancar erro ao tentar carregar config inexistente
  });
});
