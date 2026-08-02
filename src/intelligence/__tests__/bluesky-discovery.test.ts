// src/intelligence/__tests__/bluesky-discovery.test.ts
//
// M-195 — Bluesky Discovery: testes PUROS do mapeador de posts em candidatos
// do radar. Determinístico e SEM rede (nowMs e pisos entram por parâmetro).
// Segue o padrão do x-watchlist.test.ts (fixtures, nunca mock de fetch).
import { describe, it, expect } from "vitest";
import {
  mapBskyPosts,
  isSafeBskyMediaUrl,
  atUriToPostUrl,
  extractPostRecord,
  embedIsVideo,
  BSKY_WINDOW_HOURS,
  BSKY_DEFAULT_MIN_ENGAGEMENT,
} from "../bluesky-discovery.js";

/** 02/08/2026 12:00 UTC — âncora fixa dos testes. */
const NOW_MS = Date.UTC(2026, 7, 2, 12, 0, 0);

const OPTS = {
  nowMs: NOW_MS,
  minEngagement: BSKY_DEFAULT_MIN_ENGAGEMENT,
  windowHours: BSKY_WINDOW_HOURS,
};

const LONG_TEXT =
  "OpenAI just shipped a new reasoning model that scores 98% on the MATH benchmark — best yet.";

/** Factory de um PostView mínimo válido. */
function post(overrides: Record<string, unknown> = {}) {
  return {
    uri: "at://did:plc:abc123/app.bsky.feed.post/rkey001",
    cid: "bafyrei123",
    author: { handle: "test.bsky.social", displayName: "Test User" },
    record: {
      $type: "app.bsky.feed.post",
      text: LONG_TEXT,
      createdAt: new Date(NOW_MS - 2 * 3_600_000).toISOString(),
    },
    indexedAt: new Date(NOW_MS - 2 * 3_600_000).toISOString(),
    likeCount: 30,
    repostCount: 10,
    replyCount: 5,
    ...overrides,
  };
}

// ============================================================
// isSafeBskyMediaUrl
// ============================================================
describe("isSafeBskyMediaUrl (anti-SSRF)", () => {
  it("aceita domínios do CDN oficial do Bluesky", () => {
    expect(
      isSafeBskyMediaUrl("https://video.bsky.app/video/did/cid/playlist.m3u8")
    ).toBe(true);
    expect(
      isSafeBskyMediaUrl("https://video.cdn.bsky.app/vid/abc/playlist.m3u8")
    ).toBe(true);
    expect(
      isSafeBskyMediaUrl("https://cdn.bsky.app/img/feed_thumbnail/plain/did/cid@jpeg")
    ).toBe(true);
  });

  it("rejeita domínios externos ou inválidos", () => {
    expect(isSafeBskyMediaUrl("https://evil.example.com/video.mp4")).toBe(false);
    expect(isSafeBskyMediaUrl("https://notbsky.app/video.mp4")).toBe(false);
    expect(isSafeBskyMediaUrl("https://video.bsky.app.attacker.com/x.m3u8")).toBe(false);
    expect(isSafeBskyMediaUrl(null)).toBe(false);
    expect(isSafeBskyMediaUrl("")).toBe(false);
    expect(isSafeBskyMediaUrl("not-a-url")).toBe(false);
  });
});

// ============================================================
// atUriToPostUrl
// ============================================================
describe("atUriToPostUrl", () => {
  it("converte AT URI em URL pública do bsky.app (com handle)", () => {
    expect(
      atUriToPostUrl(
        "at://did:plc:abc123/app.bsky.feed.post/rkey001",
        "user.bsky.social"
      )
    ).toBe("https://bsky.app/profile/user.bsky.social/post/rkey001");
  });

  it("usa DID como fallback quando handle está ausente", () => {
    expect(
      atUriToPostUrl("at://did:plc:abc123/app.bsky.feed.post/rkey001", undefined)
    ).toBe("https://bsky.app/profile/did:plc:abc123/post/rkey001");
  });

  it("retorna null para URI inválida ou ausente", () => {
    expect(atUriToPostUrl(undefined, "user")).toBeNull();
    expect(atUriToPostUrl("https://not-at-uri.com", "user")).toBeNull();
    expect(atUriToPostUrl("at://did/wrong-nsid/rkey", "user")).toBeNull();
  });
});

// ============================================================
// embedIsVideo
// ============================================================
describe("embedIsVideo", () => {
  it("detecta por $type canônico", () => {
    expect(embedIsVideo({ $type: "app.bsky.embed.video#view" })).toBe(true);
  });

  it("detecta por presença de `playlist` (fallback de field-presence)", () => {
    expect(
      embedIsVideo({ playlist: "https://video.bsky.app/x.m3u8" })
    ).toBe(true);
  });

  it("rejeita embed de imagem ou undefined", () => {
    expect(embedIsVideo({ $type: "app.bsky.embed.images#view", images: [] })).toBe(false);
    expect(embedIsVideo(undefined)).toBe(false);
  });
});

// ============================================================
// extractPostRecord
// ============================================================
describe("extractPostRecord", () => {
  it("extrai o record quando é objeto válido", () => {
    const r = extractPostRecord(
      post({ record: { text: "oi", createdAt: "2026-08-02T10:00:00Z" } }) as never
    );
    expect(r?.text).toBe("oi");
  });

  it("retorna null para record ausente, null, array ou primitivo", () => {
    expect(extractPostRecord({ uri: "x", record: null } as never)).toBeNull();
    expect(extractPostRecord({ uri: "x", record: [] } as never)).toBeNull();
    expect(extractPostRecord({ uri: "x", record: "string" } as never)).toBeNull();
    expect(extractPostRecord({ uri: "x" } as never)).toBeNull();
  });
});

// ============================================================
// mapBskyPosts — casos principais
// ============================================================
describe("mapBskyPosts (M-195)", () => {
  it("post com vídeo do CDN oficial vira candidato 'bluesky' com todos os campos", () => {
    const [c] = mapBskyPosts(
      {
        posts: [
          post({
            likeCount: 200,
            repostCount: 80,
            replyCount: 20,
            embed: {
              $type: "app.bsky.embed.video#view",
              playlist: "https://video.bsky.app/video/did:plc:abc/cid/playlist.m3u8",
              thumbnail: "https://video.cdn.bsky.app/thumb.jpg",
            },
          }),
        ],
      },
      OPTS
    );
    expect(c).toMatchObject({
      sourcePlatform: "bluesky",
      sourceUrl: "https://bsky.app/profile/test.bsky.social/post/rkey001",
      videoUrl: "https://video.bsky.app/video/did:plc:abc/cid/playlist.m3u8",
      audioUrl: null,
      title: LONG_TEXT,
      author: "@test.bsky.social",
      score: 300,
      thumbnailUrl: "https://video.cdn.bsky.app/thumb.jpg",
      openDiscovery: true,
    });
  });

  it("post de texto longo vira candidato 'bluesky-text'; texto curto é descartado", () => {
    const out = mapBskyPosts(
      {
        posts: [
          post(), // LONG_TEXT — deve passar
          post({
            uri: "at://did:plc:abc123/app.bsky.feed.post/rkey002",
            record: {
              text: "Short.", // menos de 30 chars → descartado
              createdAt: new Date(NOW_MS - 1 * 3_600_000).toISOString(),
            },
          }),
        ],
      },
      OPTS
    );
    expect(out).toHaveLength(1);
    expect(out[0].sourcePlatform).toBe("bluesky-text");
    expect(out[0].title).toBe(LONG_TEXT);
  });

  it("filtra reply (record.reply presente), post velho e post abaixo do piso", () => {
    const out = mapBskyPosts(
      {
        posts: [
          // reply → descartado
          post({
            uri: "at://did:plc:abc123/app.bsky.feed.post/r1",
            record: {
              text: LONG_TEXT,
              createdAt: new Date(NOW_MS - 1 * 3_600_000).toISOString(),
              reply: { root: { uri: "at://did/app.bsky.feed.post/root" } },
            },
          }),
          // muito antigo → descartado
          post({
            uri: "at://did:plc:abc123/app.bsky.feed.post/r2",
            record: {
              text: LONG_TEXT,
              createdAt: new Date(NOW_MS - 60 * 3_600_000).toISOString(),
            },
          }),
          // engajamento insuficiente → descartado
          post({
            uri: "at://did:plc:abc123/app.bsky.feed.post/r3",
            record: {
              text: LONG_TEXT,
              createdAt: new Date(NOW_MS - 1 * 3_600_000).toISOString(),
            },
            likeCount: 0,
            repostCount: 1,
            replyCount: 0,
          }),
        ],
      },
      OPTS
    );
    expect(out).toEqual([]);
  });

  it("vídeo com URL fora do CDN oficial é descartado inteiro (não degrada pra text)", () => {
    const out = mapBskyPosts(
      {
        posts: [
          post({
            embed: {
              $type: "app.bsky.embed.video#view",
              playlist: "https://evil.example.com/video.m3u8",
              thumbnail: "https://cdn.bsky.app/thumb.jpg",
            },
          }),
        ],
      },
      OPTS
    );
    expect(out).toEqual([]);
  });

  it("post de texto com imagem: pega thumb do CDN oficial", () => {
    const [c] = mapBskyPosts(
      {
        posts: [
          post({
            embed: {
              $type: "app.bsky.embed.images#view",
              images: [
                {
                  thumb: "https://cdn.bsky.app/img/feed_thumbnail/plain/did/cid@jpeg",
                  fullsize: "https://cdn.bsky.app/img/feed_fullsize/plain/did/cid@jpeg",
                  alt: "",
                },
              ],
            },
          }),
        ],
      },
      OPTS
    );
    expect(c.sourcePlatform).toBe("bluesky-text");
    expect(c.thumbnailUrl).toBe(
      "https://cdn.bsky.app/img/feed_thumbnail/plain/did/cid@jpeg"
    );
  });

  it("imagem com URL fora do CDN não entra como thumb (mas post continua)", () => {
    const [c] = mapBskyPosts(
      {
        posts: [
          post({
            embed: {
              $type: "app.bsky.embed.images#view",
              images: [
                {
                  thumb: "https://evil.example.com/img.jpg",
                  fullsize: "https://evil.example.com/img_full.jpg",
                },
              ],
            },
          }),
        ],
      },
      OPTS
    );
    expect(c.sourcePlatform).toBe("bluesky-text");
    expect(c.thumbnailUrl).toBeNull(); // thumb fora do CDN → descartada
  });

  it("usa indexedAt como fallback quando record não tem createdAt", () => {
    const out = mapBskyPosts(
      {
        posts: [
          {
            uri: "at://did:plc:abc123/app.bsky.feed.post/r_indexed",
            author: { handle: "a.bsky.social" },
            record: { text: LONG_TEXT }, // sem createdAt
            indexedAt: new Date(NOW_MS - 1 * 3_600_000).toISOString(),
            likeCount: 50,
            repostCount: 10,
            replyCount: 5,
          },
        ],
      },
      OPTS
    );
    expect(out).toHaveLength(1);
    expect(out[0].sourcePlatform).toBe("bluesky-text");
  });

  it("openDiscovery=true em todos os candidatos (M-195 — descoberta aberta fail-closed)", () => {
    const [c] = mapBskyPosts({ posts: [post()] }, OPTS);
    expect(c.openDiscovery).toBe(true);
  });

  it("score = soma de likes + reposts + replies", () => {
    const [c] = mapBskyPosts(
      {
        posts: [
          post({ likeCount: 100, repostCount: 50, replyCount: 25 }),
        ],
      },
      OPTS
    );
    expect(c.score).toBe(175);
  });

  it("título truncado no cap de 3000 chars (guarda contra payload absurdo)", () => {
    const absurdo = "a".repeat(9000);
    const [c] = mapBskyPosts(
      {
        posts: [
          post({
            record: {
              text: absurdo,
              createdAt: new Date(NOW_MS - 1 * 3_600_000).toISOString(),
            },
          }),
        ],
      },
      OPTS
    );
    expect((c.title ?? "").length).toBeLessThanOrEqual(3000);
  });

  it("payload malformado → lista vazia, nunca lança", () => {
    expect(mapBskyPosts(null, OPTS)).toEqual([]);
    expect(mapBskyPosts({}, OPTS)).toEqual([]);
    expect(mapBskyPosts({ posts: "not-array" }, OPTS)).toEqual([]);
    expect(mapBskyPosts({ posts: [{}] }, OPTS)).toEqual([]);
    expect(mapBskyPosts({ posts: [{ uri: undefined }] }, OPTS)).toEqual([]);
  });

  it("post sem URI válida é descartado (sem source_url não dá pra creditar)", () => {
    const out = mapBskyPosts(
      {
        posts: [
          {
            // URI de formato inválido (não casa o regex do AT URI)
            uri: "https://bsky.app/profile/user/post/rkey",
            author: { handle: "user.bsky.social" },
            record: { text: LONG_TEXT, createdAt: new Date(NOW_MS - 1 * 3_600_000).toISOString() },
            likeCount: 100,
            repostCount: 20,
            replyCount: 10,
          },
        ],
      },
      OPTS
    );
    expect(out).toEqual([]);
  });
});
