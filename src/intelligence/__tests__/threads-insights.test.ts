import { describe, it, expect } from "vitest";
import {
  parseThreadsInsights,
  parseThreadsMediaFields,
} from "../threads-insights.js";

describe("parseThreadsInsights", () => {
  it("mapeia views→reach, likes→likes, replies→comments (formato values)", () => {
    const raw = {
      data: [
        { name: "views", values: [{ value: 3200 }] },
        { name: "likes", values: [{ value: 180 }] },
        { name: "replies", values: [{ value: 22 }] },
        { name: "reposts", values: [{ value: 5 }] },
        { name: "quotes", values: [{ value: 3 }] },
      ],
    };
    const parsed = parseThreadsInsights(raw);
    expect(parsed.reach).toBe(3200);
    expect(parsed.likes).toBe(180);
    expect(parsed.comments).toBe(22);
    // shares = reposts + quotes
    expect(parsed.shares).toBe(8);
  });

  it("tolera o formato total_value (algumas contas/versões)", () => {
    const raw = {
      data: [
        { name: "views", total_value: { value: 500 } },
        { name: "likes", total_value: { value: 40 } },
      ],
    };
    const parsed = parseThreadsInsights(raw);
    expect(parsed.reach).toBe(500);
    expect(parsed.likes).toBe(40);
  });

  it("retorna null para métricas ausentes e shares null se nem reposts nem quotes vierem", () => {
    const parsed = parseThreadsInsights({ data: [] });
    expect(parsed.reach).toBeNull();
    expect(parsed.likes).toBeNull();
    expect(parsed.comments).toBeNull();
    // Nenhum dos dois presentes → shares desconhecido (null), não 0 falso.
    expect(parsed.shares).toBeNull();
  });

  it("shares soma tratando o ausente como zero quando ao menos um veio", () => {
    const raw = { data: [{ name: "reposts", values: [{ value: 7 }] }] };
    // quotes ausente → conta como 0, mas shares é conhecido (7).
    expect(parseThreadsInsights(raw).shares).toBe(7);
  });

  it("tolera data ausente", () => {
    expect(parseThreadsInsights({}).reach).toBeNull();
  });
});

describe("parseThreadsMediaFields", () => {
  it("extrai o permalink", () => {
    const parsed = parseThreadsMediaFields({
      permalink: "https://www.threads.net/@user/post/ABC123",
    });
    expect(parsed.permalink).toBe("https://www.threads.net/@user/post/ABC123");
  });

  it("retorna null para permalink ausente ou vazio", () => {
    expect(parseThreadsMediaFields({}).permalink).toBeNull();
    expect(parseThreadsMediaFields({ permalink: "" }).permalink).toBeNull();
  });
});
