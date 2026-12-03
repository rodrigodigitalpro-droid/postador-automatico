// src/intelligence/__tests__/x-watchlist.test.ts
//
// M-168 — a watchlist do X: mapeamento PURO da timeline do fxtwitter em
// candidatos do radar (a fonte que replica o fluxo manual comprovado).
// Determinístico e SEM rede (nowMs e pisos entram por parâmetro).
//
// Fase 14 (1a) — a segunda metade do arquivo cobre a leitura rica com
// fixtures no FORMATO REAL do fxtwitter (medido em 01/12/2026): régua própria
// do post com vídeo, o que sai por não servir de reel, a variante gravada em
// video_url, os sinais da leitura e — o que NÃO pode mudar — a pauta de
// comentários e a leitura com as flags nos valores de antes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  mapFxTimeline,
  pickXVideoVariantUrl,
  fetchXWatchlistCandidates,
  fetchXAgendaCandidates,
  stripTrailingTco,
  DEFAULT_X_WATCHLIST,
  X_TEXT_MIN_CHARS,
  X_VIDEO_MIN_VIEWS_DEFAULT,
  X_VIDEO_MIN_LIKES_DEFAULT,
  X_VIDEO_MIN_SECONDS_DEFAULT,
  X_VIDEO_MAX_HEIGHT_DEFAULT,
} from "../x-watchlist.js";
import { judgeDownDefaultRelevant } from "../viral-radar.js";
import { mapFxStatusToCandidate } from "../external-candidates.js";
import { xPostedAtFromUrl } from "../radar-prescore.js";
import { findIdentityCollision } from "../../publish/duplicate-guard.js";
import { contratoDaGuardaDoDono } from "./contrato-guarda-do-dono.js";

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

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1a) — LEITURA RICA E RÉGUA PRÓPRIA DE VÍDEO
//
// Fixtures no formato REAL de /2/profile/{handle}/statuses (medido em
// 01/12/2026): contadores (replies/reposts/likes/bookmarks/quotes/views),
// author.followers, possibly_sensitive, replying_to como OBJETO, reposted_by
// e media.videos[] com `formats` — a resolução de cada variante só aparece no
// caminho da URL, e `url` é sempre a MAIOR variante.
// ═════════════════════════════════════════════════════════════════════════

/** 30/11/2026 12:00 UTC — âncora dos testes da Fase 14. */
const F14_NOW_MS = Date.UTC(2026, 10, 30, 12, 0, 0);
const HORA_MS = 3_600_000;

/** Id do X (snowflake) de um instante: o relógio do post fica nos bits de cima. */
let sequencia = 0n;
const snowflake = (ms: number) =>
  (((BigInt(ms) - 1288834974657n) << 22n) + ++sequencia).toString();

const TEXTO_F14 =
  "Our new video model turns a single photo into a 20-second clip with synced audio. Rolling out today.";

type Degrau = [largura: number, altura: number, bitrate: number];

/** Escadas de variantes como o CDN do X entrega (medidas em 01/12/2026). */
const ESCADA_4K: Degrau[] = [
  [480, 270, 256_000],
  [640, 360, 832_000],
  [1280, 720, 2_176_000],
  [1920, 1080, 10_368_000],
  [3840, 2160, 25_128_000],
];
const ESCADA_1080 = ESCADA_4K.slice(0, 4);
const ESCADA_720 = ESCADA_4K.slice(0, 3);
const ESCADA_EM_PE: Degrau[] = [
  [320, 568, 632_000],
  [480, 852, 950_000],
  [720, 1280, 2_176_000],
  [1080, 1920, 10_368_000],
];
const ESCADA_QUADRADA: Degrau[] = [
  [320, 320, 432_000],
  [540, 540, 832_000],
  [720, 720, 1_280_000],
  [1080, 1080, 8_768_000],
  [2880, 2880, 25_128_000],
];

const MIDIA = "2125628610073739270";
const urlDaVariante = (largura: number, altura: number, midia: string = MIDIA) =>
  `https://video.twimg.com/amplify_video/${midia}/vid/avc1/${largura}x${altura}/clipe.mp4?tag=29`;
const urlDoM3u8 = (midia: string = MIDIA) =>
  `https://video.twimg.com/amplify_video/${midia}/pl/lista.m3u8?tag=29`;

/** media.videos[] de um vídeo: m3u8 + variantes MP4; `url` = a maior. */
function fxVideo(
  o: { midia?: string; duration?: number; escada?: Degrau[] } = {}
) {
  const midia = o.midia ?? MIDIA;
  const escada = o.escada ?? ESCADA_1080;
  const [largura, altura] = escada[escada.length - 1];
  return {
    id: midia,
    url: urlDaVariante(largura, altura, midia),
    thumbnail_url: `https://pbs.twimg.com/amplify_video_thumb/${midia}/img/capa.jpg`,
    duration: o.duration ?? 60,
    width: largura,
    height: altura,
    format: "video/mp4",
    type: "video",
    publisher: null,
    formats: [
      { url: urlDoM3u8(midia), container: "m3u8" },
      ...escada.map(([w, h, bitrate]) => ({
        url: urlDaVariante(w, h, midia),
        bitrate,
        container: "mp4",
        codec: "h264",
      })),
    ],
  };
}

const URL_DO_GIF = "https://video.twimg.com/tweet_video/GifDeExemplo0001.mp4";

/** GIF do X: chega como "vídeo" de duração 0 e URL sem resolução. */
function fxGif() {
  return {
    id: "2126025414816739328",
    url: URL_DO_GIF,
    thumbnail_url: "https://pbs.twimg.com/tweet_video_thumb/GifDeExemplo0001.jpg",
    duration: 0,
    width: 480,
    height: 400,
    format: "video/mp4",
    type: "gif",
    publisher: null,
    formats: [{ url: URL_DO_GIF, bitrate: 0, container: "mp4", codec: "h264" }],
  };
}

/** Um post da timeline. `horas` = idade; o id é o snowflake desse instante. */
function fxTweet(
  o: { horas?: number; autor?: string; seguidores?: number } & Record<
    string,
    unknown
  > = {}
) {
  const { horas = 3, autor = "contaoficial", seguidores = 250_000, ...campos } = o;
  const criadoS = Math.floor((F14_NOW_MS - horas * HORA_MS) / 1000);
  const id = snowflake(criadoS * 1000);
  return {
    url: `https://x.com/${autor}/status/${id}`,
    id,
    text: TEXTO_F14,
    author: { screen_name: autor, name: "Conta Oficial", followers: seguidores },
    replies: 41,
    reposts: 120,
    likes: 900,
    bookmarks: 77,
    quotes: 12,
    created_timestamp: criadoS,
    possibly_sensitive: false,
    views: 80_000,
    lang: "en",
    replying_to: null as unknown,
    media: {} as Record<string, unknown>,
    reposted_by: null as unknown,
    ...campos,
  };
}

const pagina = (...results: unknown[]) => ({
  code: 200,
  results,
  cursor: { top: "DAABCgAB", bottom: "DAABCgAC" },
});

/** A varredura do radar não passa piso: vale a régua das envs. */
const RADAR = { nowMs: F14_NOW_MS };

const ENVS_DA_REGUA = [
  "VIRAL_X_MIN_VIEWS",
  "VIRAL_X_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_VIEWS",
  "VIRAL_X_VIDEO_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_SECONDS",
  "VIRAL_X_VIDEO_MAX_HEIGHT",
];

/** Zera as envs da régua: o teste parte dos DEFAULTS do código, não do shell de quem roda. */
function reguaPadrao() {
  for (const nome of ENVS_DA_REGUA) vi.stubEnv(nome, "");
}

function limpar() {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
}

describe("Fase 14 (1a) — régua própria do post com vídeo", () => {
  beforeEach(reguaPadrao);
  afterEach(limpar);

  it("os defaults são os medidos: 5 mil views, 100 curtidas, 6 s, 1080p", () => {
    expect([
      X_VIDEO_MIN_VIEWS_DEFAULT,
      X_VIDEO_MIN_LIKES_DEFAULT,
      X_VIDEO_MIN_SECONDS_DEFAULT,
      X_VIDEO_MAX_HEIGHT_DEFAULT,
    ]).toEqual([5_000, 100, 6, 1080]);
  });

  it("vídeo com 6 mil views — abaixo do piso antigo, acima do novo — vira candidato 'x'", () => {
    const t = fxTweet({ views: 6_000, likes: 40, media: { videos: [fxVideo()] } });
    const out = mapFxTimeline(pagina(t), "contaoficial", RADAR);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      sourcePlatform: "x",
      sourceUrl: t.url,
      videoUrl: urlDaVariante(1920, 1080),
      audioUrl: null,
      title: TEXTO_F14,
      author: "@contaoficial",
      score: 6_000,
      thumbnailUrl: `https://pbs.twimg.com/amplify_video_thumb/${MIDIA}/img/capa.jpg`,
      openDiscovery: true,
    });
  });

  it("post de TEXTO continua no piso antigo (50 mil views OU 1 mil curtidas)", () => {
    const fraco = fxTweet({ views: 6_000, likes: 40 });
    const porViews = fxTweet({ views: 60_000, likes: 40 });
    const porCurtidas = fxTweet({ views: 900, likes: 1_200 });
    const out = mapFxTimeline(
      pagina(fraco, porViews, porCurtidas),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => [c.sourcePlatform, c.sourceUrl])).toEqual([
      ["x-text", porViews.url],
      ["x-text", porCurtidas.url],
    ]);
  });

  it("piso de vídeo é OU: curtidas seguram com poucas views; abaixo dos dois, sai", () => {
    const media = { videos: [fxVideo()] };
    const porCurtidas = fxTweet({ views: 900, likes: 100, media });
    const porViews = fxTweet({ views: 5_000, likes: 0, media });
    const abaixo = fxTweet({ views: 4_999, likes: 99, media });
    const out = mapFxTimeline(
      pagina(porCurtidas, porViews, abaixo),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => c.sourceUrl)).toEqual([porCurtidas.url, porViews.url]);
  });

  it("as envs do vídeo movem só o piso do vídeo; o do texto fica onde estava", () => {
    vi.stubEnv("VIRAL_X_VIDEO_MIN_VIEWS", "20000");
    vi.stubEnv("VIRAL_X_VIDEO_MIN_LIKES", "400");
    const media = { videos: [fxVideo()] };
    const videoFraco = fxTweet({ views: 6_000, likes: 40, media });
    const videoBom = fxTweet({ views: 25_000, likes: 40, media });
    const textoMedio = fxTweet({ views: 25_000, likes: 40 });
    const textoBom = fxTweet({ views: 60_000, likes: 40 });
    const out = mapFxTimeline(
      pagina(videoFraco, videoBom, textoMedio, textoBom),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => [c.sourcePlatform, c.sourceUrl])).toEqual([
      ["x", videoBom.url],
      ["x-text", textoBom.url],
    ]);
  });

  it("valor inválido na env cai no default COM aviso (nunca desliga o piso em silêncio)", () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_VIDEO_MIN_VIEWS", "cinco mil");
    const media = { videos: [fxVideo()] };
    const out = mapFxTimeline(
      pagina(
        fxTweet({ views: 4_000, likes: 10, media }),
        fxTweet({ views: 6_000, likes: 10, media })
      ),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => c.score)).toEqual([6_000]);
    expect(aviso).toHaveBeenCalledWith(
      expect.stringContaining("VIRAL_X_VIDEO_MIN_VIEWS")
    );
  });

  it("vídeo do post CITADO: vale o piso de vídeo, com os números do post de fora", () => {
    const t = fxTweet({
      views: 6_000,
      likes: 40,
      text: "This is the demo everyone is talking about, watch until the end.",
      quote: {
        text: "Introducing our new model.",
        possibly_sensitive: false,
        media: {
          videos: [fxVideo({ midia: "2125331261908717568", escada: ESCADA_4K })],
        },
      },
    });
    const [c] = mapFxTimeline(pagina(t), "contaoficial", RADAR);
    expect(c.sourcePlatform).toBe("x");
    // A variante é escolhida entre as do vídeo citado.
    expect(c.videoUrl).toBe(urlDaVariante(1920, 1080, "2125331261908717568"));
    expect(c.title).toContain("[post citado] Introducing our new model.");
    expect(c.score).toBe(6_000);
  });
});

describe("Fase 14 (1a) — o que não serve de matéria-prima pra reel sai (e não vira print)", () => {
  beforeEach(reguaPadrao);
  afterEach(limpar);

  it("GIF: 'vídeo' de duração 0", () => {
    const out = mapFxTimeline(
      pagina(fxTweet({ media: { videos: [fxGif()] } })),
      "contaoficial",
      RADAR
    );
    expect(out).toEqual([]);
  });

  it("GIF sai pelo TIPO, mesmo que a duração não venha (ou venha preenchida)", () => {
    const semDuracao = fxTweet({
      media: { videos: [{ ...fxGif(), duration: undefined }] },
    });
    const comDuracao = fxTweet({ media: { videos: [{ ...fxGif(), duration: 8 }] } });
    expect(
      mapFxTimeline(pagina(semDuracao, comDuracao), "contaoficial", RADAR)
    ).toEqual([]);
  });

  it("vídeo com menos de 6 s sai; com 6 s cravados entra; sem duração informada entra", () => {
    const curto = fxTweet({ media: { videos: [fxVideo({ duration: 5.9 })] } });
    const noLimite = fxTweet({ media: { videos: [fxVideo({ duration: 6 })] } });
    const semDuracao = fxTweet({
      media: { videos: [{ ...fxVideo(), duration: undefined }] },
    });
    const out = mapFxTimeline(
      pagina(curto, noLimite, semDuracao),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => c.sourceUrl)).toEqual([noLimite.url, semDuracao.url]);
    expect(out.map((c) => c.sinais?.duracaoS)).toEqual([6, null]);
  });

  it("VIRAL_X_VIDEO_MIN_SECONDS ajusta o mínimo; 0 desliga (o GIF volta a passar)", () => {
    const de10s = fxTweet({ media: { videos: [fxVideo({ duration: 10 })] } });
    const gif = fxTweet({ media: { videos: [fxGif()] } });
    vi.stubEnv("VIRAL_X_VIDEO_MIN_SECONDS", "15");
    expect(mapFxTimeline(pagina(de10s, gif), "contaoficial", RADAR)).toEqual([]);
    vi.stubEnv("VIRAL_X_VIDEO_MIN_SECONDS", "0");
    expect(
      mapFxTimeline(pagina(de10s, gif), "contaoficial", RADAR).map(
        (c) => c.sourceUrl
      )
    ).toEqual([de10s.url, gif.url]);
  });

  it("post que o X marcou como sensível sai — inclusive quando o vídeo vem do citado", () => {
    const sensivel = fxTweet({
      possibly_sensitive: true,
      media: { videos: [fxVideo()] },
    });
    const citadoSensivel = fxTweet({
      quote: {
        text: "Quoted post with the video.",
        possibly_sensitive: true,
        media: { videos: [fxVideo()] },
      },
    });
    expect(
      mapFxTimeline(pagina(sensivel, citadoSensivel), "contaoficial", RADAR)
    ).toEqual([]);
  });

  it("a marca do CITADO não derruba o post com vídeo PRÓPRIO; post de texto não é afetado", () => {
    const videoProprio = fxTweet({
      media: { videos: [fxVideo()] },
      quote: { text: "Quoted post without video.", possibly_sensitive: true },
    });
    const texto = fxTweet({ views: 60_000, possibly_sensitive: true });
    const out = mapFxTimeline(pagina(videoProprio, texto), "contaoficial", RADAR);
    expect(out.map((c) => c.sourcePlatform)).toEqual(["x", "x-text"]);
  });

  it("os filtros de sempre seguem: resposta (replying_to como OBJETO), vídeo acima de 300 s, fora do CDN e post velho", () => {
    const media = { videos: [fxVideo()] };
    const resposta = fxTweet({
      media,
      replying_to: {
        screen_name: "contaoficial",
        status: "2125334391195070471",
        url: "https://x.com/contaoficial/status/2125334391195070471",
        profile_url: "https://x.com/contaoficial",
      },
    });
    const longo = fxTweet({
      media: { videos: [fxVideo({ duration: 716.59, escada: ESCADA_4K })] },
    });
    const foraDoCdn = fxTweet({
      media: {
        videos: [
          { ...fxVideo(), url: "https://evil.example.com/vid/avc1/1280x720/a.mp4" },
        ],
      },
    });
    const velho = fxTweet({ horas: 60, media });
    expect(
      mapFxTimeline(pagina(resposta, longo, foraDoCdn, velho), "contaoficial", RADAR)
    ).toEqual([]);
  });
});

describe("Fase 14 (1a) — video_url recebe a melhor variante de até 1080p", () => {
  beforeEach(reguaPadrao);
  afterEach(limpar);

  const gravada = (escada: Degrau[]) =>
    mapFxTimeline(
      pagina(fxTweet({ media: { videos: [fxVideo({ escada })] } })),
      "contaoficial",
      RADAR
    )[0]?.videoUrl;

  it("fonte em 4K: grava 1920x1080, não a principal de 3840x2160", () => {
    expect(gravada(ESCADA_4K)).toBe(urlDaVariante(1920, 1080));
  });

  it("vídeo em pé 1080x1920 conta como 1080p (a régua é o lado menor)", () => {
    expect(gravada(ESCADA_EM_PE)).toBe(urlDaVariante(1080, 1920));
  });

  it("quadrado com principal de 2880x2880: grava 1080x1080", () => {
    expect(gravada(ESCADA_QUADRADA)).toBe(urlDaVariante(1080, 1080));
  });

  it("fonte que já cabe no teto fica na principal", () => {
    expect(gravada(ESCADA_720)).toBe(urlDaVariante(1280, 720));
  });

  it("VIRAL_X_VIDEO_MAX_HEIGHT=720 baixa o teto; 0 mantém a principal (4K)", () => {
    vi.stubEnv("VIRAL_X_VIDEO_MAX_HEIGHT", "720");
    expect(gravada(ESCADA_4K)).toBe(urlDaVariante(1280, 720));
    expect(gravada(ESCADA_EM_PE)).toBe(urlDaVariante(720, 1280));
    vi.stubEnv("VIRAL_X_VIDEO_MAX_HEIGHT", "0");
    expect(gravada(ESCADA_4K)).toBe(urlDaVariante(3840, 2160));
  });

  it("a variante gravada segue sendo o MESMO clipe para a trava de duplicata (M-197)", () => {
    // O painel (web/lib/x-video.ts) e as linhas de antes da Fase 14 guardam a
    // URL PRINCIPAL do vídeo; a varredura grava outra variante. A trava de
    // identidade exata do piloto tem de reconhecer as duas como a mesma mídia.
    const video = fxVideo({ escada: ESCADA_4K });
    const proprio = fxTweet({ media: { videos: [video] } });
    const citando = fxTweet({
      autor: "curador",
      text: "This is the demo everyone is talking about, watch until the end.",
      quote: { text: "Introducing our new model.", media: { videos: [video] } },
    });
    const [daVarredura, quote] = mapFxTimeline(
      pagina(proprio, citando),
      "contaoficial",
      RADAR
    );
    expect(daVarredura.videoUrl).toBe(urlDaVariante(1920, 1080));
    expect(daVarredura.videoUrl).not.toBe(video.url);

    // O mesmo post colado no painel: URL de compartilhamento + vídeo principal.
    const coladoNoPainel = {
      videoUrl: video.url,
      title: TEXTO_F14,
      sourceUrl: `${proprio.url}?s=46`,
    };
    expect(findIdentityCollision(daVarredura, [coladoNoPainel])?.key).toBe(
      `media:video.twimg.com/amplify_video/${MIDIA}`
    );
    // E o quote-tweet desse vídeo (outro post, outro texto) colide também.
    expect(quote.sourceUrl).toBe(citando.url);
    expect(findIdentityCollision(quote, [coladoNoPainel])?.key).toBe(
      `media:video.twimg.com/amplify_video/${MIDIA}`
    );
  });
});

describe("Fase 14 (1a) — pickXVideoVariantUrl", () => {
  it("só concorre MP4 do CDN oficial com a resolução na URL (m3u8, outro host, webm e URL sem resolução ficam de fora)", () => {
    const video = {
      url: urlDaVariante(1280, 720),
      formats: [
        { url: urlDoM3u8(), container: "m3u8" },
        {
          url: "https://evil.example.com/vid/avc1/1920x1080/clipe.mp4",
          bitrate: 9_000_000,
          container: "mp4",
        },
        {
          url: `https://video.twimg.com/amplify_video/${MIDIA}/vid/sem-resolucao.mp4`,
          bitrate: 9_000_000,
          container: "mp4",
        },
        {
          url: `https://video.twimg.com/amplify_video/${MIDIA}/vid/vp9/1920x1080/clipe.webm`,
          bitrate: 9_000_000,
          container: "webm",
        },
        { url: "isto não é url", bitrate: 9_000_000, container: "mp4" },
        { url: urlDaVariante(640, 360), bitrate: 832_000, container: "mp4", codec: "h264" },
        { url: urlDaVariante(1280, 720), bitrate: 2_176_000, container: "mp4", codec: "h264" },
      ],
    };
    expect(pickXVideoVariantUrl(video, 1080)).toBe(urlDaVariante(1280, 720));
  });

  it("variante sem `container` vale quando a URL termina em .mp4", () => {
    const video = {
      url: urlDaVariante(3840, 2160),
      formats: [{ url: urlDaVariante(1920, 1080) }, { url: urlDaVariante(3840, 2160) }],
    };
    expect(pickXVideoVariantUrl(video, 1080)).toBe(urlDaVariante(1920, 1080));
  });

  it("sem `formats` (resposta antiga), GIF ou teto 0: devolve a principal", () => {
    const semFormats = { url: "https://video.twimg.com/ext_tw_video/1/pu/vid/clipe.mp4" };
    expect(pickXVideoVariantUrl(semFormats, 1080)).toBe(semFormats.url);
    expect(pickXVideoVariantUrl(fxGif(), 1080)).toBe(URL_DO_GIF);
    expect(pickXVideoVariantUrl(fxVideo({ escada: ESCADA_4K }), 0)).toBe(
      urlDaVariante(3840, 2160)
    );
  });

  it("`formats` incompleto: a principal também concorre", () => {
    // Em formats só vieram o m3u8 e UMA variante pequena; a principal (1080p)
    // não está na lista. Se ela não concorresse, a escolha cairia em 640x360.
    const video = {
      url: urlDaVariante(1920, 1080),
      formats: [
        { url: urlDoM3u8(), container: "m3u8" },
        { url: urlDaVariante(640, 360), bitrate: 832_000, container: "mp4", codec: "h264" },
      ],
    };
    expect(pickXVideoVariantUrl(video, 1080)).toBe(urlDaVariante(1920, 1080));
    // Concorrer não é ganhar sempre: principal acima do teto perde para a que cabe.
    expect(
      pickXVideoVariantUrl({ ...video, url: urlDaVariante(3840, 2160) }, 1080)
    ).toBe(urlDaVariante(640, 360));
  });

  it("`formats` só com o m3u8: a principal é a única MP4 conhecida", () => {
    const video = {
      url: urlDaVariante(1920, 1080),
      formats: [{ url: urlDoM3u8(), container: "m3u8" }],
    };
    expect(pickXVideoVariantUrl(video, 1080)).toBe(urlDaVariante(1920, 1080));
  });

  it("todas as variantes acima do teto: fica com a MENOR delas", () => {
    const video = fxVideo({ escada: ESCADA_4K.slice(3) }); // só 1080p e 4K
    expect(pickXVideoVariantUrl(video, 720)).toBe(urlDaVariante(1920, 1080));
  });

  it("desempate: mesmo lado menor → mais área; mesma resolução → maior bitrate", () => {
    const maisArea = {
      url: urlDaVariante(654, 360),
      formats: [
        { url: urlDaVariante(640, 360), bitrate: 9_000_000, container: "mp4" },
        { url: urlDaVariante(654, 360), bitrate: 800_000, container: "mp4" },
      ],
    };
    expect(pickXVideoVariantUrl(maisArea, 1080)).toBe(urlDaVariante(654, 360));
    const maisBitrate = {
      url: urlDaVariante(1280, 720, "1"),
      formats: [
        { url: urlDaVariante(1280, 720, "1"), bitrate: 1_000_000, container: "mp4" },
        { url: urlDaVariante(1280, 720, "2"), bitrate: 2_176_000, container: "mp4" },
      ],
    };
    expect(pickXVideoVariantUrl(maisBitrate, 1080)).toBe(
      urlDaVariante(1280, 720, "2")
    );
  });

  it("principal fora do CDN e nenhuma variante válida → null; vídeo ausente → null", () => {
    expect(
      pickXVideoVariantUrl({ url: "https://evil.example.com/a.mp4" }, 1080)
    ).toBeNull();
    expect(pickXVideoVariantUrl(null, 1080)).toBeNull();
    expect(pickXVideoVariantUrl(undefined, 0)).toBeNull();
  });
});

describe("Fase 14 (1a) — sinais da leitura (viajam no candidato em memória)", () => {
  beforeEach(reguaPadrao);
  afterEach(limpar);

  /** A conta da especificação, refeita aqui: views ÷ max(0,15; 1 − e^(−h/12)). */
  const projecaoEsperada = (views: number, horas: number) =>
    views / Math.max(0.15, 1 - Math.exp(-horas / 12));

  it("leva idade real, velocidade, reposts, duração, seguidores e a pré-nota", () => {
    const t = fxTweet({
      horas: 3,
      views: 60_000,
      likes: 900,
      reposts: 120,
      seguidores: 250_000,
      media: { videos: [fxVideo({ duration: 48.6 })] },
    });
    const [c] = mapFxTimeline(pagina(t), "contaoficial", RADAR);
    expect(c.sinais).toEqual({
      postadoEmMs: F14_NOW_MS - 3 * HORA_MS,
      lidoEmMs: F14_NOW_MS,
      idadeH: 3,
      views: 60_000,
      likes: 900,
      reposts: 120,
      duracaoS: 48.6,
      seguidoresAutor: 250_000,
      viewsPorHora: 20_000,
      projecao: expect.closeTo(projecaoEsperada(60_000, 3), 6),
      razaoAutor: 1,
      preScore: expect.closeTo(Math.log10(20_001), 9),
    });
  });

  it("a data escrita no id do post (snowflake) é a mesma que o fxtwitter informa", () => {
    const t = fxTweet({ horas: 7, media: { videos: [fxVideo()] } });
    const [c] = mapFxTimeline(pagina(t), "contaoficial", RADAR);
    expect(xPostedAtFromUrl(c.sourceUrl)?.getTime()).toBe(c.sinais?.postadoEmMs);
  });

  it("aceita `reposts` (API /2) e `retweets` (API antiga); sem nenhum dos dois, null", () => {
    const media = { videos: [fxVideo()] };
    const daApi2 = fxTweet({ reposts: 138, media });
    const daAntiga = fxTweet({ reposts: undefined, retweets: 77, media });
    const semNenhum = fxTweet({ reposts: undefined, media });
    const out = mapFxTimeline(
      pagina(daApi2, daAntiga, semNenhum),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => c.sinais?.reposts)).toEqual([138, 77, null]);
  });

  it("post de texto também leva sinais, com duração nula", () => {
    const [c] = mapFxTimeline(
      pagina(fxTweet({ horas: 10, views: 60_000 })),
      "contaoficial",
      RADAR
    );
    expect(c.sourcePlatform).toBe("x-text");
    expect(c.sinais).toMatchObject({
      idadeH: 10,
      views: 60_000,
      duracaoS: null,
      viewsPorHora: 6_000,
    });
  });

  it("razão do autor: projeção do post ÷ mediana dos OUTROS posts originais do autor na página", () => {
    // 6 posts de 4 dias: fora da janela (não viram candidato), mas são a
    // régua do autor — o que ele costuma render depois de maduro.
    const maduros = [8_000, 9_000, 10_000, 11_000, 12_000, 30_000].map((views) =>
      fxTweet({ horas: 96, views })
    );
    const novo = fxTweet({
      horas: 12,
      views: 40_000,
      media: { videos: [fxVideo()] },
    });
    const out = mapFxTimeline(pagina(...maduros, novo), "contaoficial", RADAR);
    expect(out).toHaveLength(1);
    const mediana =
      (projecaoEsperada(10_000, 96) + projecaoEsperada(11_000, 96)) / 2;
    const razao = projecaoEsperada(40_000, 12) / mediana;
    expect(razao).toBeGreaterThan(6); // ~6,02: rende 6× o costume do autor
    expect(out[0].sinais?.razaoAutor).toBeCloseTo(razao, 9);
    expect(out[0].sinais?.preScore).toBeCloseTo(
      Math.log10(1 + 40_000 / 12) * Math.sqrt(razao),
      9
    );
  });

  it("menos de 5 outros posts do autor: razão 1 (sem base, nem prêmio nem castigo)", () => {
    const maduros = [8_000, 9_000, 10_000, 11_000].map((views) =>
      fxTweet({ horas: 96, views })
    );
    const novo = fxTweet({ horas: 12, views: 40_000, media: { videos: [fxVideo()] } });
    const [c] = mapFxTimeline(pagina(...maduros, novo), "contaoficial", RADAR);
    expect(c.sinais?.razaoAutor).toBe(1);
    expect(c.sinais?.preScore).toBeCloseTo(Math.log10(1 + 40_000 / 12), 9);
  });

  it("resposta, post sem views e post de OUTRO autor (repost) não entram na régua do autor", () => {
    const maduros = [8_000, 9_000, 10_000, 11_000].map((views) =>
      fxTweet({ horas: 96, views })
    );
    const respostas = [500, 600, 700].map((views) =>
      fxTweet({
        horas: 96,
        views,
        replying_to: { screen_name: "alguem", status: "2125334391195070471" },
      })
    );
    const semViews = [null, 0].map((views) => fxTweet({ horas: 96, views }));
    const repostados = [200_000, 300_000, 400_000].map((views) =>
      fxTweet({
        horas: 96,
        views,
        autor: "outrolab",
        reposted_by: {
          id: "4398626122",
          name: "Conta Oficial",
          screen_name: "contaoficial",
        },
      })
    );
    const novo = fxTweet({ horas: 12, views: 40_000, media: { videos: [fxVideo()] } });
    const [c] = mapFxTimeline(
      pagina(...maduros, ...respostas, ...semViews, ...repostados, novo),
      "contaoficial",
      RADAR
    );
    // Só os 4 originais valem — abaixo dos 5, a razão fica em 1.
    expect(c.sinais?.razaoAutor).toBe(1);
  });

  it("o mesmo post duas vezes na página (auto-repost) conta uma vez só", () => {
    const maduros = [8_000, 9_000, 10_000, 11_000].map((views) =>
      fxTweet({ horas: 96, views })
    );
    const repetido = { ...maduros[0], reposted_by: { screen_name: "contaoficial" } };
    const novo = fxTweet({ horas: 12, views: 40_000, media: { videos: [fxVideo()] } });
    const [c] = mapFxTimeline(
      pagina(...maduros, repetido, novo),
      "contaoficial",
      RADAR
    );
    expect(c.sinais?.razaoAutor).toBe(1); // 4 posts distintos, não 5
  });

  it("limites: nenhum post vale mais de 8× nem menos de 1/4 do costume do autor", () => {
    const maduros = Array.from({ length: 5 }, () =>
      fxTweet({ horas: 96, views: 10_000 })
    );
    const media = { videos: [fxVideo()] };
    const estouro = fxTweet({ horas: 24, views: 900_000, media });
    const fraco = fxTweet({ horas: 24, views: 1_000, likes: 150, media });
    const out = mapFxTimeline(
      pagina(...maduros, estouro, fraco),
      "contaoficial",
      RADAR
    );
    expect(out.map((c) => c.sinais?.razaoAutor)).toEqual([8, 0.25]);
  });

  it("página torta não derruba a leitura (o que não dá para ler fica de fora, o resto segue)", () => {
    const bom = fxTweet({ views: 6_000, likes: 40, media: { videos: [fxVideo()] } });
    const formatsTorto = fxTweet({
      media: {
        videos: [{ ...fxVideo({ escada: ESCADA_4K }), formats: [null, 5, {}, "x"] }],
      },
    });
    const semFormatsLista = fxTweet({
      media: { videos: [{ ...fxVideo(), formats: "isto não é lista" }] },
    });
    const out = mapFxTimeline(
      pagina(
        null,
        "texto solto",
        42,
        { id: "1", author: { screen_name: 123 }, created_timestamp: "ontem", views: "muitas" },
        fxTweet({ author: { screen_name: 123, followers: "muitos" }, views: 60_000 }),
        fxTweet({ media: { videos: [null, { url: null }] }, views: 60_000 }),
        formatsTorto,
        semFormatsLista,
        bom
      ),
      "contaoficial",
      RADAR
    );
    expect(resumo(out)).toEqual([
      // autor ilegível: o post ainda entra, e a URL do próprio post dá o crédito certo
      ["x-text", expect.stringContaining("https://x.com/contaoficial/status/"), null],
      // vídeos nulos/sem URL = post de texto
      ["x-text", expect.stringContaining("https://x.com/contaoficial/status/"), null],
      // `formats` ilegível: fica a principal (4K) — o comportamento de antes
      ["x", formatsTorto.url, urlDaVariante(3840, 2160)],
      ["x", semFormatsLista.url, urlDaVariante(1920, 1080)],
      ["x", bom.url, urlDaVariante(1920, 1080)],
    ]);
    expect(out[0].sinais).toMatchObject({ seguidoresAutor: null, razaoAutor: 1 });
  });

  it("post repostado de outro autor: crédito ao original e razão 1 (a página não tem base dele)", () => {
    const maduros = [8_000, 9_000, 10_000, 11_000, 12_000, 30_000].map((views) =>
      fxTweet({ horas: 96, views })
    );
    const repost = fxTweet({
      autor: "outrolab",
      seguidores: 1_200_000,
      views: 300_000,
      media: { videos: [fxVideo()] },
      reposted_by: {
        id: "4398626122",
        name: "Conta Oficial",
        screen_name: "contaoficial",
        url: "https://x.com/contaoficial",
      },
    });
    const [c] = mapFxTimeline(pagina(...maduros, repost), "contaoficial", RADAR);
    expect(c.author).toBe("@outrolab");
    expect(c.sourceUrl).toBe(repost.url);
    expect(c.sinais).toMatchObject({ razaoAutor: 1, seguidoresAutor: 1_200_000 });
  });
});

/** O que importa comparar entre leituras: tipo, post e arquivo de vídeo. */
const resumo = (
  cs: Array<{ sourcePlatform: string; sourceUrl: string; videoUrl: string | null }>
) => cs.map((c) => [c.sourcePlatform, c.sourceUrl, c.videoUrl]);

describe("Fase 14 (1a) — flags nos valores de antes (50000 / 1000 / 0 / 0) devolvem a leitura de antes", () => {
  beforeEach(() => {
    reguaPadrao();
    vi.stubEnv("VIRAL_X_VIDEO_MIN_VIEWS", "50000");
    vi.stubEnv("VIRAL_X_VIDEO_MIN_LIKES", "1000");
    vi.stubEnv("VIRAL_X_VIDEO_MIN_SECONDS", "0");
    vi.stubEnv("VIRAL_X_VIDEO_MAX_HEIGHT", "0");
  });
  afterEach(limpar);

  it("vídeo volta ao piso do texto, GIF e vídeo curto voltam a passar e video_url é a principal", () => {
    const videoFraco = fxTweet({
      views: 6_000,
      likes: 40,
      media: { videos: [fxVideo()] },
    });
    const video4k = fxTweet({ media: { videos: [fxVideo({ escada: ESCADA_4K })] } });
    const gif = fxTweet({ media: { videos: [fxGif()] } });
    const curto = fxTweet({ media: { videos: [fxVideo({ duration: 3 })] } });
    const texto = fxTweet();
    const out = mapFxTimeline(
      pagina(videoFraco, video4k, gif, curto, texto),
      "contaoficial",
      RADAR
    );
    expect(resumo(out)).toEqual([
      ["x", video4k.url, urlDaVariante(3840, 2160)],
      ["x", gif.url, URL_DO_GIF],
      ["x", curto.url, urlDaVariante(1920, 1080)],
      ["x-text", texto.url, null],
    ]);
  });

  it("…menos o vídeo marcado como sensível: esse não volta por flag nenhuma", () => {
    const sensivel = fxTweet({
      possibly_sensitive: true,
      media: { videos: [fxVideo()] },
    });
    expect(mapFxTimeline(pagina(sensivel), "contaoficial", RADAR)).toEqual([]);
  });
});

describe("Fase 14 (1a) — pauta de comentários (chamador com piso próprio) lê como antes", () => {
  const PAUTA = { nowMs: F14_NOW_MS, minViews: 15_000, minLikes: 300 };

  // Envs novas AGRESSIVAS de propósito: com piso próprio elas não podem pesar.
  beforeEach(() => {
    reguaPadrao();
    vi.stubEnv("VIRAL_X_VIDEO_MIN_VIEWS", "1");
    vi.stubEnv("VIRAL_X_VIDEO_MIN_LIKES", "1");
    vi.stubEnv("VIRAL_X_VIDEO_MIN_SECONDS", "60");
    vi.stubEnv("VIRAL_X_VIDEO_MAX_HEIGHT", "360");
  });
  afterEach(limpar);

  function paginaDaPauta() {
    const media = { videos: [fxVideo()] };
    const videoFraco = fxTweet({ views: 6_000, likes: 40, media });
    const video4k = fxTweet({
      views: 20_000,
      likes: 40,
      media: { videos: [fxVideo({ escada: ESCADA_4K })] },
    });
    const gif = fxTweet({ views: 20_000, likes: 40, media: { videos: [fxGif()] } });
    const curto = fxTweet({
      views: 900,
      likes: 350,
      media: { videos: [fxVideo({ duration: 3 })] },
    });
    const sensivel = fxTweet({
      views: 20_000,
      likes: 40,
      possibly_sensitive: true,
      media,
    });
    const texto = fxTweet({ views: 20_000, likes: 40 });
    const textoFraco = fxTweet({ views: 6_000, likes: 40 });
    return {
      video4k,
      gif,
      curto,
      sensivel,
      texto,
      json: pagina(videoFraco, video4k, gif, curto, sensivel, texto, textoFraco),
    };
  }

  it("vídeo usa o piso DO CHAMADOR (não o do radar); GIF, curto e sensível seguem; video_url é a principal", () => {
    const p = paginaDaPauta();
    expect(resumo(mapFxTimeline(p.json, "contaoficial", PAUTA))).toEqual([
      ["x", p.video4k.url, urlDaVariante(3840, 2160)],
      ["x", p.gif.url, URL_DO_GIF],
      ["x", p.curto.url, urlDaVariante(1920, 1080)],
      ["x", p.sensivel.url, urlDaVariante(1920, 1080)],
      ["x-text", p.texto.url, null],
    ]);
  });

  it("um piso explícito só já basta (o outro vem da env do texto)", () => {
    const p = paginaDaPauta();
    const out = mapFxTimeline(p.json, "contaoficial", {
      nowMs: F14_NOW_MS,
      minViews: 15_000,
    });
    // Curtidas no default de 1 mil: o vídeo curto (900 views / 350 curtidas) sai.
    expect(resumo(out)).toEqual([
      ["x", p.video4k.url, urlDaVariante(3840, 2160)],
      ["x", p.gif.url, URL_DO_GIF],
      ["x", p.sensivel.url, urlDaVariante(1920, 1080)],
      ["x-text", p.texto.url, null],
    ]);
  });

  it("fetchXAgendaCandidates (o que a task da pauta chama) segue na leitura de antes", async () => {
    const p = paginaDaPauta();
    const fetchFalso = vi.fn(async () => new Response(JSON.stringify(p.json)));
    vi.stubGlobal("fetch", fetchFalso);
    const out = await fetchXAgendaCandidates({
      handles: ["contaoficial"],
      nowMs: F14_NOW_MS,
      minViews: 15_000,
      minLikes: 300,
    });
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    expect(resumo(out)).toEqual([
      ["x", p.video4k.url, urlDaVariante(3840, 2160)],
      ["x", p.gif.url, URL_DO_GIF],
      ["x", p.curto.url, urlDaVariante(1920, 1080)],
      ["x", p.sensivel.url, urlDaVariante(1920, 1080)],
      ["x-text", p.texto.url, null],
    ]);
  });

  it("quem tem piso próprio pode pedir a régua de reel campo a campo", () => {
    const p = paginaDaPauta();
    const out = mapFxTimeline(p.json, "contaoficial", {
      ...PAUTA,
      videoMinSeconds: 6,
      videoMaxHeight: 1080,
    });
    // GIF e vídeo curto saem, o 4K desce para 1080p; o piso segue o do chamador.
    expect(resumo(out)).toEqual([
      ["x", p.video4k.url, urlDaVariante(1920, 1080)],
      ["x", p.sensivel.url, urlDaVariante(1920, 1080)],
      ["x-text", p.texto.url, null],
    ]);
  });

  it("…e pode pedir só o PISO de vídeo (videoMinViews / videoMinLikes): o texto segue no piso do chamador", () => {
    const media = { videos: [fxVideo({ escada: ESCADA_4K })] };
    // Abaixo do piso do chamador (15 mil / 300), acima do piso de vídeo pedido.
    const porViews = fxTweet({ views: 6_000, likes: 40, media });
    const porCurtidas = fxTweet({ views: 900, likes: 120, media });
    const abaixoDosDois = fxTweet({ views: 4_999, likes: 99, media });
    const gif = fxTweet({ views: 6_000, likes: 40, media: { videos: [fxGif()] } });
    // Os mesmos números SEM vídeo: o piso de vídeo não vale para texto.
    const textoFraco = fxTweet({ views: 6_000, likes: 120 });
    const texto = fxTweet({ views: 20_000, likes: 40 });
    const out = mapFxTimeline(
      pagina(porViews, porCurtidas, abaixoDosDois, gif, textoFraco, texto),
      "contaoficial",
      { ...PAUTA, videoMinViews: 5_000, videoMinLikes: 100 }
    );
    // Só o piso foi pedido: o resto segue na leitura de antes (GIF passa e
    // video_url é a principal), e as envs do radar continuam sem pesar.
    expect(resumo(out)).toEqual([
      ["x", porViews.url, urlDaVariante(3840, 2160)],
      ["x", porCurtidas.url, urlDaVariante(3840, 2160)],
      ["x", gif.url, URL_DO_GIF],
      ["x-text", texto.url, null],
    ]);
  });
});

describe("Fase 14 (1a) — varredura do radar e ponte Agent-Reach leem com a régua de vídeo", () => {
  beforeEach(reguaPadrao);
  afterEach(limpar);

  it("fetchXWatchlistCandidates: vídeo de 6 mil views entra em 1080p e com sinais; GIF sai", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    // Fase 14 (1b) — a varredura também lê o banco de contas; aqui interessa
    // só a régua de vídeo na conta pedida (banco e rodízio: x-watchlist-ritmo-m242).
    vi.stubEnv("VIRAL_X_BANK_PER_SWEEP", "0");
    const video = fxTweet({
      views: 6_000,
      likes: 40,
      media: { videos: [fxVideo({ escada: ESCADA_4K })] },
    });
    const gif = fxTweet({ media: { videos: [fxGif()] } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(pagina(video, gif))))
    );
    const out = await fetchXWatchlistCandidates(["contaoficial"], F14_NOW_MS);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      sourcePlatform: "x",
      sourceUrl: video.url,
      videoUrl: urlDaVariante(1920, 1080),
      score: 6_000,
    });
    expect(out[0].sinais).toMatchObject({ views: 6_000, idadeH: 3, razaoAutor: 1 });
  });

  it("ponte (post por id, API antiga): `retweets` e `formats` → candidato em 1080p com sinais", () => {
    const t = fxTweet({
      horas: 5,
      views: 6_000,
      likes: 40,
      media: { videos: [fxVideo({ escada: ESCADA_4K })] },
    });
    // /status/{id}: o post vem em `tweet` e os reposts chamam `retweets`.
    const { reposts: _reposts, ...semReposts } = t;
    const json = {
      code: 200,
      message: "OK",
      tweet: { ...semReposts, retweets: 138, replying_to_status: null },
    };
    const c = mapFxStatusToCandidate(json, t.id, {
      nowMs: F14_NOW_MS,
      windowHours: 48,
    });
    expect(c).toMatchObject({
      sourcePlatform: "x",
      sourceUrl: t.url,
      videoUrl: urlDaVariante(1920, 1080),
      score: 6_000,
    });
    expect(c?.sinais).toMatchObject({ reposts: 138, idadeH: 5, razaoAutor: 1 });
  });
});

// "Conta de cliente não é afetada": o leitor não recebe conta nenhuma — ele só
// é alcançável por tasks que rodam para o dono do radar. O contrato abaixo é
// ESTÁTICO (lê os arquivos de verdade, no padrão do M-224/M-239): se alguém
// ligar a leitura do X num caminho de cliente, o teste reprova.
describe("Fase 14 (1a) — escopo: a leitura do X do motor é só da conta do dono", () => {
  const RAIZ = process.cwd();
  const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");
  /** O arquivo sem as linhas que são só comentário (citar o leitor num comentário não é usá-lo). */
  const codigo = (rel: string) =>
    ler(rel)
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");
  /**
   * O leitor chega a uma task por DOIS caminhos: direto (x-watchlist.js) ou
   * pela ponte (external-candidates.js, que relê o post por id com o mesmo
   * mapFxTimeline). As flags VIRAL_X_VIDEO_* são do leitor: task nenhuma as lê.
   */
  const IMPORTA_O_LEITOR = /intelligence\/(?:x-watchlist|external-candidates)\.js/;
  const USA_O_LEITOR = new RegExp(`${IMPORTA_O_LEITOR.source}|VIRAL_X_VIDEO_`);

  /**
   * EXCEÇÃO EXPLÍCITA — task que roda para clientes e mesmo assim usa o leitor,
   * porque só o usa atrás da guarda do dono. Hoje: a montagem do tweet-reel
   * (item 1g: relê o post pela ponte, dentro de
   * `if (xTrendsOnlyFor(userId) && …)` — conta de cliente em
   * radar-conferencia-1g.test.ts). Estar na lista não basta: o teste confere
   * que CADA uso do que a task importa do leitor está dentro do `if` da guarda
   * do dono (usosSemGuardaDoDono).
   */
  const SO_ATRAS_DA_GUARDA_DO_DONO: readonly string[] = ["assemble-tweet-reel.ts"];

  /**
   * Item 1g — o contrato era POSICIONAL (a primeira guarda do arquivo antes da
   * primeira chamada) e aprovava guarda de outra coisa, guarda em outra função
   * e guarda negada — o mesmo furo que a revisão do 1c achou no contrato dos
   * sinais. Agora é o mesmo leitor por parser de radar-signals.test.ts
   * (contrato-guarda-do-dono.ts): o que a task importa do leitor e usa FORA do
   * `if` cuja condição chama isOwnerAccount/xTrendsOnlyFor.
   */
  const { FORA_DE_IMPORT_ESTATICO, usosSemGuardaDoDono } = contratoDaGuardaDoDono(
    (especificador) => IMPORTA_O_LEITOR.test(especificador),
    "leitor do X"
  );

  it("só a varredura do radar e a pauta importam o leitor, e as duas saem cedo quando não há dono", () => {
    const importam = readdirSync(join(RAIZ, "trigger"))
      .filter(
        (f) =>
          f.endsWith(".ts") &&
          codigo(`trigger/${f}`).includes("intelligence/x-watchlist.js")
      )
      .sort();
    expect(
      importam,
      "task nova lendo o X: restrinja à conta do dono (VIRAL_RADAR_USER_ID) e inclua aqui"
    ).toEqual(["discover-viral-clips.ts", "mount-comment-agenda.ts"]);

    for (const f of importam) {
      const src = codigo(`trigger/${f}`);
      // A conta da task É o dono do radar, e sem dono ela sai antes de tudo.
      const dono = src.search(
        /const userId = (?:process\.env\.VIRAL_RADAR_USER_ID\?\.trim\(\)|radarOwnerId\(\))/
      );
      expect(dono, `${f}: a conta tem de ser o dono do radar`).toBeGreaterThan(-1);
      const saida = src.indexOf("if (!userId) {", dono);
      expect(saida, `${f}: saída cedo sem dono`).toBeGreaterThan(dono);
      // A primeira CHAMADA de qualquer função importada do leitor vem depois.
      const nomes = (
        /import \{([^}]+)\} from "[^"]*intelligence\/x-watchlist\.js"/.exec(src)?.[1] ?? ""
      )
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      const chamadas = nomes.map((n) => src.indexOf(`${n}(`)).filter((i) => i > -1);
      expect(chamadas.length, `${f}: chamada do leitor`).toBeGreaterThan(0);
      expect(Math.min(...chamadas), `${f}: leitor só depois da guarda`).toBeGreaterThan(
        saida
      );
    }
  });

  it("a ponte Agent-Reach cai na conta do dono quando o disparo não diz a conta", () => {
    const src = ler("trigger/ingest-external-candidates.ts");
    expect(src).toContain(
      "const userId = payload.userId ?? process.env.VIRAL_RADAR_USER_ID?.trim();"
    );
    // E o script local que dispara a ponte manda justamente o dono.
    expect(ler("scripts/agent-reach-bridge.mjs")).toContain(
      'userId: env("VIRAL_RADAR_USER_ID") || undefined'
    );
  });

  it("pela ponte (external-candidates.js) o leitor só chega à task da ponte e às exceções declaradas", () => {
    const importam = readdirSync(join(RAIZ, "trigger"))
      .filter(
        (f) =>
          f.endsWith(".ts") &&
          codigo(`trigger/${f}`).includes("intelligence/external-candidates.js")
      )
      .sort();
    expect(
      importam,
      "task nova lendo o X pela ponte: ponha a chamada atrás da guarda do dono e declare em SO_ATRAS_DA_GUARDA_DO_DONO"
    ).toEqual(["ingest-external-candidates.ts", ...SO_ATRAS_DA_GUARDA_DO_DONO].sort());
  });

  it("geração/publicação de clientes e posts manuais do painel não usam o leitor (nem direto, nem pela ponte) nem as flags novas", () => {
    // Estas tasks rodam para QUALQUER conta (clientes do SaaS e o painel).
    for (const f of [
      "enqueue-for-active-accounts.ts",
      "enqueue-content.ts",
      "generate-content.ts",
      "regenerate-for-account.ts",
      "post-custom.ts",
      "publish-approved.ts",
      "assemble-tweet-reel.ts",
      "assemble-tweet-print.ts",
    ]) {
      const src = codigo(`trigger/${f}`);
      if (SO_ATRAS_DA_GUARDA_DO_DONO.includes(f)) {
        // Exceção declarada: pode importar o leitor, mas só usá-lo dentro do
        // `if` da guarda do dono — e a régua de vídeo continua sendo do leitor.
        expect(src, `${f}: as flags da régua de vídeo são do leitor`).not.toMatch(
          /VIRAL_X_VIDEO_/
        );
        expect(
          // O arquivo inteiro, com os comentários: quem lê é o parser.
          usosSemGuardaDoDono(ler(`trigger/${f}`)),
          `${f}: leitor do X usado fora da guarda do dono — cada uso tem de ficar DENTRO de ` +
            "`if (isOwnerAccount(…))` ou `if (xTrendsOnlyFor(…))`: a guarda chamada na própria " +
            "condição (variável não vale), sem negação e sem `||`"
        ).toEqual([]);
        continue;
      }
      expect(
        src,
        `${f} roda para clientes: a leitura do X só pode entrar aqui atrás de guarda do dono (e o arquivo vai para SO_ATRAS_DA_GUARDA_DO_DONO)`
      ).not.toMatch(USA_O_LEITOR);
    }
  });

  it("o contrato enxerga o leitor pela ponte, e a exceção só vale com o uso DENTRO do `if` da guarda do dono", () => {
    const PONTE = 'import { resolveExternalXCandidates } from "../src/intelligence/external-candidates.js";';
    const DONO = 'import { isOwnerAccount } from "../src/orchestration/x-trends-only.js";';
    const semGuarda = [PONTE, "const lido = await resolveExternalXCandidates([{ url }]);"].join("\n");
    const comGuarda = [
      PONTE,
      DONO,
      "if (isOwnerAccount(payload.userId)) {",
      "  const lido = await resolveExternalXCandidates([{ url }]);",
      "}",
    ].join("\n");
    const guardaTarde = [
      PONTE,
      DONO,
      "const lido = await resolveExternalXCandidates([{ url }]);",
      "if (isOwnerAccount(payload.userId)) usar(lido);",
    ].join("\n");
    const direto = [
      "import {",
      "  mapFxTimeline as mapear,",
      "  type FxVideo,",
      '} from "../src/intelligence/x-watchlist.js";',
      "const candidatos = mapear(json, handle, { nowMs });",
    ].join("\n");

    // Era o furo: o import pela ponte não casava com o padrão.
    expect(semGuarda).toMatch(USA_O_LEITOR);
    expect(direto).toMatch(USA_O_LEITOR);
    expect('import { db } from "../src/db/client.js";').not.toMatch(USA_O_LEITOR);

    expect(usosSemGuardaDoDono(semGuarda)).toEqual(["resolveExternalXCandidates"]);
    expect(usosSemGuardaDoDono(guardaTarde)).toEqual(["resolveExternalXCandidates"]);
    expect(usosSemGuardaDoDono(direto)).toEqual(["mapear"]);
    expect(usosSemGuardaDoDono(comGuarda)).toEqual([]);
  });

  // Item 1g — os furos do contrato posicional, um a um: cada caso abaixo
  // passava (a guarda aparecia no texto ANTES da chamada) e agora reprova.
  const RELEITURA =
    'import { relerPostDoX, radarPrecheckEnabled } from "../src/intelligence/external-candidates.js";';
  const GUARDAS =
    'import { isOwnerAccount, xTrendsOnlyFor } from "../src/orchestration/x-trends-only.js";';
  const montagem = (...linhas: string[]) => [RELEITURA, GUARDAS, ...linhas].join("\n");

  it.each<[string, string, string[]]>([
    [
      "a guarda está no arquivo, mas para outra coisa",
      montagem(
        "if (xTrendsOnlyFor(userId)) logger.info('conta do dono');",
        "const lido = await relerPostDoX(link);"
      ),
      ["relerPostDoX"],
    ],
    [
      "a guarda está numa função e a releitura em outra",
      montagem(
        "function conferir(userId: string) {",
        "  if (isOwnerAccount(userId)) logger.info('conta do dono');",
        "}",
        "async function montar(link: string) {",
        "  return relerPostDoX(link);",
        "}"
      ),
      ["relerPostDoX"],
    ],
    [
      "a guarda está NEGADA (relê justamente para o cliente)",
      montagem("if (!isOwnerAccount(userId)) {", "  await relerPostDoX(link);", "}"),
      ["relerPostDoX"],
    ],
    [
      "a releitura está no else da guarda",
      montagem(
        "if (isOwnerAccount(userId)) {",
        "  logger.info('conta do dono');",
        "} else {",
        "  await relerPostDoX(link);",
        "}"
      ),
      ["relerPostDoX"],
    ],
    [
      "a guarda é só uma alternativa (||)",
      montagem("if (xTrendsOnlyFor(userId) || manual) await relerPostDoX(link);"),
      ["relerPostDoX"],
    ],
    [
      "a guarda foi parar numa variável (o contrato não segue variável)",
      montagem("const dono = xTrendsOnlyFor(userId);", "if (dono) await relerPostDoX(link);"),
      ["relerPostDoX"],
    ],
    [
      "a flag da ponte lida na condição, ao lado da guarda (é uso fora do bloco)",
      montagem("if (xTrendsOnlyFor(userId) && radarPrecheckEnabled()) await relerPostDoX(link);"),
      ["radarPrecheckEnabled"],
    ],
    [
      "import dinâmico da ponte (nem dentro da guarda: o contrato só segue import estático)",
      [
        GUARDAS,
        "if (isOwnerAccount(userId)) {",
        '  const { relerPostDoX } = await import("../src/intelligence/external-candidates.js");',
        "  await relerPostDoX(link);",
        "}",
      ].join("\n"),
      [FORA_DE_IMPORT_ESTATICO],
    ],
  ])("o contrato REPROVA: %s", (_caso, src, esperado) => {
    expect(usosSemGuardaDoDono(src)).toEqual(esperado);
  });

  it.each<[string, string]>([
    [
      "flag e releitura dentro do bloco do `if` da guarda, somada a outra exigência (&&)",
      montagem(
        "if (xTrendsOnlyFor(userId) && candidato.sourcePlatform === 'x') {",
        "  if (radarPrecheckEnabled()) {",
        "    const lido = await relerPostDoX(link);",
        "  }",
        "}"
      ),
    ],
    [
      "`if` de uma linha só, com isOwnerAccount",
      montagem("if (isOwnerAccount(userId)) await relerPostDoX(link);"),
    ],
    [
      "só o TIPO importado da ponte (não roda nada)",
      [
        'import type { ReleituraDoPost } from "../src/intelligence/external-candidates.js";',
        "const lido: ReleituraDoPost | null = null;",
      ].join("\n"),
    ],
  ])("o contrato APROVA: %s", (_caso, src) => {
    expect(usosSemGuardaDoDono(src)).toEqual([]);
  });

  it("a montagem do tweet-reel de VERDADE usa a ponte, e só dentro do `if` da guarda do dono", () => {
    const real = ler("trigger/assemble-tweet-reel.ts");
    expect(real).toContain("relerPostDoX(candidate.sourceUrl)");
    expect(usosSemGuardaDoDono(real)).toEqual([]);
    // A mesma releitura, solta antes do download, reprova.
    const solta = real.replace(
      "      // ── Download do clipe (teto 200MB + timeout)",
      "      await relerPostDoX(candidate.sourceUrl);\n      // ── Download do clipe (teto 200MB + timeout)"
    );
    expect(solta).not.toBe(real);
    expect(usosSemGuardaDoDono(solta)).toEqual(["relerPostDoX"]);
  });

  it("as flags novas só são lidas no leitor (a régua de vídeo do X não vaza para outra fonte)", () => {
    const leem: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(join(RAIZ, dir))) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const rel = `${dir}/${nome}`;
        if (statSync(join(RAIZ, rel)).isDirectory()) varrer(rel);
        else if (
          nome.endsWith(".ts") &&
          !nome.endsWith(".test.ts") &&
          /VIRAL_X_VIDEO_/.test(codigo(rel))
        ) {
          leem.push(rel);
        }
      }
    };
    varrer("src");
    varrer("trigger");
    expect(leem).toEqual(["src/intelligence/x-watchlist.ts"]);
  });

  it(".env.example documenta as quatro flags com o default (só nomes e números)", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# VIRAL_X_VIDEO_MIN_VIEWS=5000\s/m);
    expect(env).toMatch(/^# VIRAL_X_VIDEO_MIN_LIKES=100\s/m);
    expect(env).toMatch(/^# VIRAL_X_VIDEO_MIN_SECONDS=6\s/m);
    expect(env).toMatch(/^# VIRAL_X_VIDEO_MAX_HEIGHT=1080\s/m);
  });
});
