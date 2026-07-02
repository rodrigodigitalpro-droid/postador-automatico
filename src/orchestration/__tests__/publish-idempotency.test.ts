import { describe, it, expect } from "vitest";
import {
  buildAlreadyPublishedMap,
  buildUncertainProcessingSet,
  UNCERTAIN_STATE_REASON,
} from "../publish-idempotency.js";

describe("buildAlreadyPublishedMap", () => {
  it("inclui só alvos 'published', mapeando platform → platformMediaId", () => {
    const map = buildAlreadyPublishedMap([
      { platform: "instagram", status: "published", platformMediaId: "ig_123" },
      { platform: "threads", status: "published", platformMediaId: "th_456" },
      { platform: "youtube", status: "failed", platformMediaId: null },
    ]);
    expect(map.size).toBe(2);
    expect(map.get("instagram")).toBe("ig_123");
    expect(map.get("threads")).toBe("th_456");
    expect(map.has("youtube")).toBe(false);
  });

  it("ignora pending/skipped/failed (não pula republicação desses)", () => {
    const map = buildAlreadyPublishedMap([
      { platform: "instagram", status: "pending", platformMediaId: null },
      { platform: "threads", status: "skipped", platformMediaId: null },
    ]);
    expect(map.size).toBe(0);
  });

  it("alvo published sem platformMediaId mapeia para null (ainda pula)", () => {
    const map = buildAlreadyPublishedMap([
      { platform: "threads", status: "published", platformMediaId: null },
    ]);
    expect(map.has("threads")).toBe(true);
    expect(map.get("threads")).toBeNull();
  });

  it("lista vazia → mapa vazio", () => {
    expect(buildAlreadyPublishedMap([]).size).toBe(0);
  });

  it("cenário do bug: IG deferiu, Threads já publicou → Threads no mapa", () => {
    // 1º run: threads publicou, IG deu rate-limit (defer). No retry, este é o
    // estado dos targets; o fan-out deve PULAR threads e republicar só o IG.
    const map = buildAlreadyPublishedMap([
      { platform: "instagram", status: "failed", platformMediaId: null },
      { platform: "threads", status: "published", platformMediaId: "th_789" },
    ]);
    expect(map.has("threads")).toBe(true); // pula → sem post duplicado
    expect(map.has("instagram")).toBe(false); // republica o IG
  });

  it("AUD-F2: 'processing' NÃO entra no mapa de já-publicados (não é sucesso)", () => {
    const map = buildAlreadyPublishedMap([
      { platform: "instagram", status: "processing", platformMediaId: null },
    ]);
    expect(map.size).toBe(0);
  });
});

describe("buildUncertainProcessingSet (AUD-F2 — estado INCERTO)", () => {
  it("inclui só alvos 'processing' (envio arrancou mas não terminou)", () => {
    const set = buildUncertainProcessingSet([
      { platform: "instagram", status: "processing", platformMediaId: null },
      { platform: "threads", status: "published", platformMediaId: "th_1" },
      { platform: "youtube", status: "pending", platformMediaId: null },
      { platform: "facebook", status: "failed", platformMediaId: null },
    ]);
    expect(set.size).toBe(1);
    expect(set.has("instagram")).toBe(true);
    expect(set.has("threads")).toBe(false);
    expect(set.has("youtube")).toBe(false);
    expect(set.has("facebook")).toBe(false);
  });

  it("cenário do bug: run morreu no meio do envio → IG 'processing' vira INCERTO (não republica)", () => {
    // O run marcou 'processing' e morreu antes de gravar published/failed. No
    // retry, este alvo é INCERTO: o fan-out NÃO republica (risco de duplicata).
    const set = buildUncertainProcessingSet([
      { platform: "instagram", status: "processing", platformMediaId: null },
    ]);
    expect(set.has("instagram")).toBe(true);
  });

  it("lista vazia / sem processing → set vazio", () => {
    expect(buildUncertainProcessingSet([]).size).toBe(0);
    expect(
      buildUncertainProcessingSet([
        { platform: "threads", status: "published", platformMediaId: "x" },
      ]).size
    ).toBe(0);
  });

  it("UNCERTAIN_STATE_REASON avisa sobre risco de duplicata", () => {
    expect(UNCERTAIN_STATE_REASON).toContain("INCERTO");
    expect(UNCERTAIN_STATE_REASON).toContain("duplicata");
  });
});
