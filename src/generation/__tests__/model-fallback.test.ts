import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withModelFallback } from "../gemini-client.js";
import {
  isOverloadError,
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

// ─────────────────────────────────────────────────────────────────────────────
// Fase 14 (2a) — SOBRECARGA do Gemini. Medido em produção de 24/11 a
// 01/12/2026: em 6 de 13 montagens a legenda do post caiu na determinística e
// 1 reel saiu sem legenda queimada porque o gemini-2.5-flash respondeu
// "[503 Service Unavailable] This model is currently overloaded" — só o 429
// tinha espera e modelo reserva.
//
// A tolerância só existe para quem passa { overload: true } (caminho do radar)
// e com GEMINI_OVERLOAD_RETRY ligada (default). Sem a opção nada muda: o teste
// "erro NÃO-quota propaga na hora", lá em cima, segue igual.

/**
 * Erro do SDK por duck typing: o GoogleGenerativeAIFetchError traz `status`
 * numérico e a mensagem abaixo (formato conferido contra o SDK 0.24.1).
 */
function overloadErr(status = 503, rotulo = "Service Unavailable") {
  const err = new Error(
    `[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent: [${status} ${rotulo}] This model is currently overloaded. Please try again later.`
  ) as Error & { status: number };
  err.status = status;
  return err;
}

/**
 * Erro DETERMINÍSTICO do modelo (aposentado ou com o nome digitado errado): o
 * 404 do SDK, por duck typing. Não é cota nem sobrecarga — repetir não resolve.
 */
function naoEncontradoErr(modelo = "reserva") {
  const err = new Error(
    `[GoogleGenerativeAI Error]: Error fetching from https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent: [404 Not Found] models/${modelo} is not found for API version v1beta, or is not supported for generateContent.`
  ) as Error & { status: number };
  err.status = 404;
  return err;
}

describe("isOverloadError (fase 14, 2a)", () => {
  it("status 500/502/503/504 → sobrecarga", () => {
    for (const status of [500, 502, 503, 504]) {
      const err = new Error("falha no servidor") as Error & { status: number };
      err.status = status;
      expect(isOverloadError(err), String(status)).toBe(true);
    }
    expect(isOverloadError(overloadErr())).toBe(true);
  });

  it("sem status, a mensagem decide: UNAVAILABLE, overloaded, fetch failed, ECONNRESET", () => {
    // A mensagem medida em produção, já sem o `status` (erro reembrulhado).
    expect(
      isOverloadError(
        new Error("[503 Service Unavailable] This model is currently overloaded")
      )
    ).toBe(true);
    expect(isOverloadError(new Error('{"status":"UNAVAILABLE"}'))).toBe(true);
    // Conexão caída: o SDK devolve "Error fetching from <url>: fetch failed".
    expect(
      isOverloadError(
        new Error("[GoogleGenerativeAI Error]: Error fetching from https://x: fetch failed")
      )
    ).toBe(true);
    expect(isOverloadError(new Error("read ECONNRESET"))).toBe(true);
    expect(isOverloadError("The model is overloaded")).toBe(true);
  });

  it("a mensagem é lida sem diferenciar maiúsculas de minúsculas", () => {
    // Revisão do 2a — o rótulo HTTP vem como "Service Unavailable" (só a
    // inicial maiúscula). Sozinho, sem "overloaded" na frase e sem `status`, só
    // casa porque a regex ignora a caixa.
    expect(isOverloadError(new Error("503 Service Unavailable"))).toBe(true);
  });

  it("cota, erro de requisição e resposta fora do contrato NÃO são sobrecarga", () => {
    expect(isOverloadError(quotaErr())).toBe(false);
    expect(isOverloadError(dailyErr())).toBe(false);
    const requisicao = new Error("[400 Bad Request] Invalid JSON payload") as Error & {
      status: number;
    };
    requisicao.status = 400;
    expect(isOverloadError(requisicao)).toBe(false);
    expect(isOverloadError(new Error("schema validation failed"))).toBe(false);
    // "500" só no texto (sem status e sem as palavras da lista) não basta.
    expect(isOverloadError(new Error("500 interno"))).toBe(false);
  });

  it("cota vem primeiro: 429 com cara de sobrecarga segue na escada de cota", () => {
    const misto = new Error("429 Too Many Requests: the model is overloaded") as Error & {
      status: number;
    };
    misto.status = 503;
    expect(isOverloadError(misto)).toBe(false);
  });

  it("valores estranhos não lançam", () => {
    expect(isOverloadError(null)).toBe(false);
    expect(isOverloadError(undefined)).toBe(false);
    expect(isOverloadError(42)).toBe(false);
    expect(isOverloadError({ status: "503" })).toBe(false);
    expect(isOverloadError({ status: 503 })).toBe(true);
  });
});

describe("withModelFallback — sobrecarga (fase 14, 2a)", () => {
  const TOLERA = { overload: true } as const;
  // Revisão do 2a — tolerante e nunca desviado pelo disjuntor curto (é o que a
  // legenda queimada do tweet-reel passa).
  const PRIMARIO_PRIMEIRO = { overload: true, primaryFirst: true } as const;
  type Run = (m: string) => Promise<string>;
  const ENV_ORIGINAL = process.env.GEMINI_OVERLOAD_RETRY;

  // Sleeper que não espera: registra as esperas pedidas, na ordem.
  let sleeper: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>;
  const esperas = () => sleeper.mock.calls.map(([ms]) => ms);
  const modelos = (run: ReturnType<typeof vi.fn<Run>>) =>
    run.mock.calls.map(([m]) => m);
  const avisos = () =>
    vi.mocked(console.warn).mock.calls.map(([linha]) => String(linha));

  beforeEach(() => {
    resetQuotaCircuit();
    delete process.env.GEMINI_OVERLOAD_RETRY;
    sleeper = vi.fn(async (_ms: number) => {});
    setQuotaSleeper(sleeper);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    setQuotaSleeper(null);
    resetQuotaCircuit();
    if (ENV_ORIGINAL === undefined) delete process.env.GEMINI_OVERLOAD_RETRY;
    else process.env.GEMINI_OVERLOAD_RETRY = ENV_ORIGINAL;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // ── Desligado = comportamento de antes ────────────────────────────────────

  it("sem a opção: 503 propaga na hora — 1 chamada, zero espera, nenhum aviso", async () => {
    const erro = overloadErr();
    const run = vi.fn<Run>().mockRejectedValue(erro);
    await expect(withModelFallback(run, "primario", "reserva")).rejects.toBe(erro);
    expect(modelos(run)).toEqual(["primario"]);
    expect(esperas()).toEqual([]);
    expect(avisos()).toEqual([]);
  });

  it.each(["off", "0", "false", " OFF "])(
    "GEMINI_OVERLOAD_RETRY=%j: mesmo com a opção, 503 propaga na hora",
    async (valor) => {
      process.env.GEMINI_OVERLOAD_RETRY = valor;
      const erro = overloadErr();
      const run = vi.fn<Run>().mockRejectedValue(erro);
      await expect(
        withModelFallback(run, "primario", "reserva", TOLERA)
      ).rejects.toBe(erro);
      expect(modelos(run)).toEqual(["primario"]);
      expect(esperas()).toEqual([]);
      expect(avisos()).toEqual([]);
    }
  );

  it("opção com overload:false ou vazia é o mesmo que não passar", async () => {
    for (const opcoes of [{ overload: false }, {}]) {
      const run = vi.fn<Run>().mockRejectedValue(overloadErr());
      await expect(
        withModelFallback(run, "primario", "reserva", opcoes)
      ).rejects.toThrow(/overloaded/);
      expect(modelos(run)).toEqual(["primario"]);
    }
    expect(esperas()).toEqual([]);
  });

  it("a escada de COTA não muda com a opção: 429 duplo → 45 s e 75 s, 4 tentativas", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(quotaErr()) // primário
      .mockRejectedValueOnce(quotaErr()) // primário (retry)
      .mockRejectedValueOnce(quotaErr()) // reserva
      .mockResolvedValueOnce("ok:ultima");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:ultima");
    expect(modelos(run)).toEqual(["primario", "primario", "reserva", "reserva"]);
    expect(esperas()).toEqual([45_000, 75_000]);
    expect(avisos().some((linha) => linha.includes("gemini-overload"))).toBe(false);
  });

  // Revisão do 2a — "sem a opção nada muda" também vale DEPOIS do 1º erro. O
  // 503 pode aparecer em dois outros pontos da escada de cota (no retry do
  // primário depois dos 45 s; na reserva depois do 429 persistente) e, em
  // ambos, quem não pediu a tolerância continua recebendo o erro na hora: nada
  // de troca de modelo nem de esperas de 15 s/45 s na geração de clientes.
  describe.each([
    ["sem a opção", undefined, undefined],
    ["com a opção e GEMINI_OVERLOAD_RETRY=off", TOLERA, "off"],
  ] as const)("desligado (%s): 503 no meio da escada de cota propaga na hora", (_caso, opcoes, flag) => {
    beforeEach(() => {
      if (flag) process.env.GEMINI_OVERLOAD_RETRY = flag;
    });

    it("429 → 45 s → 503 no retry do primário: lança o 503, sem reserva e sem nova espera", async () => {
      const erro = overloadErr();
      const run = vi
        .fn<Run>()
        .mockRejectedValueOnce(quotaErr()) // primário: 429
        .mockRejectedValueOnce(erro) // primário (45 s): 503
        .mockResolvedValue("nunca chega aqui");
      await expect(
        withModelFallback(run, "primario", "reserva", opcoes)
      ).rejects.toBe(erro);
      expect(modelos(run)).toEqual(["primario", "primario"]);
      expect(esperas()).toEqual([45_000]);
      expect(avisos().some((linha) => linha.includes("gemini-overload"))).toBe(false);
    });

    it("429, 429 e 503 na reserva: lança o 503, sem a escada de 15 s/45 s", async () => {
      const erro = overloadErr();
      const run = vi
        .fn<Run>()
        .mockRejectedValueOnce(quotaErr()) // primário: 429
        .mockRejectedValueOnce(quotaErr()) // primário (45 s): 429
        .mockRejectedValueOnce(erro) // reserva: 503
        .mockResolvedValue("nunca chega aqui");
      await expect(
        withModelFallback(run, "primario", "reserva", opcoes)
      ).rejects.toBe(erro);
      expect(modelos(run)).toEqual(["primario", "primario", "reserva"]);
      expect(esperas()).toEqual([45_000]);
      expect(avisos().some((linha) => linha.includes("gemini-overload"))).toBe(false);
    });
  });

  // ── A escada ──────────────────────────────────────────────────────────────

  it("caminho feliz com a opção: 1 chamada no primário, zero espera", async () => {
    const run = vi.fn<Run>(async (m) => `ok:${m}`);
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(run).toHaveBeenCalledTimes(1);
    expect(esperas()).toEqual([]);
  });

  it("primário 503 → reserva NA HORA (capacidade é por modelo), sem espera", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValueOnce("ok:reserva");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["primario", "reserva"]);
    expect(esperas()).toEqual([]);
    // Tag própria: a `gemini-quota` continua só para cota.
    expect(avisos().some((linha) => linha.includes("gemini-overload"))).toBe(true);
    expect(avisos().some((linha) => linha.includes("gemini-quota"))).toBe(false);
  });

  it("escada inteira: primário → reserva → 15 s → primário → 45 s → reserva → lança o ÚLTIMO erro", async () => {
    const erros = [overloadErr(), overloadErr(), overloadErr(), overloadErr(504, "Gateway Timeout")];
    const run = vi.fn<Run>();
    for (const erro of erros) run.mockRejectedValueOnce(erro);
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toBe(erros[3]);
    expect(modelos(run)).toEqual(["primario", "reserva", "primario", "reserva"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("as esperas são de verdade: 15 s antes do primário e 45 s antes da reserva", async () => {
    setQuotaSleeper(null); // timer real (virtual): ninguém pula a espera
    vi.useFakeTimers();
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(overloadErr()) // reserva (na hora)
      .mockRejectedValueOnce(overloadErr()) // primário (15 s)
      .mockResolvedValueOnce("ok:reserva"); // reserva (45 s)
    const p = withModelFallback(run, "primario", "reserva", TOLERA);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(44_999);
    expect(run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["primario", "reserva", "primario", "reserva"]);
  });

  it("os dois recusam e o primário volta depois dos 15 s → resolve sem os 45 s", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValueOnce("ok:primario");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["primario", "reserva", "primario"]);
    expect(esperas()).toEqual([15_000]);
  });

  it("5xx e conexão caída entram na mesma escada", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr(500, "Internal Server Error"))
      .mockRejectedValueOnce(
        new Error("[GoogleGenerativeAI Error]: Error fetching from https://x: fetch failed")
      )
      .mockResolvedValueOnce("ok:primario");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["primario", "reserva", "primario"]);
  });

  it("erro que não é sobrecarga nem cota, no meio da escada, propaga na hora", async () => {
    const contrato = new Error("schema validation failed");
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockRejectedValueOnce(contrato);
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toBe(contrato);
    expect(modelos(run)).toEqual(["primario", "reserva"]);
    expect(esperas()).toEqual([]);
  });

  it.each([
    ["igual ao primário", "primario"],
    ["vazia", ""],
  ])(
    "sem reserva (%s): não repete na hora — 15 s e 45 s no mesmo modelo, 3 tentativas",
    async (_caso, reserva) => {
      const run = vi.fn<Run>().mockRejectedValue(overloadErr());
      await expect(
        withModelFallback(run, "primario", reserva, TOLERA)
      ).rejects.toThrow(/overloaded/);
      expect(modelos(run)).toEqual(["primario", "primario", "primario"]);
      expect(esperas()).toEqual([15_000, 45_000]);
    }
  );

  it("sleeper registrado que lança → a espera cai no timer e a escada segue", async () => {
    setQuotaSleeper(async () => {
      throw new Error("wait.for fora de task");
    });
    vi.useFakeTimers();
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValueOnce("ok:primario");
    const p = withModelFallback(run, "primario", "reserva", TOLERA);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(run).toHaveBeenCalledTimes(2); // ainda esperando no timer
    await vi.advanceTimersByTimeAsync(1);
    expect(await p).toBe("ok:primario");
  });

  // ── Disjuntor curto (2 min por modelo, no processo) ───────────────────────

  it("disjuntor: primário recusou e a reserva está livre → a próxima chamada começa na reserva, por 2 min", async () => {
    vi.useFakeTimers();
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario", "reserva"]);

    run.mockClear();
    await vi.advanceTimersByTimeAsync(119_000); // ainda dentro dos 2 min
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["reserva"]);
    expect(avisos().some((linha) => linha.includes("disjuntor"))).toBe(true);

    run.mockClear();
    await vi.advanceTimersByTimeAsync(1_001); // passou dos 2 min
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("disjuntor: sucesso no primário apaga a marca dele", async () => {
    // A reserva devolve 429 (cota não marca sobrecarga): só o primário fica
    // marcado, e ele mesmo responde depois dos 15 s.
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(minuteErr("60s")) // reserva: 429 por minuto
      .mockResolvedValue("ok"); // primário depois dos 15 s (e o que vier)
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario", "reserva", "primario"]);

    // Com a marca ainda de pé, esta chamada seria desviada para a reserva.
    run.mockClear();
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("disjuntor: sucesso na reserva apaga a marca dela (e ela volta a receber o desvio)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(overloadErr()) // reserva
      .mockRejectedValueOnce(overloadErr()) // primário (15 s)
      .mockResolvedValue("ok"); // reserva (45 s) e o que vier
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario", "reserva", "primario", "reserva"]);

    // Primário segue marcado; a reserva, livre de novo, recebe a chamada. Com
    // a marca da reserva de pé, não haveria desvio (os dois marcados).
    run.mockClear();
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["reserva"]);
  });

  it("disjuntor: 429 não marca sobrecarga (a reserva com cota por minuto segue recebendo o desvio)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(minuteErr("60s")) // reserva: 429
      .mockRejectedValueOnce(overloadErr()) // primário (15 s)
      .mockRejectedValueOnce(minuteErr("60s")); // reserva (45 s): 429
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/429/);

    // Só o primário ficou marcado: a próxima chamada começa na reserva.
    run.mockReset();
    run.mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["reserva"]);
  });

  it.each([
    ["igual ao primário", "primario"],
    ["vazia", ""],
  ])(
    "disjuntor: sem reserva (%s) não há para onde desviar — tenta o primário marcado",
    async (_caso, reserva) => {
      const run = vi.fn<Run>().mockRejectedValue(overloadErr());
      await expect(
        withModelFallback(run, "primario", reserva, TOLERA)
      ).rejects.toThrow(/overloaded/);

      run.mockReset();
      run.mockResolvedValue("ok");
      expect(await withModelFallback(run, "primario", reserva, TOLERA)).toBe("ok");
      expect(modelos(run)).toEqual(["primario"]);
    }
  );

  it("disjuntor só desvia, nunca derruba: com os DOIS marcados a escada roda inteira", async () => {
    const run = vi.fn<Run>().mockRejectedValue(overloadErr());
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);

    run.mockClear();
    sleeper.mockClear();
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);
    expect(modelos(run)).toEqual(["primario", "reserva", "primario", "reserva"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("disjuntor: desviado para a reserva e ela recusa → 15 s → primário → 45 s → reserva", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    run.mockRejectedValue(overloadErr());
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);
    // Começou na reserva (desvio); a troca imediata já aconteceu.
    expect(modelos(run)).toEqual(["reserva", "primario", "reserva"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("disjuntor: desviado para a reserva e ela devolve 429 → o primário ganha a vez em 15 s (sem os 75 s da cota)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    run
      .mockRejectedValueOnce(minuteErr("60s")) // reserva: 429 por minuto
      .mockResolvedValueOnce("ok:primario"); // primário (15 s) — pulado, não esgotado
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["reserva", "primario"]);
    expect(esperas()).toEqual([15_000]);
  });

  it("disjuntor: desviado para a reserva e ela está sem cota hoje → não derruba, tenta o primário", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    run
      .mockRejectedValueOnce(dailyErr()) // reserva: cota diária (M-222)
      .mockRejectedValueOnce(overloadErr()) // primário (15 s): ainda recusando
      .mockResolvedValueOnce("ok:primario"); // primário (45 s) — a reserva saiu do jogo
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["reserva", "primario", "primario"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  // Revisão do 2a — reserva QUEBRADA (modelo aposentado ou nome errado: 404).
  // Antes do disjuntor o primário atendia; com o desvio, toda chamada tolerante
  // do processo morria na reserva por até 2 min sem consultar o primário.
  it("disjuntor: desviado para a reserva e ela falha com erro que não é sobrecarga nem cota (404) → o primário, pulado, ganha a vez", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    run
      .mockRejectedValueOnce(naoEncontradoErr()) // reserva (desvio): 404
      .mockResolvedValueOnce("ok:primario"); // primário, na hora — pulado, já recuperado
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["reserva", "primario"]);
    expect(esperas()).toEqual([]);
    // O log diz QUEM falhou e com o quê: a reserva quebrada fica visível.
    expect(
      avisos().some(
        (linha) =>
          linha.includes("gemini-overload") &&
          linha.includes("reserva falhou") &&
          linha.includes("HTTP 404")
      )
    ).toBe(true);

    // O sucesso apagou a marca do primário: a chamada seguinte não é desviada.
    run.mockReset();
    run.mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("disjuntor: desviado + reserva 404 + primário ainda recusando → segue SEM reserva: 15 s e 45 s no primário, lança o último erro dele", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    const ultimo = overloadErr(504, "Gateway Timeout");
    run
      .mockRejectedValueOnce(naoEncontradoErr()) // reserva (desvio): 404
      .mockRejectedValueOnce(overloadErr()) // primário, na hora
      .mockRejectedValueOnce(overloadErr()) // primário (15 s)
      .mockRejectedValueOnce(ultimo) // primário (45 s) — repetir a reserva não mudaria o 404
      .mockResolvedValue("nunca chega aqui");
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toBe(ultimo);
    expect(modelos(run)).toEqual(["reserva", "primario", "primario", "primario"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("disjuntor: desviado + reserva 404 + primário com 429 → a escada de cota de sempre, sem reserva (45 s e 1 retry)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // 1ª chamada: primário
      .mockResolvedValueOnce("ok:reserva"); // 1ª chamada: reserva
    await withModelFallback(run, "primario", "reserva", TOLERA);

    run.mockReset();
    const ultimo = quotaErr();
    run
      .mockRejectedValueOnce(naoEncontradoErr()) // reserva (desvio): 404
      .mockRejectedValueOnce(quotaErr()) // primário, na hora: 429
      .mockRejectedValueOnce(ultimo) // primário (45 s): 429 — não há reserva para onde cair
      .mockResolvedValue("nunca chega aqui");
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toBe(ultimo);
    expect(modelos(run)).toEqual(["reserva", "primario", "primario"]);
    expect(esperas()).toEqual([45_000]);
  });

  it("sem desvio, erro que não é sobrecarga nem cota na reserva segue propagando na hora (reserva alcançada por cota)", async () => {
    const erro = naoEncontradoErr();
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(quotaErr()) // primário: 429
      .mockRejectedValueOnce(quotaErr()) // primário (45 s): 429
      .mockRejectedValueOnce(erro) // reserva: 404 — o primário JÁ teve a vez
      .mockResolvedValue("nunca chega aqui");
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toBe(erro);
    expect(modelos(run)).toEqual(["primario", "primario", "reserva"]);
    expect(esperas()).toEqual([45_000]);
  });

  // ── primaryFirst: o disjuntor não desvia quem só mediu o primário ─────────
  // Revisão do 2a — a legenda queimada do tweet-reel só foi medida no modelo
  // primário (M-240): ela pede que o primário tenha sempre a 1ª tentativa.

  it("primaryFirst: com o primário marcado e a reserva livre, a chamada começa no primário (sem desvio)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA); // marca o primário

    run.mockClear();
    vi.mocked(console.warn).mockClear();
    expect(await withModelFallback(run, "primario", "reserva", PRIMARIO_PRIMEIRO)).toBe("ok");
    expect(modelos(run)).toEqual(["primario"]);
    expect(avisos()).toEqual([]);
  });

  it("primaryFirst: o primário segue recusando → reserva NA HORA, como na escada (só muda quem tem a 1ª tentativa)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA); // marca o primário

    run.mockReset();
    run
      .mockRejectedValueOnce(overloadErr()) // primário: ainda sobrecarregado
      .mockResolvedValueOnce("ok:reserva"); // reserva, na hora
    expect(
      await withModelFallback(run, "primario", "reserva", PRIMARIO_PRIMEIRO)
    ).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["primario", "reserva"]);
    expect(esperas()).toEqual([]);
  });

  it("primaryFirst continua marcando o disjuntor para as outras chamadas", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockResolvedValue("ok"); // reserva e o que vier
    await withModelFallback(run, "primario", "reserva", PRIMARIO_PRIMEIRO);
    expect(modelos(run)).toEqual(["primario", "reserva"]);

    // A chamada seguinte sem primaryFirst (legenda do post, juiz) é desviada.
    run.mockClear();
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["reserva"]);
  });

  it("primaryFirst não passa por cima da cota diária (M-222): primário esgotado hoje → direto na reserva", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(dailyErr()) // primário: sem cota hoje
      .mockResolvedValue("ok:reserva");
    await withModelFallback(run, "primario", "reserva", PRIMARIO_PRIMEIRO);

    run.mockClear();
    expect(
      await withModelFallback(run, "primario", "reserva", PRIMARIO_PRIMEIRO)
    ).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["reserva"]);
  });

  it("primaryFirst sem overload não liga nada: 503 propaga na hora", async () => {
    const erro = overloadErr();
    const run = vi.fn<Run>().mockRejectedValue(erro);
    await expect(
      withModelFallback(run, "primario", "reserva", { primaryFirst: true })
    ).rejects.toBe(erro);
    expect(modelos(run)).toEqual(["primario"]);
    expect(esperas()).toEqual([]);
    expect(avisos()).toEqual([]);
  });

  it("disjuntor só vale para quem pede: chamada SEM a opção começa no primário", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA); // marca o primário

    run.mockClear();
    await withModelFallback(run, "primario", "reserva"); // geração de cliente
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("chamada SEM a opção não marca o disjuntor", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValue("ok");
    await expect(withModelFallback(run, "primario", "reserva")).rejects.toThrow(/overloaded/);

    run.mockClear();
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("flag desligada ignora a marca do disjuntor", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValue("ok");
    await withModelFallback(run, "primario", "reserva", TOLERA); // marca o primário

    run.mockClear();
    process.env.GEMINI_OVERLOAD_RETRY = "off";
    await withModelFallback(run, "primario", "reserva", TOLERA);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("disjuntor: reserva sem cota hoje → sem desvio, tenta o primário mesmo marcado", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(dailyErr()) // reserva: cota diária (M-222)
      .mockRejectedValue(overloadErr()); // primário segue recusando
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);

    run.mockReset();
    run.mockResolvedValue("ok");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok");
    expect(modelos(run)).toEqual(["primario"]);
  });

  // ── Sobrecarga misturada com cota ─────────────────────────────────────────

  it("primário sem cota hoje (M-222) + reserva sobrecarregada → 15 s e 45 s na própria reserva", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(dailyErr()) // primário: cota diária → reserva sem espera
      .mockRejectedValueOnce(overloadErr()) // reserva
      .mockRejectedValueOnce(overloadErr()) // reserva (15 s) — o primário não volta hoje
      .mockResolvedValueOnce("ok:reserva"); // reserva (45 s)
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["primario", "reserva", "reserva", "reserva"]);
    expect(esperas()).toEqual([15_000, 45_000]);
  });

  it("429 por minuto → 45 s → primário 503 → reserva na hora", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(quotaErr())
      .mockRejectedValueOnce(overloadErr())
      .mockResolvedValueOnce("ok:reserva");
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:reserva");
    expect(modelos(run)).toEqual(["primario", "primario", "reserva"]);
    expect(esperas()).toEqual([45_000]);
  });

  it("429 da reserva no meio da escada conta como degrau perdido (sem os 75 s da cota)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(minuteErr("60s")) // reserva: 429 por minuto
      .mockResolvedValueOnce("ok:primario"); // primário (15 s)
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["primario", "reserva", "primario"]);
    expect(esperas()).toEqual([15_000]);
  });

  it("cota DIÁRIA da reserva no meio da escada → marca o M-222 e o último degrau usa o primário", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(dailyErr()) // reserva: sem cota hoje
      .mockRejectedValueOnce(overloadErr()) // primário (15 s)
      .mockResolvedValueOnce("ok:primario"); // primário (45 s) — a reserva saiu do jogo
    expect(await withModelFallback(run, "primario", "reserva", TOLERA)).toBe("ok:primario");
    expect(modelos(run)).toEqual(["primario", "reserva", "primario", "primario"]);
    expect(esperas()).toEqual([15_000, 45_000]);

    // O disjuntor M-222 ficou marcado de verdade: 429 diário no primário agora
    // encontra a reserva esgotada e nem a chama.
    run.mockReset();
    run.mockRejectedValue(dailyErr());
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/disjuntor M-222/);
    expect(modelos(run)).toEqual(["primario"]);
  });

  it("os dois sem cota hoje no meio da escada → desiste sem esperar os 45 s", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(overloadErr()) // primário
      .mockRejectedValueOnce(dailyErr()) // reserva
      .mockRejectedValueOnce(dailyErr()); // primário (15 s): também sem cota hoje
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/429/);
    expect(run).toHaveBeenCalledTimes(3);
    expect(esperas()).toEqual([15_000]);
  });

  it("pior caso misto continua dentro do teto antigo de espera (45 s + 75 s)", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(quotaErr()) // primário: 429
      .mockRejectedValueOnce(quotaErr()) // primário (45 s): 429
      .mockRejectedValue(overloadErr()); // reserva, primário e reserva: 503
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);
    expect(modelos(run)).toEqual(["primario", "primario", "reserva", "primario", "reserva"]);
    expect(esperas()).toEqual([45_000, 15_000, 45_000]);
    expect(esperas().reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(120_000);
  });

  it("a última tentativa depois dos 75 s é terminal: 503 ali propaga sem nova espera", async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(quotaErr()) // primário
      .mockRejectedValueOnce(quotaErr()) // primário (45 s)
      .mockRejectedValueOnce(quotaErr()) // reserva
      .mockRejectedValue(overloadErr()); // reserva (75 s) — última
    await expect(
      withModelFallback(run, "primario", "reserva", TOLERA)
    ).rejects.toThrow(/overloaded/);
    expect(run).toHaveBeenCalledTimes(4);
    expect(esperas()).toEqual([45_000, 75_000]);
  });
});
