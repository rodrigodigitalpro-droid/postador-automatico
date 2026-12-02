// src/media/__tests__/assemble-tweet-reel-legenda.test.ts
//
// Fase 14 (2b, revisão) — o que a MONTAGEM do tweet-reel faz com o candidato
// quando a legenda falha. Roda o `run` de verdade da task
// trigger/assemble-tweet-reel.ts; só a borda é simulada (banco, download,
// Python, ffmpeg, Gemini e R2).
//
// O defeito que este arquivo trava: o detector de fala (2b) trouxe dois
// "falhou" que se repetem iguais a cada rodada — causa "fala-sem-legenda" (fala
// medida e o Gemini responde "sem fala" duas vezes) e "extracao" (a faixa de
// áudio existe e o ffmpeg não a extrai). A montagem tratava todo "falhou" como a
// falha passageira do M-240 e devolvia o candidato a 'new', sem motivo. O picker
// não guarda memória de tentativa: a rodada seguinte escolhia o mesmo candidato
// (download + overlay + até 3 chamadas Gemini a cada vez) e o slot do dia ficava
// sem post; no clique manual do /radar o card voltava mudo, para sempre.
//
// Regra travada:
//   • falha passageira (sem causa)      → o candidato volta a 'new' (M-240, não muda);
//   • falha com causa, fila AUTOMÁTICA  → candidato 'failed' com o motivo no
//     fail_reason (o card do /radar mostra) — a rodada seguinte não o escolhe;
//   • falha com causa, clique MANUAL    → reel montado sem legenda, publicação
//     'pending' com o aviso "[Editor de montagem]" (o card da fila mostra);
//   • TWEET_REEL_SUBTITLES_REQUIRED=off → monta sem legenda e sem aviso, como antes.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const { banco, mockPrepare, mockBuild } = vi.hoisted(() => ({
  banco: {
    candidato: {} as Record<string, unknown>,
    conta: {} as Record<string, unknown>,
    /** Cada UPDATE em viral_candidates, na ordem em que a task fez. */
    updatesDoCandidato: [] as Array<Record<string, unknown>>,
    /** Cada INSERT em publications. */
    publicacoes: [] as Array<Record<string, unknown>>,
  },
  mockPrepare: vi.fn(),
  mockBuild: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  // task() devolve o config: o teste chama run() direto.
  task: vi.fn((config) => config),
}));

vi.mock("@trigger.dev/python", () => ({
  python: {
    // Overlay do tweet (generate_image.py): um PNG qualquer em base64.
    runScript: vi.fn(async () => ({
      stdout: Buffer.from("png-do-overlay").toString("base64"),
      stderr: "",
    })),
  },
}));

// Banco em memória: um candidato, uma conta, e o registro do que a task gravou.
vi.mock("../../db/client.js", async () => {
  const { getTableName } = await import("drizzle-orm");
  const nome = (tabela: unknown) => getTableName(tabela as Parameters<typeof getTableName>[0]);
  const linhasDe = (tabela: unknown): unknown[] => {
    if (nome(tabela) === "viral_candidates") return [banco.candidato];
    if (nome(tabela) === "social_accounts") return [banco.conta];
    return []; // publicações do dia (cálculo do próximo slot livre)
  };
  return {
    db: {
      select: () => ({
        from: (tabela: unknown) => ({
          // `.where()` é aguardado direto ou seguido de `.limit(1)`.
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
  uploadToR2: vi.fn(async (key: string) => `https://r2.teste/${key}`),
}));

// O veredito da legenda é o que cada teste escolhe; o resto do módulo é REAL —
// inclusive destinoDaLegendaQueFalhou, que é quem decide o destino.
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
  buildStoryVariant: vi.fn(async () => null),
}));
vi.mock("../../generation/tweet-reel-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../generation/tweet-reel-copy.js")>()),
  // Sem copy da IA: a legenda do post cai na determinística.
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
import { pickAutoRadarCandidate } from "../../intelligence/radar-autopilot.js";
import type { LegendaVeredito, SubtitleCue } from "../tweet-reel-subtitles.js";
import type { SpeechMeasure } from "../speech-check.js";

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

const BASE: Payload = {
  candidateId: "cand-2b",
  phrase: "Robô humanoide dobra roupa sozinho em demonstração ao vivo",
  socialAccountId: "conta-dono",
  userId: "user-dono",
};
/** Fila automática: o radar-autopilot sempre manda o status e o horário do slot. */
const AUTOMATICO: Payload = {
  ...BASE,
  requestedStatus: "approved",
  scheduledFor: "2026-12-02T15:00:00.000Z",
};
/** Clique no "Montar reel" do /radar: o painel não manda status nem horário. */
const MANUAL: Payload = BASE;

// ── Vereditos da legenda ────────────────────────────────────────────────────
/** Medida do caso reproduzido na revisão: vogais cantadas, nenhuma palavra. */
const MEDIDA_VOCALISE: SpeechMeasure = {
  speechSeconds: 17.216,
  ratio: 0.5738,
  longestRun: 2.112,
  pMax: 0.9911,
  segments: [{ start: 1.2, end: 6.4 }],
};
const FALA_SEM_LEGENDA: LegendaVeredito = {
  kind: "falhou",
  causa: "fala-sem-legenda",
  motivo:
    'o detector de fala local mediu 17,2 s de fala (57% das janelas), p_max 0,99, maior sequência 2,1 s e a transcrição respondeu "sem fala" nas duas tentativas',
  fala: { classe: "fala", medida: MEDIDA_VOCALISE },
};
const EXTRACAO: LegendaVeredito = {
  kind: "falhou",
  causa: "extracao",
  motivo:
    "o clipe tem faixa de áudio, mas a extração falhou (ffmpeg) — não dá para saber se há fala",
};
/** Gemini fora do ar nas duas tentativas: a falha passageira do M-240. */
const GEMINI_FORA: LegendaVeredito = {
  kind: "falhou",
  motivo: "gemini-2.5-flash: 503 Service Unavailable",
};
const TELAS: SubtitleCue[] = [{ start: 0, end: 2, lines: ["Olá, pessoal"] }];

const statusGravados = () =>
  banco.updatesDoCandidato.map((u) => u.status).filter((s) => s !== undefined);
/** A rodada seguinte do automático escolheria este candidato de novo? */
const escolhidoNaProximaRodada = () =>
  pickAutoRadarCandidate([banco.candidato as never]).candidate !== null;

const ENV_ORIGINAL = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.TWEET_REEL_SUBTITLES;
  delete process.env.TWEET_REEL_SUBTITLES_REQUIRED;
  banco.candidato = {
    id: "cand-2b",
    userId: "user-dono",
    status: "new",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/TheHumanoidHub/status/2127474840118702200",
    videoUrl: "https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/clipe.mp4",
    audioUrl: null,
    title: "Humanoid robot folds laundry on its own in a live demo",
    author: "@TheHumanoidHub",
    score: 48_000,
    suggestedPhrase: BASE.phrase,
    judgeNote: null,
    failReason: null,
    usedPublicationId: null,
    discoveredAt: new Date(),
  };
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
  banco.updatesDoCandidato = [];
  banco.publicacoes = [];
  mockBuild.mockResolvedValue({
    buffer: Buffer.from("mp4-do-reel"),
    sourceSeconds: 42,
    trimmed: false,
    maxSeconds: 300,
    short: false,
  });
  // Download do clipe: poucos bytes vindos do CDN do X.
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fase 14 (2b, revisão) — fila automática: falha de legenda que se repete encerra o candidato", () => {
  it.each([
    ["fala medida e o Gemini insiste em 'sem fala'", FALA_SEM_LEGENDA, "17,2 s de fala"],
    ["a faixa de áudio existe e o ffmpeg não a extrai", EXTRACAO, "a extração falhou (ffmpeg)"],
  ])("%s → 'failed' com o motivo; a rodada seguinte NÃO escolhe o mesmo candidato", async (_nome, veredito, trecho) => {
    mockPrepare.mockResolvedValue(veredito);
    expect(escolhidoNaProximaRodada()).toBe(true);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    // nunca voltou a 'new': 'building' (claim) e depois o estado terminal
    expect(statusGravados()).toEqual(["building", "failed"]);
    expect(banco.candidato.status).toBe("failed");
    expect(escolhidoNaProximaRodada()).toBe(false);
    // o motivo fica no fail_reason, que o card do /radar mostra
    const motivo = String(banco.candidato.failReason);
    expect(motivo).toContain(trecho);
    expect(motivo).toContain("não vai ao ar sozinho");
    expect(motivo).toContain("cole o link de novo no radar");
    expect(motivo.length).toBeLessThanOrEqual(500);
    expect(r.ok === false && r.reason).toContain(trecho);
    // nada foi montado nem enfileirado
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
  });

  it("três rodadas seguidas: só a 1ª gasta download, overlay e Gemini — antes eram todas", async () => {
    mockPrepare.mockResolvedValue(FALA_SEM_LEGENDA);
    let montagens = 0;
    for (let rodada = 0; rodada < 3; rodada++) {
      if (!escolhidoNaProximaRodada()) continue;
      montagens++;
      await run(AUTOMATICO);
    }
    expect(montagens).toBe(1);
    expect(mockPrepare).toHaveBeenCalledTimes(1);
  });

  it("conta em modo manual/gate (o automático pede 'pending') também encerra: quem escolheu foi o robô", async () => {
    mockPrepare.mockResolvedValue(FALA_SEM_LEGENDA);
    const r = await run({ ...AUTOMATICO, requestedStatus: "pending" });
    expect(r.ok).toBe(false);
    expect(banco.candidato.status).toBe("failed");
    expect(banco.publicacoes).toEqual([]);
  });
});

describe("fase 14 (2b, revisão) — falha passageira da transcrição continua voltando à fila (M-240)", () => {
  it.each([
    ["fila automática", AUTOMATICO],
    ["clique manual", MANUAL],
  ])("%s: Gemini fora do ar → candidato 'new', sem motivo gravado, para outra rodada tentar", async (_nome, payload) => {
    mockPrepare.mockResolvedValue(GEMINI_FORA);

    const r = await run(payload);

    expect(r).toEqual({
      ok: false,
      reason: "legenda indisponível: gemini-2.5-flash: 503 Service Unavailable",
    });
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(banco.candidato.failReason).toBeNull();
    expect(escolhidoNaProximaRodada()).toBe(true);
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
  });
});

describe("fase 14 (2b, revisão) — clique manual do /radar: monta sem legenda e avisa", () => {
  it.each([
    ["fala medida e o Gemini insiste em 'sem fala'", FALA_SEM_LEGENDA, "17,2 s de fala"],
    ["a faixa de áudio existe e o ffmpeg não a extrai", EXTRACAO, "a extração falhou (ffmpeg)"],
  ])("%s → publicação 'pending' com o aviso; o card não volta mudo para a triagem", async (_nome, veredito, trecho) => {
    mockPrepare.mockResolvedValue(veredito);

    const r = await run(MANUAL);

    expect(r.ok).toBe(true);
    // o reel foi montado SEM legenda (como esse clique fazia antes do 2b)
    expect(mockBuild).toHaveBeenCalledTimes(1);
    expect(mockBuild.mock.calls[0][0].subtitles).toBeNull();
    expect(banco.publicacoes).toHaveLength(1);
    const pub = banco.publicacoes[0];
    // nunca vai ao ar sozinho: o humano aprova ou descarta
    expect(pub.status).toBe("pending");
    // o painel mostra as notas que contêm "[Editor" no card pendente (M-161)
    const notas = String(pub.qualityNotes);
    expect(notas.startsWith("[Editor de montagem] ")).toBe(true);
    expect(notas).toContain(trecho);
    expect(notas).toContain("montado SEM legenda");
    // candidato consumido, com o vínculo da publicação
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(banco.candidato.usedPublicationId).toBe(pub.id);
    expect(banco.candidato.failReason).toBeNull();
  });

  it("conta de cliente, post manual do painel: o reel continua sendo montado e entra 'pending', nunca 'approved'", async () => {
    // A task não distingue dono de cliente; o que este teste trava é que o
    // post manual de QUALQUER conta não volta a ser devolvido mudo à triagem.
    banco.candidato = { ...banco.candidato, id: "cand-cliente", userId: "user-cliente" };
    banco.conta = { ...banco.conta, platformUsername: "contadocliente", nicho: "saúde" };
    mockPrepare.mockResolvedValue(FALA_SEM_LEGENDA);

    const r = await run({
      candidateId: "cand-cliente",
      phrase: BASE.phrase,
      socialAccountId: "conta-cliente",
      userId: "user-cliente",
    });

    expect(r.ok).toBe(true);
    expect(banco.publicacoes).toHaveLength(1);
    expect(banco.publicacoes[0]).toMatchObject({
      userId: "user-cliente",
      socialAccountId: "conta-cliente",
      status: "pending",
    });
    expect(String(banco.publicacoes[0].qualityNotes)).toContain("montado SEM legenda");
    expect(banco.candidato.status).toBe("used");
  });

  it("o aviso da legenda vem antes do aviso de corte (M-164) na mesma nota", async () => {
    mockPrepare.mockResolvedValue(FALA_SEM_LEGENDA);
    mockBuild.mockResolvedValue({
      buffer: Buffer.from("mp4-do-reel"),
      sourceSeconds: 900,
      trimmed: true,
      maxSeconds: 300,
      short: false,
    });
    await run(MANUAL);
    const notas = String(banco.publicacoes[0].qualityNotes).split("\n\n");
    expect(notas).toHaveLength(2);
    expect(notas[0]).toContain("montado SEM legenda");
    expect(notas[1]).toContain("foi cortado no teto");
  });
});

describe("fase 14 (2b, revisão) — o que não muda na montagem", () => {
  it("legendas prontas → reel com legenda, sem aviso (automático publica 'approved')", async () => {
    mockPrepare.mockResolvedValue({ kind: "legendas", cues: TELAS } satisfies LegendaVeredito);
    const r = await run(AUTOMATICO);
    expect(r.ok).toBe(true);
    expect(mockBuild.mock.calls[0][0].subtitles).toEqual(TELAS);
    expect(banco.publicacoes[0].status).toBe("approved");
    expect(banco.publicacoes[0].qualityNotes).toBeNull();
    expect(statusGravados()).toEqual(["building", "used"]);
  });

  it("clipe sem fala → reel sem legenda e sem aviso, nas duas filas", async () => {
    mockPrepare.mockResolvedValue({ kind: "sem-fala" } satisfies LegendaVeredito);
    for (const payload of [AUTOMATICO, MANUAL]) {
      banco.publicacoes = [];
      banco.candidato.status = "new";
      expect((await run(payload)).ok).toBe(true);
      expect(banco.publicacoes[0].qualityNotes).toBeNull();
    }
    expect(mockBuild.mock.calls.map((c) => c[0].subtitles)).toEqual([null, null]);
  });

  it("TWEET_REEL_SUBTITLES_REQUIRED=off (escolha antiga do dono): falha de legenda não segura nem avisa", async () => {
    process.env.TWEET_REEL_SUBTITLES_REQUIRED = "off";
    for (const veredito of [FALA_SEM_LEGENDA, EXTRACAO, GEMINI_FORA]) {
      mockPrepare.mockResolvedValue(veredito);
      banco.publicacoes = [];
      banco.candidato.status = "new";
      expect((await run(AUTOMATICO)).ok).toBe(true);
      expect(banco.publicacoes[0].status).toBe("approved");
      expect(banco.publicacoes[0].qualityNotes).toBeNull();
      expect(banco.candidato.status).toBe("used");
    }
  });

  it("TWEET_REEL_SUBTITLES=off: a legenda nem é preparada", async () => {
    process.env.TWEET_REEL_SUBTITLES = "off";
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(banco.publicacoes[0].qualityNotes).toBeNull();
  });

  it("falha de outro passo (ffmpeg da montagem) continua 'failed' com o motivo dela", async () => {
    mockPrepare.mockResolvedValue({ kind: "sem-fala" } satisfies LegendaVeredito);
    mockBuild.mockRejectedValue(new Error("ffmpeg saiu com código 1"));
    const r = await run(AUTOMATICO);
    expect(r).toEqual({ ok: false, reason: "ffmpeg saiu com código 1" });
    expect(statusGravados()).toEqual(["building", "failed"]);
    expect(banco.candidato.failReason).toBe("ffmpeg saiu com código 1");
  });
});
