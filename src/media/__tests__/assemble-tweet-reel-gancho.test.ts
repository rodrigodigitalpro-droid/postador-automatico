// src/media/__tests__/assemble-tweet-reel-gancho.test.ts
//
// Fase 14 (3b) — a MONTAGEM do tweet-reel com o título grande e o gancho
// leigo. Roda o `run` de verdade da task trigger/assemble-tweet-reel.ts; só a
// borda é simulada (banco, download, Python, ffprobe, ffmpeg, Gemini e R2) — o
// padrão do assemble-tweet-reel-layout.test.ts.
//
// Regra travada:
//   • flags no default (TWEET_REEL_HOOK_STYLE=descritivo, TWEET_REEL_LAYOUT=v1):
//     o pedido ao Python, a chamada da legenda do post, a ordem dos passos, o
//     PNG e a geometria que chegam ao montador são os de antes;
//   • gancho leigo: só a fila automática do dono. A legenda do post pede o
//     gancho na MESMA chamada; a 1ª opção que passa no validateHook (contra o
//     post e a fala legendada) vai para a tela; nenhuma passa, ou a legenda do
//     post falha → a frase da descoberta. O overlay espera a legenda do post;
//   • clique manual do /radar e conta de cliente: nada muda;
//   • título grande (v2): o Python recebe overlay_v2, devolve a base real do
//     título, e montador e Story recebem a geometria refeita com ela.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const { banco, mockPrepare, mockBuild, mockOverlay, mockStory, mockSonda, mockCopy } = vi.hoisted(() => ({
  banco: {
    candidato: {} as Record<string, unknown>,
    conta: {} as Record<string, unknown>,
    publicacoes: [] as Array<Record<string, unknown>>,
  },
  mockPrepare: vi.fn(),
  mockBuild: vi.fn(),
  mockOverlay: vi.fn(),
  mockStory: vi.fn(),
  mockSonda: vi.fn(),
  mockCopy: vi.fn(),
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
            if (nome(tabela) === "viral_candidates") Object.assign(banco.candidato, valores);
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
  generateTweetReelCopy: mockCopy,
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
  candidateId: "cand-3b",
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

const TELAS = [{ start: 0, end: 2, lines: ["Em 2 dias ele aprendeu", "a dobrar a roupa toda"] }];
const LEGENDADO: LegendaVeredito = { kind: "legendas", cues: TELAS };
const SONDA_16_9: MediaProbe = { durationSeconds: 40, width: 1920, height: 1080, rotation: 0, audio: "sim" };
const CAPTION = "A Figure mostrou o robô dobrando roupa sozinho.\nVocê teria um em casa?";

/** O pedido ao generate_image.py de antes do 3b (e do 3a), chave por chave e na mesma ordem. */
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
const PNG_V1 = Buffer.from("png-do-overlay");
const PNG_V2 = Buffer.from("png-do-titulo-grande");

/** Cada pedido ao Python (o JSON do 2º argumento do runScript). */
const pedidosAoPython = () => mockOverlay.mock.calls.map((c) => JSON.parse(String(c[1][0])));
/** Os passos na ordem em que a montagem os chamou. */
function ordemDosPassos(): string[] {
  const passos: Array<[string, number]> = [
    ...mockOverlay.mock.invocationCallOrder.map((n) => ["overlay", n] as [string, number]),
    ...mockPrepare.mock.invocationCallOrder.map((n) => ["legenda", n] as [string, number]),
    ...mockCopy.mock.invocationCallOrder.map((n) => ["legenda do post", n] as [string, number]),
    ...mockBuild.mock.invocationCallOrder.map((n) => ["ffmpeg", n] as [string, number]),
  ];
  return passos.sort((a, b) => a[1] - b[1]).map(([p]) => p);
}
const logsInfo = () => vi.mocked(console.info).mock.calls.map((c) => String(c[0]));

function novoCandidato(userId: string) {
  banco.candidato = {
    id: "cand-3b",
    userId,
    status: "new",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/Figure_robot/status/2127474840118702200",
    videoUrl: "https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/clipe.mp4",
    audioUrl: null,
    title: "Figure robot folding laundry, fully autonomous.",
    author: "@Figure_robot",
    score: 48_000,
    suggestedPhrase: FRASE,
    judgeNote: null,
    failReason: null,
    usedPublicationId: null,
    discoveredAt: new Date(),
  };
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
  delete process.env.TWEET_REEL_HOOK_STYLE;
  delete process.env.TWEET_REEL_HOOK_MAX_WORDS;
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
  mockOverlay.mockImplementation(async (_script: string, [json]: string[]) => {
    const pedido = JSON.parse(json) as { overlay_v2?: boolean };
    return pedido.overlay_v2
      ? { stdout: JSON.stringify({ png: PNG_V2.toString("base64"), title_bottom: 505 }) + "\n", stderr: "" }
      : { stdout: PNG_V1.toString("base64"), stderr: "" };
  });
  mockPrepare.mockResolvedValue(LEGENDADO);
  mockCopy.mockResolvedValue({ caption: CAPTION, hashtags: ["figure"] });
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

/** A montagem de antes do 3b, em todos os pontos que o 3b toca. */
function esperarMontagemDeAntes() {
  expect(mockOverlay).toHaveBeenCalledTimes(1);
  expect(String(mockOverlay.mock.calls[0][1][0])).toBe(JSON.stringify(OVERLAY_V1));
  expect(mockCopy).toHaveBeenCalledTimes(1);
  expect(Object.keys(mockCopy.mock.calls[0][0]).sort()).toEqual(
    ["author", "ctaDirective", "niche", "phrase", "recentCaptions", "tweetText"]
  );
  expect(mockCopy.mock.calls[0][0].phrase).toBe(FRASE);
  expect(ordemDosPassos()).toEqual(["overlay", "legenda", "legenda do post", "ffmpeg"]);
  expect(mockBuild.mock.calls[0][0].overlayPng).toEqual(PNG_V1);
  expect(mockBuild.mock.calls[0][0].geometria).toBeNull();
  expect(mockStory.mock.calls[0][3]).toBeUndefined();
  expect(logsInfo().some((l) => l.includes("(3b)"))).toBe(false);
}

describe("fase 14 (3b) — flags no default: a montagem de antes", () => {
  it.each([
    ["dono, fila automática", AUTOMATICO],
    ["dono, clique manual", MANUAL],
  ] as const)("%s: overlay, legenda do post, ordem, PNG e geometria de sempre", async (_n, payload) => {
    expect((await run(payload)).ok).toBe(true);
    esperarMontagemDeAntes();
  });

  it("flag explícita em descritivo: o mesmo", async () => {
    process.env.TWEET_REEL_HOOK_STYLE = "descritivo";
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemDeAntes();
  });
});

describe("fase 14 (3b) — TWEET_REEL_HOOK_STYLE=leigo na fila automática do dono", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_HOOK_STYLE = "leigo";
  });

  it("a legenda do post pede o gancho e a 1ª opção que passa vai para a tela", async () => {
    mockCopy.mockResolvedValue({
      caption: CAPTION,
      hashtags: ["figure"],
      ganchos: ["Esse robô dobra roupa sozinho", "Robô dobra roupa sozinho"],
    });
    expect((await run(AUTOMATICO)).ok).toBe(true);

    // UMA chamada da legenda do post, com o pedido do gancho
    expect(mockCopy).toHaveBeenCalledTimes(1);
    expect(mockCopy.mock.calls[0][0]).toMatchObject({ phrase: FRASE, ganchoNaTela: { maxPalavras: 8 } });
    // o overlay espera a legenda do post e sai UMA vez, com o gancho aprovado
    expect(ordemDosPassos()).toEqual(["legenda", "legenda do post", "overlay", "ffmpeg"]);
    expect(pedidosAoPython()).toEqual([{ ...OVERLAY_V1, phrase: "Robô dobra roupa sozinho" }]);
    expect(mockBuild.mock.calls[0][0].overlayPng).toEqual(PNG_V1);
    expect(logsInfo().some((l) => l.includes('gancho leigo na tela: "Robô dobra roupa sozinho"'))).toBe(true);
    expect(logsInfo().some((l) => l.includes('abre com "Esse"'))).toBe(true);
    // a legenda do post é a que veio, com o crédito
    expect(String(banco.publicacoes[0].caption)).toContain(CAPTION);
  });

  it("número e nome da fala legendada também valem", async () => {
    mockCopy.mockResolvedValue({
      caption: CAPTION,
      hashtags: [],
      ganchos: ["A Figure ensinou o robô em 2 dias"],
    });
    await run(AUTOMATICO);
    expect(pedidosAoPython()[0].phrase).toBe("A Figure ensinou o robô em 2 dias");
  });

  it("marca no começo do gancho: tem de estar no post ou no @ do autor (revisão do 3b)", async () => {
    // "Figure" só no @Figure_robot do autor; "Tesla" em lugar nenhum
    banco.candidato.title = "Our robot now folds laundry on its own.";
    mockCopy.mockResolvedValue({
      caption: CAPTION,
      hashtags: [],
      ganchos: ["Tesla mostra robô que dobra roupa", "Figure ensina robô a dobrar roupa"],
    });
    await run(AUTOMATICO);
    expect(pedidosAoPython()[0].phrase).toBe("Figure ensina robô a dobrar roupa");
    expect(logsInfo().some((l) => l.includes("nome que não está no post (Tesla)"))).toBe(true);
  });

  it("nenhuma opção passa: a frase da descoberta, com os motivos no log", async () => {
    mockCopy.mockResolvedValue({
      caption: CAPTION,
      hashtags: [],
      ganchos: ["Robô chocante dobra roupa", "A Tesla dobra roupa em 5 minutos"],
    });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(pedidosAoPython()).toEqual([OVERLAY_V1]);
    const log = logsInfo().find((l) => l.includes("(3b)"))!;
    expect(log).toContain("nenhum gancho leigo passou — vai a frase da descoberta");
    expect(log).toContain("isca de clique (chocante)");
    expect(log).toContain("número que não está no post (5)");
  });

  it("a legenda do post falhou (null): a frase da descoberta e a legenda determinística", async () => {
    mockCopy.mockResolvedValue(null);
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(pedidosAoPython()).toEqual([OVERLAY_V1]);
    expect(logsInfo().some((l) => l.includes("a legenda do post não trouxe gancho"))).toBe(true);
    expect(String(banco.publicacoes[0].caption)).toContain(FRASE);
  });

  it("o teto de palavras da flag chega ao pedido e à validação", async () => {
    process.env.TWEET_REEL_HOOK_MAX_WORDS = "6";
    mockCopy.mockResolvedValue({
      caption: CAPTION,
      hashtags: [],
      ganchos: ["O robô dobra a roupa da casa sozinho", "Robô dobra roupa sozinho"],
    });
    await run(AUTOMATICO);
    expect(mockCopy.mock.calls[0][0].ganchoNaTela).toEqual({ maxPalavras: 6 });
    expect(pedidosAoPython()[0].phrase).toBe("Robô dobra roupa sozinho");
  });

  it("clipe sem fala (sem legenda): o gancho é conferido só contra o post", async () => {
    mockPrepare.mockResolvedValue({ kind: "sem-fala" } as LegendaVeredito);
    mockCopy.mockResolvedValue({ caption: CAPTION, hashtags: [], ganchos: ["A Figure ensinou o robô em 2 dias"] });
    await run(AUTOMATICO);
    // o "2 dias" só existia na fala: sem legenda, a frase da descoberta
    expect(pedidosAoPython()).toEqual([OVERLAY_V1]);
  });

  it("clique manual do /radar: a frase do humano, sem pedido de gancho — a montagem de antes", async () => {
    expect((await run(MANUAL)).ok).toBe(true);
    esperarMontagemDeAntes();
  });

  it("conta de cliente do SaaS: a montagem de antes", async () => {
    novoCandidato("user-cliente");
    expect((await run(CLIENTE)).ok).toBe(true);
    expect(String(mockOverlay.mock.calls[0][1][0])).toBe(JSON.stringify(OVERLAY_V1));
    expect(Object.keys(mockCopy.mock.calls[0][0])).not.toContain("ganchoNaTela");
    expect(ordemDosPassos()).toEqual(["overlay", "legenda", "legenda do post", "ffmpeg"]);
  });

  it("sem VIRAL_RADAR_USER_ID ninguém é dono: a montagem de antes", async () => {
    delete process.env.VIRAL_RADAR_USER_ID;
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemDeAntes();
  });

  it("o overlay falha depois da legenda do post: candidato 'failed' com o motivo, como sempre", async () => {
    mockCopy.mockResolvedValue({ caption: CAPTION, hashtags: [], ganchos: ["Robô dobra roupa sozinho"] });
    mockOverlay.mockResolvedValue({ stdout: "", stderr: "Pillow ausente" });
    const r = await run(AUTOMATICO);
    expect(r).toEqual({ ok: false, reason: "overlay do tweet retornou stdout vazio. stderr: Pillow ausente" });
    expect(banco.candidato.status).toBe("failed");
    expect(mockBuild).not.toHaveBeenCalled();
  });
});

describe("fase 14 (3b) — título grande (TWEET_REEL_LAYOUT=v2, conta do dono)", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_LAYOUT = "v2";
  });

  it.each([
    ["fila automática", AUTOMATICO],
    ["clique manual do /radar", MANUAL],
  ] as const)("%s: o Python recebe overlay_v2 e a base real do título refaz a geometria", async (_n, payload) => {
    expect((await run(payload)).ok).toBe(true);
    expect(pedidosAoPython()).toEqual([
      { ...OVERLAY_V1, show_read_caption: false, title_bottom: 612, overlay_v2: true },
    ]);
    // 505 (tinta) → 506 (par de cima): o vídeo sobe de y=628 para y=574
    const geometria = computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 506 });
    expect(geometria.video.y).toBe(574);
    expect(mockBuild.mock.calls[0][0].overlayPng).toEqual(PNG_V2);
    expect(mockBuild.mock.calls[0][0].geometria).toEqual(geometria);
    expect(mockStory.mock.calls[0][3]).toEqual(geometria.story);
    // as telas da legenda continuam no teto da geometria (24)
    expect(mockPrepare.mock.calls[0][0].maxLineChars).toBe(24);
    expect(logsInfo().some((l) => l.includes("título termina em y=506") && l.includes("em y=574"))).toBe(true);
  });

  it("saída sem a base (script antigo): a geometria do 3a", async () => {
    mockOverlay.mockResolvedValue({ stdout: PNG_V2.toString("base64"), stderr: "" });
    await run(AUTOMATICO);
    expect(mockBuild.mock.calls[0][0].overlayPng).toEqual(PNG_V2);
    expect(mockBuild.mock.calls[0][0].geometria).toEqual(computeLayoutV2({ largura: 1920, altura: 1080 }));
  });

  it("com o gancho leigo: um overlay só, com o gancho, e a geometria pela base dele", async () => {
    process.env.TWEET_REEL_HOOK_STYLE = "leigo";
    mockCopy.mockResolvedValue({ caption: CAPTION, hashtags: [], ganchos: ["Robô dobra roupa sozinho"] });
    mockOverlay.mockResolvedValue({
      stdout: JSON.stringify({ png: PNG_V2.toString("base64"), title_bottom: 488 }),
      stderr: "",
    });
    await run(AUTOMATICO);
    expect(pedidosAoPython()).toEqual([
      {
        ...OVERLAY_V1,
        phrase: "Robô dobra roupa sozinho",
        show_read_caption: false,
        title_bottom: 612,
        overlay_v2: true,
      },
    ]);
    expect(mockBuild.mock.calls[0][0].geometria).toEqual(
      computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 488 })
    );
  });

  it("conta de cliente: nem a geometria v2 nem o título grande", async () => {
    novoCandidato("user-cliente");
    await run(CLIENTE);
    expect(String(mockOverlay.mock.calls[0][1][0])).toBe(JSON.stringify(OVERLAY_V1));
    expect(mockBuild.mock.calls[0][0].geometria).toBeNull();
  });
});
