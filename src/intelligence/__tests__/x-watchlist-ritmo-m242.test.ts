// src/intelligence/__tests__/x-watchlist-ritmo-m242.test.ts
//
// M-242/M-243 — o radar lê as contas do X com pausa e retentativa, e a lista
// cresceu por oferta medida.
//
// ── O QUE FOI MEDIDO (25/11/2026, função de produção) ─────────────────────
// A API pública do fxtwitter responde 404 a chamadas em RAJADA. Como o radar
// fazia (14 contas em sequência, sem pausa, desistindo no 1º erro): 8 de 14
// contas lidas, 12 candidatos, 5 vídeos de IA. Com 2,5 s de pausa + 1
// retentativa: 12 de 14 contas, 25 candidatos, 7 vídeos de IA. Em novembro o
// radar achou ~1,2 vídeo novo do X por dia — o slot de reel ficava sem oferta.
import { describe, it, expect, vi } from "vitest";
import {
  fetchFxTimelinesPaced,
  DEFAULT_X_WATCHLIST,
  X_FETCH_PACE_MS_DEFAULT,
} from "../x-watchlist.js";

const ok = (body: unknown = { code: 200, results: [] }) =>
  new Response(JSON.stringify(body), { status: 200 });
const nf = () => new Response(JSON.stringify({ code: 404, results: [] }), { status: 404 });

describe("M-242 — leitura compassada das timelines", () => {
  it("pausa ENTRE contas (não antes da primeira), com o ritmo padrão", async () => {
    const sleep = vi.fn(async () => {});
    const fetchFn = vi.fn(async () => ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["a", "b", "c"], { sleep, fetchFn });
    expect(r.map((x) => x.json !== null)).toEqual([true, true, true]);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(X_FETCH_PACE_MS_DEFAULT);
    expect(X_FETCH_PACE_MS_DEFAULT).toBeGreaterThanOrEqual(2_000);
  });

  it("o caso real: 404 na 1ª chamada, 200 na 2ª → conta LIDA (antes era 'pulando')", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(ok({ code: 200, results: [{ id: "1" }] })) as unknown as typeof fetch;
    const sleep = vi.fn(async () => {});
    const [r] = await fetchFxTimelinesPaced(["GoogleDeepMind"], { sleep, fetchFn, retryDelayMs: 6_000 });
    expect(r.json).not.toBeNull();
    expect(r.tentativas).toBe(2);
    expect(sleep).toHaveBeenCalledWith(6_000); // espera antes de tentar de novo
  });

  it("2 falhas → conta perdida com o motivo, e as próximas seguem", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["minchoi", "testingcatalog"], {
      sleep: async () => {},
      fetchFn,
    });
    expect(r[0]).toMatchObject({ handle: "minchoi", json: null, tentativas: 2, erro: "respondeu 404" });
    expect(r[1].json).not.toBeNull();
  });

  it("exceção de rede conta como tentativa e nunca propaga", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    const [r] = await fetchFxTimelinesPaced(["x"], { sleep: async () => {}, fetchFn });
    expect(r.json).toBeNull();
    expect(r.erro).toContain("timeout");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("handle vazio é ignorado e @ é removido", async () => {
    const fetchFn = vi.fn(async () => ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["@claudeai", "  "], { sleep: async () => {}, fetchFn });
    expect(r.map((x) => x.handle)).toEqual(["claudeai"]);
  });
});

describe("M-243 — watchlist ampliada por oferta medida", () => {
  it("inclui as contas medidas e não tem duplicata (sem diferenciar maiúsculas)", () => {
    const lower = DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase());
    for (const h of ["geminiapp", "perplexity_ai", "claudeai", "deevid_ai"]) expect(lower).toContain(h);
    expect(new Set(lower).size).toBe(lower.length);
  });
});
