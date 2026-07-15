// M-127 #fallback-por-cena — testes DETERMINÍSTICOS da cadeia de fallback de
// b-roll por cena (broll-fetcher). Sem rede: a cascata recebe um fetcher FAKE
// injetado; validam a ORDEM das tentativas (cena → simplificada → tema), o
// short-circuit no 1º acerto e o piso sem query (query do nicho preservada).
import { describe, it, expect } from "vitest";
import {
  simplifyBrollQuery,
  buildBrollQueryCascade,
  fetchBrollClipCascade,
  type fetchBrollClip,
} from "../broll-fetcher.js";

describe("simplifyBrollQuery (M-127 — 2 palavras principais)", () => {
  it("reduz query longa às 2 palavras de conteúdo mais longas, na ordem original", () => {
    expect(
      simplifyBrollQuery("dashboard de agendamento de posts com inteligencia")
    ).toBe("agendamento inteligencia");
  });

  it("aceita acento como letra (query da IA pode vir em pt-BR)", () => {
    expect(simplifyBrollQuery("programação de vídeo automática")).toBe(
      "programação automática"
    );
  });

  it("ignora palavras curtas (<4 letras) e pontuação", () => {
    expect(simplifyBrollQuery("app de IA no PC, hoje!")).toBe("hoje");
  });

  it("query sem palavra de conteúdo → '' (nível descartado pela cadeia)", () => {
    expect(simplifyBrollQuery("de ia no pc")).toBe("");
    expect(simplifyBrollQuery("")).toBe("");
    expect(simplifyBrollQuery(undefined)).toBe("");
  });
});

describe("buildBrollQueryCascade (M-127 — cena → simplificada → tema)", () => {
  it("monta os 3 níveis na ordem, deduplicados", () => {
    expect(
      buildBrollQueryCascade(
        "developer typing terminal commands",
        "artificial intelligence"
      )
    ).toEqual([
      "developer typing terminal commands",
      // "developer" (9) + "terminal" (8, empate com "commands" resolvido pela
      // posição original) — as 2 palavras mais longas, na ordem da query.
      "developer terminal",
      "artificial intelligence",
    ]);
  });

  it("query da cena já com 2 palavras → simplificada colapsa no dedupe", () => {
    expect(buildBrollQueryCascade("laptop coding", "technology")).toEqual([
      "laptop coding",
      "technology",
    ]);
  });

  it("sem query da cena → só o tema do post", () => {
    expect(buildBrollQueryCascade(undefined, "technology office")).toEqual([
      "technology office",
    ]);
  });

  it("sem query nenhuma → cadeia vazia (fetch cai na query do nicho)", () => {
    expect(buildBrollQueryCascade(undefined, undefined)).toEqual([]);
    expect(buildBrollQueryCascade("  ", "")).toEqual([]);
  });

  it("dedupe é case-insensitive (tema igual à cena não repete download)", () => {
    expect(buildBrollQueryCascade("AI Tools", "ai tools")).toEqual([
      "AI Tools",
      "tools",
    ]);
  });
});

describe("fetchBrollClipCascade (M-127 — tenta fundo antes de desistir)", () => {
  /** Fetcher fake: registra as queries e responde pelo mapa. */
  const makeFetcher = (answers: Record<string, Buffer | null>) => {
    const calls: (string | undefined)[] = [];
    const fetcher: typeof fetchBrollClip = async (_niche, opts = {}) => {
      calls.push(opts.query);
      return answers[opts.query ?? "<none>"] ?? null;
    };
    return { calls, fetcher };
  };

  it("tenta na ordem da cadeia e para no 1º acerto (short-circuit)", async () => {
    const clip = Buffer.from("mp4");
    const { calls, fetcher } = makeFetcher({
      "query especifica da cena": null,
      "query especifica": clip, // simplificada acerta
    });
    const out = await fetchBrollClipCascade(
      "tech",
      {
        index: 2,
        minDurationSec: 4,
        queries: ["query especifica da cena", "query especifica", "tema"],
      },
      fetcher
    );
    expect(out).toBe(clip);
    expect(calls).toEqual(["query especifica da cena", "query especifica"]);
  });

  it("todos os níveis falham → null (o chamador segue a cascata de visual)", async () => {
    const { calls, fetcher } = makeFetcher({});
    const out = await fetchBrollClipCascade(
      "tech",
      { queries: ["a b c", "tema"] },
      fetcher
    );
    expect(out).toBeNull();
    expect(calls).toEqual(["a b c", "tema"]);
  });

  it("cadeia vazia → 1 tentativa sem query (fallback do nicho, M-75 preservado)", async () => {
    const { calls, fetcher } = makeFetcher({});
    await fetchBrollClipCascade("tech", { queries: [] }, fetcher);
    expect(calls).toEqual([undefined]);
  });

  it("repassa index e minDurationSec ao fetcher real (contrato intacto)", async () => {
    let seen: { index?: number; minDurationSec?: number } = {};
    const fetcher: typeof fetchBrollClip = async (_n, opts = {}) => {
      seen = { index: opts.index, minDurationSec: opts.minDurationSec };
      return Buffer.from("x");
    };
    await fetchBrollClipCascade(
      "tech",
      { index: 3, minDurationSec: 6, queries: ["q"] },
      fetcher
    );
    expect(seen).toEqual({ index: 3, minDurationSec: 6 });
  });
});
