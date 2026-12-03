// src/intelligence/__tests__/radar-integracao-etapas-1-2.test.ts
//
// Fase 14 — INTEGRAÇÃO DAS ETAPAS 1 E 2, ponta a ponta.
//
// A Etapa 1 deu à montagem do tweet-reel a tabela de apoio do radar
// (viral_candidate_signals, item 1c), o contador de falhas de legenda (revisão
// do 1f) e a regra do picker que tira da fila automática o vídeo que falhou 3
// vezes (1e). A Etapa 2 separou os destinos da legenda que falhou (2b:
// devolver, encerrar, montar com aviso) e trouxe a conferência visual do
// clipe (2c, default shadow). Este arquivo prova as duas costuras:
//
//   (a) o contador soma SÓ no destino "devolver" (falha passageira), uma vez
//       por montagem, só na conta do dono — e, depois de 3 falhas, a fila
//       automática de verdade (fetchAutoRadarCandidateWithTrack, lendo a mesma
//       tabela) não escolhe mais o vídeo, enquanto o clique manual do /radar
//       ainda o monta;
//   (b) o que a conferência visual viu vai para clip_check / clip_class, em
//       "shadow" e em "on", só na conta do dono: um JSON curto
//       (resumoDaConferenciaParaOsSinais), cortado com segurança;
//   (c) revisão da integração: a falha de legenda que veio da cota do DIA do
//       Gemini (o flash sem cota e a reserva dizendo "sem fala") volta à fila
//       SEM ser contada — aqui com a legenda de verdade (prepareTweetReelSubtitles
//       e transcreverFalaDoClipe), só o SDK do Gemini de mentira.
//
// SEM BANCO DE DADOS E SEM REDE: o client é o driver "pg-proxy" do Drizzle (a
// consulta é montada pelo Drizzle de verdade e chega aqui como SQL +
// parâmetros) e o banco de mentira guarda as linhas entre as montagens; o
// download usa um fetch de mentira; overlay, legenda, quadros, montagem do MP4
// e upload são de mentira. Quem decide (a montagem, os destinos, o módulo dos
// sinais e o picker) é o código de verdade.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTableColumns, type Table } from "drizzle-orm";
import { socialAccounts, viralCandidates, viralCandidateSignals } from "../../db/schema.js";

const { executar, mockPython, mockLegenda, mockConferir, mockBuild, getModelMock } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockPython: vi.fn(),
  mockLegenda: vi.fn(),
  mockConferir: vi.fn(),
  mockBuild: vi.fn(),
  getModelMock: vi.fn(),
}));

// O SDK do Gemini de mentira (padrão do gemini-overload-callers): nenhuma
// chamada real. Só a legenda de verdade do item (c) chega a ele; nos outros
// testes a legenda, a conferência e a copy são de mentira e ele nunca é chamado
// (o default lança, para um uso novo não passar calado).
vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    getGenerativeModel(cfg: { model: string }) {
      return getModelMock(cfg);
    }
  },
}));

vi.mock("../../db/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: drizzle(async (sql: string, params: unknown[], method: string) =>
      executar(sql, params, method)
    ),
  };
});
// A task carregada sem o Trigger.dev: `task` devolve a própria configuração, e
// o teste chama `run`.
vi.mock("@trigger.dev/sdk", () => ({
  task: (config: unknown) => config,
  schedules: { task: (config: unknown) => config },
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@trigger.dev/python", () => ({ python: { runScript: mockPython } }));
vi.mock("../../crypto/token-crypto.js", () => ({ decryptToken: () => "token-de-mentira" }));
vi.mock("../../publish/instagram-profile.js", () => ({
  fetchInstagramProfile: async () => null,
  downloadAvatarToTemp: async () => undefined,
}));
vi.mock("../../r2-client.js", () => ({
  uploadToR2: async (key: string) => `https://r2.teste/${key}`,
}));
// A conferência (quadros + juiz) e o veredito da legenda são o que cada teste
// escolhe; as regras que decidem o destino (destinoDoClipeConferido,
// destinoDaLegendaQueFalhou) são as de verdade.
vi.mock("../../media/tweet-reel-keyframes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-keyframes.js")>()),
  conferirClipeDoRadar: mockConferir,
}));
vi.mock("../../media/tweet-reel-subtitles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-subtitles.js")>()),
  prepareTweetReelSubtitles: mockLegenda,
}));
vi.mock("../../media/tweet-reel-builder.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-builder.js")>()),
  buildTweetReel: mockBuild,
}));
vi.mock("../../media/video-cover.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/video-cover.js")>()),
  extractCoverFromVideo: async () => null,
}));
vi.mock("../../media/story-variant.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/story-variant.js")>()),
  buildStoryVariant: async () => null,
}));
vi.mock("../../generation/tweet-reel-copy.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../generation/tweet-reel-copy.js")>()),
  // Sem copy da IA: a legenda do post cai na determinística.
  generateTweetReelCopy: async () => null,
}));
vi.mock("../../orchestration/performance-loader.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../orchestration/performance-loader.js")>()),
  loadCtaArmStats: async () => null,
}));
vi.mock("../../scheduling/adaptive-windows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../scheduling/adaptive-windows.js")>()),
  loadLearnedWindows: async () => null,
}));

// Importar a task e o picker DEPOIS dos mocks.
import { assembleTweetReel } from "../../../trigger/assemble-tweet-reel.js";
import {
  fetchAutoRadarCandidateWithTrack,
  linhaForaDaFila,
  regrasDaFilaDoDono,
} from "../radar-autopilot.js";
import {
  RADAR_CLIP_RESUMO_MAX_CHARS,
  resumoDaConferenciaParaOsSinais,
  type RadarClipOutcome,
  type RadarClipReview,
} from "../../generation/visual-qa.js";
import type { LegendaVeredito } from "../../media/tweet-reel-subtitles.js";
import type { SpeechMeasure } from "../../media/speech-check.js";
import { resetQuotaCircuit, setQuotaSleeper } from "../../generation/model-fallback.js";

type Payload = {
  candidateId: string;
  phrase: string;
  socialAccountId: string;
  userId: string;
  requestedStatus?: "pending" | "approved";
  scheduledFor?: string;
};
type Resultado = { ok: true; publicationId: string; mediaUrl: string } | { ok: false; reason: string };
const run = (assembleTweetReel as unknown as { run: (p: Payload) => Promise<Resultado> }).run;

const DONO = "user-dono";
const CLIENTE = "user-cliente";
const ID_A = "0a1b2c3d-0000-4000-8000-0000000012a1";
const ID_B = "0a1b2c3d-0000-4000-8000-0000000012b2";
const FRASE = "Esse robô dobra roupa sozinho em segundos";
/** Post de 30/11/2026 18:48 UTC (a data sai do id): ~46 h no relógio parado. */
const LINK_A = "https://x.com/OpenAI/status/2127474840118702200";
const LINK_B = "https://x.com/OpenAI/status/2127474840118702999";
const VIDEO_A = "https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/clipe-a.mp4";
const VIDEO_B = "https://video.twimg.com/ext_tw_video/2/pu/vid/1280x720/clipe-b.mp4";
const AGORA = new Date("2026-12-02T16:30:00.000Z");
const MOTIVO_PASSAGEIRO = "transcrição falhou 2 vezes (503 do Gemini)";
const T = '"viral_candidate_signals"';

/** Fila automática: o piloto manda o status e o horário do slot. */
const AUTOMATICO = (userId = DONO): Payload => ({
  candidateId: ID_A,
  phrase: FRASE,
  socialAccountId: "acc-1",
  userId,
  requestedStatus: "approved",
  scheduledFor: "2026-12-02T21:00:00.000Z",
});
/** Clique no "Montar reel" do /radar: o painel não manda status nem horário. */
const MANUAL = (userId = DONO): Payload => ({
  candidateId: ID_A,
  phrase: FRASE,
  socialAccountId: "acc-1",
  userId,
});

// ── O que a conferência e a legenda concluíram ──────────────────────────────
const DEMO: RadarClipReview = {
  texto_na_tela: "pouco",
  idioma_do_texto: "en",
  entende_so_pela_imagem: true,
  apelo_visual: 8,
  classe: "demo-visual",
  quadro_do_resultado: 2,
  motivo: "Um robô dobrando camisetas numa bancada, sem texto na tela.",
  modelo: "gemini-2.5-flash-lite",
};
const conferido = (review: Partial<RadarClipReview> = {}): RadarClipOutcome => ({
  kind: "conferido",
  review: { ...DEMO, ...review },
  resultadoEmSegundos: 6,
});
const ANUNCIO = conferido({
  classe: "anuncio-corporativo",
  entende_so_pela_imagem: false,
  apelo_visual: 4,
  motivo: "Filme institucional com gente usando computador e cartelas com logotipo.",
});
const FALHA_PASSAGEIRA: LegendaVeredito = { kind: "falhou", motivo: MOTIVO_PASSAGEIRO };
const LEGENDAS: LegendaVeredito = {
  kind: "legendas",
  cues: [{ start: 0, end: 2.5, lines: ["Ele dobra a camiseta", "em dez segundos"] }],
};

// ── O banco de dados de mentira ─────────────────────────────────────────────
type Linha = Record<string, unknown>;

/** Valores com as chaves do Drizzle → a linha como o banco a guarda (nomes das colunas). */
function linhaDoBanco(tabela: Table, valores: Record<string, unknown>): Linha {
  const linha: Linha = {};
  for (const [chave, coluna] of Object.entries(getTableColumns(tabela))) {
    linha[coluna.name] = valores[chave] ?? null;
  }
  return linha;
}

const banco = {
  candidatos: new Map<string, Linha>(),
  sinais: new Map<string, Linha>(),
  conta: {} as Linha,
  publicacoes: [] as Linha[],
  /** Erro da tabela de apoio (0024 não aplicada, por exemplo). */
  erroDosSinais: null as Error | null,
};

function candidato(id: string, userId: string, extra: Record<string, unknown> = {}): Linha {
  return linhaDoBanco(viralCandidates, {
    id,
    userId,
    sourcePlatform: "x",
    sourceUrl: id === ID_B ? LINK_B : LINK_A,
    videoUrl: id === ID_B ? VIDEO_B : VIDEO_A,
    title: "Our new robot folds laundry on its own",
    author: "@OpenAI",
    score: 900_000,
    suggestedPhrase: FRASE,
    status: "new",
    discoveredAt: "2026-12-02T08:30:00.000Z",
    ...extra,
  });
}

/** Colunas pedidas por um SELECT do Drizzle, na ordem (sem a tabela na frente). */
function colunasDoSelect(sql: string): string[] {
  const m = /^select (.+?) from "/.exec(sql);
  if (!m) throw new Error(`select ilegível: ${sql}`);
  return m[1].split(", ").map((c) => c.split(".").pop()!.replace(/"/g, ""));
}

/** Os valores de um INSERT do Drizzle, por coluna (as que vieram como `default` ficam de fora). */
function valoresDoInsert(sql: string, params: unknown[]): Linha {
  const m = /^insert into "[^"]+" \(([^)]+)\) values \(([^)]+)\)/.exec(sql);
  if (!m) throw new Error(`insert ilegível: ${sql}`);
  const colunas = m[1].split(", ").map((c) => c.replace(/"/g, ""));
  const valores = m[2].split(", ");
  const linha: Linha = {};
  colunas.forEach((coluna, i) => {
    const v = valores[i];
    if (v?.startsWith("$")) linha[coluna] = params[Number(v.slice(1)) - 1];
  });
  return linha;
}

/** As linhas pedidas, no formato do driver: os valores na ordem das colunas do SELECT. */
const comoODriver = (sql: string, linhas: Linha[]) => ({
  rows: linhas.map((l) => colunasDoSelect(sql).map((c) => l[c] ?? null)),
});

function programarBanco(): void {
  executar.mockImplementation(async (sql: string, params: unknown[]) => {
    // ── viral_candidates ──
    if (sql.startsWith("select ") && sql.includes(' from "viral_candidates" ')) {
      // As consultas do picker filtram primeiro pela conta ($1).
      const doUsuario = [...banco.candidatos.values()].filter((c) => c.user_id === params[0]);
      let linhas: Linha[];
      if (/"viral_candidates"\."id" = \$1/.test(sql)) {
        // A montagem lê o candidato pelo id e pela conta.
        linhas = [...banco.candidatos.values()].filter(
          (c) => c.id === params[0] && c.user_id === params[1]
        );
      } else if (/"viral_candidates"\."status" in \(/.test(sql)) {
        // O picker lê o que já virou post (ou está virando): a trava M-197.
        linhas = doUsuario.filter((c) => c.status === "used" || c.status === "building");
      } else if (/"viral_candidates"\."status" = \$2/.test(sql)) {
        // O picker lê a fila: os 'new' da conta.
        linhas = doUsuario.filter((c) => c.status === params[1]);
      } else {
        throw new Error(`consulta inesperada em viral_candidates: ${sql}`);
      }
      return comoODriver(sql, linhas);
    }
    if (sql.startsWith('update "viral_candidates" set ')) {
      const m = /^update "viral_candidates" set (.+?) where (.+)$/.exec(sql);
      const id = /"viral_candidates"\."id" = \$(\d+)/.exec(m?.[2] ?? "");
      const alvo = id ? banco.candidatos.get(String(params[Number(id[1]) - 1])) : undefined;
      if (!m || !alvo) throw new Error(`update inesperado: ${sql}`);
      for (const atribuicao of m[1].split(", ")) {
        const [, coluna, n] = /^"([^"]+)" = \$(\d+)$/.exec(atribuicao) ?? [];
        if (!coluna) throw new Error(`atribuição ilegível: ${atribuicao}`);
        alvo[coluna] = params[Number(n) - 1];
      }
      return { rows: [] };
    }
    // ── a tabela de apoio do radar ──
    if (sql.startsWith(`insert into ${T} `)) {
      if (banco.erroDosSinais) throw banco.erroDosSinais;
      const novos = valoresDoInsert(sql, params);
      const id = String(novos.candidate_id);
      const atual = banco.sinais.get(id) ?? linhaDoBanco(viralCandidateSignals, { candidateId: id, legendFailures: 0 });
      if (sql.includes(`"legend_failures" = ${T}."legend_failures" + 1`)) {
        // bumpLegendFailure: o incremento é do banco (1 na linha nova).
        atual.legend_failures = banco.sinais.has(id) ? Number(atual.legend_failures) + 1 : 1;
        banco.sinais.set(id, atual);
        return { rows: [[atual.legend_failures]] };
      }
      // saveSignals: só as colunas que vieram (gravação parcial).
      const { candidate_id: _id, ...resto } = novos;
      banco.sinais.set(id, { ...atual, ...resto });
      return { rows: [] };
    }
    if (sql.startsWith("select ") && sql.includes(` from ${T} `)) {
      if (banco.erroDosSinais) throw banco.erroDosSinais;
      return comoODriver(
        sql,
        [...banco.sinais.values()].filter((s) => params.includes(s.candidate_id))
      );
    }
    // ── a conta e a agenda ──
    if (sql.startsWith("select ") && sql.includes(' from "social_accounts" ')) {
      return comoODriver(sql, [banco.conta]);
    }
    if (sql.startsWith("select ") && sql.includes(' from "publications" ')) {
      return { rows: [] }; // nenhum post na agenda de hoje nem legenda recente
    }
    if (sql.startsWith('insert into "publications" ')) {
      banco.publicacoes.push(valoresDoInsert(sql, params));
      return { rows: [] };
    }
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = () =>
  executar.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));
const contagensDeLegenda = () =>
  consultas().filter((c) => c.sql.includes(`"legend_failures" = ${T}."legend_failures" + 1`));
const gravacoesDosSinais = () =>
  consultas().filter(
    (c) => c.sql.startsWith(`insert into ${T} `) && !c.sql.includes(`"legend_failures" = ${T}."legend_failures" + 1`)
  );
const naTabelaDeApoio = () => consultas().filter((c) => c.sql.includes(T));
const statusDe = (id: string) => banco.candidatos.get(id)?.status;
const falhasDe = (id: string) => banco.sinais.get(id)?.legend_failures ?? 0;
/** clip_check gravado, lido como JSON. */
const resumoGravado = (id: string) => JSON.parse(String(banco.sinais.get(id)?.clip_check));

/** A fila automática do dono de verdade: o picker lendo os candidatos e os sinais. */
const escolhaDaFila = async () =>
  (await fetchAutoRadarCandidateWithTrack(DONO, [], 0, "acc-1", { xTrendsOnly: true })).candidate;

let logs: string[] = [];

/** O clipe que o fetch de mentira entrega; o fxtwitter e o syndication ficam "fora do ar" (sem resposta). */
const CLIPE = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
const mockFetch = vi.fn(async (url: string | URL | Request) => {
  if (String(url).startsWith("https://video.twimg.com/")) {
    return new Response(CLIPE, { status: 200, headers: { "content-length": String(CLIPE.length) } });
  }
  throw new TypeError("fetch failed");
});

beforeEach(() => {
  // Relógio parado (só o Date; os temporizadores seguem de verdade): o post do
  // link tem ~46 h — dentro do teto de 72 h da fila do dono (1e/1g).
  vi.useFakeTimers({ toFake: ["Date"], now: AGORA });
  executar.mockReset();
  banco.candidatos = new Map([[ID_A, candidato(ID_A, DONO)]]);
  banco.sinais = new Map();
  banco.publicacoes = [];
  banco.erroDosSinais = null;
  banco.conta = linhaDoBanco(socialAccounts, {
    accessToken: "token-cifrado",
    platformAccountId: "ig-1",
    platformUsername: "conta",
    nicho: "Inteligência Artificial",
    scheduleTimes: null,
    scheduleDays: null,
    postsPerDay: 3,
    defaultPlatforms: '["instagram"]',
  });
  programarBanco();
  mockPython.mockReset();
  mockPython.mockResolvedValue({ stdout: Buffer.from("png-de-mentira").toString("base64"), stderr: "" });
  mockLegenda.mockReset();
  mockLegenda.mockResolvedValue(FALHA_PASSAGEIRA);
  mockConferir.mockReset();
  mockConferir.mockResolvedValue(conferido());
  mockBuild.mockReset();
  mockBuild.mockResolvedValue({
    buffer: Buffer.from("mp4-do-reel"),
    sourceSeconds: 48,
    trimmed: false,
    maxSeconds: 300,
    short: false,
  });
  mockFetch.mockClear();
  vi.stubGlobal("fetch", mockFetch);
  getModelMock.mockReset();
  getModelMock.mockImplementation(() => {
    throw new Error("SDK do Gemini não programado neste teste");
  });
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  // Todas as flags no default (vazio = default em envFlag/envInt/envEnum).
  for (const nome of [
    "RADAR_SIGNALS",
    "X_TRENDS_ONLY",
    "TWEET_REEL_SUBTITLES",
    "TWEET_REEL_SUBTITLES_REQUIRED",
    "RADAR_REAL_AGE",
    "RADAR_MAX_TWEET_AGE_HOURS",
    "RADAR_RANK_V2",
    "RADAR_PRECHECK",
    "RADAR_CLIP_CHECK",
    "RADAR_PERF_SIGNAL",
    "RADAR_SOURCE_PRIORITY_FALLBACK",
  ]) {
    vi.stubEnv(nome, "");
  }
  logs = [];
  for (const metodo of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, metodo).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A montagem roda a task inteira: na máquina carregada a primeira carga passa
// de 4 s — o prazo é o dos vizinhos.
describe("Integração das Etapas 1 e 2 — falha de legenda: só o 'devolver' conta, e a 3ª tira o vídeo da fila automática", { timeout: 60_000 }, () => {
  it("ponta a ponta: três falhas passageiras → a fila automática não o escolhe mais (passa para o próximo); o clique manual do /radar ainda monta", async () => {
    for (const rodada of [1, 2, 3]) {
      // A fila automática de verdade escolhe o vídeo (com 2 falhas, ×0,5 — mas é o único).
      expect((await escolhaDaFila())?.id, `rodada ${rodada}: a fila escolhe o vídeo`).toBe(ID_A);
      const r = await run(AUTOMATICO());
      expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_PASSAGEIRO}` });
      // Uma contagem por montagem, e o candidato de volta à fila.
      expect(falhasDe(ID_A)).toBe(rodada);
      expect(contagensDeLegenda()).toHaveLength(rodada);
      expect(statusDe(ID_A)).toBe("new");
    }
    expect(mockLegenda).toHaveBeenCalledTimes(3);

    // Depois da 3ª: o mesmo picker, lendo a mesma tabela, não o escolhe mais…
    logs = [];
    expect(await escolhaDaFila()).toBeNull();
    expect(logs).toContain(
      linhaForaDaFila({ idade: 0, legenda: 1, duracao: 0 }, regrasDaFilaDoDono(), "escolha")
    );
    // …e passa para o próximo da fila.
    banco.candidatos.set(ID_B, candidato(ID_B, DONO, { score: 5_000, title: "Our robot now cooks dinner" }));
    expect((await escolhaDaFila())?.id).toBe(ID_B);

    // O vídeo segue 'new' (o /radar lista 'new' e 'failed'), e o clique manual
    // do /radar o monta: a regra das 3 falhas é só da fila automática.
    expect(statusDe(ID_A)).toBe("new");
    mockLegenda.mockResolvedValue(LEGENDAS);
    const manual = await run(MANUAL());
    expect(manual.ok).toBe(true);
    expect(banco.publicacoes).toHaveLength(1);
    expect(banco.publicacoes[0]).toMatchObject({ status: "pending", format: "reel" });
    expect(statusDe(ID_A)).toBe("used");
    // Montagem que deu certo não conta nada.
    expect(falhasDe(ID_A)).toBe(3);
    expect(contagensDeLegenda()).toHaveLength(3);
  });

  it("'encerrar' (fala medida que o Gemini não legenda, fila automática) NÃO conta: o candidato vira 'failed' com o motivo", async () => {
    mockLegenda.mockResolvedValue({
      kind: "falhou",
      motivo: "o Gemini insiste em 'sem fala' com 71 s de fala medida",
      causa: "fala-sem-legenda",
    } satisfies LegendaVeredito);
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(false);
    expect(statusDe(ID_A)).toBe("failed");
    expect(String(banco.candidatos.get(ID_A)?.fail_reason)).toContain("A legenda em português não saiu");
    expect(contagensDeLegenda()).toEqual([]);
    expect(falhasDe(ID_A)).toBe(0);
  });

  it("'montar-com-aviso' (a mesma falha no clique manual) NÃO conta: o reel é montado 'pending' com o aviso", async () => {
    mockLegenda.mockResolvedValue({
      kind: "falhou",
      motivo: "ffmpeg não leu a faixa de áudio",
      causa: "extracao",
    } satisfies LegendaVeredito);
    const r = await run(MANUAL());
    expect(r.ok).toBe(true);
    expect(banco.publicacoes[0]).toMatchObject({ status: "pending" });
    expect(String(banco.publicacoes[0].quality_notes)).toContain("O áudio do vídeo não pôde ser lido");
    expect(contagensDeLegenda()).toEqual([]);
    expect(statusDe(ID_A)).toBe("used");
  });

  it("CLIENTE: a falha passageira devolve o candidato como antes — nenhuma consulta à tabela de apoio, e a conferência nem roda", async () => {
    banco.candidatos = new Map([[ID_A, candidato(ID_A, CLIENTE)]]);
    const r = await run(AUTOMATICO(CLIENTE));
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_PASSAGEIRO}` });
    expect(statusDe(ID_A)).toBe("new");
    expect(naTabelaDeApoio()).toEqual([]);
    expect(mockConferir).not.toHaveBeenCalled();
  });
});

// Revisão da integração (02/12/2026) — o achado: num dia em que o
// gemini-2.5-flash fica sem a cota do DIA, a reserva da legenda
// (gemini-3.1-flash-lite) diz "sem fala" para o clipe que o detector não
// classifica como "sem-fala" (duvidoso, detector indisponível ou flag off); a
// regra do 2a/2d transforma isso em "falhou" sem causa, a 2ª tentativa cai no
// disjuntor e dá o mesmo, e a montagem contava a falha. Nas reposições da tarde
// o vídeo segue o 1º da fila: com 2 falhas ficava com ×0,5 para sempre, com 3
// saía da fila automática — por falta de cota, não por defeito dele. Aqui a
// legenda é a DE VERDADE (prepareTweetReelSubtitles + transcreverFalaDoClipe);
// só o SDK do Gemini, o ffmpeg da extração, o detector e a pausa de 20 s são de
// mentira.
describe("Revisão da integração — a cota do dia do Gemini não é falha do candidato (legenda de verdade, SDK de mentira)", { timeout: 60_000 }, () => {
  const FLASH = "gemini-2.5-flash";
  const RESERVA = "gemini-3.1-flash-lite";
  const AUDIO = Buffer.from("fLaC-de-mentira");
  const SEM_FALA = JSON.stringify({ segments: [] });
  const MOTIVO_SEM_COTA =
    `${RESERVA} respondeu "sem fala" no lugar do ${FLASH}, que estava sem cota — ` +
    'o "sem fala" da reserva não foi medido; veredito não confirmado';
  /** Medidas do detector no formato real (as do 2b). */
  const DUVIDOSA: SpeechMeasure = {
    speechSeconds: 1.6,
    ratio: 0.03,
    longestRun: 0.512,
    pMax: 0.93,
    segments: [{ start: 4, end: 5.1 }],
  };
  const FALA: SpeechMeasure = {
    speechSeconds: 71.264,
    ratio: 0.8592,
    longestRun: 5.824,
    pMax: 1,
    segments: [
      { start: 0.13, end: 3.04 },
      { start: 3.46, end: 13.5 },
    ],
  };

  /** 429 de cota DIÁRIA (M-222): o QuotaFailure traz um quotaId "...PerDay...". */
  function cotaDoDia(): Error {
    return Object.assign(new Error("[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded"), {
      status: 429,
      errorDetails: [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }],
        },
      ],
    });
  }
  /** 429 por minuto, sem errorDetails. */
  const cotaPorMinuto = () => new Error("[GoogleGenerativeAI Error]: [429 Too Many Requests] quota exceeded");
  /** 503 do SDK (o formato medido em produção, item 2a). */
  const sobrecarga = () =>
    Object.assign(new Error("[503 Service Unavailable] This model is currently overloaded."), { status: 503 });

  /** Modelos pedidos ao SDK, na ordem. */
  let chamadas: string[] = [];
  /** O que o detector de fala de mentira mede (null = indisponível). */
  let medida: SpeechMeasure | null = DUVIDOSA;

  /** SDK de mentira: `responder` decide, por modelo, o texto devolvido ou o erro lançado. */
  function sdk(responder: (model: string) => string | Error): void {
    getModelMock.mockImplementation((cfg: { model: string }) => ({
      generateContent: async () => {
        chamadas.push(cfg.model);
        const r = responder(cfg.model);
        if (r instanceof Error) throw r;
        return { response: { text: () => r } };
      },
    }));
  }

  beforeEach(async () => {
    chamadas = [];
    medida = DUVIDOSA;
    resetQuotaCircuit();
    setQuotaSleeper(async () => {}); // as esperas de cota não esperam de verdade
    vi.stubEnv("GEMINI_API_KEY", "chave-de-teste");
    vi.stubEnv("GEMINI_TRANSCRIBE_MODEL", FLASH);
    vi.stubEnv("GEMINI_TRANSCRIBE_FALLBACK_MODEL", RESERVA);
    vi.stubEnv("GEMINI_OVERLOAD_RETRY", "");
    vi.stubEnv("TWEET_REEL_SPEECH_CHECK", "");
    const real = await vi.importActual<typeof import("../../media/tweet-reel-subtitles.js")>(
      "../../media/tweet-reel-subtitles.js"
    );
    mockLegenda.mockImplementation((p: Parameters<typeof real.prepareTweetReelSubtitles>[0]) =>
      real.prepareTweetReelSubtitles({
        ...p,
        extrair: async () => AUDIO,
        detectar: async () => medida,
        dormir: async () => {},
      })
    );
    // O dia sem cota: o flash recusa com o 429 diário e a reserva diz "sem fala".
    sdk((model) => (model === RESERVA ? SEM_FALA : cotaDoDia()));
  });

  afterEach(() => {
    setQuotaSleeper(null);
    resetQuotaCircuit();
  });

  it("dono, fila automática, detector 'duvidoso': três reposições no dia sem cota → o vídeo volta à fila nas três SEM falha contada, e a fila automática segue escolhendo ele", async () => {
    for (const rodada of [1, 2, 3]) {
      // Cada montagem é um processo novo no Trigger.dev: o disjuntor começa vazio.
      resetQuotaCircuit();
      chamadas = [];
      expect((await escolhaDaFila())?.id, `rodada ${rodada}: a fila escolhe o vídeo`).toBe(ID_A);
      const r = await run(AUTOMATICO());
      expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_SEM_COTA}` });
      // 1ª tentativa: o flash recusa (cota do dia) e a reserva diz "sem fala";
      // a 2ª cai no disjuntor do M-222 e vai direto à reserva.
      expect(chamadas).toEqual([FLASH, RESERVA, RESERVA]);
      expect(statusDe(ID_A)).toBe("new");
      expect(contagensDeLegenda(), `rodada ${rodada}: nada contado`).toEqual([]);
      expect(falhasDe(ID_A)).toBe(0);
    }
    expect(logs.filter((l) => l.includes(`falha de legenda do candidato ${ID_A} NÃO contada`))).toHaveLength(3);
    // Contadas, as três falhas tiravam o vídeo da fila automática para sempre.
    expect((await escolhaDaFila())?.id).toBe(ID_A);

    // A cota voltou: a mesma montagem sai com a legenda, sem falha no histórico.
    resetQuotaCircuit();
    sdk(() => JSON.stringify({ segments: [{ start: "00:00", end: "00:02", text: "Ele dobra a camiseta" }] }));
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(statusDe(ID_A)).toBe("used");
    expect(falhasDe(ID_A)).toBe(0);
  });

  it.each<[string, () => void]>([
    ["detector indisponível (o onnxruntime fora do container, por exemplo)", () => (medida = null)],
    ["TWEET_REEL_SPEECH_CHECK=off (o rollback do 2b)", () => vi.stubEnv("TWEET_REEL_SPEECH_CHECK", "off")],
    ["detector 'fala' (a reserva errando o 'sem fala')", () => (medida = FALA)],
  ])("%s: a mesma volta à fila, sem contar", async (_caso, preparar) => {
    preparar();
    const r = await run(AUTOMATICO());
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_SEM_COTA}` });
    expect(chamadas).toEqual([FLASH, RESERVA, RESERVA]);
    expect(statusDe(ID_A)).toBe("new");
    expect(contagensDeLegenda()).toEqual([]);
    expect(falhasDe(ID_A)).toBe(0);
  });

  it("os dois modelos sem a cota do dia: volta à fila sem contar", async () => {
    sdk(() => cotaDoDia());
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(false);
    // A 2ª tentativa é negada pelo disjuntor do M-222 sem chamar ninguém.
    expect(r.ok === false && r.reason).toContain("cota diária esgotada");
    expect(chamadas).toEqual([FLASH, RESERVA]);
    expect(statusDe(ID_A)).toBe("new");
    expect(contagensDeLegenda()).toEqual([]);
    expect(falhasDe(ID_A)).toBe(0);
  });

  it("clique manual do /radar no dia sem cota: volta à fila (falha sem `causa` não monta com aviso) e também não conta", async () => {
    const r = await run(MANUAL());
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_SEM_COTA}` });
    expect(statusDe(ID_A)).toBe("new");
    expect(banco.publicacoes).toEqual([]);
    expect(contagensDeLegenda()).toEqual([]);
  });

  it.each<[string, (model: string) => string | Error, string, string[]]>([
    [
      "o flash SOBRECARREGADO",
      (m) => (m === RESERVA ? SEM_FALA : sobrecarga()),
      "recusou por sobrecarga",
      [FLASH, RESERVA, FLASH, RESERVA],
    ],
    [
      "o flash com a cota POR MINUTO estourada",
      (m) => (m === RESERVA ? SEM_FALA : cotaPorMinuto()),
      "estava sem cota",
      [FLASH, FLASH, RESERVA, FLASH, FLASH, RESERVA],
    ],
  ])(
    "contraprova: %s e a reserva dizendo 'sem fala' → a falha passageira É contada (só a cota do dia não conta)",
    async (_caso, responder, trecho, sequencia) => {
      sdk(responder);
      const r = await run(AUTOMATICO());
      expect(r.ok === false && r.reason).toContain(trecho);
      expect(chamadas).toEqual(sequencia);
      expect(statusDe(ID_A)).toBe("new");
      expect(contagensDeLegenda()).toHaveLength(1);
      expect(falhasDe(ID_A)).toBe(1);
    }
  );

  it("CLIENTE: o mesmo dia sem cota devolve o candidato como antes — nenhuma consulta à tabela de apoio", async () => {
    banco.candidatos = new Map([[ID_A, candidato(ID_A, CLIENTE)]]);
    const r = await run(AUTOMATICO(CLIENTE));
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO_SEM_COTA}` });
    expect(statusDe(ID_A)).toBe("new");
    expect(naTabelaDeApoio()).toEqual([]);
    expect(mockConferir).not.toHaveBeenCalled();
  });
});

describe("Integração das Etapas 1 e 2 — a conferência visual vai para os sinais (clip_check / clip_class)", { timeout: 60_000 }, () => {
  beforeEach(() => {
    mockLegenda.mockResolvedValue(LEGENDAS);
  });

  it("shadow (o default): grava o resumo e a classe — e a montagem segue como na flag off (sem pilar)", async () => {
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(mockConferir).toHaveBeenCalledTimes(1);
    expect(gravacoesDosSinais()).toHaveLength(1);
    expect(banco.sinais.get(ID_A)).toMatchObject({
      clip_class: "demo-visual",
      // o resumo chega INTEIRO: o teto do módulo dos sinais não o corta
      clip_check: resumoDaConferenciaParaOsSinais(DEMO),
      legend_failures: 0,
    });
    expect(resumoGravado(ID_A)).toEqual({
      classe: "demo-visual",
      texto_na_tela: "pouco",
      idioma: "en",
      entende_so_pela_imagem: true,
      apelo: 8,
      veredito: "aprova",
      regra: null,
      modelo: "gemini-2.5-flash-lite",
      motivo: DEMO.motivo,
    });
    // shadow não age: publicação 'approved', sem a classe no pilar.
    expect(banco.publicacoes[0]).toMatchObject({ status: "approved" });
    expect(banco.publicacoes[0]).not.toHaveProperty("pillar");
    expect(statusDe(ID_A)).toBe("used");
  });

  it("shadow com um anúncio: grava o veredito que a regra DARIA (dispensa, pela classe) — e monta mesmo assim", async () => {
    mockConferir.mockResolvedValue(ANUNCIO);
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(resumoGravado(ID_A)).toMatchObject({
      classe: "anuncio-corporativo",
      veredito: "dispensa",
      regra: "classe",
      entende_so_pela_imagem: false,
      apelo: 4,
    });
    expect(banco.sinais.get(ID_A)?.clip_class).toBe("anuncio-corporativo");
    expect(banco.publicacoes).toHaveLength(1);
  });

  it("on: o clipe dispensado também deixa o resumo gravado — ANTES de virar 'dismissed'", async () => {
    vi.stubEnv("RADAR_CLIP_CHECK", "on");
    mockConferir.mockResolvedValue(ANUNCIO);
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(false);
    expect(statusDe(ID_A)).toBe("dismissed");
    expect(resumoGravado(ID_A)).toMatchObject({ veredito: "dispensa", regra: "classe" });
    const feitas = consultas();
    const gravou = feitas.findIndex((c) => c.sql.startsWith(`insert into ${T} `));
    const dispensou = feitas.findIndex(
      (c) => c.sql.startsWith('update "viral_candidates" ') && c.params[0] === "dismissed"
    );
    expect(gravou).toBeGreaterThan(-1);
    expect(dispensou).toBeGreaterThan(gravou);
    expect(banco.publicacoes).toEqual([]);
  });

  it("on, aprovado: grava o resumo e a classe vai também para o pilar", async () => {
    vi.stubEnv("RADAR_CLIP_CHECK", "on");
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(resumoGravado(ID_A)).toMatchObject({ veredito: "aprova", classe: "demo-visual" });
    expect(banco.publicacoes[0]).toMatchObject({ pillar: "demo-visual" });
  });

  it.each<[string, RadarClipOutcome]>([
    ["juiz indisponível (erro da API)", { kind: "juiz-indisponivel", causa: "erro-api" }],
    ["juiz sem cota", { kind: "juiz-indisponivel", causa: "sem-cota" }],
    ["sem quadros", { kind: "sem-quadros" }],
    ["sem veredito", { kind: "sem-veredito" }],
  ])("sem veredito do juiz (%s): nada vai para os sinais — fica só o log, e o shadow monta", async (_caso, resultado) => {
    mockConferir.mockResolvedValue(resultado);
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(naTabelaDeApoio()).toEqual([]);
    expect(logs.some((l) => l.includes("fase 14 (2c): conferência visual (shadow)"))).toBe(true);
  });

  it("flag off: não confere e não grava", async () => {
    vi.stubEnv("RADAR_CLIP_CHECK", "off");
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(mockConferir).not.toHaveBeenCalled();
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("CLIENTE: não confere e não grava — a montagem é a de antes", async () => {
    banco.candidatos = new Map([[ID_A, candidato(ID_A, CLIENTE)]]);
    const r = await run(AUTOMATICO(CLIENTE));
    expect(r.ok).toBe(true);
    expect(mockConferir).not.toHaveBeenCalled();
    expect(naTabelaDeApoio()).toEqual([]);
    expect(banco.publicacoes[0]).not.toHaveProperty("pillar");
  });

  it("sem a tabela de apoio (0024 não aplicada): a gravação falha calada e a montagem termina igual", async () => {
    banco.erroDosSinais = Object.assign(new Error('relation "viral_candidate_signals" does not exist'), {
      name: "PostgresError",
      code: "42P01",
    });
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(gravacoesDosSinais()).toHaveLength(1);
    expect(banco.publicacoes).toHaveLength(1);
    expect(statusDe(ID_A)).toBe("used");
  });

  it("RADAR_SIGNALS=off: confere (shadow), mas nada vai para a tabela de apoio", async () => {
    vi.stubEnv("RADAR_SIGNALS", "off");
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    expect(mockConferir).toHaveBeenCalledTimes(1);
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("resposta torta do juiz (motivo longo, emoji, aspas, barras, controle): o resumo gravado é o JSON inteiro, válido e dentro do teto", async () => {
    const torto = conferido({
      motivo: `${"\u0001".repeat(200)}"\\😀${"😀".repeat(60)}`,
      modelo: `${"m".repeat(90)}😀`,
    });
    mockConferir.mockResolvedValue(torto);
    const r = await run(AUTOMATICO());
    expect(r.ok).toBe(true);
    const gravado = String(banco.sinais.get(ID_A)?.clip_check);
    expect(gravado).toBe(resumoDaConferenciaParaOsSinais((torto as { review: RadarClipReview }).review));
    expect(gravado.length).toBeLessThanOrEqual(RADAR_CLIP_RESUMO_MAX_CHARS);
    const lido = JSON.parse(gravado);
    // Nenhuma metade de par substituto no motivo gravado (o emoji não partiu).
    expect(lido.motivo).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});

describe("resumoDaConferenciaParaOsSinais — JSON curto, cortado com segurança", () => {
  /** Metade de par substituto solta (o "emoji partido"). */
  const PAR_PARTIDO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

  it("os campos da especificação, com o veredito e a regra de decideRadarClip", () => {
    const falando: RadarClipReview = {
      ...DEMO,
      classe: "pessoa-falando",
      apelo_visual: 2,
      texto_na_tela: "nenhum",
      idioma_do_texto: "nenhum",
      entende_so_pela_imagem: false,
      modelo: undefined,
    };
    expect(JSON.parse(resumoDaConferenciaParaOsSinais(falando))).toEqual({
      classe: "pessoa-falando",
      texto_na_tela: "nenhum",
      idioma: "nenhum",
      entende_so_pela_imagem: false,
      apelo: 2,
      veredito: "dispensa",
      regra: "pessoa-falando",
      modelo: null,
      motivo: DEMO.motivo,
    });
    const tela = { ...DEMO, classe: "outro" as const, texto_na_tela: "muito" as const, entende_so_pela_imagem: false };
    expect(JSON.parse(resumoDaConferenciaParaOsSinais(tela))).toMatchObject({
      veredito: "dispensa",
      regra: "texto-em-outro-idioma",
    });
  });

  it("motivo com emoji na fronteira do corte: corta por ponto de código, nunca parte o emoji", () => {
    // 239 letras + emojis: o corte em 240 cai no 1º emoji (2 unidades UTF-16).
    const review = { ...DEMO, motivo: `${"a".repeat(239)}${"😀".repeat(5)}` };
    const json = resumoDaConferenciaParaOsSinais(review);
    expect(json).not.toMatch(PAR_PARTIDO);
    expect(JSON.parse(json).motivo).toBe(`${"a".repeat(239)}😀`);
  });

  it("escape que estoura o teto (caracteres de controle viram \\uXXXX): o motivo encolhe até caber, sem partir emoji", () => {
    const review = {
      ...DEMO,
      motivo: `${"😀\u0001".repeat(120)}`,
      modelo: `${"\u0002".repeat(200)}`,
    };
    const json = resumoDaConferenciaParaOsSinais(review);
    expect(json.length).toBeLessThanOrEqual(RADAR_CLIP_RESUMO_MAX_CHARS);
    expect(json).not.toMatch(PAR_PARTIDO);
    const lido = JSON.parse(json);
    // O que ficou do motivo é um começo dele, ponto de código por ponto de código:
    // o JSON.stringify esconde a metade solta de um par como "\ud83d" (texto
    // ASCII), então quem prova que nada foi partido é o motivo já lido.
    expect(lido.motivo.length).toBeGreaterThan(0);
    expect(lido.motivo).not.toMatch(PAR_PARTIDO);
    // Par inteiro sai como o próprio emoji; "\udXXX" no JSON é sempre metade solta.
    expect(json).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
    expect(review.motivo.startsWith(lido.motivo)).toBe(true);
    expect(lido.modelo).toBe("\u0002".repeat(80));
    // Sem nada para cortar, nada muda.
    expect(JSON.parse(resumoDaConferenciaParaOsSinais(DEMO)).motivo).toBe(DEMO.motivo);
  });

  it("fica bem abaixo do teto do módulo dos sinais (4.000): o módulo nunca o corta", () => {
    expect(RADAR_CLIP_RESUMO_MAX_CHARS).toBeLessThan(4_000);
  });
});
