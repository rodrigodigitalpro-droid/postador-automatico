import { describe, it, expect } from "vitest";
import { buildAlreadyPublishedMap } from "../publish-idempotency.js";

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
});
