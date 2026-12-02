// src/intelligence/__tests__/radar-legenda-1f.test.ts
//
// Fase 14 (revisão do 1f) — A FALHA DE LEGENDA É CONTADA NA MONTAGEM.
//
// O M-240 devolve à fila ('new') o candidato cuja fala não pôde ser legendada.
// Com as reposições do mesmo dia (item 1f), o devolvido voltava à montagem em
// toda rodada — ele segue o 1º da fila — e, com uma vaga só, tomava a janela
// de quem tem legenda: o dia ficava sem o post, e cada tentativa pagava
// download, overlay, duas chamadas ao Gemini e a espera de 20 s. A regra que
// tira o vídeo da fila é do picker (1e: 2 falhas = metade da prioridade; 3 =
// fora da fila automática), mas nada contava as falhas. Agora a montagem
// (trigger/assemble-tweet-reel.ts) conta, só na conta do dono. O que este
// arquivo cobre:
//   • dono: a falha é somada nos sinais ANTES de o candidato voltar a 'new',
//     e na 3ª o predicado da fila (o do picker e do suprimento) o tira;
//   • o que NÃO muda: conta de cliente (as consultas de antes), falha que não
//     é de legenda (o candidato vira 'failed', como antes), e sem a tabela
//     (0024 não aplicada) ou com RADAR_SIGNALS=off a devolução é a de antes.
//
// SEM BANCO DE DADOS E SEM REDE: o client é o driver "pg-proxy" do Drizzle (a
// consulta é montada pelo Drizzle de verdade e chega aqui como SQL +
// parâmetros); o download do clipe usa um fetch de mentira, o overlay um
// Python de mentira e a legenda um veredito de mentira ("falhou").
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { viralCandidates } from "../../db/schema.js";

const { executar, mockPython, mockLegenda } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockPython: vi.fn(),
  mockLegenda: vi.fn(),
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
// A identidade da nossa conta (token + perfil do Instagram) é best-effort na
// montagem: aqui, sem perfil.
vi.mock("../../crypto/token-crypto.js", () => ({ decryptToken: () => "token-de-mentira" }));
vi.mock("../../publish/instagram-profile.js", () => ({
  fetchInstagramProfile: async () => null,
  downloadAvatarToTemp: async () => undefined,
}));
// O veredito da legenda é de mentira; a regra que segura o reel sem legenda
// (deveSegurarSemLegenda, M-240) é a de verdade.
vi.mock("../../media/tweet-reel-subtitles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-subtitles.js")>()),
  prepareTweetReelSubtitles: mockLegenda,
}));
// Integração das Etapas 1 e 2 — a conferência visual do 2c (default shadow)
// roda na montagem do dono: sem este mock ela chamaria o ffmpeg e o ffprobe de
// verdade no clipe de mentira. Termina "sem quadros", o que em shadow só vai
// para o log (nada é gravado nos sinais); a contagem com a conferência
// gravando está em radar-integracao-etapas-1-2.test.ts.
vi.mock("../../media/tweet-reel-keyframes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-keyframes.js")>()),
  conferirClipeDoRadar: async () => ({ kind: "sem-quadros" }),
}));

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const ID = "0a1b2c3d-0000-4000-8000-0000000001f1";
const T = '"viral_candidate_signals"';
const FRASE = "Esse robô dobra roupa sozinho em segundos";
/** Post de 30/11/2026 18:48 UTC (a data sai do id). */
const LINK = "https://x.com/OpenAI/status/2127474840118702200";
const VIDEO = "https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/clipe.mp4";
const MOTIVO = "transcrição falhou 2 vezes";

/** Erro como o driver postgres-js entrega: mensagem + código do Postgres. */
const erroPg = (message: string, code: string) =>
  Object.assign(new Error(message), { name: "PostgresError", code });

const COLUNAS_DO_CANDIDATO = Object.keys(getTableColumns(viralCandidates));

/** O candidato do radar como o driver o devolve: os valores, na ordem das colunas. */
function linhaDoCandidato(userId: unknown): unknown[] {
  const c: Record<string, unknown> = {
    id: ID,
    userId,
    sourcePlatform: "x",
    sourceUrl: LINK,
    videoUrl: VIDEO,
    title: "Our new robot folds laundry on its own",
    author: "@OpenAI",
    score: 1000,
    suggestedPhrase: FRASE,
    status: "building",
    discoveredAt: "2026-12-02T08:30:00.000Z",
  };
  return COLUNAS_DO_CANDIDATO.map((k) => c[k] ?? null);
}

interface Banco {
  /** Erro do contador (a tabela de apoio ausente, por exemplo). */
  contador?: Error;
}

/** O estado que o banco de mentira guarda entre as montagens de um teste. */
const estado = { status: "new", falhas: 0 };

/** Programa o banco de dados de mentira. Consulta fora do roteiro reprova o teste. */
function banco(o: Banco = {}) {
  executar.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.startsWith("select ") && sql.includes(' from "viral_candidates" ')) {
      return { rows: [linhaDoCandidato(params[1])] };
    }
    if (sql.startsWith('update "viral_candidates" ')) {
      estado.status = String(params[0]);
      return { rows: [] };
    }
    if (sql.startsWith("select ") && sql.includes(' from "social_accounts" ')) {
      // token, id na plataforma, @, nicho, horários, dias, posts por dia, redes-padrão
      return {
        rows: [["token-cifrado", "ig-1", "conta", "Inteligência Artificial", null, null, 3, '["instagram"]']],
      };
    }
    if (sql.startsWith(`insert into ${T} `)) {
      if (o.contador) throw o.contador;
      estado.falhas++;
      return { rows: [[estado.falhas]] };
    }
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = () =>
  executar.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));
const naTabelaDeApoio = () => consultas().filter((c) => c.sql.includes(T));
/** O que cada UPDATE do candidato gravou no status, na ordem. */
const statusGravados = () =>
  consultas()
    .filter((c) => c.sql.startsWith('update "viral_candidates" '))
    .map((c) => c.params[0]);

/** Roda a montagem como o planejamento a dispara (slot do piloto automático). */
async function montar(userId: string): Promise<Record<string, unknown>> {
  const { assembleTweetReel } = await import("../../../trigger/assemble-tweet-reel.js");
  const task = assembleTweetReel as unknown as {
    run: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  return task.run({
    candidateId: ID,
    phrase: FRASE,
    socialAccountId: "acc-1",
    userId,
    requestedStatus: "approved",
    scheduledFor: "2026-12-02T21:00:00.000Z",
  });
}

/** O clipe que o fetch de mentira entrega (8 bytes bastam: o ffmpeg nem chega a rodar). */
const CLIPE = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
const mockFetch = vi.fn();

beforeEach(() => {
  // Item 1g — relógio parado (só o Date; os temporizadores seguem de verdade):
  // a conferência da montagem mede a idade REAL do post do LINK contra o teto
  // de 72 h, e com o relógio de verdade este arquivo passaria a dispensar o
  // candidato a partir de 03/12/2026 às 18:48 UTC.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-02T16:30:00.000Z") });
  // O aviso do módulo dos sinais sai uma vez POR PROCESSO: módulos novos a cada teste.
  vi.resetModules();
  executar.mockReset();
  estado.status = "new";
  estado.falhas = 0;
  banco();
  mockPython.mockReset();
  mockPython.mockResolvedValue({ stdout: Buffer.from("png-de-mentira").toString("base64"), stderr: "" });
  mockLegenda.mockReset();
  mockLegenda.mockResolvedValue({ kind: "falhou", motivo: MOTIVO });
  mockFetch.mockReset();
  mockFetch.mockImplementation(
    async () =>
      new Response(CLIPE, { status: 200, headers: { "content-length": String(CLIPE.length) } })
  );
  vi.stubGlobal("fetch", mockFetch);
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  for (const nome of [
    "RADAR_SIGNALS",
    "X_TRENDS_ONLY",
    "TWEET_REEL_SUBTITLES",
    "TWEET_REEL_SUBTITLES_REQUIRED",
    "RADAR_REAL_AGE",
    "RADAR_MAX_TWEET_AGE_HOURS",
    "RADAR_RANK_V2",
    "RADAR_PRECHECK",
  ]) {
    vi.stubEnv(nome, "");
  }
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A montagem é carregada de novo a cada teste (vi.resetModules): na máquina
// carregada a primeira carga passa de 4 s — o prazo é o dos vizinhos.
describe("Fase 14 (revisão do 1f) — a falha de legenda é contada na montagem, só na conta do dono", { timeout: 60_000 }, () => {
  it("DONO: a falha é somada nos sinais ANTES de o candidato voltar à fila — e a montagem devolve o que devolvia", async () => {
    const r = await montar(DONO);
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO}` });
    // O clipe foi baixado e a legenda tentada: a falha é a do M-240.
    expect(mockFetch).toHaveBeenCalledWith(VIDEO, expect.anything());
    expect(mockLegenda).toHaveBeenCalledTimes(1);

    const feitas = consultas();
    const contador = feitas.findIndex((c) => c.sql.startsWith(`insert into ${T} `));
    const volta = feitas.findIndex(
      (c) => c.sql.startsWith('update "viral_candidates" ') && c.params[0] === "new"
    );
    expect(contador, "a falha tem de ser contada").toBeGreaterThan(-1);
    // Contada antes da volta a 'new': a reposição seguinte nunca vê o
    // candidato de volta na fila sem a falha somada.
    expect(volta).toBeGreaterThan(contador);
    expect(feitas[contador].sql).toContain(
      `on conflict ("candidate_id") do update set "legend_failures" = ${T}."legend_failures" + 1`
    );
    expect(feitas[contador].params).toContain(ID);
    expect(naTabelaDeApoio()).toHaveLength(1);
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(estado).toEqual({ status: "new", falhas: 1 });
  });

  it("três montagens sem legenda (três rodadas): na 3ª o predicado da fila do dono tira o vídeo — a reposição seguinte passa para o próximo", async () => {
    const { motivoForaDaFilaAutomatica } = await import("../radar-autopilot.js");
    const naFila = {
      id: ID,
      status: "new",
      sourcePlatform: "x",
      sourceUrl: LINK,
      videoUrl: VIDEO,
      title: "Our new robot folds laundry on its own",
      author: "@OpenAI",
      judgeNote: null,
      discoveredAt: new Date("2026-12-02T08:30:00.000Z"),
    };
    const fila = (legendFailures: number) =>
      motivoForaDaFilaAutomatica(naFila, {
        xTrendsOnly: true,
        sinais: new Map([[ID, { legendFailures }]]),
        agora: new Date("2026-12-02T16:30:00.000Z"),
      });
    for (const rodada of [1, 2, 3]) {
      await montar(DONO);
      expect(estado.falhas).toBe(rodada);
      expect(estado.status).toBe("new");
      // Até a 2ª ele segue na fila (com metade da prioridade, na ordem); na
      // 3ª sai — sem a contagem ele ficaria em 0 e voltaria para sempre.
      expect(fila(estado.falhas)).toBe(rodada < 3 ? null : "falhas-de-legenda");
    }
  });

  it("CLIENTE: a mesma falha devolve o candidato como antes — nenhuma consulta aos sinais", async () => {
    const r = await montar(CLIENTE);
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO}` });
    expect(naTabelaDeApoio()).toEqual([]);
    expect(consultas().map((c) => c.sql.split(" ")[0])).toEqual(["select", "update", "select", "update"]);
    expect(statusGravados()).toEqual(["building", "new"]);
  });

  it("sem a tabela de apoio (0024 não aplicada): a contagem falha calada e a devolução é a de antes", async () => {
    banco({ contador: erroPg('relation "viral_candidate_signals" does not exist', "42P01") });
    const r = await montar(DONO);
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO}` });
    expect(naTabelaDeApoio()).toHaveLength(1);
    expect(statusGravados()).toEqual(["building", "new"]);
    expect(estado.status).toBe("new");
  });

  it("RADAR_SIGNALS=off: nada é contado e a devolução é a de antes", async () => {
    vi.stubEnv("RADAR_SIGNALS", "off");
    const r = await montar(DONO);
    expect(r).toEqual({ ok: false, reason: `legenda indisponível: ${MOTIVO}` });
    expect(naTabelaDeApoio()).toEqual([]);
    expect(statusGravados()).toEqual(["building", "new"]);
  });

  it("falha que não é de legenda (o download): o candidato vira 'failed', como antes — nada é contado", async () => {
    mockFetch.mockImplementation(async () => new Response("não", { status: 404 }));
    const r = await montar(DONO);
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("respondeu 404") });
    expect(mockLegenda).not.toHaveBeenCalled();
    expect(naTabelaDeApoio()).toEqual([]);
    expect(statusGravados()).toEqual(["building", "failed"]);
  });
});
