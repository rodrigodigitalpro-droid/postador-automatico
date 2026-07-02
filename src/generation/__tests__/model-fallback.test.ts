import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withModelFallback } from "../gemini-client.js";

// AUD-F3 — resiliência de quota do free tier. O cenário crítico é o 429 DUPLO
// (primário E fallback saturados no pico): antes, o 2º 429 no fallback matava a
// geração; agora há uma última tentativa com backoff longo (75s).
//
// Fake timers: os backoffs reais (45s/75s) rodam em ms virtuais.

const quotaErr = () => new Error("429 Too Many Requests: RESOURCE_EXHAUSTED");

describe("withModelFallback (AUD-F3)", () => {
  beforeEach(() => {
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
