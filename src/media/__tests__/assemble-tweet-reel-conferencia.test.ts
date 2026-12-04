// src/media/__tests__/assemble-tweet-reel-conferencia.test.ts
//
// Fase 14 (2c) — o que a MONTAGEM do tweet-reel faz com a conferência visual
// do clipe. Roda o `run` de verdade da task trigger/assemble-tweet-reel.ts; só
// a borda é simulada (banco, download, Python, ffmpeg, Gemini e R2) — o padrão
// do assemble-tweet-reel-legenda.test.ts. O que a conferência concluiu é o que
// cada teste escolhe; quem decide o destino é o destinoDoClipeConferido REAL.
//
// Regra travada:
//   • só a conta do DONO (VIRAL_RADAR_USER_ID) confere, e só com a flag
//     RADAR_CLIP_CHECK em "shadow" (o default) ou "on". Flag off, conta de
//     cliente ou sem dono definido: a conferência nem é chamada e a publicação
//     é a de antes;
//   • fila AUTOMÁTICA: regra de dispensa → candidato 'dismissed' com o motivo
//     em fail_reason, sem overlay, sem ffmpeg, sem publicação; juiz indisponível
//     → volta a 'new'; sem quadros ou sem veredito → 'failed' com o motivo;
//   • clique MANUAL do /radar (payload sem requestedStatus): NUNCA dispensa —
//     monta, entra 'pending' e leva o aviso "[Editor de montagem]";
//   • a classe vai para publications.pillar só com a flag em "on";
//   • "shadow": confere, registra no log e a montagem sai idêntica à da flag off.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ---- vi.hoisted: estado e mocks ANTES do hoisting de vi.mock ----
const { banco, mockPrepare, mockBuild, mockConferir, mockOverlay } = vi.hoisted(() => ({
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
  mockConferir: vi.fn(),
  mockOverlay: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  // task() devolve o config: o teste chama run() direto.
  task: vi.fn((config) => config),
}));

vi.mock("@trigger.dev/python", () => ({
  // Overlay do tweet (generate_image.py): um PNG qualquer em base64.
  python: { runScript: mockOverlay },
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
  // A chave leva um id aleatório: fica de fora para as publicações serem comparáveis.
  uploadToR2: vi.fn(async (key: string) => `https://r2.teste/${key.replace(/[0-9a-f]{32}/g, "id")}`),
}));

// A conferência (quadros + juiz) é o que cada teste escolhe; o resto é REAL.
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
import type { RadarClipOutcome, RadarClipReview } from "../../generation/visual-qa.js";
import type { LegendaVeredito } from "../tweet-reel-subtitles.js";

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
const BASE: Payload = {
  candidateId: "cand-2c",
  phrase: "O Sonnet novo fez um jogo de corrida inteiro no navegador",
  socialAccountId: "conta-dono",
  userId: DONO,
};
/** Fila automática: o radar-autopilot sempre manda o status e o horário do slot. */
const AUTOMATICO: Payload = {
  ...BASE,
  requestedStatus: "approved",
  scheduledFor: "2026-12-02T15:00:00.000Z",
};
/** Clique no "Montar reel" do /radar: o painel não manda status nem horário. */
const MANUAL: Payload = BASE;
/** Conta de CLIENTE do SaaS montando um reel (piloto automático dela). */
const CLIENTE: Payload = { ...AUTOMATICO, userId: "user-cliente", socialAccountId: "conta-cliente" };

// ── O que a conferência concluiu ────────────────────────────────────────────
const conferido = (review: Partial<RadarClipReview>): RadarClipOutcome => ({
  kind: "conferido",
  review: { ...DEMO, ...review },
  resultadoEmSegundos: 12,
});
/** O reel de 1.081 de alcance: demo de um jogo, entende-se vendo. */
const DEMO: RadarClipReview = {
  texto_na_tela: "pouco",
  idioma_do_texto: "en",
  entende_so_pela_imagem: true,
  apelo_visual: 8,
  classe: "demo-visual",
  quadro_do_resultado: 2,
  motivo: "Um carro vermelho numa estrada renderizada em tempo real.",
  modelo: "gemini-2.5-flash-lite",
};
const APROVADO = conferido({});
/** O reel de 10 de alcance: filme institucional. */
const ANUNCIO = conferido({
  classe: "anuncio-corporativo",
  entende_so_pela_imagem: false,
  apelo_visual: 4,
  motivo: "Gente comum em fotos de família e usando computador, sem nenhum resultado na tela.",
});
/** O reel de 57 de alcance: telas de texto em inglês. */
const TELA_DE_TEXTO = conferido({
  classe: "outro",
  texto_na_tela: "muito",
  entende_so_pela_imagem: false,
  apelo_visual: 3,
  motivo: "Cartelas com frases em inglês e telas de aplicativo.",
});
/** O reel de 30 de alcance: um homem falando para a câmera. */
const FALANDO = conferido({
  classe: "pessoa-falando",
  entende_so_pela_imagem: false,
  apelo_visual: 2,
  motivo: "Um homem falando para a câmera na frente de um quadro-negro.",
});
const JUIZ_FORA: RadarClipOutcome = { kind: "juiz-indisponivel", causa: "erro-api" };
const SEM_COTA: RadarClipOutcome = { kind: "juiz-indisponivel", causa: "sem-cota" };
const SEM_QUADROS: RadarClipOutcome = { kind: "sem-quadros" };
const SEM_VEREDITO: RadarClipOutcome = { kind: "sem-veredito" };

const SEM_FALA: LegendaVeredito = { kind: "sem-fala" };

const statusGravados = () =>
  banco.updatesDoCandidato.map((u) => u.status).filter((s) => s !== undefined);
/** A rodada seguinte do automático escolheria este candidato de novo? */
const escolhidoNaProximaRodada = () =>
  pickAutoRadarCandidate([banco.candidato as never]).candidate !== null;
/** A publicação gravada, sem o que muda a cada execução (id e datas). */
const publicacaoEstavel = () => {
  const { id: _id, createdAt: _c, updatedAt: _u, ...resto } = banco.publicacoes[0];
  return resto;
};
const logs = () =>
  [console.info, console.warn, console.log]
    .flatMap((f) => vi.mocked(f).mock.calls)
    .map((c) => String(c[0]));

function novoCandidato() {
  banco.candidato = {
    id: "cand-2c",
    userId: DONO,
    status: "new",
    sourcePlatform: "x",
    sourceUrl: "https://x.com/kimmonismus/status/2127474840118702200",
    videoUrl: "https://video.twimg.com/ext_tw_video/1/pu/vid/1920x1080/clipe.mp4",
    audioUrl: null,
    title: "Alongside Opus 5.6, Sonnet 5.6 is also set to be rolled out soon. The outputs are wild.",
    author: "@kimmonismus",
    score: 48_000,
    suggestedPhrase: BASE.phrase,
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
  // Relógio parado (só o Date; os temporizadores seguem de verdade): o horário
  // do próximo slot livre sai igual em duas montagens do mesmo teste.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T12:00:00.000Z") });
  vi.spyOn(Math, "random").mockReturnValue(0.5); // sem o sorteio de ±8 min do slot
  process.env.VIRAL_RADAR_USER_ID = DONO;
  // A flag LIGADA é o que a maior parte deste arquivo confere; o default
  // ("shadow") e o "off" têm blocos próprios.
  process.env.RADAR_CLIP_CHECK = "on";
  delete process.env.X_TRENDS_ONLY;
  delete process.env.TWEET_REEL_SUBTITLES;
  delete process.env.TWEET_REEL_SUBTITLES_REQUIRED;
  novoCandidato();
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
  mockPrepare.mockResolvedValue(SEM_FALA);
  mockConferir.mockResolvedValue(APROVADO);
  mockBuild.mockResolvedValue({
    buffer: Buffer.from("mp4-do-reel"),
    sourceSeconds: 59,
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fase 14 (2c) — dono, fila automática: o clipe aprovado segue e leva a classe para o pilar", () => {
  it("aprovado → reel montado, publicação 'approved', pilar = classe, sem aviso", async () => {
    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(true);
    expect(mockBuild).toHaveBeenCalledTimes(1);
    expect(banco.publicacoes).toHaveLength(1);
    expect(banco.publicacoes[0]).toMatchObject({
      status: "approved",
      pillar: "demo-visual",
      qualityNotes: null,
      format: "reel",
    });
    expect(statusGravados()).toEqual(["building", "used"]);
  });

  it("a conferência recebe o vídeo baixado, o teto do reel e o título como DADO", async () => {
    await run(AUTOMATICO);

    expect(mockConferir).toHaveBeenCalledTimes(1);
    const [params] = mockConferir.mock.calls[0];
    expect(params).toEqual({
      videoPath: expect.stringMatching(/tweetreel-src-.*\.mp4$/),
      temAudioSeparado: false,
      jobId: "cand-2c",
      maxSeconds: 300,
      titulo: banco.candidato.title,
      // flag em "on": vale a escada do item 2a (reserva e esperas)
      umaTentativa: false,
    });
    // o mesmo arquivo que a legenda e a montagem usam
    expect(mockPrepare.mock.calls[0][0].videoPath).toBe(params.videoPath);
    expect(mockBuild.mock.calls[0][0].videoPath).toBe(params.videoPath);
  });

  it("toda classe aprovada vai para o pilar como veio do juiz", async () => {
    for (const classe of ["ima-de-audiencia", "interesse-humano", "noticia-visual", "outro"] as const) {
      novoCandidato();
      mockConferir.mockResolvedValue(conferido({ classe }));
      expect((await run(AUTOMATICO)).ok).toBe(true);
      expect(banco.publicacoes[0].pillar).toBe(classe);
    }
  });

  it("pessoa falando com apelo visual a partir de 5 passa (a regra só barra abaixo disso)", async () => {
    mockConferir.mockResolvedValue(conferido({ classe: "pessoa-falando", apelo_visual: 5 }));
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(banco.publicacoes[0].pillar).toBe("pessoa-falando");
  });

  it("clipe com áudio em arquivo separado: a conferência é avisada", async () => {
    banco.candidato.audioUrl = "https://v.redd.it/abc123/DASH_AUDIO_128.mp4";
    await run(AUTOMATICO);
    expect(mockConferir.mock.calls[0][0].temAudioSeparado).toBe(true);
  });
});

describe("fase 14 (2c) — dono, fila automática: a regra de dispensa tira o candidato da fila", () => {
  it.each([
    ["anúncio corporativo", ANUNCIO, "o vídeo é anúncio corporativo", "Gente comum em fotos de família"],
    [
      "novidade para programador",
      conferido({ classe: "para-desenvolvedor", motivo: "Tela de aplicativo com painéis técnicos." }),
      "o vídeo é novidade para programador",
      "painéis técnicos",
    ],
    [
      "muito texto em inglês que não se entende",
      TELA_DE_TEXTO,
      "muito texto na tela em inglês e não dá para entender só pela imagem",
      "Cartelas com frases em inglês",
    ],
    ["gente só falando", FALANDO, "é só gente falando, com apelo visual 2 de 10", "quadro-negro"],
  ])("%s → 'dismissed' com o motivo; nada é montado nem enfileirado", async (_nome, conferencia, regra, visto) => {
    mockConferir.mockResolvedValue(conferencia);
    expect(escolhidoNaProximaRodada()).toBe(true);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(statusGravados()).toEqual(["building", "dismissed"]);
    const motivo = String(banco.candidato.failReason);
    expect(motivo.startsWith("dispensado pela conferência visual: ")).toBe(true);
    expect(motivo).toContain(regra);
    expect(motivo).toContain(visto);
    expect(motivo.length).toBeLessThanOrEqual(500);
    expect(r.ok === false && r.reason).toBe(motivo);
    // nada caro rodou: nem o overlay (Python), nem o ffmpeg, nem o upload
    expect(mockOverlay).not.toHaveBeenCalled();
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
    // e a rodada seguinte não escolhe o mesmo candidato
    expect(escolhidoNaProximaRodada()).toBe(false);
  });

  it("três rodadas seguidas: só a 1ª gasta download e juiz", async () => {
    mockConferir.mockResolvedValue(ANUNCIO);
    let montagens = 0;
    for (let rodada = 0; rodada < 3; rodada++) {
      if (!escolhidoNaProximaRodada()) continue;
      montagens++;
      await run(AUTOMATICO);
    }
    expect(montagens).toBe(1);
    expect(mockConferir).toHaveBeenCalledTimes(1);
  });

  it("conta em modo manual/gate (o automático pede 'pending') também dispensa: quem escolheu foi o robô", async () => {
    mockConferir.mockResolvedValue(ANUNCIO);
    const r = await run({ ...AUTOMATICO, requestedStatus: "pending" });
    expect(r.ok).toBe(false);
    expect(banco.candidato.status).toBe("dismissed");
    expect(banco.publicacoes).toEqual([]);
  });

  it("motivo enorme do juiz é cortado em 500 caracteres no fail_reason", async () => {
    mockConferir.mockResolvedValue(conferido({ classe: "anuncio-corporativo", motivo: "m".repeat(2000) }));
    await run(AUTOMATICO);
    expect(String(banco.candidato.failReason)).toHaveLength(500);
  });
});

describe("fase 14 (2c) — dono, fila automática: quando a conferência não dá veredito", () => {
  it("juiz indisponível → o candidato volta a 'new', sem motivo gravado; nada caro rodou", async () => {
    mockConferir.mockResolvedValue(JUIZ_FORA);

    const r = await run(AUTOMATICO);

    expect(r).toEqual({
      ok: false,
      reason: "conferência visual indisponível (o juiz não respondeu) — o vídeo não vai ao ar sem conferir",
    });
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(banco.candidato.failReason).toBeNull();
    expect(mockOverlay).not.toHaveBeenCalled();
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
    // Não publica às cegas — e outra rodada tenta de novo. O contador de
    // tentativas (viral_candidate_signals, Etapa 1) entra no ponto de
    // integração marcado na task; até lá, o que limita são as rodadas do dia.
    expect(escolhidoNaProximaRodada()).toBe(true);
  });

  it("cota gratuita do dia esgotada → também volta a 'new', e o log diz que foi a cota", async () => {
    mockConferir.mockResolvedValue(SEM_COTA);

    const r = await run(AUTOMATICO);

    expect(r).toEqual({
      ok: false,
      reason:
        "conferência visual indisponível (a cota gratuita do Gemini acabou por hoje) — o vídeo não vai ao ar sem conferir",
    });
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(banco.candidato.failReason).toBeNull();
    expect(mockOverlay).not.toHaveBeenCalled();
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
    const linha = logs().find((l) => l.includes("fase 14 (2c): conferência visual (on)"));
    expect(linha).toContain("juiz-indisponivel (sem-cota) → devolver");
  });

  it.each([
    ["nenhum quadro saiu do vídeo", SEM_QUADROS, "não deu para tirar quadros do vídeo"],
    ["o juiz respondeu sem veredito", SEM_VEREDITO, "o juiz recusou as imagens ou respondeu fora do formato"],
  ])("%s → 'failed' com o motivo (repete a cada rodada: não volta à fila)", async (_nome, conferencia, trecho) => {
    mockConferir.mockResolvedValue(conferencia);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(statusGravados()).toEqual(["building", "failed"]);
    const motivo = String(banco.candidato.failReason);
    expect(motivo).toContain("A conferência visual não deu veredito para este vídeo");
    expect(motivo).toContain(trecho);
    expect(motivo).toContain("cole o link de novo no radar");
    expect(motivo.length).toBeLessThanOrEqual(500);
    expect(mockOverlay).not.toHaveBeenCalled();
    expect(mockBuild).not.toHaveBeenCalled();
    expect(banco.publicacoes).toEqual([]);
    expect(escolhidoNaProximaRodada()).toBe(false);
  });
});

describe("fase 14 (2c) — dono, clique manual do /radar: a conferência nunca dispensa", () => {
  it.each([
    ["anúncio corporativo", ANUNCIO, "o vídeo é anúncio corporativo", "anuncio-corporativo"],
    ["muito texto em inglês", TELA_DE_TEXTO, "muito texto na tela em inglês", "outro"],
    ["gente só falando", FALANDO, "é só gente falando", "pessoa-falando"],
  ])("%s → monta, entra 'pending' e leva o aviso no card", async (_nome, conferencia, regra, classe) => {
    mockConferir.mockResolvedValue(conferencia);

    const r = await run(MANUAL);

    expect(r.ok).toBe(true);
    expect(mockBuild).toHaveBeenCalledTimes(1);
    expect(banco.publicacoes).toHaveLength(1);
    const pub = banco.publicacoes[0];
    // nunca vai ao ar sozinho: o humano aprova ou descarta
    expect(pub.status).toBe("pending");
    // o painel mostra as notas que contêm "[Editor" no card pendente (M-161)
    const notas = String(pub.qualityNotes);
    expect(notas.startsWith("[Editor de montagem] A conferência visual não recomenda este vídeo: ")).toBe(true);
    expect(notas).toContain(regra);
    expect(notas).toContain("O reel foi montado porque você pediu");
    // a classe que o juiz deu fica no pilar, para o alcance ser medido por classe
    expect(pub.pillar).toBe(classe);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(banco.candidato.failReason).toBeNull();
  });

  it.each([
    ["juiz indisponível", JUIZ_FORA, "o juiz não respondeu"],
    ["cota do dia esgotada", SEM_COTA, "a cota gratuita do Gemini acabou por hoje"],
    ["sem quadros", SEM_QUADROS, "não deu para tirar quadros do vídeo"],
    ["sem veredito", SEM_VEREDITO, "o juiz recusou as imagens ou respondeu fora do formato"],
  ])("%s → monta do mesmo jeito, avisa que a conferência não rodou e não inventa classe", async (_nome, conferencia, trecho) => {
    mockConferir.mockResolvedValue(conferencia);

    const r = await run(MANUAL);

    expect(r.ok).toBe(true);
    const pub = banco.publicacoes[0];
    expect(pub.status).toBe("pending");
    const notas = String(pub.qualityNotes);
    expect(notas.startsWith("[Editor de montagem] A conferência visual do vídeo não rodou (")).toBe(true);
    expect(notas).toContain(trecho);
    expect("pillar" in pub).toBe(false);
    expect(banco.candidato.status).toBe("used");
  });

  it("aprovado → sem aviso, com a classe no pilar", async () => {
    const r = await run(MANUAL);
    expect(r.ok).toBe(true);
    expect(banco.publicacoes[0]).toMatchObject({
      status: "pending",
      qualityNotes: null,
      pillar: "demo-visual",
    });
  });

  it("ordem das notas: legenda, conferência visual e só então o corte (M-164)", async () => {
    mockPrepare.mockResolvedValue({
      kind: "falhou",
      causa: "extracao",
      motivo: "o clipe tem faixa de áudio, mas a extração falhou (ffmpeg)",
    } satisfies LegendaVeredito);
    mockConferir.mockResolvedValue(ANUNCIO);
    mockBuild.mockResolvedValue({
      buffer: Buffer.from("mp4-do-reel"),
      sourceSeconds: 900,
      trimmed: true,
      maxSeconds: 300,
      short: false,
    });

    await run(MANUAL);

    const notas = String(banco.publicacoes[0].qualityNotes).split("\n\n");
    expect(notas).toHaveLength(3);
    expect(notas[0]).toContain("montado SEM legenda");
    expect(notas[1]).toContain("A conferência visual não recomenda este vídeo");
    expect(notas[2]).toContain("foi cortado no teto");
  });
});

describe("fase 14 (2c) — RADAR_CLIP_CHECK=shadow: confere, registra e não muda nada", () => {
  /** A publicação que a montagem grava com a conferência DESLIGADA. */
  async function publicacaoComAFlagDesligada(payload: Payload) {
    process.env.RADAR_CLIP_CHECK = "off";
    novoCandidato();
    expect((await run(payload)).ok).toBe(true);
    const pub = publicacaoEstavel();
    novoCandidato();
    vi.clearAllMocks();
    return pub;
  }

  it("sem a variável no ambiente vale shadow: a regra de dispensa NÃO tira o candidato da fila", async () => {
    const esperada = await publicacaoComAFlagDesligada(AUTOMATICO);
    delete process.env.RADAR_CLIP_CHECK;
    mockConferir.mockResolvedValue(ANUNCIO);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(true);
    expect(mockConferir).toHaveBeenCalledTimes(1);
    expect(publicacaoEstavel()).toEqual(esperada);
    expect(banco.candidato.status).toBe("used");
    expect(logs().some((l) => l.includes("conferência visual (shadow)"))).toBe(true);
  });

  it.each([
    ["regra de dispensa", ANUNCIO, "dispensar"],
    ["juiz indisponível", JUIZ_FORA, "devolver"],
    ["sem quadros", SEM_QUADROS, "encerrar"],
    ["aprovado", APROVADO, "seguir"],
  ] as const)("fila automática, %s → publicação IDÊNTICA à da flag off; o que faria fica no log", async (_nome, conferencia, faria) => {
    const esperada = await publicacaoComAFlagDesligada(AUTOMATICO);
    process.env.RADAR_CLIP_CHECK = "shadow";
    mockConferir.mockResolvedValue(conferencia);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(true);
    expect(mockConferir).toHaveBeenCalledTimes(1);
    expect(publicacaoEstavel()).toEqual(esperada);
    expect("pillar" in banco.publicacoes[0]).toBe(false);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(banco.candidato.failReason).toBeNull();
    const linha = logs().find((l) => l.includes("fase 14 (2c): conferência visual (shadow)"));
    expect(linha).toContain(`→ ${faria} (shadow: só registro, a montagem segue)`);
  });

  it("clique manual em shadow: sem aviso e sem classe (o aviso só existe com a flag ligada)", async () => {
    const esperada = await publicacaoComAFlagDesligada(MANUAL);
    process.env.RADAR_CLIP_CHECK = "shadow";
    mockConferir.mockResolvedValue(ANUNCIO);

    expect((await run(MANUAL)).ok).toBe(true);

    expect(publicacaoEstavel()).toEqual(esperada);
    expect(banco.publicacoes[0].qualityNotes).toBeNull();
  });

  it("o log da conferência leva o que o juiz viu (classe, texto, apelo, modelo e motivo)", async () => {
    process.env.RADAR_CLIP_CHECK = "shadow";
    mockConferir.mockResolvedValue(ANUNCIO);
    await run(AUTOMATICO);
    const linha = logs().find((l) => l.includes("fase 14 (2c): conferência visual (shadow)"));
    expect(linha).toContain("do candidato cand-2c");
    expect(linha).toContain("classe anuncio-corporativo, texto pouco (en), NÃO entende só pela imagem, apelo visual 4/10");
    expect(linha).toContain("gemini-2.5-flash-lite");
    expect(linha).toContain("Gente comum em fotos de família");
  });

  it("em shadow a ordem dos passos é a de sempre (overlay antes da legenda), com a conferência correndo junto", async () => {
    process.env.RADAR_CLIP_CHECK = "shadow";
    const ordem: string[] = [];
    mockConferir.mockImplementation(async () => {
      ordem.push("conferência");
      return ANUNCIO;
    });
    mockOverlay.mockImplementation(async () => {
      ordem.push("overlay");
      return { stdout: Buffer.from("png").toString("base64"), stderr: "" };
    });
    mockPrepare.mockImplementation(async () => {
      ordem.push("legenda");
      return SEM_FALA;
    });
    mockBuild.mockImplementation(async () => {
      ordem.push("ffmpeg");
      return { buffer: Buffer.from("mp4"), sourceSeconds: 59, trimmed: false, maxSeconds: 300, short: false };
    });

    expect((await run(AUTOMATICO)).ok).toBe(true);

    expect(ordem).toEqual(["conferência", "overlay", "legenda", "ffmpeg"]);
  });

  it("em shadow, overlay que falha: a montagem espera a conferência terminar antes de desistir e apagar o vídeo", async () => {
    process.env.RADAR_CLIP_CHECK = "shadow";
    let conferenciaTerminou = false;
    mockConferir.mockImplementation(
      () =>
        new Promise<RadarClipOutcome>((resolve) =>
          setTimeout(() => {
            conferenciaTerminou = true;
            resolve(APROVADO);
          }, 20)
        )
    );
    mockOverlay.mockRejectedValue(new Error("Pillow ausente"));

    const r = await run(AUTOMATICO);

    expect(conferenciaTerminou).toBe(true);
    expect(r).toEqual({ ok: false, reason: "Pillow ausente" });
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(banco.candidato.status).toBe("failed");
  });

  // Revisão do 2c — em shadow o resultado só vai para o log: a escada gastaria
  // até 4 requisições (2 delas na cota diária do gemini-2.5-flash, a da legenda
  // queimada) e 60 s de espera pagos no timer da large-1x.
  it.each([
    ["sem a variável (default)", undefined, true],
    ["flag em shadow", "shadow", true],
    ["flag em on", "on", false],
  ] as const)("%s: uma tentativa só em shadow, a escada só em on", async (_nome, flag, umaTentativa) => {
    if (flag) process.env.RADAR_CLIP_CHECK = flag;
    else delete process.env.RADAR_CLIP_CHECK;

    await run(AUTOMATICO);

    expect(mockConferir).toHaveBeenCalledTimes(1);
    expect(mockConferir.mock.calls[0][0].umaTentativa).toBe(umaTentativa);
  });

  it("com a flag em 'on' o log não fala em shadow", async () => {
    mockConferir.mockResolvedValue(APROVADO);
    await run(AUTOMATICO);
    const linha = logs().find((l) => l.includes("fase 14 (2c): conferência visual (on)"));
    expect(linha).toContain("→ seguir");
    expect(linha).not.toContain("shadow");
  });
});

describe("fase 14 (2c) — quem NÃO confere: flag off, conta de cliente, sem dono definido", () => {
  /** Chaves do INSERT de antes do 2c: o tweet-reel nunca preencheu o pilar. */
  const CHAVES_DE_ANTES = [
    "caption",
    "coverUrl",
    "createdAt",
    "durationSeconds",
    "format",
    "hashtags",
    "id",
    "mediaUrl",
    "qualityNotes",
    "scheduledFor",
    // Fase 15 (M-272) — a semente do post do radar (não é o pilar do 2c).
    "seedType",
    "seedUrl",
    "socialAccountId",
    "status",
    "storyMediaUrl",
    "targetPlatforms",
    "updatedAt",
    "userId",
  ];

  /** A montagem saiu como antes do 2c: sem conferência, sem pilar, sem aviso. */
  function esperaMontagemDeAntes(status: "pending" | "approved") {
    expect(mockConferir).not.toHaveBeenCalled();
    expect(mockBuild).toHaveBeenCalledTimes(1);
    expect(banco.publicacoes).toHaveLength(1);
    expect(Object.keys(banco.publicacoes[0]).sort()).toEqual(CHAVES_DE_ANTES);
    expect(banco.publicacoes[0]).toMatchObject({ status, qualityNotes: null });
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(logs().some((l) => l.includes("fase 14 (2c)"))).toBe(false);
  }

  it.each([
    ["dono com a flag off", AUTOMATICO, "off", DONO],
    ["conta de cliente com a flag on", CLIENTE, "on", "user-cliente"],
  ] as const)("%s: a ordem dos passos é a de antes do 2c — overlay, legenda, ffmpeg", async (_nome, payload, flag, dono) => {
    process.env.RADAR_CLIP_CHECK = flag;
    banco.candidato.userId = dono;
    const ordem: string[] = [];
    mockOverlay.mockImplementation(async () => {
      ordem.push("overlay");
      return { stdout: Buffer.from("png").toString("base64"), stderr: "" };
    });
    mockPrepare.mockImplementation(async () => {
      ordem.push("legenda");
      return SEM_FALA;
    });
    mockBuild.mockImplementation(async () => {
      ordem.push("ffmpeg");
      return { buffer: Buffer.from("mp4"), sourceSeconds: 59, trimmed: false, maxSeconds: 300, short: false };
    });

    expect((await run(payload)).ok).toBe(true);

    expect(ordem).toEqual(["overlay", "legenda", "ffmpeg"]);
    expect(mockConferir).not.toHaveBeenCalled();
  });

  it("RADAR_CLIP_CHECK=off (dono): a conferência nem é chamada, nas duas filas", async () => {
    process.env.RADAR_CLIP_CHECK = "off";
    // se fosse chamada, dispensaria
    mockConferir.mockResolvedValue(ANUNCIO);

    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperaMontagemDeAntes("approved");

    novoCandidato();
    vi.clearAllMocks();
    expect((await run(MANUAL)).ok).toBe(true);
    esperaMontagemDeAntes("pending");
  });

  it.each([
    ["sem a variável (default)", undefined],
    ["flag em shadow", "shadow"],
    ["flag em on", "on"],
  ])("conta de CLIENTE, %s: nada muda — sem conferência, sem pilar, sem aviso", async (_nome, flag) => {
    if (flag) process.env.RADAR_CLIP_CHECK = flag;
    else delete process.env.RADAR_CLIP_CHECK;
    banco.candidato.userId = "user-cliente";
    banco.conta = { ...banco.conta, platformUsername: "contadocliente", nicho: "saúde" };
    mockConferir.mockResolvedValue(ANUNCIO);

    const r = await run(CLIENTE);

    expect(r.ok).toBe(true);
    esperaMontagemDeAntes("approved");
    expect(banco.publicacoes[0]).toMatchObject({ userId: "user-cliente", socialAccountId: "conta-cliente" });
  });

  it("conta de cliente, post manual do painel: idem", async () => {
    banco.candidato.userId = "user-cliente";
    mockConferir.mockResolvedValue(ANUNCIO);
    const { requestedStatus: _s, scheduledFor: _h, ...manualDoCliente } = CLIENTE;

    expect((await run(manualDoCliente)).ok).toBe(true);

    esperaMontagemDeAntes("pending");
  });

  it("sem VIRAL_RADAR_USER_ID ninguém é dono: nem a conta 'do dono' confere", async () => {
    delete process.env.VIRAL_RADAR_USER_ID;
    mockConferir.mockResolvedValue(ANUNCIO);
    expect((await run(AUTOMATICO)).ok).toBe(true);
    esperaMontagemDeAntes("approved");
  });

  it("a publicação da conta de cliente é IGUAL com a flag em on e em off", async () => {
    banco.candidato.userId = "user-cliente";
    process.env.RADAR_CLIP_CHECK = "off";
    await run(CLIENTE);
    const comOff = publicacaoEstavel();

    novoCandidato();
    banco.candidato.userId = "user-cliente";
    process.env.RADAR_CLIP_CHECK = "on";
    await run(CLIENTE);

    expect(publicacaoEstavel()).toEqual(comOff);
  });

  it("X_TRENDS_ONLY=off não desliga a conferência do dono (a flag dela é a RADAR_CLIP_CHECK)", async () => {
    process.env.X_TRENDS_ONLY = "off";
    mockConferir.mockResolvedValue(ANUNCIO);
    expect((await run(AUTOMATICO)).ok).toBe(false);
    expect(banco.candidato.status).toBe("dismissed");
  });
});

describe("fase 14 (2c) — conferência e legenda juntas", () => {
  const FALA_SEM_LEGENDA: LegendaVeredito = {
    kind: "falhou",
    causa: "fala-sem-legenda",
    motivo: 'o detector de fala local mediu 17,2 s de fala e a transcrição respondeu "sem fala" nas duas tentativas',
  };
  const GEMINI_FORA: LegendaVeredito = {
    kind: "falhou",
    motivo: "gemini-2.5-flash: 503 Service Unavailable",
  };

  it("correm em PARALELO: a conferência já foi disparada quando a legenda começa", async () => {
    const ordem: string[] = [];
    let soltarConferencia!: (r: RadarClipOutcome) => void;
    mockConferir.mockImplementation(() => {
      ordem.push("conferência começou");
      return new Promise<RadarClipOutcome>((resolve) => {
        soltarConferencia = (r) => {
          ordem.push("conferência terminou");
          resolve(r);
        };
      });
    });
    mockPrepare.mockImplementation(async () => {
      ordem.push("legenda começou");
      // a legenda termina ANTES da conferência
      queueMicrotask(() => setTimeout(() => soltarConferencia(APROVADO), 5));
      ordem.push("legenda terminou");
      return SEM_FALA;
    });
    mockOverlay.mockImplementation(async () => {
      ordem.push("overlay");
      return { stdout: Buffer.from("png").toString("base64"), stderr: "" };
    });

    expect((await run(AUTOMATICO)).ok).toBe(true);

    expect(ordem).toEqual([
      "conferência começou",
      "legenda começou",
      "legenda terminou",
      "conferência terminou",
      "overlay", // só depois das duas
    ]);
  });

  it("a legenda lança (não devia): a montagem ainda espera a conferência antes de desistir e apagar o vídeo", async () => {
    let conferenciaTerminou = false;
    mockConferir.mockImplementation(
      () =>
        new Promise<RadarClipOutcome>((resolve) =>
          setTimeout(() => {
            conferenciaTerminou = true;
            resolve(APROVADO);
          }, 20)
        )
    );
    mockPrepare.mockRejectedValue(new Error("erro inesperado na legenda"));

    const r = await run(AUTOMATICO);

    expect(conferenciaTerminou).toBe(true);
    expect(r).toEqual({ ok: false, reason: "erro inesperado na legenda" });
    expect(banco.candidato.status).toBe("failed");
  });

  it.each([
    // legenda            conferência    status final   trecho do motivo
    [GEMINI_FORA, ANUNCIO, "dismissed", "dispensado pela conferência visual"],
    [FALA_SEM_LEGENDA, ANUNCIO, "dismissed", "dispensado pela conferência visual"],
    [FALA_SEM_LEGENDA, JUIZ_FORA, "failed", "A legenda em português não saiu"],
    [FALA_SEM_LEGENDA, APROVADO, "failed", "A legenda em português não saiu"],
    [GEMINI_FORA, SEM_QUADROS, "failed", "A conferência visual não deu veredito"],
    [GEMINI_FORA, SEM_VEREDITO, "failed", "A conferência visual não deu veredito"],
  ] as const)("fila automática: o que encerra o candidato vem antes do que o devolve (caso %#)", async (legenda, conferencia, status, trecho) => {
    mockPrepare.mockResolvedValue(legenda);
    mockConferir.mockResolvedValue(conferencia);

    const r = await run(AUTOMATICO);

    expect(r.ok).toBe(false);
    expect(banco.candidato.status).toBe(status);
    expect(String(banco.candidato.failReason)).toContain(trecho);
    expect(mockBuild).not.toHaveBeenCalled();
    expect(mockOverlay).not.toHaveBeenCalled();
  });

  it("as duas passageiras juntas (Gemini fora do ar): volta a 'new' pela legenda, como no M-240", async () => {
    mockPrepare.mockResolvedValue(GEMINI_FORA);
    mockConferir.mockResolvedValue(JUIZ_FORA);

    const r = await run(AUTOMATICO);

    expect(r).toEqual({
      ok: false,
      reason: "legenda indisponível: gemini-2.5-flash: 503 Service Unavailable",
    });
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(banco.candidato.failReason).toBeNull();
  });

  it("legenda pronta + conferência aprovada: reel com legenda e pilar", async () => {
    const TELAS = [{ start: 0, end: 2, lines: ["Olá, pessoal"] }];
    mockPrepare.mockResolvedValue({ kind: "legendas", cues: TELAS } satisfies LegendaVeredito);
    expect((await run(AUTOMATICO)).ok).toBe(true);
    expect(mockBuild.mock.calls[0][0].subtitles).toEqual(TELAS);
    expect(banco.publicacoes[0].pillar).toBe("demo-visual");
  });

  it("TWEET_REEL_SUBTITLES=off: a legenda nem é preparada e a conferência roda do mesmo jeito", async () => {
    process.env.TWEET_REEL_SUBTITLES = "off";
    mockConferir.mockResolvedValue(ANUNCIO);
    const r = await run(AUTOMATICO);
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(banco.candidato.status).toBe("dismissed");
  });

  it("falha de outro passo (ffmpeg da montagem) continua 'failed' com o motivo dela", async () => {
    mockBuild.mockRejectedValue(new Error("ffmpeg saiu com código 1"));
    const r = await run(AUTOMATICO);
    expect(r).toEqual({ ok: false, reason: "ffmpeg saiu com código 1" });
    expect(statusGravados()).toEqual(["building", "failed"]);
  });

  it("download que falha: a conferência nem começa", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    const r = await run(AUTOMATICO);
    expect(r.ok).toBe(false);
    expect(mockConferir).not.toHaveBeenCalled();
    expect(banco.candidato.status).toBe("failed");
  });
});
