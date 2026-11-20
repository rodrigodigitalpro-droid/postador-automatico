// src/intelligence/__tests__/external-candidates-m238.test.ts
//
// M-238 — ponte Agent-Reach → radar: contrato do payload (zod), extração de
// status, re-resolução no fxtwitter (mock) e o script local em dry-run.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ExternalCandidatesPayloadSchema,
  MAX_EXTERNAL_ITEMS,
  xStatusIdFromUrl,
  collectStatusIds,
  mapFxStatusToCandidate,
  resolveExternalXCandidates,
} from "../external-candidates.js";
import { QUERY_POOL_SURGING } from "../viral-radar.js";

const NOW_MS = Date.UTC(2026, 10, 19, 12, 0, 0);
const NOW_S = Math.floor(NOW_MS / 1000);
const OPTS = { nowMs: NOW_MS, minViews: 50_000, minLikes: 1_000, windowHours: 48 };

function fxStatus(overrides: Record<string, unknown> = {}) {
  return {
    code: 200,
    tweet: {
      id: "2122707362603794601",
      url: "https://x.com/Kling_ai/status/2122707362603794601",
      text: "Meet Kling Image 4.0 — what lives within a moment?",
      created_timestamp: NOW_S - 3 * 3600,
      views: 1_169_667,
      likes: 3_260,
      replying_to: null,
      author: { screen_name: "Kling_ai", name: "Kling AI" },
      media: {
        videos: [
          {
            url: "https://video.twimg.com/amplify_video/1/vid/avc1/478x270/a.mp4",
            thumbnail_url: "https://pbs.twimg.com/media/t.jpg",
            duration: 30,
          },
        ],
      },
      ...overrides,
    },
  };
}

// O script é .mjs fora de src/: import dinâmico por caminho (sem tipos).
type Bridge = {
  parseArgs: (argv: string[]) => { send: boolean; limit: number; channel: string };
  parseStatusUrl: (u: string) => { id: string; handle: string | null } | null;
  extractStatusItems: (
    items: unknown[],
    o?: { max?: number; seen?: Set<string> }
  ) => { items: Array<{ url: string; author?: string }>; descartadosSemVideo: number };
  parseSurgingPool: (src: string) => string[];
  pickQueries: (pool: string[], n: number, nowMs?: number) => string[];
  xSearchQuery: (q: string, nowMs?: number) => string;
  runBridge: (o: Record<string, unknown>) => Promise<{
    sent: boolean;
    payload: { source: string; items: Array<{ url: string }> };
    parada: string | null;
  }>;
};
async function loadBridge(): Promise<Bridge> {
  const href = pathToFileURL(
    join(process.cwd(), "scripts", "agent-reach-bridge.mjs")
  ).href;
  return (await import(/* @vite-ignore */ href)) as Bridge;
}

describe("M-238 — payload (zod)", () => {
  it("aceita o formato mínimo e o completo", () => {
    expect(
      ExternalCandidatesPayloadSchema.safeParse({
        source: "agent-reach-x",
        items: [{ url: "https://x.com/i/status/123456789" }],
      }).success
    ).toBe(true);
    expect(
      ExternalCandidatesPayloadSchema.safeParse({
        source: "agent-reach-reddit",
        userId: "u1",
        items: [
          { url: "https://x.com/a/status/123456789", author: "@a", text: "t", publishedAt: "x" },
        ],
      }).success
    ).toBe(true);
  });

  it("rejeita fonte desconhecida, lista vazia e mais que o teto", () => {
    const item = { url: "https://x.com/i/status/123456789" };
    expect(
      ExternalCandidatesPayloadSchema.safeParse({ source: "x", items: [item] }).success
    ).toBe(false);
    expect(
      ExternalCandidatesPayloadSchema.safeParse({ source: "agent-reach-x", items: [] }).success
    ).toBe(false);
    expect(
      ExternalCandidatesPayloadSchema.safeParse({
        source: "agent-reach-x",
        items: Array.from({ length: MAX_EXTERNAL_ITEMS + 1 }, () => item),
      }).success
    ).toBe(false);
  });
});

describe("M-238 — extração de status", () => {
  it("xStatusIdFromUrl só aceita status do X/Twitter", () => {
    expect(xStatusIdFromUrl("https://x.com/i/status/2122707362603794601")).toBe(
      "2122707362603794601"
    );
    expect(xStatusIdFromUrl("https://twitter.com/foo/status/123456789/video/1")).toBe(
      "123456789"
    );
    expect(xStatusIdFromUrl("https://evil.com/foo/status/123456789")).toBeNull();
    expect(xStatusIdFromUrl("https://x.com/foo")).toBeNull();
    expect(xStatusIdFromUrl("lixo")).toBeNull();
  });

  it("collectStatusIds deduplica e varre o texto quando a URL não é do X", () => {
    const r = collectStatusIds([
      { url: "https://x.com/i/status/111111111" },
      { url: "https://x.com/foo/status/111111111" },
      {
        url: "https://www.reddit.com/r/aivideo/comments/abc",
        text: "olha https://twitter.com/bar/status/222222222 aqui",
      },
      { url: "https://www.reddit.com/r/x/comments/def", text: "sem link" },
    ]);
    expect(r).toEqual({ ids: ["111111111", "222222222"], semStatus: 1 });
  });
});

describe("M-238 — re-resolução no fxtwitter", () => {
  it("post com vídeo vira candidato 'x' com descoberta aberta", () => {
    const c = mapFxStatusToCandidate(fxStatus(), "2122707362603794601", OPTS);
    expect(c).toMatchObject({
      sourcePlatform: "x",
      sourceUrl: "https://x.com/Kling_ai/status/2122707362603794601",
      author: "@Kling_ai",
      score: 1_169_667,
      openDiscovery: true,
    });
  });

  it("post sem vídeo, velho ou abaixo do piso é descartado", () => {
    const longo =
      "Texto comprido o suficiente para virar tweet-print se fosse a watchlist do radar.";
    expect(
      mapFxStatusToCandidate(fxStatus({ media: undefined, text: longo }), "1", OPTS)
    ).toBeNull();
    expect(
      mapFxStatusToCandidate(
        fxStatus({ created_timestamp: NOW_S - 72 * 3600 }),
        "1",
        OPTS
      )
    ).toBeNull();
    expect(
      mapFxStatusToCandidate(fxStatus({ views: 10, likes: 1 }), "1", OPTS)
    ).toBeNull();
    expect(mapFxStatusToCandidate({ code: 404 }, "1", OPTS)).toBeNull();
  });

  it("resolveExternalXCandidates isola falha por item e conta cada etapa", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/333333333")) return new Response("x", { status: 500 });
      if (url.endsWith("/444444444"))
        return new Response(JSON.stringify(fxStatus({ media: undefined })));
      return new Response(JSON.stringify(fxStatus()));
    }) as unknown as typeof fetch;
    const r = await resolveExternalXCandidates(
      [
        { url: "https://x.com/i/status/2122707362603794601" },
        { url: "https://x.com/i/status/333333333" },
        { url: "https://x.com/i/status/444444444" },
        { url: "https://example.com/nada" },
      ],
      { ...OPTS, fetchImpl }
    );
    expect(r.candidates).toHaveLength(1);
    expect(r.stats).toEqual({
      recebidos: 4,
      semStatus: 1,
      statusDistintos: 3,
      falhasFx: 1,
      semVideoOuForaDoPiso: 1,
      candidatos: 1,
    });
  });
});

describe("M-238 — script local agent-reach-bridge.mjs", () => {
  it("parseArgs: dry-run por padrão, teto de 6 queries", async () => {
    const b = await loadBridge();
    expect(b.parseArgs([])).toEqual({ send: false, limit: 6, channel: "twitter" });
    expect(b.parseArgs(["--send", "--limit", "2"])).toMatchObject({ send: true, limit: 2 });
    expect(b.parseArgs(["--send", "--dry-run"]).send).toBe(false);
    expect(b.parseArgs(["--limit=50"]).limit).toBe(6);
  });

  it("extractStatusItems normaliza, deduplica e descarta mídia sem vídeo", async () => {
    const b = await loadBridge();
    const r = b.extractStatusItems([
      { url: "https://x.com/i/status/111111111", author: "fulano", text: "a" },
      { url: "https://twitter.com/fulano/status/111111111" },
      {
        url: "https://x.com/i/status/222222222",
        author: "foto",
        raw: { media_urls: ["https://pbs.twimg.com/media/a.jpg"] },
      },
      { url: "https://www.reddit.com/r/a/comments/b", text: "https://x.com/beltrano/status/333333333" },
      { url: "https://example.com/x" },
    ]);
    expect(r.items.map((i) => i.url)).toEqual([
      "https://x.com/fulano/status/111111111",
      "https://x.com/beltrano/status/333333333",
    ]);
    expect(r.items[0].author).toBe("@fulano");
    expect(r.descartadosSemVideo).toBe(1);
    // O que o script monta passa no contrato da task.
    expect(
      ExternalCandidatesPayloadSchema.safeParse({ source: "agent-reach-x", items: r.items })
        .success
    ).toBe(true);
  });

  it("lê o MESMO pool SURGING do radar (sem cópia que diverge)", async () => {
    const b = await loadBridge();
    const src = readFileSync(
      join(process.cwd(), "src", "intelligence", "viral-radar.ts"),
      "utf8"
    );
    expect(b.parseSurgingPool(src)).toEqual([...new Set(QUERY_POOL_SURGING)]);
    expect(b.pickQueries(["a", "b", "c"], 2, 0)).toEqual(["a", "b"]);
    expect(b.xSearchQuery("Veo 3", NOW_MS)).toBe(
      "Veo 3 filter:videos min_faves:300 since:2026-11-17"
    );
  });

  it("dry-run NÃO chama o trigger; --send chama uma vez", async () => {
    const b = await loadBridge();
    const search = vi.fn(async () => ({
      ok: true,
      items: [{ url: "https://x.com/i/status/555555555", author: "x1" }],
    }));
    const trigger = vi.fn(async () => ({ id: "run_1" }));
    const base = { queries: ["a", "b"], search, trigger, sleep: async () => {}, log: () => {} };

    const dry = await b.runBridge({ ...base, send: false });
    expect(trigger).not.toHaveBeenCalled();
    expect(dry.sent).toBe(false);
    expect(dry.payload.items).toHaveLength(1); // dedup entre queries

    const real = await b.runBridge({ ...base, send: true });
    expect(trigger).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveBeenCalledWith(
      "ingest-external-candidates",
      expect.objectContaining({ source: "agent-reach-x" })
    );
    expect(real.sent).toBe(true);
  });

  it("para no primeiro RATE_LIMITED sem insistir", async () => {
    const b = await loadBridge();
    const search = vi.fn(async () => ({
      ok: false,
      items: [],
      error: { code: "RATE_LIMITED" },
    }));
    const trigger = vi.fn();
    const r = await b.runBridge({
      queries: ["a", "b", "c"],
      send: true,
      search,
      trigger,
      sleep: async () => {},
      log: () => {},
    });
    expect(search).toHaveBeenCalledTimes(1);
    expect(trigger).not.toHaveBeenCalled();
    expect(r.parada).toBe("RATE_LIMITED");
  });
});
