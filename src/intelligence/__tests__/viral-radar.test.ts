import { describe, it, expect } from "vitest";
import {
  parseRedditListing,
  mapYouTubeSearch,
  deriveRedditAudioUrl,
  unescapeRedditUrl,
  dedupeCandidates,
  overCapIds,
  parseCsvEnv,
  publishedAfterISO,
  DEFAULT_SUBREDDITS,
  NEW_CANDIDATES_CAP,
  type RadarCandidate, nonLatinRatio, hashtagCount, passesHeuristicQuality, youtubeIdFromUrl } from "../viral-radar.js";

// ── Fixture: listing do Reddit /r/<sub>/top.json (subconjunto real dos campos) ──
function redditChild(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      is_video: true,
      score: 500,
      title: "This AI video is insane",
      author: "someuser",
      permalink: "/r/aivideo/comments/abc123/this_ai_video/",
      thumbnail: "https://b.thumbs.redditmedia.com/x.jpg?width=140&amp;crop=smart",
      media: {
        reddit_video: {
          fallback_url:
            "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
          duration: 30,
          has_audio: true,
        },
      },
      ...overrides,
    },
  };
}

function redditListing(children: unknown[]) {
  return { data: { children } };
}

describe("parseRedditListing (M-111)", () => {
  it("mapeia um post de vídeo viral em candidato completo", () => {
    const out = parseRedditListing(redditListing([redditChild()]), 150);
    expect(out).toHaveLength(1);
    const c = out[0];
    expect(c.sourcePlatform).toBe("reddit");
    expect(c.sourceUrl).toBe(
      "https://www.reddit.com/r/aivideo/comments/abc123/this_ai_video/"
    );
    expect(c.videoUrl).toBe("https://v.redd.it/xyz/DASH_720.mp4?source=fallback");
    expect(c.audioUrl).toBe(
      "https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback"
    );
    expect(c.title).toBe("This AI video is insane");
    expect(c.author).toBe("u/someuser");
    expect(c.score).toBe(500);
    // thumbnail com &amp; desescapado
    expect(c.thumbnailUrl).toBe(
      "https://b.thumbs.redditmedia.com/x.jpg?width=140&crop=smart"
    );
  });

  it("filtra por score mínimo, não-vídeo e duração > 90s", () => {
    const listing = redditListing([
      redditChild({ score: 10 }), // abaixo do minScore
      redditChild({ is_video: false }), // não é vídeo
      redditChild({
        media: {
          reddit_video: {
            fallback_url: "https://v.redd.it/long/DASH_1080.mp4",
            duration: 120, // > 90s
            has_audio: true,
          },
        },
      }),
      redditChild({ score: 300 }), // passa
    ]);
    const out = parseRedditListing(listing, 150);
    expect(out).toHaveLength(1);
    expect(out[0].score).toBe(300);
  });

  it("pula posts de vídeo sem fallback_url (nada pra baixar) e sem permalink", () => {
    const listing = redditListing([
      redditChild({ media: { reddit_video: { duration: 20 } } }), // sem fallback_url
      redditChild({ permalink: undefined }), // sem source_url
    ]);
    expect(parseRedditListing(listing, 150)).toHaveLength(0);
  });

  it("thumbnail 'self'/'default' (sem imagem) vira null", () => {
    const out = parseRedditListing(
      redditListing([redditChild({ thumbnail: "default" })]),
      150
    );
    expect(out[0].thumbnailUrl).toBeNull();
  });

  it("JSON malformado devolve lista vazia (nunca crash)", () => {
    expect(parseRedditListing(null, 150)).toEqual([]);
    expect(parseRedditListing({}, 150)).toEqual([]);
    expect(parseRedditListing({ data: { children: "nope" } }, 150)).toEqual([]);
  });
});

describe("deriveRedditAudioUrl (M-111 — fragilidade documentada)", () => {
  it("troca o segmento de resolução por DASH_AUDIO_128.mp4 preservando a query", () => {
    expect(
      deriveRedditAudioUrl(
        "https://v.redd.it/xyz/DASH_720.mp4?source=fallback",
        true
      )
    ).toBe("https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback");
  });

  it("lida com segmento sem extensão (DASH_480)", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/abc/DASH_480", undefined)
    ).toBe("https://v.redd.it/abc/DASH_AUDIO_128.mp4");
  });

  it("has_audio=false → null (não deriva trilha inexistente)", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/xyz/DASH_720.mp4", false)
    ).toBeNull();
  });

  it("URL sem padrão DASH reconhecível → null", () => {
    expect(
      deriveRedditAudioUrl("https://v.redd.it/xyz/HLSPlaylist.m3u8", true)
    ).toBeNull();
    expect(deriveRedditAudioUrl(null, true)).toBeNull();
  });

  it("desescapa &amp; antes de derivar", () => {
    expect(
      deriveRedditAudioUrl(
        "https://v.redd.it/xyz/DASH_720.mp4?source=fallback&amp;x=1",
        true
      )
    ).toBe("https://v.redd.it/xyz/DASH_AUDIO_128.mp4?source=fallback&x=1");
  });
});

describe("unescapeRedditUrl", () => {
  it("desescapa entidades HTML comuns", () => {
    expect(unescapeRedditUrl("a&amp;b&lt;c&gt;")).toBe("a&b<c>");
    expect(unescapeRedditUrl("")).toBeNull();
    expect(unescapeRedditUrl(undefined)).toBeNull();
  });
});

describe("mapYouTubeSearch (M-111)", () => {
  it("mapeia itens do search em candidatos (source_url watch?v=, video_url null)", () => {
    const json = {
      items: [
        {
          id: { videoId: "aBc123" },
          snippet: {
            title: "Sora 2 showcase reel",
            channelTitle: "AI Creators",
            thumbnails: {
              high: { url: "https://i.ytimg.com/vi/aBc123/hq.jpg" },
              default: { url: "https://i.ytimg.com/vi/aBc123/def.jpg" },
            },
          },
        },
      ],
    };
    const out = mapYouTubeSearch(json);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject<Partial<RadarCandidate>>({
      sourcePlatform: "youtube",
      sourceUrl: "https://www.youtube.com/watch?v=aBc123",
      videoUrl: null,
      audioUrl: null,
      title: "Sora 2 showcase reel",
      author: "AI Creators",
      score: 0,
      thumbnailUrl: "https://i.ytimg.com/vi/aBc123/hq.jpg",
    });
  });

  it("pula itens sem videoId (ex.: type=channel na resposta)", () => {
    const json = {
      items: [
        { id: { channelId: "UCxxxx" }, snippet: { title: "canal" } },
        { id: { videoId: "ok1" }, snippet: {} },
      ],
    };
    const out = mapYouTubeSearch(json);
    expect(out).toHaveLength(1);
    expect(out[0].sourceUrl).toBe("https://www.youtube.com/watch?v=ok1");
  });

  it("resposta sem items (ou de erro) → lista vazia", () => {
    expect(mapYouTubeSearch({})).toEqual([]);
    expect(mapYouTubeSearch({ error: { code: 403 } })).toEqual([]);
    expect(mapYouTubeSearch(null)).toEqual([]);
  });

  it("cai pra thumbnail medium/default quando não há high", () => {
    const out = mapYouTubeSearch({
      items: [
        {
          id: { videoId: "v2" },
          snippet: {
            thumbnails: { medium: { url: "https://i.ytimg.com/vi/v2/mq.jpg" } },
          },
        },
      ],
    });
    expect(out[0].thumbnailUrl).toBe("https://i.ytimg.com/vi/v2/mq.jpg");
  });
});

describe("dedupeCandidates (M-111)", () => {
  const c = (url: string): RadarCandidate => ({
    sourcePlatform: "reddit",
    sourceUrl: url,
    videoUrl: null,
    audioUrl: null,
    title: null,
    author: null,
    score: 0,
    thumbnailUrl: null,
  });

  it("remove candidatos cujo source_url já é conhecido", () => {
    const known = new Set(["https://x/1"]);
    const out = dedupeCandidates([c("https://x/1"), c("https://x/2")], known);
    expect(out.map((x) => x.sourceUrl)).toEqual(["https://x/2"]);
  });

  it("deduplica dentro do próprio lote (cross-post entre subreddits)", () => {
    const out = dedupeCandidates(
      [c("https://x/3"), c("https://x/3"), c("https://x/4")],
      new Set()
    );
    expect(out.map((x) => x.sourceUrl)).toEqual(["https://x/3", "https://x/4"]);
  });

  it("lista vazia de entrada → vazia", () => {
    expect(dedupeCandidates([], new Set(["a"]))).toEqual([]);
  });
});

describe("overCapIds (M-111 — cap de 30 'new' por usuário)", () => {
  it("abaixo/igual ao cap → nada expira", () => {
    const ids = Array.from({ length: NEW_CANDIDATES_CAP }, (_, i) => `id${i}`);
    expect(overCapIds(ids)).toEqual([]);
    expect(overCapIds(ids.slice(0, 5))).toEqual([]);
  });

  it("acima do cap → retorna os EXCEDENTES (os mais antigos, no fim da lista)", () => {
    // Lista já ordenada do mais novo pro mais antigo; excedentes = a cauda.
    const ids = Array.from({ length: 33 }, (_, i) => `id${i}`);
    const expired = overCapIds(ids);
    expect(expired).toHaveLength(3);
    expect(expired).toEqual(["id30", "id31", "id32"]);
  });

  it("respeita um cap customizado", () => {
    expect(overCapIds(["a", "b", "c", "d"], 2)).toEqual(["c", "d"]);
  });
});

describe("parseCsvEnv (M-111)", () => {
  it("undefined/vazio → fallback", () => {
    expect(parseCsvEnv(undefined, DEFAULT_SUBREDDITS)).toBe(DEFAULT_SUBREDDITS);
    expect(parseCsvEnv("  , ,", DEFAULT_SUBREDDITS)).toBe(DEFAULT_SUBREDDITS);
  });

  it("CSV é trimado e filtrado", () => {
    expect(parseCsvEnv(" aivideo , StableDiffusion ,", ["x"])).toEqual([
      "aivideo",
      "StableDiffusion",
    ]);
  });
});

describe("publishedAfterISO (M-111)", () => {
  it("retorna RFC3339 de agora - N dias", () => {
    const now = new Date("2026-07-05T00:00:00.000Z");
    expect(publishedAfterISO(7, now)).toBe("2026-06-28T00:00:00.000Z");
  });
});


describe("M-111b — heurísticas de qualidade do radar", () => {
  it("nonLatinRatio: título em devanágari/urdu estoura o limite; pt/en não", () => {
    expect(nonLatinRatio("Sora 2 cinematic showcase")).toBe(0);
    expect(nonLatinRatio("A IA mudou o jogo — çãé!")).toBe(0);
    expect(nonLatinRatio("یا اللہ نمازی کی مدد فرما")).toBeGreaterThan(0.5);
    expect(nonLatinRatio("नमस्ते दुनिया AI")).toBeGreaterThan(0.2);
  });

  it("hashtagCount conta farm de hashtag", () => {
    expect(hashtagCount("Sora 2 é surreal")).toBe(0);
    expect(hashtagCount("bus #video #viral #magic #ai #grandma #viralvideo")).toBe(6);
  });

  it("passesHeuristicQuality derruba spam e mantém showcase", () => {
    const base = {
      sourcePlatform: "youtube" as const,
      sourceUrl: "https://www.youtube.com/watch?v=abc12345",
      videoUrl: null, audioUrl: null, author: null, score: 0, thumbnailUrl: null,
    };
    expect(passesHeuristicQuality({ ...base, title: "Higgsfield Seedance 2.0 cinematic demo" })).toBe(true);
    expect(passesHeuristicQuality({ ...base, title: "rangka bus dengan penumpang #video #viral #magic #automobile #ai #grandma #viralvideo" })).toBe(false);
    expect(passesHeuristicQuality({ ...base, title: "یا اللہ نمازی کی مدد فرما #viral" })).toBe(false);
    expect(passesHeuristicQuality({ ...base, title: null })).toBe(false);
  });

  it("youtubeIdFromUrl extrai o id de watch?v=", () => {
    expect(youtubeIdFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeIdFromUrl("https://v.redd.it/abc")).toBe(null);
  });
});

// M-146 — rotação diária de queries (o pool fixo esgotava no dedup).
import {
  rotateQueries,
  utcDayIndex,
  rotationWindowIndex,
  QUERY_POOL_PROVEN,
  QUERY_POOL_SURGING,
} from "../viral-radar.js";

describe("rotateQueries (M-146)", () => {
  it("dias consecutivos cobrem janelas diferentes do pool", () => {
    const d0 = rotateQueries(QUERY_POOL_PROVEN, 5, 0);
    const d1 = rotateQueries(QUERY_POOL_PROVEN, 5, 1);
    const d2 = rotateQueries(QUERY_POOL_PROVEN, 5, 2);
    expect(d0).toHaveLength(5);
    expect(d0).not.toEqual(d1);
    expect(d1).not.toEqual(d2);
  });

  it("o ciclo percorre o pool inteiro (nenhuma query órfã)", () => {
    const seen = new Set<string>();
    for (let day = 0; day < QUERY_POOL_PROVEN.length; day++) {
      for (const q of rotateQueries(QUERY_POOL_PROVEN, 5, day)) seen.add(q);
    }
    expect(seen.size).toBe(QUERY_POOL_PROVEN.length);
  });

  it("wrap-around: janela que passa do fim volta pro início", () => {
    const pool = ["a", "b", "c"];
    expect(rotateQueries(pool, 2, 1)).toEqual(["c", "a"]);
  });

  it("count maior que o pool devolve o pool inteiro (sem repetir)", () => {
    const pool = ["a", "b"];
    expect(rotateQueries(pool, 5, 0)).toEqual(["a", "b"]);
  });

  it("pool vazio / count 0 → []", () => {
    expect(rotateQueries([], 5, 0)).toEqual([]);
    expect(rotateQueries(["a"], 0, 0)).toEqual([]);
  });

  it("surging: pools distintos e dia determinístico", () => {
    const day = utcDayIndex(new Date("2026-07-16T07:00:00Z"));
    expect(day).toBe(utcDayIndex(new Date("2026-07-16T23:59:00Z")));
    expect(day + 1).toBe(utcDayIndex(new Date("2026-07-17T00:00:01Z")));
    expect(rotateQueries(QUERY_POOL_SURGING, 5, day)).toHaveLength(5);
  });

  // M-156b — semente por janela de 6h: o "Vasculhar agora" da tarde varre
  // um trecho diferente do pool da varredura da manhã.
  it("rotationWindowIndex muda a cada 6h (4 janelas/dia)", () => {
    const w7 = rotationWindowIndex(new Date("2026-07-18T07:00:00Z"));
    const w11 = rotationWindowIndex(new Date("2026-07-18T11:59:00Z"));
    const w17 = rotationWindowIndex(new Date("2026-07-18T17:07:00Z"));
    expect(w7).toBe(w11); // mesma janela 06-12h
    expect(w17).toBeGreaterThan(w7); // janela da tarde é OUTRA
    // janelas diferentes ⇒ queries diferentes
    expect(rotateQueries(QUERY_POOL_PROVEN, 8, w7)).not.toEqual(
      rotateQueries(QUERY_POOL_PROVEN, 8, w17)
    );
  });
});
