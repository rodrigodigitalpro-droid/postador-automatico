// src/intelligence/__tests__/x-watchlist.test.ts
//
// M-168 — a watchlist do X: mapeamento PURO da timeline do fxtwitter em
// candidatos do radar (a fonte que replica o fluxo manual comprovado).
// Determinístico e SEM rede (nowMs e pisos entram por parâmetro).
import { describe, it, expect } from "vitest";
import {
  mapFxTimeline,
  stripTrailingTco,
  DEFAULT_X_WATCHLIST,
  X_TEXT_MIN_CHARS,
} from "../x-watchlist.js";
import { judgeDownDefaultRelevant } from "../viral-radar.js";

/** 21/07/2026 12:00 UTC — âncora fixa dos testes. */
const NOW_MS = Date.UTC(2026, 6, 21, 12, 0, 0);
const HOURS = 3_600;
const NOW_S = Math.floor(NOW_MS / 1000);

const OPTS = { nowMs: NOW_MS, minViews: 50_000, minLikes: 1_000 };

const LONG_TEXT =
  "Google just shipped a new Gemini agent mode that books flights end-to-end from a single prompt.";

function tweet(overrides: Record<string, unknown> = {}) {
  return {
    id: "111",
    url: "https://x.com/someone/status/111",
    text: LONG_TEXT,
    created_timestamp: NOW_S - 2 * HOURS,
    views: 120_000,
    likes: 3_000,
    replying_to: null,
    author: { screen_name: "someone" },
    ...overrides,
  };
}

describe("mapFxTimeline (M-168)", () => {
  it("post com vídeo do CDN oficial vira candidato 'x' com métricas e crédito", () => {
    const [c] = mapFxTimeline(
      {
        results: [
          tweet({
            media: {
              videos: [
                {
                  url: "https://video.twimg.com/amplify_video/1/vid/avc1/720x1280/abc.mp4",
                  thumbnail_url: "https://pbs.twimg.com/media/thumb.jpg",
                  duration: 33,
                },
              ],
            },
          }),
        ],
      },
      "someone",
      OPTS
    );
    expect(c).toMatchObject({
      sourcePlatform: "x",
      sourceUrl: "https://x.com/someone/status/111",
      videoUrl:
        "https://video.twimg.com/amplify_video/1/vid/avc1/720x1280/abc.mp4",
      author: "@someone",
      score: 120_000,
      thumbnailUrl: "https://pbs.twimg.com/media/thumb.jpg",
      openDiscovery: true,
    });
  });

  it("post de texto longo sem vídeo vira 'x-text'; curto é descartado", () => {
    const out = mapFxTimeline(
      {
        results: [
          tweet(),
          tweet({ id: "222", url: null, text: "Big news!" }),
        ],
      },
      "someone",
      OPTS
    );
    expect(out).toHaveLength(1);
    expect(out[0].sourcePlatform).toBe("x-text");
    expect(out[0].title).toBe(LONG_TEXT);
    expect(LONG_TEXT.length).toBeGreaterThanOrEqual(X_TEXT_MIN_CHARS);
  });

  it("filtra reply, post velho e post abaixo dos pisos", () => {
    const out = mapFxTimeline(
      {
        results: [
          tweet({ id: "1", replying_to: "elonmusk" }),
          tweet({ id: "2", created_timestamp: NOW_S - 60 * HOURS }),
          tweet({ id: "3", views: 900, likes: 12 }),
        ],
      },
      "someone",
      OPTS
    );
    expect(out).toEqual([]);
  });

  it("pisos são OR: likes altos passam mesmo com views baixas", () => {
    const out = mapFxTimeline(
      { results: [tweet({ views: 8_000, likes: 2_500 })] },
      "someone",
      OPTS
    );
    expect(out).toHaveLength(1);
  });

  it("vídeo fora do CDN oficial ou longo demais DESCARTA o post (não degrada pra print)", () => {
    const out = mapFxTimeline(
      {
        results: [
          tweet({
            id: "4",
            media: { videos: [{ url: "https://evil.example.com/a.mp4" }] },
          }),
          tweet({
            id: "5",
            media: {
              videos: [
                { url: "https://video.twimg.com/vid/b.mp4", duration: 301 },
              ],
            },
          }),
        ],
      },
      "someone",
      OPTS
    );
    expect(out).toEqual([]);
  });

  it("quote entra como [post citado] e repost credita o autor ORIGINAL pela URL canônica", () => {
    const [c] = mapFxTimeline(
      {
        results: [
          tweet({
            text: "This changes everything for creators, look at the demo below right now.",
            url: "https://x.com/original_author/status/999",
            author: { screen_name: "original_author" },
            quote: { text: "Introducing Kling 3.0 — cinematic AI video." },
          }),
        ],
      },
      "watchedaccount",
      OPTS
    );
    expect(c.title).toContain("[post citado] Introducing Kling 3.0");
    expect(c.author).toBe("@original_author");
    expect(c.sourceUrl).toBe("https://x.com/original_author/status/999");
  });

  it("payload malformado → lista vazia (nunca lança)", () => {
    expect(mapFxTimeline(null, "a", OPTS)).toEqual([]);
    expect(mapFxTimeline({ code: 500 }, "a", OPTS)).toEqual([]);
    expect(mapFxTimeline({ results: [{}] }, "a", OPTS)).toEqual([]);
  });
});

describe("stripTrailingTco", () => {
  it("remove só o link t.co pendurado no fim", () => {
    expect(stripTrailingTco(`${LONG_TEXT} https://t.co/AbC123`)).toBe(
      LONG_TEXT
    );
    expect(stripTrailingTco("veja https://t.co/x no meio do texto")).toBe(
      "veja https://t.co/x no meio do texto"
    );
  });
});

describe("judgeDownDefaultRelevant (M-111c/M-168 — regra única das duas pontas)", () => {
  it("descoberta aberta (YouTube e watchlist) é fail-closed; curados são fail-open", () => {
    expect(judgeDownDefaultRelevant({ sourcePlatform: "youtube" })).toBe(false);
    expect(
      judgeDownDefaultRelevant({ sourcePlatform: "x", openDiscovery: true })
    ).toBe(false);
    expect(
      judgeDownDefaultRelevant({
        sourcePlatform: "x-text",
        openDiscovery: true,
      })
    ).toBe(false);
    // Manuais/pré-curados (sem openDiscovery) seguem passando sem frase.
    expect(judgeDownDefaultRelevant({ sourcePlatform: "x" })).toBe(true);
    expect(judgeDownDefaultRelevant({ sourcePlatform: "reddit" })).toBe(true);
    expect(judgeDownDefaultRelevant({ sourcePlatform: "manual" })).toBe(true);
  });
});

describe("DEFAULT_X_WATCHLIST", () => {
  it("é uma curadoria não-vazia de handles sem @", () => {
    expect(DEFAULT_X_WATCHLIST.length).toBeGreaterThanOrEqual(10);
    for (const h of DEFAULT_X_WATCHLIST) {
      expect(h).toMatch(/^[A-Za-z0-9_]{1,20}$/);
    }
  });
});

// M-189 — REGRESSÃO DO POST-LISTA DECAPITADO. Caso real (30/07): o post-fonte
// trazia os 11 repos do GitHub completos (~1.400 chars) e o cap de 500 chars
// guardava só 2,5 itens — o detector do M-188 via "11 anunciados" e 2
// extraídos, e a legenda não tinha o que entregar. O fundador reportou duas
// vezes ("novamente não puxou os links"). O dado chegava mutilado NA ORIGEM.
describe("mapFxTimeline — M-189: post longo (lista) não pode ser decapitado", () => {
  it("preserva post-lista de ~1.400 chars inteiro (11 itens sobrevivem)", () => {
    const itens = Array.from({ length: 11 }, (_, i) =>
      `${i + 1}. repo-numero-${i + 1} (${100 + i}k) - descricao suficientemente longa do item para simular o post real do X

https://github.com/org/repo-numero-${i + 1}`
    ).join("\n\n");
    const textoLongo = `11 GitHub repos with 1.5M+ combined stars replace tools you'd otherwise pay $50K+/year for

${itens}`;
    expect(textoLongo.length).toBeGreaterThan(1000);

    const out = mapFxTimeline(
      { code: 200, results: [tweet({ text: textoLongo, views: 200_000 })] },
      "unicodef1wn",
      OPTS
    );

    expect(out).toHaveLength(1);
    const title = out[0].title ?? "";
    // O ÚLTIMO item tem de sobreviver — era exatamente o que o cap de 500 comia.
    expect(title).toContain("repo-numero-11");
    expect(title.length).toBeGreaterThan(1000);
  });

  it("o cap ainda existe como guarda contra payload absurdo", () => {
    const absurdo = "x".repeat(9000);
    const out = mapFxTimeline(
      { code: 200, results: [tweet({ text: absurdo, views: 200_000 })] },
      "alguem",
      OPTS
    );
    expect((out[0].title ?? "").length).toBeLessThanOrEqual(3000);
  });
});
