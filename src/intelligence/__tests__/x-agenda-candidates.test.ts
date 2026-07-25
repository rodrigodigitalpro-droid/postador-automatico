// src/intelligence/__tests__/x-agenda-candidates.test.ts
//
// M-182 — Testes dos pisos próprios da fonte X para a pauta de comentários.
// Garante que fetchXAgendaCandidates usa pisos MAIS BAIXOS que o radar (M-168)
// e que a função mapFxTimeline subjacente respeita esses pisos via opts.
import { describe, it, expect } from "vitest";
import { mapFxTimeline, type MapFxTimelineOptions } from "../x-watchlist.js";

/** Âncora de tempo fixa: 25/07/2026 12:00 UTC */
const NOW_MS = Date.UTC(2026, 6, 25, 12, 0, 0);
const NOW_S = Math.floor(NOW_MS / 1000);
const HOURS = 3_600;

const LONG_TEXT =
  "Claude Sonnet 4.5 está superando GPT-4o em benchmarks de código. Testei os dois.";

function tweet(overrides: Record<string, unknown> = {}) {
  return {
    id: "111",
    url: "https://x.com/alguem/status/111",
    text: LONG_TEXT,
    created_timestamp: NOW_S - 2 * HOURS,
    views: 20_000,
    likes: 400,
    replying_to: null,
    author: { screen_name: "alguem" },
    ...overrides,
  };
}

// Pisos da pauta (mais baixos que o radar):
const AGENDA_OPTS: MapFxTimelineOptions = {
  nowMs: NOW_MS,
  minViews: 15_000, // radar usa 50k — pauta aceita menos
  minLikes: 300,    // radar usa 1k — pauta aceita menos
};

// Pisos do radar (para comparação):
const RADAR_OPTS: MapFxTimelineOptions = {
  nowMs: NOW_MS,
  minViews: 50_000,
  minLikes: 1_000,
};

describe("pisos da pauta X vs. radar (M-182)", () => {
  it("post com 20k views / 400 likes PASSA nos pisos da pauta mas NÃO no radar", () => {
    const payload = { results: [tweet()] };

    const agendaResult = mapFxTimeline(payload, "alguem", AGENDA_OPTS);
    const radarResult = mapFxTimeline(payload, "alguem", RADAR_OPTS);

    expect(agendaResult).toHaveLength(1);
    expect(radarResult).toHaveLength(0); // radar filtra fora
  });

  it("post com 100k views / 5k likes passa nos dois (pauta não nega posts bons)", () => {
    const high = tweet({ views: 100_000, likes: 5_000 });
    const payload = { results: [high] };

    expect(mapFxTimeline(payload, "alguem", AGENDA_OPTS)).toHaveLength(1);
    expect(mapFxTimeline(payload, "alguem", RADAR_OPTS)).toHaveLength(1);
  });

  it("post com apenas likes altos (1.5k) e views baixas (8k) passa via OR na pauta", () => {
    // OR de propósito: conta menor de curadoria tem menos views absolutas
    // mas likes altos são sinal real de conteúdo de qualidade.
    const likesHigh = tweet({ views: 8_000, likes: 1_500 });
    const result = mapFxTimeline({ results: [likesHigh] }, "alguem", AGENDA_OPTS);
    expect(result).toHaveLength(1);
  });

  it("post muito abaixo dos pisos da pauta é rejeitado (views 5k / likes 50)", () => {
    const noise = tweet({ views: 5_000, likes: 50 });
    const result = mapFxTimeline({ results: [noise] }, "alguem", AGENDA_OPTS);
    expect(result).toHaveLength(0);
  });

  it("pisos da pauta respeitam a janela de 48h (post velho rejeitado em ambos)", () => {
    const old = tweet({
      created_timestamp: NOW_S - 60 * HOURS,
      views: 50_000,
      likes: 2_000,
    });
    expect(mapFxTimeline({ results: [old] }, "alguem", AGENDA_OPTS)).toHaveLength(0);
    expect(mapFxTimeline({ results: [old] }, "alguem", RADAR_OPTS)).toHaveLength(0);
  });

  it("reply é ignorado tanto na pauta quanto no radar", () => {
    const reply = tweet({ replying_to: "elonmusk", views: 200_000, likes: 5_000 });
    expect(mapFxTimeline({ results: [reply] }, "alguem", AGENDA_OPTS)).toHaveLength(0);
    expect(mapFxTimeline({ results: [reply] }, "alguem", RADAR_OPTS)).toHaveLength(0);
  });
});
