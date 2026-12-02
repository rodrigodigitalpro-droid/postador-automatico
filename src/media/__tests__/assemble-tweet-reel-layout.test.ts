// src/media/__tests__/assemble-tweet-reel-layout.test.ts
//
// Fase 14 (3a) — a MONTAGEM do tweet-reel com a geometria v2. Roda o `run` de
// verdade da task trigger/assemble-tweet-reel.ts; só a borda é simulada (banco,
// download, Python, ffprobe, ffmpeg, Gemini e R2) — o padrão do
// assemble-tweet-reel-conferencia.test.ts.
//
// Regra travada:
//   • flag TWEET_REEL_LAYOUT no default (v1): o pedido ao Python (overlay), a
//     legenda, o montador e o Story recebem EXATAMENTE o que recebiam antes, e
//     o clipe nem é sondado;
//   • v2 vale só para a conta do DONO (VIRAL_RADAR_USER_ID), no automático e no
//     clique manual do /radar: o overlay recebe a base da faixa do título e sai
//     sem o chip "Leia a legenda", as telas de legenda saem no teto da
//     geometria (24), o montador recebe a geometria e o Story, a faixa dela;
//   • conta de cliente, dono não definido ou clipe sem medida: o reel de antes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const { banco, mockPrepare, mockBuild, mockOverlay, mockStory, mockSonda } = vi.hoisted(() => ({
  banco: {
    candidato: {} as Record<string, unknown>,
    conta: {} as Record<string, unknown>,
    updatesDoCandidato: [] as Array<Record<string, unknown>>,
    publicacoes: [] as Array<Record<string, unknown>>,
  },
  mockPrepare: vi.fn(),
  mockBuild: vi.fn(),
  mockOverlay: vi.fn(),
  mockStory: vi.fn(),
  mockSonda: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  task: vi.fn((config) => config),
}));

vi.mock("@trigger.dev/python", () => ({
  python: { runScript: mockOverlay },
}));

vi.mock("../../db/client.js", async () => {
  const { getTableName } = await import("drizzle-orm");
  const nome = (tabela: unknown) => getTableName(tabela as Parameters<typeof getTableName>[0]);
  const linhasDe = (tabela: unknown): unknown[] => {
    if (nome(tabela) === "viral_candidates") return [banco.candidato];
    if (nome(tabela) === "social_accounts") return [banco.conta];
    return [];
  };
  return {
    db: {
      select: () => ({
        from: (tabela: unknown) => ({
          where: () =>
            Object.assign(Promise.resolve(linhasDe(tabela)), {
              limit: async () => linhasDe(tabela),
            }),
        }),
      }),
      update: (tabela: unknown) => ({
        set: (valores: Record<string, unknown>) => ({
          where: () => {
            if (nome(tabela) === "viral_candidates") {
              banco.updatesDoCandidato.push(valores);
              Object.assign(banco.candidato, valores);
            }
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (tabela: unknown) => ({
        values: async (valores: Record<string, unknown>) => {
          if (nome(tabela) === "publications") banco.publicacoes.push(valores);
        },
      }),
    },
  };
});

vi.mock("../../crypto/token-crypto.js", () => ({ decryptToken: () => "token-de-teste" }));
vi.mock("../../publish/instagram-profile.js", () => ({
  fetchInstagramProfile: vi.fn(async () => null),
  downloadAvatarToTemp: vi.fn(async () => undefined),
}));
vi.mock("../../r2-client.js", () => ({
  uploadToR2: vi.fn(async (key: string) => `https://r2.teste/${key.replace(/[0-9a-f]{32}/g, "id")}`),
}));
// A sonda do clipe (ffprobe) — a geometria v2 lê dela o tamanho do vídeo.
vi.mock("../media-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../media-probe.js")>()),
  probeMedia: mockSonda,
}));
vi.mock("../tweet-reel-subtitles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-subtitles.js")>()),
  prepareTweetReelSubtitles: mockPrepare,
}));
vi.mock("../tweet-reel-builder.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-builder.js")>()),
  buildTweetReel: mockBuild,
}));
vi.mock("../video-cover.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../video-cover.js")>()),
  extractCoverFromVideo: vi.fn(async () => null),
}));
vi.mock("../story-variant.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../story-variant.js")>()),
  buildStoryVariant: mockStory,
}));
vi.mock("../../generation/tweet-reel-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../generation/tweet-reel-copy.js")>()),
  generateTweetReelCopy: vi.fn(async () => null),
}));
vi.mock("../../orchestration/performance-loader.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../orchestration/performance-loader.js")>()),
  loadCtaArmStats: vi.fn(async () => null),
}));
vi.mock("../../intelligence/radar-autopilot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../intelligence/radar-autopilot.js")>()),
  loadRecentCaptionsForAccount: vi.fn(async () => []),
}));
vi.mock("../../scheduling/adaptive-windows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../scheduling/adaptive-windows.js")>()),
  loadLearnedWindows: vi.fn(async () => null),
}));

// Importar a task DEPOIS dos mocks.
import { assembleTweetReel } from "../../../trigger/assemble-tweet-reel.js";
import { computeLayoutV2 } from "../tweet-reel-layout.js";
import type { LegendaVeredito } from "../tweet-reel-subtitles.js";
import type { MediaProbe } from "../media-probe.js";

type Payload = {
  candidateId: string;
  phrase: string;
  socialAccountId: string;
  userId: string;
  requestedStatus?: "pending" | "approved";
  scheduledFor?: string;
};
type Resultado =
  | { ok: true; publicationId: string; mediaUrl: string }
  | { ok: false; reason: string };
const run = (assembleTweetReel as unknown as { run: (p: Payload) => Promise<Resultado> }).run;

const DONO = "user-dono";
const FRASE = "Robô humanoide dobra roupa sozinho em demonstração ao vivo";
const MANUAL: Payload = {
  candidateId: "cand-3a",
  phrase: FRASE,
  socialAccountId: "conta-dono",
  userId: DONO,
};
const AUTOMATICO: Payload = {
  ...MANUAL,
  requestedStatus: "approved",
  scheduledFor: "2026-12-02T15:00:00.000Z",
};
const CLIENTE: Payload = { ...AUTOMATICO, userId: "user-cliente", socialAccountId: "conta-cliente" };

const TELAS = [{ start: 0, end: 2, lines: ["Hoje ele já dobra roupa"] }];
const LEGENDADO: LegendaVeredito = { kind: "legendas", cues: TELAS };
const SONDA_16_9: MediaProbe = {
  durationSeconds: 40,
  width: 1920,
  height: 1080,
  rotation: 0,
  audio: "sim",
};

/** O pedido ao generate_image.py de ANTES do 3a, chave por chave e na mesma ordem. */
const OVERLAY_V1 = {
  tweet_overlay: true,
  width: 1080,
  height: 1920,
  niche: "inteligência artificial",
  author_name: "contadodono",
  instagram_handle: "contadodono",
  phrase: FRASE,
  show_read_caption: true,
  tweet_card: true,
};
/** O JSON que a task mandou ao Python (2º argumento do runScript). */
const pedidoAoPython = () => String(mockOverlay.mock.calls[0][1][0]);

function novoCandidato(userId: string) {
  banco.candidato = {
    id: "cand-3a",
    userId,
    status: "new",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/kimmonismus/status/2127474840118702200",
    videoUrl: "https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/clipe.mp4",
    audioUrl: null,
    title: "Figure robot folding laundry, fully autonomous.",
    author: "@kimmonismus",
    score: 48_000,
    suggestedPhrase: FRASE,
    judgeNote: null,
    failReason: null,
    usedPublicationId: null,
    discoveredAt: new Date(),
  };
  banco.updatesDoCandidato = [];
  banco.publicacoes = [];
}

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T12:00:00.000Z") });
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  process.env.VIRAL_RADAR_USER_ID = DONO;
  // A conferência visual (2c) fica fora deste arquivo.
  process.env.RADAR_CLIP_CHECK = "off";
  delete process.env.TWEET_REEL_LAYOUT;
  delete process.env.X_TRENDS_ONLY;
  delete process.env.TWEET_REEL_SUBTITLES;
  delete process.env.TWEET_REEL_SUBTITLES_REQUIRED;
  novoCandidato(DONO);
  banco.conta = {
    accessToken: "token-cifrado",
    platformAccountId: "ig-dono",
    platformUsername: "contadodono",
    nicho: "inteligência artificial",
    scheduleTimes: null,
    scheduleDays: null,
    postsPerDay: 3,
    defaultPlatforms: JSON.stringify(["instagram"]),
  };
  mockOverlay.mockResolvedValue({
    stdout: Buffer.from("png-do-overlay").toString("base64"),
    stderr: "",
  });
  mockPrepare.mockResolvedValue(LEGENDADO);
  mockBuild.mockResolvedValue({
    buffer: Buffer.from("mp4-do-reel"),
    sourceSeconds: 40,
    trimmed: false,
    maxSeconds: 300,
    short: false,
  });
  mockStory.mockResolvedValue(null);
  mockSonda.mockResolvedValue(SONDA_16_9);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 }))
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...ENV_ORIGINAL };
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** O que a montagem de antes do 3a fazia, em todos os pontos que o 3a toca. */
function esperarMontagemV1() {
  expect(pedidoAoPython()).toBe(JSON.stringify(OVERLAY_V1));
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(Object.keys(mockPrepare.mock.calls[0][0]).sort()).toEqual(
    ["audioPath", "jobId", "maxSeconds", "videoPath"]
  );
  expect(mockBuild).toHaveBeenCalledTimes(1);
  expect(mockBuild.mock.calls[0][0].geometria).toBeNull();
  expect(mockStory).toHaveBeenCalledTimes(1);
  expect(mockStory.mock.calls[0][3]).toBeUndefined();
}

describe("fase 14 (3a) — TWEET_REEL_LAYOUT no default (v1): a montagem de antes", () => {
  it.each([
    ["dono, fila automática", AUTOMATICO],
    ["dono, clique manual", MANUAL],
  ] as const)("%s: overlay, legenda, montador e Story recebem o de sempre; o clipe nem é sondado", async (_n, payload) => {
    expect((await run(payload)).ok).toBe(true);
    esperarMontagemV1();
    expect(mockSonda).not.toHaveBeenCalled();
  });

  it("flag explícita em v1: o mesmo", async () => {
    process.env.TWEET_REEL_LAYOUT = "v1";
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemV1();
    expect(mockSonda).not.toHaveBeenCalled();
  });
});

describe("fase 14 (3a) — TWEET_REEL_LAYOUT=v2 na conta do dono", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_LAYOUT = "v2";
  });

  it.each([
    ["fila automática", AUTOMATICO],
    ["clique manual do /radar", MANUAL],
  ] as const)("%s: título na faixa v2, telas de 24, geometria no montador e no Story", async (_n, payload) => {
    expect((await run(payload)).ok).toBe(true);
    const geometria = computeLayoutV2({ largura: 1920, altura: 1080 });

    // o clipe baixado é sondado uma vez
    expect(mockSonda).toHaveBeenCalledTimes(1);
    expect(mockSonda.mock.calls[0][0]).toMatch(/tweetreel-src-.*\.mp4$/);
    // overlay: a frase cabe acima da base da faixa do título, sem o chip.
    // Fase 14 (3b) — na v2, o título grande (overlay_v2); a base real que ele
    // devolve refaz a geometria (assemble-tweet-reel-gancho.test.ts). Aqui o
    // Python simulado responde no formato antigo (base64), sem a base.
    expect(JSON.parse(pedidoAoPython())).toEqual({
      ...OVERLAY_V1,
      show_read_caption: false,
      title_bottom: 612,
      overlay_v2: true,
    });
    // legenda: o teto da geometria chega ao splitSubtitleScreens
    expect(mockPrepare.mock.calls[0][0].maxLineChars).toBe(24);
    expect(mockPrepare.mock.calls[0][0].videoPath).toBe(mockSonda.mock.calls[0][0]);
    // montador e Story: a mesma geometria
    expect(mockBuild.mock.calls[0][0].geometria).toEqual(geometria);
    expect(mockBuild.mock.calls[0][0].subtitles).toEqual(TELAS);
    expect(mockStory.mock.calls[0][3]).toEqual(geometria.story);
  });

  it("clipe vertical: a geometria da fonte vertical (legenda sobre o vídeo, na base da área segura)", async () => {
    mockSonda.mockResolvedValue({ ...SONDA_16_9, width: 1080, height: 1920 });
    await run(AUTOMATICO);
    expect(mockBuild.mock.calls[0][0].geometria).toEqual(computeLayoutV2({ largura: 1080, altura: 1920 }));
    expect(mockBuild.mock.calls[0][0].geometria.legenda.modo).toBe("sobre");
  });

  it("sonda sem largura e altura: o reel de antes (v1), com o aviso no log", async () => {
    mockSonda.mockResolvedValue({ ...SONDA_16_9, width: null, height: null, audio: "erro" });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemV1();
    expect(
      vi.mocked(console.warn).mock.calls.some((c) => String(c[0]).includes("geometria v1"))
    ).toBe(true);
  });
});

describe("fase 14 (3a) — TWEET_REEL_LAYOUT=v2 fora da conta do dono: nada muda", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_LAYOUT = "v2";
  });

  it("conta de cliente do SaaS: a montagem de antes, sem sondar o clipe", async () => {
    novoCandidato("user-cliente");
    expect((await run(CLIENTE)).ok).toBe(true);
    esperarMontagemV1();
    expect(mockSonda).not.toHaveBeenCalled();
  });

  it("sem VIRAL_RADAR_USER_ID ninguém é dono: a montagem de antes", async () => {
    delete process.env.VIRAL_RADAR_USER_ID;
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemV1();
    expect(mockSonda).not.toHaveBeenCalled();
  });
});
