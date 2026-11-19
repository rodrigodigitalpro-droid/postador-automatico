import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withModelFallback } from "../gemini-client.js";
import {
  readQuotaInfo,
  resetQuotaCircuit,
  setQuotaSleeper,
  withQuotaBackoff,
} from "../model-fallback.js";

// AUD-F3 — resiliência de quota do free tier. O cenário crítico é o 429 DUPLO
// (primário E fallback saturados no pico): antes, o 2º 429 no fallback matava a
// geração; agora há uma última tentativa com backoff longo (75s).
//
// Fake timers: os backoffs reais (45s/75s) rodam em ms virtuais.

const quotaErr = () => new Error("429 Too Many Requests: RESOURCE_EXHAUSTED");

describe("withModelFallback (AUD-F3)", () => {
  beforeEach(() => {
    resetQuotaCircuit();
    setQuotaSleeper(null);
    vi.useFakeTimers();
    // Os console.warn de quota são esperados; silencia o ruído no relatório.
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("caminho feliz: 1 chamada no primário, zero espera", async () => {
    const run = vi.fn(async (m: string) => `ok:${m}`);
    const result = await withModelFallback(run, "primario", "fallback");
    expect(result).toBe("ok:primario");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("429 no primário → backoff + retry no primário resolve", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(quotaErr())
      .mockResolvedValueOnce("ok:retry");
    const p = withModelFallback(run, "primario", "fallback");
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await p).toBe("ok:retry");
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls.every(([m]) => m === "primario")).toBe(true);
  });

  it("429 persistente no primário → cai pro fallback", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(quotaErr())
      .mockRejectedValueOnce(quotaErr())
      .mockResolvedValueOnce("ok:fallback");
    const p = withModelFallback(run, "primario", "fallback");
    await vi.advanceTimersByTimeAsync(45_000);
    expect(await p).toBe("ok:fallback");
    expect(run).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[2][0]).toBe("fallback");
  });

  it("429 DUPLO (primário + fallback) → última tentativa com backoff longo, NÃO morre", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(quotaErr()) // primário
      .mockRejectedValueOnce(quotaErr()) // primário (retry)
      .mockRejectedValueOnce(quotaErr()) // fallback ← antes morria AQUI
      .mockResolvedValueOnce("ok:ultima");
    const p = withModelFallback(run, "primario", "fallback");
    await vi.advanceTimersByTimeAsync(45_000); // backoff do primário
    await vi.advanceTimersByTimeAsync(75_000); // backoff do fallback saturado
    expect(await p).toBe("ok:ultima");
    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[3][0]).toBe("fallback");
  });

  it("erro NÃO-quota propaga na hora (sem retry, sem fallback)", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error("schema validation failed"));
    await expect(
      withModelFallback(run, "primario", "fallback")
    ).rejects.toThrow("schema validation");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("sem fallback configurado (igual ao primário): 429 persistente propaga", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValue(quotaErr());
    const p = withModelFallback(run, "primario", "primario");
    const assertion = expect(p).rejects.toThrow(/429/);
    await vi.advanceTimersByTimeAsync(45_000);
    await assertion;
    expect(run).toHaveBeenCalledTimes(2);
  });
});

// M-222 — o 429 do SDK @google/generative-ai traz errorDetails (google.rpc).
// Simula o GoogleGenerativeAIFetchError por duck typing.
function sdkQuotaErr(opts: { quotaId?: string; retryDelay?: string }) {
  const err = new Error(
    "[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded"
  ) as Error & { status: number; errorDetails: unknown[] };
  err.status = 429;
  err.errorDetails = [];
  if (opts.quotaId) {
    err.errorDetails.push({
      "@type": "type.googleapis.com/google.rpc.QuotaFailure",
      violations: [{ quotaMetric: "generate_content_free_tier_requests", quotaId: opts.quotaId }],
    });
  }
  if (opts.retryDelay) {
    err.errorDetails.push({
      "@type": "type.googleapis.com/google.rpc.RetryInfo",
      retryDelay: opts.retryDelay,
    });
  }
  return err;
}
const dailyErr = () =>
  sdkQuotaErr({ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", retryDelay: "30s" });
const minuteErr = (retryDelay: string) =>
  sdkQuotaErr({ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier", retryDelay });

describe("readQuotaInfo (M-222)", () => {
  it("cota diária e retryDelay lidos do errorDetails", () => {
    expect(readQuotaInfo(dailyErr())).toEqual({ daily: true, retryDelayMs: 30_000 });
    expect(readQuotaInfo(minuteErr("12.5s"))).toEqual({ daily: false, retryDelayMs: 12_500 });
  });
  it("formato inesperado → tolerante (sem info)", () => {
    expect(readQuotaInfo(new Error("429"))).toEqual({ daily: false });
    expect(readQuotaInfo({ errorDetails: "lixo" })).toEqual({ daily: false });
    expect(readQuotaInfo({ errorDetails: [null, { "@type": "x.RetryInfo", retryDelay: 7 }] })).toEqual({ daily: false });
    expect(readQuotaInfo(null)).toEqual({ daily: false });
  });
});

describe("withModelFallback — escada que lê o 429 (M-222)", () => {
  beforeEach(() => {
    resetQuotaCircuit();
    setQuotaSleeper(null);
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    setQuotaSleeper(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("cota DIÁRIA no primário → zero espera, UMA chamada no primário, direto ao fallback", async () => {
    const sleeper = vi.fn(async () => {});
    setQuotaSleeper(sleeper);
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(dailyErr())
      .mockResolvedValueOnce("ok:fallback");
    // Sem avançar timers: se houvesse espera, a promise ficaria pendente.
    expect(await withModelFallback(run, "primario", "fallback")).toBe("ok:fallback");
    expect(run.mock.calls.map(([m]) => m)).toEqual(["primario", "fallback"]);
    expect(sleeper).not.toHaveBeenCalled();
  });

  it("disjuntor: na segunda chamada do processo o primário esgotado é pulado", async () => {
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(dailyErr())
      .mockResolvedValue("ok:fallback");
    await withModelFallback(run, "primario", "fallback");
    run.mockClear();
    expect(await withModelFallback(run, "primario", "fallback")).toBe("ok:fallback");
    expect(run.mock.calls.map(([m]) => m)).toEqual(["fallback"]);
  });

  it("disjuntor: primário E fallback esgotados no dia → 429 sem nenhuma chamada", async () => {
    const run = vi.fn<(m: string) => Promise<string>>().mockRejectedValue(dailyErr());
    await expect(withModelFallback(run, "primario", "fallback")).rejects.toThrow(/429/);
    expect(run).toHaveBeenCalledTimes(2); // primário + fallback, sem última cartada
    run.mockClear();
    await expect(withModelFallback(run, "primario", "fallback")).rejects.toThrow(/disjuntor/);
    expect(run).not.toHaveBeenCalled();
  });

  it("cota POR-MINUTO → espera o retryDelay informado (abaixo do teto), não os 45s", async () => {
    const sleeper = vi.fn(async (_ms: number) => {});
    setQuotaSleeper(sleeper);
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(minuteErr("7s"))
      .mockResolvedValueOnce("ok:retry");
    expect(await withModelFallback(run, "primario", "fallback")).toBe("ok:retry");
    expect(sleeper).toHaveBeenCalledWith(7_000);
    expect(run.mock.calls.every(([m]) => m === "primario")).toBe(true);
  });

  it("retryDelay acima do teto → limitado a 45s", async () => {
    const sleeper = vi.fn(async (_ms: number) => {});
    setQuotaSleeper(sleeper);
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(minuteErr("120s"))
      .mockResolvedValueOnce("ok");
    await withModelFallback(run, "primario", "fallback");
    expect(sleeper).toHaveBeenCalledWith(45_000);
  });

  it("sleeper registrado que lança → cai no timer e a geração segue", async () => {
    const sleeper = vi.fn(async () => {
      throw new Error("wait.for fora de task");
    });
    setQuotaSleeper(sleeper);
    const run = vi
      .fn<(m: string) => Promise<string>>()
      .mockRejectedValueOnce(quotaErr())
      .mockResolvedValueOnce("ok:retry");
    const p = withModelFallback(run, "primario", "fallback");
    await vi.advanceTimersByTimeAsync(44_000);
    expect(run).toHaveBeenCalledTimes(1); // ainda esperando no timer
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await p).toBe("ok:retry");
    expect(sleeper).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("withQuotaBackoff: cota diária propaga sem espera", async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(dailyErr());
    await expect(withQuotaBackoff(fn)).rejects.toThrow(/429/);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
