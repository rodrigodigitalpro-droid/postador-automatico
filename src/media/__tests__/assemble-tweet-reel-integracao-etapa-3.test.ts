// src/media/__tests__/assemble-tweet-reel-integracao-etapa-3.test.ts
//
// Fase 14 — INTEGRAÇÃO DO MASTER (Etapas 1 e 2 no ar) NA ETAPA 3, na montagem.
//
// Roda o `run` de verdade de trigger/assemble-tweet-reel.ts com as três flags
// do vídeo novo ligadas (TWEET_REEL_LAYOUT=v2, TWEET_REEL_HOOK_STYLE=leigo e
// TWEET_REEL_COLD_OPEN=on) e o que as Etapas 1 e 2 deixaram no default de
// produção (RADAR_PRECHECK e RADAR_SIGNALS ligadas, RADAR_CLIP_CHECK=shadow),
// na fila automática da conta do dono. Os testes de cada etapa ligam só as
// próprias flags; aqui elas valem juntas, como vão valer em produção quando o
// dono aprovar as amostras do 3d. Regra travada:
//   • a ordem combinada — conferência do post (1g) antes do download →
//     download → sonda da geometria (3a; antes da legenda, que quebra as telas
//     no teto dela) → conferência visual (2c) junto com a legenda (2b) e o
//     clip_check gravado → legenda do post com o gancho (3b) → título grande
//     (3b) → montagem com a geometria da base real e o pedido de abertura (3c)
//     → janela conferida na hora do INSERT (1g);
//   • as saídas antecipadas não pagam nada da Etapa 3: o post velho dispensado
//     pela 1g não baixa nem sonda o clipe, e a legenda devolvida pelo 2b volta
//     à fila sem renderizar o título grande — contada só sem a marca da cota
//     do dia (integração 1-2);
//   • conta de cliente com tudo ligado: a montagem de antes.
//
// Só a borda é simulada (banco, download, releitura do X, sinais do radar,
// Python, sonda, conferência, legenda, ffmpeg, capa, Story e R2) — o padrão
// do assemble-tweet-reel-abertura.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const h = vi.hoisted(() => ({
  banco: {
    candidato: {} as Record<string, unknown>,
    conta: {} as Record<string, unknown>,
    /** Os posts da conta que a janela do INSERT (1g) lê. */
    agenda: [] as Array<{ scheduledFor: Date; status: string }>,
    publicacoes: [] as Array<Record<string, unknown>>,
  },
  /** Os passos na ordem em que a montagem os chamou. */
  passos: [] as string[],
  mockReler: vi.fn(),
  mockSalvar: vi.fn(),
  mockContar: vi.fn(),
  mockSonda: vi.fn(),
  mockConferir: vi.fn(),
  mockPrepare: vi.fn(),
  mockCopy: vi.fn(),
  mockOverlay: vi.fn(),
  mockBuild: vi.fn(),
  mockStory: vi.fn(),
  mockCapa: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  task: vi.fn((config) => config),
}));

vi.mock("@trigger.dev/python", () => ({
  python: { runScript: h.mockOverlay },
}));

vi.mock("../../db/client.js", async () => {
  const { getTableName } = await import("drizzle-orm");
  const nome = (tabela: unknown) => getTableName(tabela as Parameters<typeof getTableName>[0]);
  const linhasDe = (tabela: unknown): unknown[] => {
    if (nome(tabela) === "viral_candidates") return [h.banco.candidato];
    if (nome(tabela) === "social_accounts") return [h.banco.conta];
    if (nome(tabela) === "publications") {
      h.passos.push("agenda");
      return h.banco.agenda;
    }
    return [];
  };
  return {
    db: {
      select: () => ({
        from: (tabela: unknown) => ({
          where: () => {
            const linhas = linhasDe(tabela);
            return Object.assign(Promise.resolve(linhas), { limit: async () => linhas });
          },
        }),
      }),
      update: (tabela: unknown) => ({
        set: (valores: Record<string, unknown>) => ({
          where: () => {
            if (nome(tabela) === "viral_candidates") Object.assign(h.banco.candidato, valores);
            return Promise.resolve([]);
          },
        }),
      }),
      insert: (tabela: unknown) => ({
        values: async (valores: Record<string, unknown>) => {
          if (nome(tabela) === "publications") {
            h.passos.push("insert");
            h.banco.publicacoes.push(valores);
          }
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
// Etapa 1 — a releitura do post (1g) e os sinais do radar (1c, 1f, integração 1-2).
vi.mock("../../intelligence/external-candidates.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../intelligence/external-candidates.js")>()),
  relerPostDoX: h.mockReler,
}));
vi.mock("../../intelligence/radar-signals.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../intelligence/radar-signals.js")>()),
  saveSignals: h.mockSalvar,
  bumpLegendFailure: h.mockContar,
}));
// Etapas 2 e 3 — a sonda (geometria), a conferência visual e a legenda queimada.
vi.mock("../media-probe.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../media-probe.js")>()),
  probeMedia: h.mockSonda,
}));
vi.mock("../tweet-reel-keyframes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-keyframes.js")>()),
  conferirClipeDoRadar: h.mockConferir,
}));
vi.mock("../tweet-reel-subtitles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-subtitles.js")>()),
  prepareTweetReelSubtitles: h.mockPrepare,
}));
vi.mock("../tweet-reel-builder.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../tweet-reel-builder.js")>()),
  buildTweetReel: h.mockBuild,
}));
vi.mock("../video-cover.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../video-cover.js")>()),
  extractCoverFromVideo: h.mockCapa,
}));
vi.mock("../story-variant.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../story-variant.js")>()),
  buildStoryVariant: h.mockStory,
}));
vi.mock("../../generation/tweet-reel-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../generation/tweet-reel-copy.js")>()),
  generateTweetReelCopy: h.mockCopy,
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
import { PRECHECK_FAIL_PREFIX } from "../../intelligence/external-candidates.js";
import type { LegendaVeredito } from "../tweet-reel-subtitles.js";
import type { RadarClipOutcome, RadarClipReview } from "../../generation/visual-qa.js";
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
const HORARIO_DO_SLOT = "2026-12-02T15:00:00.000Z";
const AUTOMATICO: Payload = {
  candidateId: "cand-e3",
  phrase: FRASE,
  socialAccountId: "conta-dono",
  userId: DONO,
  requestedStatus: "approved",
  scheduledFor: HORARIO_DO_SLOT,
};
const CLIENTE: Payload = { ...AUTOMATICO, userId: "user-cliente", socialAccountId: "conta-cliente" };

/** Post de 30/11 às 18:48 UTC: ~41 h no relógio do teste, dentro do teto de 72 h. */
const POST_RECENTE = "https://x.com/Figure_robot/status/2127474840118702200";
/** Post de 25/11 ao meio-dia UTC: 168 h no relógio do teste, acima do teto. */
const POST_VELHO = "https://x.com/Figure_robot/status/2125560127288246272";

const SONDA_16_9: MediaProbe = { durationSeconds: 40, width: 1920, height: 1080, rotation: 0, audio: "sim" };
const REVIEW: RadarClipReview = {
  texto_na_tela: "pouco",
  idioma_do_texto: "en",
  entende_so_pela_imagem: true,
  apelo_visual: 8,
  classe: "demo-visual",
  quadro_do_resultado: 1,
  motivo: "Um robô dobrando roupa sozinho numa bancada.",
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
const CAPTION = "A Figure mostrou o robô dobrando roupa sozinho.\nVocê teria um em casa?";
const GANCHOS = ["Esse robô dobra roupa sozinho", "Robô dobra roupa sozinho"];
const PNG_V1 = Buffer.from("png-do-overlay");
const PNG_V2 = Buffer.from("png-do-titulo-grande");
/** A tinta do título grande termina aqui (o Python simulado devolve). */
const BASE_DO_TITULO = 505;

/** O pedido ao generate_image.py de antes das Etapas 1 a 3, chave por chave e na mesma ordem. */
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
const pedidosAoPython = () => h.mockOverlay.mock.calls.map((c) => JSON.parse(String(c[1][0])));
const parametrosDoMontador = () => h.mockBuild.mock.calls[0][0] as Record<string, unknown>;
const logs = () =>
  [console.info, console.warn, console.log]
    .flatMap((f) => vi.mocked(f).mock.calls)
    .map((c) => String(c[0]));

function novoCandidato(userId: string, sourceUrl: string = POST_RECENTE) {
  h.banco.candidato = {
    id: "cand-e3",
    userId,
    status: "new",
    sourcePlatform: "x",
    sourceUrl,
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
  h.banco.agenda = [];
  h.banco.publicacoes = [];
}

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T12:00:00.000Z") });
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  h.passos.length = 0;
  process.env.VIRAL_RADAR_USER_ID = DONO;
  // Etapa 3: as três flags do vídeo novo, ligadas.
  process.env.TWEET_REEL_LAYOUT = "v2";
  process.env.TWEET_REEL_HOOK_STYLE = "leigo";
  process.env.TWEET_REEL_COLD_OPEN = "on";
  // Etapas 1 e 2: o default de produção (precheck e sinais ligados, conferência em shadow).
  for (const nome of [
    "X_TRENDS_ONLY",
    "RADAR_PRECHECK",
    "RADAR_SIGNALS",
    "RADAR_REAL_AGE",
    "RADAR_MAX_TWEET_AGE_HOURS",
    "RADAR_CLIP_CHECK",
    "TWEET_REEL_SUBTITLES",
    "TWEET_REEL_SUBTITLES_REQUIRED",
    "TWEET_REEL_HOOK_MAX_WORDS",
    "TWEET_REEL_END_CARD",
  ]) {
    delete process.env[nome];
  }
  novoCandidato(DONO);
  h.banco.conta = {
    accessToken: "token-cifrado",
    platformAccountId: "ig-dono",
    platformUsername: "contadodono",
    nicho: "inteligência artificial",
    scheduleTimes: null,
    scheduleDays: null,
    postsPerDay: 3,
    defaultPlatforms: JSON.stringify(["instagram"]),
  };
  h.mockReler.mockImplementation(async () => {
    h.passos.push("releitura");
    return { estado: "no-ar", views: 120_000, likes: 3_400, leituras: ["/status 200"] };
  });
  h.mockSalvar.mockImplementation(async (_id: string, entrada: { clipCheck?: unknown }) => {
    h.passos.push(entrada.clipCheck !== undefined ? "sinais: clip_check" : "sinais: releitura");
    return true;
  });
  h.mockContar.mockImplementation(async () => {
    h.passos.push("falha de legenda contada");
    return 1;
  });
  h.mockSonda.mockImplementation(async () => {
    h.passos.push("sonda");
    return SONDA_16_9;
  });
  h.mockConferir.mockImplementation(async () => {
    h.passos.push("conferência visual");
    return CONFERIDO;
  });
  h.mockPrepare.mockImplementation(async () => {
    h.passos.push("legenda");
    return LEGENDA_COM_FALA;
  });
  h.mockCopy.mockImplementation(async () => {
    h.passos.push("legenda do post");
    return { caption: CAPTION, hashtags: ["figure"], ganchos: GANCHOS };
  });
  h.mockOverlay.mockImplementation(async (_script: string, [json]: string[]) => {
    h.passos.push("overlay");
    const pedido = JSON.parse(json) as { overlay_v2?: boolean };
    return pedido.overlay_v2
      ? {
          stdout: JSON.stringify({ png: PNG_V2.toString("base64"), title_bottom: BASE_DO_TITULO }) + "\n",
          stderr: "",
        }
      : { stdout: PNG_V1.toString("base64"), stderr: "" };
  });
  h.mockBuild.mockImplementation(async () => {
    h.passos.push("montagem");
    return { buffer: Buffer.from("mp4-do-reel"), sourceSeconds: 40, trimmed: false, maxSeconds: 300, short: false };
  });
  h.mockCapa.mockResolvedValue(Buffer.from("png-da-capa"));
  h.mockStory.mockResolvedValue(null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      h.passos.push("download");
      return new Response(new Uint8Array([0, 1, 2, 3]), { status: 200 });
    })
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

describe("integração do master na Etapa 3 — fila automática do dono, tudo ligado", () => {
  it("a ordem combinada: 1g → download → 3a → 2c com 2b (clip_check gravado) → 3b → 3c → janela do INSERT (1g)", async () => {
    expect((await run(AUTOMATICO)).ok).toBe(true);

    expect(h.passos).toEqual([
      "releitura",
      "sinais: releitura",
      "download",
      "sonda",
      "conferência visual",
      "legenda",
      "sinais: clip_check",
      "legenda do post",
      "overlay",
      "montagem",
      "agenda",
      "insert",
    ]);

    // 1g — a releitura do link do candidato; os números vão para views_last/likes_last.
    expect(h.mockReler).toHaveBeenCalledTimes(1);
    expect(h.mockReler.mock.calls[0][0]).toBe(POST_RECENTE);
    expect(h.mockSalvar.mock.calls[0][0]).toBe("cand-e3");
    expect(h.mockSalvar.mock.calls[0][1]).toEqual({
      sample: { views: 120_000, likes: 3_400, at: new Date("2026-12-02T12:00:00.000Z") },
    });
    // 2c em shadow — o que a conferência viu vai para clip_check / clip_class.
    const clip = h.mockSalvar.mock.calls[1][1] as { clipCheck: string; clipClass: string };
    expect(clip.clipClass).toBe("demo-visual");
    expect(JSON.parse(clip.clipCheck)).toMatchObject({ classe: "demo-visual", veredito: "aprova", regra: null });
    // 3a — a legenda queimada quebra as telas no teto da geometria v2.
    expect(h.mockPrepare.mock.calls[0][0].maxLineChars).toBe(24);
    // 3b — o gancho sai na MESMA chamada da legenda do post, e a 1ª opção que
    // passa vai para o título grande (a que abre com "Esse" é recusada).
    expect(h.mockCopy).toHaveBeenCalledTimes(1);
    expect(h.mockCopy.mock.calls[0][0]).toMatchObject({ phrase: FRASE, ganchoNaTela: { maxPalavras: 8 } });
    expect(pedidosAoPython()).toEqual([
      {
        ...OVERLAY_V1,
        phrase: "Robô dobra roupa sozinho",
        show_read_caption: false,
        title_bottom: 612,
        overlay_v2: true,
      },
    ]);
    // 3b + 3c — o montador recebe a geometria refeita com a base real do título
    // (o par de cima de 505) e o pedido de abertura com o quadro do resultado da
    // conferência e os trechos do detector de fala; as telas seguem em segundos do clipe.
    const geometria = computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 506 });
    expect(parametrosDoMontador().geometria).toEqual(geometria);
    expect(parametrosDoMontador().overlayPng).toEqual(PNG_V2);
    expect(parametrosDoMontador().subtitles).toEqual(TELAS);
    expect(parametrosDoMontador().abertura).toEqual({
      resultadoEmSegundos: 3,
      quadroDoResultado: 1,
      trechosDoDetector: TRECHOS,
    });
    expect(h.mockStory.mock.calls[0][3]).toEqual(geometria.story);
    // A publicação: o horário do slot (ninguém na janela), o status pedido e,
    // em shadow, sem pilar; o candidato consumido e nenhuma falha contada.
    expect(h.banco.publicacoes).toHaveLength(1);
    expect(h.banco.publicacoes[0]).toMatchObject({ status: "approved", scheduledFor: new Date(HORARIO_DO_SLOT) });
    expect(h.banco.publicacoes[0]).not.toHaveProperty("pillar");
    expect(h.banco.candidato.status).toBe("used");
    expect(h.mockContar).not.toHaveBeenCalled();
  });

  it("janela no INSERT (1g): horário a menos de 30 min de outro post pendente vai para outra janela, com o reel da Etapa 3", async () => {
    const outro = new Date("2026-12-02T15:10:00.000Z");
    h.banco.agenda = [{ scheduledFor: outro, status: "pending" }];
    expect((await run(AUTOMATICO)).ok).toBe(true);

    const agendado = h.banco.publicacoes[0].scheduledFor as Date;
    expect(agendado).toBeInstanceOf(Date);
    expect(agendado.getTime()).not.toBe(new Date(HORARIO_DO_SLOT).getTime());
    expect(Math.abs(agendado.getTime() - outro.getTime())).toBeGreaterThanOrEqual(30 * 60_000);
    expect(logs().some((l) => l.includes("Fase 14 (1g)") && l.includes("reagendado para"))).toBe(true);
    // a montagem da Etapa 3 é a mesma: a janela só muda o horário
    expect(parametrosDoMontador().geometria).toEqual(computeLayoutV2({ largura: 1920, altura: 1080, tituloBase: 506 }));
  });
});

describe("integração do master na Etapa 3 — as saídas antecipadas não pagam a Etapa 3", () => {
  it("post velho na fila automática: dispensado pela 1g sem reler, baixar, sondar, legendar nem renderizar", async () => {
    novoCandidato(DONO, POST_VELHO);
    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason.startsWith(PRECHECK_FAIL_PREFIX)).toBe(true);
    expect(h.banco.candidato.status).toBe("dismissed");
    expect(String(h.banco.candidato.failReason)).toMatch(new RegExp(`^${PRECHECK_FAIL_PREFIX}`));
    expect(h.passos).toEqual([]);
    for (const m of [h.mockReler, h.mockSonda, h.mockConferir, h.mockPrepare, h.mockCopy, h.mockOverlay, h.mockBuild]) {
      expect(m).not.toHaveBeenCalled();
    }
    expect(h.banco.publicacoes).toEqual([]);
  });

  it("legenda devolvida (falha passageira): volta à fila contada UMA vez, sem o título grande nem a montagem", async () => {
    h.mockPrepare.mockImplementation(async () => {
      h.passos.push("legenda");
      return { kind: "falhou", motivo: "gemini-2.5-flash: 503 Service Unavailable" } satisfies LegendaVeredito;
    });
    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(h.passos).toEqual([
      "releitura",
      "sinais: releitura",
      "download",
      "sonda",
      "conferência visual",
      "legenda",
      "sinais: clip_check",
      "falha de legenda contada",
    ]);
    expect(h.mockContar).toHaveBeenCalledTimes(1);
    expect(h.mockContar.mock.calls[0][0]).toBe("cand-e3");
    // com o gancho leigo o overlay espera a legenda do post: nada de Python
    expect(h.mockOverlay).not.toHaveBeenCalled();
    expect(h.mockBuild).not.toHaveBeenCalled();
    expect(h.banco.candidato.status).toBe("new");
  });

  it("legenda devolvida pela cota do DIA (semCota) com a geometria v2: volta à fila SEM contar", async () => {
    h.mockPrepare.mockImplementation(async () => {
      h.passos.push("legenda");
      return {
        kind: "falhou",
        motivo: "gemini-3.1-flash-lite respondeu \"sem fala\" no lugar do gemini-2.5-flash, que estava sem cota",
        semCota: true,
      } satisfies LegendaVeredito;
    });
    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(h.mockPrepare.mock.calls[0][0].maxLineChars).toBe(24);
    expect(h.mockContar).not.toHaveBeenCalled();
    expect(logs().some((l) => l.includes("NÃO contada"))).toBe(true);
    expect(h.mockOverlay).not.toHaveBeenCalled();
    expect(h.mockBuild).not.toHaveBeenCalled();
    expect(h.banco.candidato.status).toBe("new");
  });
});

describe("integração do master na Etapa 3 — conta de cliente com tudo ligado: a montagem de antes", () => {
  it("sem releitura, sinais, sonda, conferência, gancho, abertura nem janela do INSERT", async () => {
    novoCandidato("user-cliente");
    expect((await run(CLIENTE)).ok).toBe(true);

    expect(h.passos).toEqual(["download", "overlay", "legenda", "legenda do post", "montagem", "insert"]);
    expect(pedidosAoPython()).toEqual([OVERLAY_V1]);
    expect(Object.keys(h.mockPrepare.mock.calls[0][0]).sort()).toEqual(["audioPath", "jobId", "maxSeconds", "videoPath"]);
    expect(Object.keys(h.mockCopy.mock.calls[0][0])).not.toContain("ganchoNaTela");
    expect(parametrosDoMontador().geometria).toBeNull();
    expect(parametrosDoMontador()).not.toHaveProperty("abertura");
    expect(parametrosDoMontador().overlayPng).toEqual(PNG_V1);
    expect(h.mockStory.mock.calls[0][3]).toBeUndefined();
    expect(h.banco.publicacoes[0]).toMatchObject({ status: "approved", scheduledFor: new Date(HORARIO_DO_SLOT) });
  });
});
