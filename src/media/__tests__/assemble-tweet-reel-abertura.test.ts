// src/media/__tests__/assemble-tweet-reel-abertura.test.ts
//
// Fase 14 (3c) — a MONTAGEM do tweet-reel com a abertura no resultado. Roda o
// `run` de verdade da task trigger/assemble-tweet-reel.ts; só a borda é
// simulada (banco, download, Python, conferência visual, legenda, ffmpeg, capa,
// Story e R2) — o padrão do assemble-tweet-reel-layout.test.ts.
//
// Regra travada:
//   • flag TWEET_REEL_COLD_OPEN no default (off): o montador recebe EXATAMENTE
//     o que recebia antes (nem a chave `abertura`), a capa sai pela regra de
//     sempre e a duração gravada é a do clipe — mesmo com a conferência visual
//     apontando o resultado;
//   • "on": só a fila automática da conta do DONO manda o pedido (o quadro do
//     resultado da conferência e os trechos de fala do detector); clique
//     manual do /radar e conta de cliente não mandam;
//   • com o corte, a duração gravada, a capa, o Story e o aviso de reel curto
//     seguem o reel cortado — e a decisão vai para o log e, como aviso
//     informativo, para o card (revisão do 3c: o corte não é surpresa).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const { banco, mockPrepare, mockBuild, mockOverlay, mockStory, mockCapa, mockConferir } = vi.hoisted(
  () => ({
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
    mockCapa: vi.fn(),
    mockConferir: vi.fn(),
  })
);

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
// A conferência (quadros + juiz) é o que cada teste escolhe.
vi.mock("../tweet-reel-keyframes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-keyframes.js")>()),
  conferirClipeDoRadar: mockConferir,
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
  extractCoverFromVideo: mockCapa,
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
import type { LegendaVeredito } from "../tweet-reel-subtitles.js";
import type { RadarClipOutcome, RadarClipReview } from "../../generation/visual-qa.js";
import type { AberturaDecidida } from "../tweet-reel-abertura.js";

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
const FRASE = "Carro sem motorista faz a curva sozinho na chuva";
const MANUAL: Payload = {
  candidateId: "cand-3c",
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

const REVIEW: RadarClipReview = {
  texto_na_tela: "pouco",
  idioma_do_texto: "en",
  entende_so_pela_imagem: true,
  apelo_visual: 8,
  classe: "demo-visual",
  quadro_do_resultado: 1,
  motivo: "Um carro vermelho fazendo a curva sozinho.",
  modelo: "gemini-2.5-flash-lite",
};
/** A conferência viu o resultado no 2º quadro, aos 3 s do clipe (o keyframe seguinte no X). */
const CONFERIDO: RadarClipOutcome = { kind: "conferido", review: REVIEW, resultadoEmSegundos: 3 };
const TRECHOS = [
  { start: 0.3, end: 1.2 },
  { start: 2.2, end: 6.4 },
];
const TELAS = [{ start: 2.2, end: 6.4, lines: ["Olha o que ele faz"] }];
const LEGENDA_COM_FALA: LegendaVeredito = {
  kind: "legendas",
  cues: TELAS,
  fala: {
    classe: "fala",
    medida: { speechSeconds: 5.1, ratio: 0.13, longestRun: 4.2, pMax: 1, segments: TRECHOS },
  },
};
const RESULTADO_DO_MONTADOR = {
  buffer: Buffer.from("mp4-do-reel"),
  sourceSeconds: 40,
  trimmed: false,
  maxSeconds: 300,
  short: false,
};
/** O que o montador decidiu: começa aos 2,0 s (o início da fala, com a folga). */
const CORTE: AberturaDecidida = {
  corta: true,
  startAt: 2,
  resultadoEmSegundos: 3,
  recuo: 1,
  motivo: "o reel começa aos 2,0 s do clipe, 1,0 s antes do resultado (aos 3,0 s), no início da fala",
};

const logs = () =>
  [console.info, console.warn, console.log]
    .flatMap((f) => vi.mocked(f).mock.calls)
    .map((c) => String(c[0]));
const parametrosDoMontador = () => mockBuild.mock.calls[0][0] as Record<string, unknown>;

function novoCandidato(userId: string) {
  banco.candidato = {
    id: "cand-3c",
    userId,
    status: "new",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/kimmonismus/status/2127474840118702200",
    videoUrl: "https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/clipe.mp4",
    audioUrl: null,
    title: "This car just took the corner by itself in the rain.",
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
  // A conferência visual no default (shadow): ela roda e aponta o resultado.
  delete process.env.RADAR_CLIP_CHECK;
  delete process.env.TWEET_REEL_COLD_OPEN;
  delete process.env.TWEET_REEL_LAYOUT;
  delete process.env.TWEET_REEL_HOOK_STYLE;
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
  mockConferir.mockResolvedValue(CONFERIDO);
  mockPrepare.mockResolvedValue(LEGENDA_COM_FALA);
  mockBuild.mockResolvedValue(RESULTADO_DO_MONTADOR);
  mockCapa.mockResolvedValue(Buffer.from("png-da-capa"));
  mockStory.mockResolvedValue(null);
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

/** A montagem de antes do 3c, nos pontos que o 3c toca. */
function esperarMontagemDeSempre() {
  expect(mockBuild).toHaveBeenCalledTimes(1);
  expect(Object.keys(parametrosDoMontador()).sort()).toEqual(
    ["audioPath", "endCardQuestion", "geometria", "jobId", "overlayPng", "subtitles", "videoPath"].sort()
  );
  // as telas chegam em segundos do clipe, como sempre
  expect(parametrosDoMontador().subtitles).toEqual(TELAS);
  // capa pela regra de sempre (15% da duração do reel), duração do clipe
  expect(mockCapa).toHaveBeenCalledTimes(1);
  expect(mockCapa.mock.calls[0][1]).toBe(40);
  expect(mockCapa.mock.calls[0][2]).toBeUndefined();
  expect(mockStory.mock.calls[0][2]).toBe(40);
  expect(banco.publicacoes[0].durationSeconds).toBe(40);
  expect(banco.publicacoes[0].qualityNotes).toBeNull();
  expect(logs().some((l) => l.includes("(3c)"))).toBe(false);
}

describe("fase 14 (3c) — TWEET_REEL_COLD_OPEN no default (off): a montagem de antes", () => {
  it.each([
    ["dono, fila automática", AUTOMATICO],
    ["dono, clique manual", MANUAL],
  ] as const)("%s: com a conferência apontando o resultado, nada muda", async (_n, payload) => {
    expect((await run(payload)).ok).toBe(true);
    expect(mockConferir).toHaveBeenCalledTimes(1);
    esperarMontagemDeSempre();
  });

  it("flag explícita em off: o mesmo", async () => {
    process.env.TWEET_REEL_COLD_OPEN = "off";
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemDeSempre();
  });
});

describe("fase 14 (3c) — TWEET_REEL_COLD_OPEN=on", () => {
  beforeEach(() => {
    process.env.TWEET_REEL_COLD_OPEN = "on";
  });

  it("dono, fila automática: o montador recebe o quadro do resultado e os trechos de fala", async () => {
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(parametrosDoMontador().abertura).toEqual({
      resultadoEmSegundos: 3,
      quadroDoResultado: 1,
      trechosDoDetector: TRECHOS,
    });
    // as telas continuam em segundos do clipe: quem desloca é o montador
    expect(parametrosDoMontador().subtitles).toEqual(TELAS);
  });

  it("o montador cortou: duração gravada, capa, Story, log e o aviso do card seguem o reel cortado", async () => {
    mockBuild.mockResolvedValue({ ...RESULTADO_DO_MONTADOR, abertura: CORTE });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    // 40 s de clipe a partir de 2 s: 38 s de reel, o fim é o mesmo
    expect(banco.publicacoes[0].durationSeconds).toBe(38);
    expect(mockCapa.mock.calls[0][1]).toBe(38);
    // a capa logo depois do resultado: 1 s de recuo + 0,6 s
    expect(mockCapa.mock.calls[0][2]).toBe(1.6);
    expect(banco.publicacoes[0].coverUrl).toMatch(/cover/);
    expect(mockStory.mock.calls[0][2]).toBe(38);
    expect(logs()).toContain(
      "[assemble-tweet-reel] fase 14 (3c): abertura no resultado — o reel começa aos 2,0 s do clipe, 1,0 s antes do resultado (aos 3,0 s), no início da fala"
    );
    // Revisão do 3c — o corte da abertura não é surpresa no card (M-164):
    // aviso informativo, com o prefixo que o painel mostra no card pendente.
    expect(banco.publicacoes[0].qualityNotes).toBe(
      "[Editor de montagem] Abertura no resultado: o reel começa aos 2,0 s do clipe, 1,0 s antes do resultado que a conferência visual viu (aos 3,0 s), no início de uma fala — o começo do clipe ficou de fora. Assista à prévia antes de aprovar; se faltar contexto, descarte."
    );
    // informativo: a publicação sai com o status que o piloto pediu
    expect(banco.publicacoes[0].status).toBe("approved");
  });

  it("modo revisão do dono (requestedStatus 'pending'): o card pendente traz o aviso do corte", async () => {
    mockBuild.mockResolvedValue({ ...RESULTADO_DO_MONTADOR, abertura: CORTE });
    expect((await run({ ...AUTOMATICO, requestedStatus: "pending" })).ok).toBe(true);
    expect(banco.publicacoes[0].status).toBe("pending");
    expect(banco.publicacoes[0].qualityNotes).toMatch(
      /^\[Editor de montagem\] Abertura no resultado: o reel começa aos 2,0 s do clipe/
    );
  });

  it("o montador não cortou: a montagem de sempre, com o motivo no log e sem aviso no card", async () => {
    mockBuild.mockResolvedValue({
      ...RESULTADO_DO_MONTADOR,
      abertura: { corta: false, motivo: "o resultado já está na abertura do vídeo" },
    });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(banco.publicacoes[0].durationSeconds).toBe(40);
    expect(mockCapa.mock.calls[0][1]).toBe(40);
    expect(mockCapa.mock.calls[0][2]).toBeUndefined();
    expect(logs()).toContain(
      "[assemble-tweet-reel] fase 14 (3c): abertura de sempre — o resultado já está na abertura do vídeo"
    );
    expect(banco.publicacoes[0].qualityNotes).toBeNull();
  });

  it("reel cortado abaixo de 35 s: o aviso de curto traz a duração do reel, não a do clipe, e vem antes do da abertura", async () => {
    mockBuild.mockResolvedValue({
      ...RESULTADO_DO_MONTADOR,
      sourceSeconds: 37,
      short: true,
      abertura: {
        corta: true,
        startAt: 3,
        resultadoEmSegundos: 3,
        recuo: 0,
        motivo: "o reel começa aos 3,0 s do clipe, no resultado",
      },
    });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    const notas = String(banco.publicacoes[0].qualityNotes).split("\n\n");
    expect(notas).toHaveLength(2);
    expect(notas[0]).toContain("O reel tem ~34s");
    expect(notas[1]).toMatch(/^\[Editor de montagem\] Abertura no resultado: o reel começa aos 3,0 s do clipe, no resultado/);
  });

  it("sem a conferência (RADAR_CLIP_CHECK=off): o pedido vai sem quadro do resultado", async () => {
    process.env.RADAR_CLIP_CHECK = "off";
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(mockConferir).not.toHaveBeenCalled();
    expect(parametrosDoMontador().abertura).toEqual({
      resultadoEmSegundos: null,
      quadroDoResultado: null,
      trechosDoDetector: TRECHOS,
    });
  });

  it("conferência sem veredito e detector sem conclusão: o pedido vai sem nada (o montador não corta)", async () => {
    mockConferir.mockResolvedValue({ kind: "juiz-indisponivel", causa: "erro-api" });
    mockPrepare.mockResolvedValue({ kind: "legendas", cues: TELAS });
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(parametrosDoMontador().abertura).toEqual({
      resultadoEmSegundos: null,
      quadroDoResultado: null,
      trechosDoDetector: null,
    });
  });

  it("clique manual do /radar: o vídeo inteiro que o humano escolheu (sem pedido)", async () => {
    expect((await run(MANUAL)).ok).toBe(true);
    esperarMontagemDeSempre();
  });

  it("conta de cliente do SaaS: sem pedido (e sem conferência)", async () => {
    novoCandidato("user-cliente");
    expect((await run(CLIENTE)).ok).toBe(true);
    expect(mockConferir).not.toHaveBeenCalled();
    esperarMontagemDeSempre();
  });

  it("sem VIRAL_RADAR_USER_ID ninguém é dono: sem pedido", async () => {
    delete process.env.VIRAL_RADAR_USER_ID;
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperarMontagemDeSempre();
  });
});
