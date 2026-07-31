// src/orchestration/__tests__/enqueue-telemetry.test.ts
//
// M-188 — TESTES DE TELEMETRIA DO ENQUEUE.
//
// Cobre os três contratos inegociáveis do M-188:
//   1. Os campos certos são gravados no banco (run + slots).
//   2. Slot vazio grava o motivo legível em PT-BR.
//   3. Falha na gravação NÃO interrompe o fluxo do chamador (never throws).

import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Mocks hoistados ────────────────────────────────────────────────────────────
const { mockInsert, mockDelete, mockLogger } = vi.hoisted(() => {
  const mockReturning = vi.fn();
  const mockValues = vi.fn().mockReturnValue({ returning: mockReturning });
  const mockInsertBuilder = { values: mockValues };

  const mockDeleteWhere = vi.fn().mockResolvedValue(undefined);
  const mockDeleteBuilder = { where: mockDeleteWhere };

  return {
    mockInsert: vi.fn().mockReturnValue(mockInsertBuilder),
    mockInsertValues: mockValues,
    mockInsertReturning: mockReturning,
    mockDelete: vi.fn().mockReturnValue(mockDeleteBuilder),
    mockDeleteWhere,
    mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
});

vi.mock("@trigger.dev/sdk", () => ({
  logger: mockLogger,
}));

vi.mock("../../db/client.js", () => ({
  db: {
    insert: mockInsert,
    delete: mockDelete,
  },
}));

// Importa DEPOIS dos mocks
import { recordEnqueueRun } from "../enqueue-telemetry.js";

// ── Helper: configura o retorno do INSERT ──────────────────────────────────────
function mockRunId(id: string) {
  // db.insert(enqueueRuns).values({...}).returning({id}) → [{ id }]
  // db.insert(enqueueRunSlots).values([...]) → sem .returning(), apenas resolve
  let callCount = 0;
  mockInsert.mockImplementation(() => ({
    values: vi.fn().mockReturnValue({
      returning: vi.fn().mockImplementation(() => {
        callCount++;
        // Primeiro INSERT (enqueue_runs) devolve o id; segundo (slots) resolve sem retorno.
        return callCount === 1 ? Promise.resolve([{ id }]) : Promise.resolve([]);
      }),
    }),
  }));
}

// ── Helper: INSERT sem returning (slots) ──────────────────────────────────────
function mockRunIdAndSlots(runId: string) {
  let callCount = 0;
  mockInsert.mockImplementation(() => ({
    values: vi.fn().mockReturnValue({
      returning: vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.resolve(callCount === 1 ? [{ id: runId }] : []);
      }),
    }),
  }));
}

describe("recordEnqueueRun (M-188 telemetria)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Limpeza de retenção (purge) por padrão: resolve silenciosamente.
    mockDelete.mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });
  });

  // ── Contrato 1: campos certos são gravados ─────────────────────────────────

  it("grava o run com socialAccountId, userId, slotsPlanned e slotsEnqueued corretos", async () => {
    mockRunIdAndSlots("run-abc");

    await recordEnqueueRun({
      socialAccountId: "acc-1",
      userId: "user-1",
      slots: [
        { scheduledFor: new Date("2026-07-31T15:00:00Z"), laneUsed: "tweet-reel", formatPicked: "video" },
        { scheduledFor: new Date("2026-07-31T18:00:00Z"), laneUsed: "geracao-normal", formatPicked: "carousel" },
        { scheduledFor: new Date("2026-07-31T21:00:00Z"), laneUsed: "vazio", emptyReason: "sem material real" },
      ],
    });

    // O primeiro INSERT (enqueue_runs) recebe os campos corretos.
    const firstInsertValues = mockInsert.mock.results[0]?.value?.values;
    expect(firstInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        socialAccountId: "acc-1",
        userId: "user-1",
        slotsPlanned: 3,
        // tweet-reel e geracao-normal contam como enqueued; vazio não.
        slotsEnqueued: 2,
        skipReason: null,
      })
    );
  });

  it("grava skipReason quando conta foi pulada (sem slots)", async () => {
    mockRunIdAndSlots("run-skip");

    await recordEnqueueRun({
      socialAccountId: "acc-2",
      userId: "user-2",
      slots: [],
      skipReason: "sem plano ativo",
    });

    const firstInsertValues = mockInsert.mock.results[0]?.value?.values;
    expect(firstInsertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        slotsPlanned: 0,
        slotsEnqueued: 0,
        skipReason: "sem plano ativo",
      })
    );
  });

  it("grava os slots com scheduledFor, formatPicked e laneUsed corretos", async () => {
    mockRunIdAndSlots("run-slots");

    const scheduledFor1 = new Date("2026-07-31T15:00:00Z");
    const scheduledFor2 = new Date("2026-07-31T18:00:00Z");

    await recordEnqueueRun({
      socialAccountId: "acc-1",
      userId: "user-1",
      slots: [
        { scheduledFor: scheduledFor1, laneUsed: "tweet-print", formatPicked: "image" },
        { scheduledFor: scheduledFor2, laneUsed: "carousel-radar", formatPicked: "carousel" },
      ],
    });

    // O segundo INSERT (enqueue_run_slots) recebe o array com os dois slots.
    const secondInsertValues = mockInsert.mock.results[1]?.value?.values;
    expect(secondInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({
        runId: "run-slots",
        scheduledFor: scheduledFor1,
        formatPicked: "image",
        laneUsed: "tweet-print",
        emptyReason: null,
      }),
      expect.objectContaining({
        runId: "run-slots",
        scheduledFor: scheduledFor2,
        formatPicked: "carousel",
        laneUsed: "carousel-radar",
        emptyReason: null,
      }),
    ]);
  });

  // ── Contrato 2: slot vazio grava o motivo legível ─────────────────────────

  it("slot vazio grava emptyReason legível em PT-BR", async () => {
    mockRunIdAndSlots("run-vazio");

    const scheduledFor = new Date("2026-07-31T15:00:00Z");

    await recordEnqueueRun({
      socialAccountId: "acc-1",
      userId: "user-1",
      slots: [
        {
          scheduledFor,
          laneUsed: "vazio",
          emptyReason: "carrossel gerado desligado pelo M-187 e sem candidato radar com 2+ fotos",
        },
      ],
    });

    const secondInsertValues = mockInsert.mock.results[1]?.value?.values;
    expect(secondInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({
        laneUsed: "vazio",
        emptyReason: "carrossel gerado desligado pelo M-187 e sem candidato radar com 2+ fotos",
      }),
    ]);
  });

  it("slot-ocupado grava emptyReason de janela ocupada", async () => {
    mockRunIdAndSlots("run-ocupado");

    await recordEnqueueRun({
      socialAccountId: "acc-1",
      userId: "user-1",
      slots: [
        {
          scheduledFor: new Date("2026-07-31T15:00:00Z"),
          laneUsed: "slot-ocupado",
          emptyReason: "janela já ocupada por post agendado (M-138)",
        },
      ],
    });

    const secondInsertValues = mockInsert.mock.results[1]?.value?.values;
    expect(secondInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({
        laneUsed: "slot-ocupado",
        emptyReason: "janela já ocupada por post agendado (M-138)",
      }),
    ]);
  });

  // ── Contrato 3: falha na gravação NÃO interrompe o chamador ───────────────

  it("falha no INSERT de enqueue_runs → loga warn e retorna sem lançar", async () => {
    // Simula o INSERT do run falhando (ex.: banco indisponível).
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockRejectedValue(new Error("Connection refused")),
      }),
    });

    // NUNCA deve lançar — o chamador (enqueue) não pode ser interrompido.
    await expect(
      recordEnqueueRun({
        socialAccountId: "acc-1",
        userId: "user-1",
        slots: [
          { scheduledFor: new Date(), laneUsed: "geracao-normal", formatPicked: "video" },
        ],
      })
    ).resolves.toBeUndefined();

    // A falha é logada como warn, nunca como error.
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("[M-188] telemetria: falha ao gravar run"),
      expect.objectContaining({ socialAccountId: "acc-1" })
    );
  });

  it("falha no INSERT de enqueue_run_slots → loga warn e retorna sem lançar", async () => {
    // Primeiro INSERT (enqueue_runs) usa .values({...}).returning({id}) → devolve [{id}].
    // Segundo INSERT (enqueue_run_slots) usa .values([...]) SEM .returning() → rejeita.
    let callCount = 0;
    mockInsert.mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        // INSERT do run: .values({}).returning({id}) → [{id}]
        return {
          values: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: "run-ok" }]),
          }),
        };
      }
      // INSERT dos slots: .values([...]) → rejeita diretamente (sem .returning())
      return {
        values: vi.fn().mockRejectedValue(new Error("Disk full")),
      };
    });

    await expect(
      recordEnqueueRun({
        socialAccountId: "acc-1",
        userId: "user-1",
        slots: [
          { scheduledFor: new Date(), laneUsed: "tweet-reel", formatPicked: "video" },
        ],
      })
    ).resolves.toBeUndefined();

    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("[M-188] telemetria: falha ao gravar run"),
      expect.objectContaining({ socialAccountId: "acc-1" })
    );
  });

  it("quando run INSERT devolve array vazio (improvável) → loga warn sem lançar", async () => {
    // Simula INSERT retornando [] (sem id).
    mockInsert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([]), // sem id
      }),
    });

    await expect(
      recordEnqueueRun({
        socialAccountId: "acc-1",
        userId: "user-1",
        slots: [
          { scheduledFor: new Date(), laneUsed: "geracao-normal", formatPicked: "carousel" },
        ],
      })
    ).resolves.toBeUndefined();

    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("não devolveu id"),
      expect.objectContaining({ socialAccountId: "acc-1" })
    );
  });

  // ── Conta sem slots (pulada): não tenta inserir slots ─────────────────────

  it("conta sem slots → só insere enqueue_runs (sem segundo INSERT)", async () => {
    mockRunIdAndSlots("run-noslotas");

    await recordEnqueueRun({
      socialAccountId: "acc-1",
      userId: "user-1",
      slots: [],
      skipReason: "fora dos dias da agenda",
    });

    // Apenas 1 INSERT (o run); o insert de slots não é chamado.
    expect(mockInsert).toHaveBeenCalledTimes(1);
  });
});
