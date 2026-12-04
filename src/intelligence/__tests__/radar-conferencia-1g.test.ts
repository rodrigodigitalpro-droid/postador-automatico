// src/intelligence/__tests__/radar-conferencia-1g.test.ts
//
// Fase 14 (1g) — CONFERÊNCIA NA MONTAGEM, com a task de verdade
// (trigger/assemble-tweet-reel.ts) do começo ao INSERT da publicação:
//   • antes do download, a conta do dono (regime X_TRENDS_ONLY, flag
//     RADAR_PRECHECK) confere a idade REAL do post e relê o post por id. Velho
//     demais ou fora do ar (o "não existe" explícito nas duas rotas do
//     fxtwitter, confirmado pelo syndication do X — revisão do 1g): o
//     candidato vira 'dismissed' com o motivo e nada é baixado. Falha de
//     leitura segue. O clique manual no /radar nunca é dispensado. Os números
//     da releitura vão para os sinais do radar;
//   • na hora do INSERT, o horário a menos de 30 min de outro post
//     pending/approved da conta vai para a próxima janela livre (nextFreeSlot);
//   • o que NÃO muda: conta de cliente, o dono fora do regime e a flag
//     desligada — as consultas e a publicação são as de antes; e sem a tabela
//     de apoio (0024 não aplicada) a montagem segue.
// A releitura e o destino, peça por peça, estão em radar-releitura-1g.test.ts.
//
// SEM BANCO DE DADOS E SEM REDE: o client é o driver "pg-proxy" do Drizzle (a
// consulta é montada pelo Drizzle de verdade e chega aqui como SQL +
// parâmetros); o fxtwitter, o syndication do X e o CDN do clipe são um fetch de
// mentira; overlay, legenda, ffmpeg, R2 e Gemini são de mentira.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { viralCandidates } from "../../db/schema.js";
import { nextFreeSlot, slotOcupado } from "../../scheduling/schedule-plan.js";

const { executar, mockPython, mockLegenda, mockBuild } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockPython: vi.fn(),
  mockLegenda: vi.fn(),
  mockBuild: vi.fn(),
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
vi.mock("../../media/tweet-reel-subtitles.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-subtitles.js")>()),
  prepareTweetReelSubtitles: mockLegenda,
}));
vi.mock("../../media/tweet-reel-builder.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-builder.js")>()),
  buildTweetReel: mockBuild,
}));
vi.mock("../../r2-client.js", () => ({
  uploadToR2: async (key: string) => `https://r2.teste/${key}`,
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
vi.mock("../radar-autopilot.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../radar-autopilot.js")>()),
  loadRecentCaptionsForAccount: async () => [],
}));
vi.mock("../../scheduling/adaptive-windows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../scheduling/adaptive-windows.js")>()),
  loadLearnedWindows: async () => null,
}));
// Integração das Etapas 1 e 2 — a conferência visual do 2c (default shadow)
// roda na montagem do dono: sem este mock ela chamaria o ffmpeg e o ffprobe de
// verdade no clipe de mentira. Termina "sem quadros", o que em shadow só vai
// para o log (a montagem segue igual); o que ela grava está em
// radar-integracao-etapas-1-2.test.ts.
vi.mock("../../media/tweet-reel-keyframes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../media/tweet-reel-keyframes.js")>()),
  conferirClipeDoRadar: async () => ({ kind: "sem-quadros" }),
}));

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const ID = "0a1b2c3d-0000-4000-8000-0000000001a7";
const T = '"viral_candidate_signals"';
const FRASE = "Esse robô dobra roupa sozinho em segundos";
const NICHO = "inteligência artificial";
/** "Agora" dos testes: 02/12/2026 13:30 em Brasília. */
const AGORA = new Date("2026-12-02T16:30:00.000Z");

/** Id do X (snowflake) de um post feito no instante dado. */
const idDoPost = (iso: string) =>
  ((BigInt(Date.parse(iso)) - 1288834974657n) << 22n).toString();
const STATUS_RECENTE = idDoPost("2026-12-02T04:30:00.000Z"); // 12 h antes de AGORA
const STATUS_VELHO = idDoPost("2026-11-29T12:00:00.000Z"); // 76,5 h antes de AGORA
const linkDo = (statusId: string) => `https://x.com/OpenAI/status/${statusId}`;
const VIDEO = "https://video.twimg.com/ext_tw_video/1/pu/vid/1280x720/clipe.mp4";

/** O slot do piloto automático: 18:00 em Brasília. */
const SLOT = "2026-12-02T21:00:00.000Z";
const AUTOMATICO = {
  candidateId: ID,
  phrase: FRASE,
  socialAccountId: "acc-1",
  userId: DONO,
  requestedStatus: "approved",
  scheduledFor: SLOT,
};
/** Clique no "Montar reel" do /radar: o painel não manda status nem horário. */
const MANUAL = { candidateId: ID, phrase: FRASE, socialAccountId: "acc-1", userId: DONO };

// ── fxtwitter, nos formatos medidos em 02/12/2026 ─────────────────────────
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
const NO_AR = (statusId: string) =>
  json(200, {
    code: 200,
    message: "OK",
    tweet: { id: statusId, url: linkDo(statusId), views: 884_978, likes: 2_267, retweets: 385 },
  });
/**
 * O "não existe" das duas rotas — que é também, byte a byte, o que elas
 * respondem quando o fxtwitter não consegue ler o X (revisão do 1g).
 */
const V1_NAO_EXISTE = () => json(404, { code: 404, message: "NOT_FOUND", tweet: null });
const V2_NAO_EXISTE = () => json(404, { status: null, thread: null, author: null, code: 404 });
const TIMEOUT = () =>
  Promise.reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
// ── syndication do X, nos formatos medidos em 02/12/2026 ──────────────────
/** Id que não existe: 404 com a página HTML do X. */
const SYND_NAO_EXISTE = async () =>
  new Response("<!DOCTYPE html><html><head><title>X / ?</title></head></html>", {
    status: 404,
    headers: { "content-type": "text/html;charset=utf-8" },
  });
/** Post no ar: 200 com o post (sem views). */
const SYND_NO_AR = (statusId: string) => async () =>
  json(200, { __typename: "Tweet", favorite_count: 2_267, id_str: statusId, text: "Our new robot folds laundry" });

/** O clipe que o CDN de mentira entrega (8 bytes bastam: o ffmpeg é de mentira). */
const CLIPE = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);

const COLUNAS_DO_CANDIDATO = Object.keys(getTableColumns(viralCandidates));

/** Um post da agenda da conta, como a consulta da janela o devolve. */
interface PostDaAgenda {
  scheduledFor: string;
  status: "pending" | "approved" | "publishing" | "published";
}

/** O cenário de cada teste. */
const cenario = {
  link: linkDo(STATUS_RECENTE),
  /** Quando a descoberta achou o post (a idade com RADAR_REAL_AGE=off). */
  descobertoEm: "2026-12-02T08:30:00.000Z",
  /** Respostas do fxtwitter por caminho, e do syndication do X (ausente = requisição inesperada). */
  fx: {} as Partial<Record<"status" | "2/status" | "syndication", () => Promise<Response>>>,
  /** Posts da conta de hoje em diante (a consulta da janela). */
  agenda: [] as PostDaAgenda[],
  /** Posts que a consulta do M-138 enxerga (default: a mesma agenda). */
  agendaDoM138: null as PostDaAgenda[] | null,
  scheduleTimes: null as string | null,
  postsPerDay: 3,
  /** Erro da consulta da janela do 1g. */
  agendaFalha: null as Error | null,
  /** Erro da gravação dos sinais (a tabela de apoio ausente, por exemplo). */
  sinaisFalha: null as Error | null,
};

/** Erro como o driver postgres-js entrega: mensagem + código do Postgres. */
const erroPg = (message: string, code: string) =>
  Object.assign(new Error(message), { name: "PostgresError", code });

/** As colunas que um SELECT pediu, na ordem ("scheduled_for", "status"…). */
const colunasDoSelect = (sql: string) =>
  sql
    .slice("select ".length, sql.indexOf(" from "))
    .split(",")
    .map((c) => c.trim().replace(/"/g, ""));

/** Programa o banco de dados de mentira. Consulta fora do roteiro reprova o teste. */
function banco() {
  executar.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.startsWith("select ") && sql.includes(' from "viral_candidates" ')) {
      const c: Record<string, unknown> = {
        id: ID,
        userId: params[1],
        sourcePlatform: "x",
        sourceUrl: cenario.link,
        videoUrl: VIDEO,
        title: "Our new robot folds laundry on its own",
        author: "@OpenAI",
        score: 48_000,
        suggestedPhrase: FRASE,
        status: "new",
        discoveredAt: cenario.descobertoEm,
      };
      return { rows: [COLUNAS_DO_CANDIDATO.map((k) => c[k] ?? null)] };
    }
    if (sql.startsWith('update "viral_candidates" ')) return { rows: [] };
    if (sql.startsWith("select ") && sql.includes(' from "social_accounts" ')) {
      // token, id na plataforma, @, nicho, horários, dias, posts por dia, redes-padrão
      return {
        rows: [["token-cifrado", "ig-1", "conta", NICHO, cenario.scheduleTimes, null, cenario.postsPerDay, '["instagram"]']],
      };
    }
    if (sql.startsWith("select ") && sql.includes(' from "publications" ')) {
      const colunas = colunasDoSelect(sql);
      const doM138 = colunas.length === 1;
      if (!doM138 && cenario.agendaFalha) throw cenario.agendaFalha;
      const agenda = doM138 ? cenario.agendaDoM138 ?? cenario.agenda : cenario.agenda;
      // scheduled_for é `timestamp` sem fuso: o Postgres o devolve como
      // "2026-12-02 21:10:00" e o Drizzle soma o "+0000".
      const doPostgres = (iso: string) => iso.replace("T", " ").replace(/Z$/, "");
      return {
        rows: agenda.map((p) =>
          colunas.map((c) => (c === "status" ? p.status : doPostgres(p.scheduledFor)))
        ),
      };
    }
    if (sql.startsWith(`insert into ${T} `)) {
      if (cenario.sinaisFalha) throw cenario.sinaisFalha;
      return { rows: [] };
    }
    if (sql.startsWith('insert into "publications" ')) return { rows: [] };
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = () =>
  executar.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));
/** O começo de cada consulta (sem filtros, valores nem SET), para comparar a sequência com a de antes. */
const sequencia = () =>
  consultas().map((c) =>
    c.sql
      .replace(/ where .*$/s, "")
      .replace(/ \(.*$/s, "")
      .replace(/ set .*$/s, "")
  );
/** O que cada UPDATE do candidato gravou no status, na ordem. */
const statusGravados = () =>
  consultas()
    .filter((c) => c.sql.startsWith('update "viral_candidates" '))
    .map((c) => c.params[0]);
const naTabelaDeApoio = () => consultas().filter((c) => c.sql.includes(T));

/** A publicação gravada: coluna → valor (parâmetro) do INSERT. */
function publicacaoGravada(): Record<string, unknown> | null {
  const insert = consultas().find((c) => c.sql.startsWith('insert into "publications" '));
  if (!insert) return null;
  const m = /^insert into "publications" \(([^)]*)\) values \((.*)\)$/s.exec(insert.sql);
  if (!m) throw new Error(`INSERT ilegível: ${insert.sql}`);
  const colunas = m[1].split(",").map((c) => c.trim().replace(/"/g, ""));
  const valores = m[2].split(",").map((v) => v.trim());
  return Object.fromEntries(
    colunas.map((c, i) => [
      c,
      /^\$\d+$/.test(valores[i]) ? insert.params[Number(valores[i].slice(1)) - 1] : valores[i],
    ])
  );
}

const mockFetch = vi.fn();
/** O endereço do syndication do X, com o id lido. */
const SYNDICATION_RE = /^https:\/\/cdn\.syndication\.twimg\.com\/tweet-result\?id=(\d+)&token=\w+$/;
/**
 * As releituras do post: as do fxtwitter pelo caminho ("status/…",
 * "2/status/…") e as do syndication do X ("syndication/…").
 */
const releituras = () =>
  mockFetch.mock.calls
    .map(([url]) => String(url))
    .flatMap((u) => {
      if (u.startsWith("https://api.fxtwitter.com/")) return [u.replace("https://api.fxtwitter.com/", "")];
      const doSyndication = SYNDICATION_RE.exec(u);
      return doSyndication ? [`syndication/${doSyndication[1]}`] : [];
    });
const baixouOClipe = () => mockFetch.mock.calls.some(([url]) => String(url) === VIDEO);
const linhasDoLog = () =>
  [console.log, console.warn]
    .flatMap((f) => vi.mocked(f).mock.calls)
    .map((c) => String(c[0]));

async function montar(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { assembleTweetReel } = await import("../../../trigger/assemble-tweet-reel.js");
  const task = assembleTweetReel as unknown as {
    run: (p: Record<string, unknown>) => Promise<Record<string, unknown>>;
  };
  return task.run(payload);
}

beforeEach(() => {
  // Relógio parado (só o Date; os temporizadores seguem de verdade).
  vi.useFakeTimers({ toFake: ["Date"], now: AGORA });
  // Sem o sorteio de ±8 min das janelas da agenda.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  // O aviso do módulo dos sinais sai uma vez POR PROCESSO: módulos novos a cada teste.
  vi.resetModules();
  executar.mockReset();
  Object.assign(cenario, {
    link: linkDo(STATUS_RECENTE),
    descobertoEm: "2026-12-02T08:30:00.000Z",
    fx: { status: async () => NO_AR(STATUS_RECENTE) },
    agenda: [],
    agendaDoM138: null,
    scheduleTimes: null,
    postsPerDay: 3,
    agendaFalha: null,
    sinaisFalha: null,
  });
  banco();
  mockPython.mockReset();
  mockPython.mockResolvedValue({ stdout: Buffer.from("png-de-mentira").toString("base64"), stderr: "" });
  mockLegenda.mockReset();
  mockLegenda.mockResolvedValue({ kind: "sem-fala" });
  mockBuild.mockReset();
  mockBuild.mockResolvedValue({
    buffer: Buffer.from("mp4-do-reel"),
    sourceSeconds: 42,
    trimmed: false,
    maxSeconds: 300,
    short: false,
  });
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (url: string | URL | Request) => {
    const u = String(url);
    if (u === VIDEO) {
      return new Response(CLIPE, { status: 200, headers: { "content-length": String(CLIPE.length) } });
    }
    const caminho = u.startsWith("https://api.fxtwitter.com/2/status/")
      ? "2/status"
      : u.startsWith("https://api.fxtwitter.com/status/")
        ? "status"
        : SYNDICATION_RE.test(u)
          ? "syndication"
          : null;
    const responder = caminho ? cenario.fx[caminho] : undefined;
    if (!responder) throw new Error(`requisição inesperada: ${u}`);
    return responder();
  });
  vi.stubGlobal("fetch", mockFetch);
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  for (const nome of [
    "X_TRENDS_ONLY",
    "RADAR_PRECHECK",
    "RADAR_SIGNALS",
    "RADAR_REAL_AGE",
    "RADAR_MAX_TWEET_AGE_HOURS",
    "TWEET_REEL_SUBTITLES",
    "TWEET_REEL_SUBTITLES_REQUIRED",
    "CTA_BANDIT",
  ]) {
    vi.stubEnv(nome, "");
  }
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A sequência de consultas da montagem ANTES do item 1g (slot do piloto automático). */
const CONSULTAS_DE_ANTES = [
  'select "id", "user_id", "source_platform", "source_url", "video_url", "audio_url", "title", "author", "score", "thumbnail_url", "suggested_phrase", "judge_note", "status", "fail_reason", "used_publication_id", "discovered_at" from "viral_candidates"',
  'update "viral_candidates"',
  'select "access_token", "platform_account_id", "platform_username", "nicho", "schedule_times", "schedule_days", "posts_per_day", "default_platforms", "social_selling" from "social_accounts"',
  'insert into "publications"',
  'update "viral_candidates"',
];

// A montagem é carregada de novo a cada teste (vi.resetModules): na máquina
// carregada a primeira carga passa de 4 s — o prazo é o dos vizinhos.
describe("Fase 14 (1g) — conferência do post antes do download (dono, fila automática)", { timeout: 60_000 }, () => {
  it("post no ar e dentro do teto: UMA releitura, os números vão para os sinais e a montagem segue", async () => {
    const r = await montar(AUTOMATICO);
    expect(r).toMatchObject({ ok: true });
    expect(releituras()).toEqual([`status/${STATUS_RECENTE}`]);
    expect(baixouOClipe()).toBe(true);
    // views_last / likes_last: a amostra da releitura, gravada antes do download.
    const [sinais] = naTabelaDeApoio();
    expect(sinais.sql).toContain('"views_last"');
    expect(sinais.params).toEqual(expect.arrayContaining([ID, 884_978, 2_267]));
    expect(sinais.sql).toContain(`case when ${T}."sampled_first_at" is null`);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(publicacaoGravada()).toMatchObject({ status: "approved", scheduled_for: SLOT });
    expect(linhasDoLog()).toContainEqual(
      expect.stringContaining("Fase 14 (1g) conferência do post — releitura: no-ar")
    );
  });

  it("post fora do ar nas duas rotas do fxtwitter, confirmado pelo syndication do X: 'dismissed' com o motivo, sem download, sem overlay, sem publicação", async () => {
    cenario.fx = { status: V1_NAO_EXISTE, "2/status": V2_NAO_EXISTE, syndication: SYND_NAO_EXISTE };
    const r = await montar(AUTOMATICO);
    const motivo =
      "conferência da montagem: post fora do ar no X, removido ou privado (/status: NOT_FOUND · /2/status: NOT_FOUND · syndication: NOT_FOUND)";
    expect(r).toEqual({ ok: false, reason: motivo });
    expect(releituras()).toEqual([
      `status/${STATUS_RECENTE}`,
      `2/status/${STATUS_RECENTE}`,
      `syndication/${STATUS_RECENTE}`,
    ]);
    expect(baixouOClipe()).toBe(false);
    expect(mockPython).not.toHaveBeenCalled();
    expect(mockLegenda).not.toHaveBeenCalled();
    expect(statusGravados()).toEqual(["building", "dismissed"]);
    const dispensa = consultas().filter((c) => c.sql.startsWith('update "viral_candidates" '))[1];
    expect(dispensa.sql).toContain('set "status" = $1, "fail_reason" = $2');
    expect(dispensa.params.slice(0, 2)).toEqual(["dismissed", motivo]);
    // Só o candidato DESTA conta.
    expect(dispensa.params).toEqual(expect.arrayContaining([ID, DONO]));
    expect(publicacaoGravada()).toBeNull();
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it.each<[string, () => Promise<Response>]>([
    ["o syndication fora do ar (timeout)", TIMEOUT],
    ["o syndication com erro (500)", async () => new Response("erro", { status: 500 })],
    ["o syndication mostrando o post (quem falhou foi o fxtwitter)", SYND_NO_AR(STATUS_RECENTE)],
  ])(
    "REVISÃO DO 1g — o NOT_FOUND medido nas duas rotas do fxtwitter (o mesmo de quando ele não consegue ler o X) com %s: NÃO dispensa, a montagem segue",
    async (_caso, syndication) => {
      cenario.fx = { status: V1_NAO_EXISTE, "2/status": V2_NAO_EXISTE, syndication };
      expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
      expect(releituras()).toEqual([
        `status/${STATUS_RECENTE}`,
        `2/status/${STATUS_RECENTE}`,
        `syndication/${STATUS_RECENTE}`,
      ]);
      expect(statusGravados()).toEqual(["building", "used"]);
      expect(baixouOClipe()).toBe(true);
      expect(publicacaoGravada()).toMatchObject({ status: "approved", scheduled_for: SLOT });
      // Sem números lidos (o syndication não tem views): nada vai para os sinais.
      expect(naTabelaDeApoio()).toEqual([]);
    }
  );

  it("REVISÃO DO 1g — cada leitura da conferência vai com o teto de 5 s (o default de relerPostDoX: ~10 s no máximo)", async () => {
    const teto = vi.spyOn(AbortSignal, "timeout");
    cenario.fx = { status: V1_NAO_EXISTE, "2/status": V2_NAO_EXISTE, syndication: SYND_NAO_EXISTE };
    await montar(AUTOMATICO);
    /** O teto com que cada sinal foi criado. */
    const tetoDoSinal = new Map(teto.mock.results.map((r, i) => [r.value, teto.mock.calls[i]?.[0]]));
    const daConferencia = mockFetch.mock.calls.filter(
      ([url]) => String(url).startsWith("https://api.fxtwitter.com/") || SYNDICATION_RE.test(String(url))
    );
    expect(daConferencia).toHaveLength(3);
    for (const [, init] of daConferencia) {
      expect(tetoDoSinal.get((init as RequestInit | undefined)?.signal)).toBe(5_000);
    }
  });

  it("idade real acima de 72 h: 'dismissed' SEM releitura nem download", async () => {
    cenario.link = linkDo(STATUS_VELHO);
    const r = await montar(AUTOMATICO);
    expect(r).toEqual({
      ok: false,
      reason:
        "conferência da montagem: post com 76,5 h de idade real, acima do teto de 72 h da fila automática",
    });
    expect(releituras()).toEqual([]);
    expect(baixouOClipe()).toBe(false);
    expect(statusGravados()).toEqual(["building", "dismissed"]);
    expect(publicacaoGravada()).toBeNull();
  });

  it("o teto é o da fila do dono (1e): RADAR_MAX_TWEET_AGE_HOURS=100 deixa o mesmo post seguir; RADAR_REAL_AGE=off tira o teto", async () => {
    cenario.link = linkDo(STATUS_VELHO);
    cenario.fx = { status: async () => NO_AR(STATUS_VELHO) };
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "100");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    executar.mockClear();
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "");
    vi.stubEnv("RADAR_REAL_AGE", "off");
    // Idade pela descoberta e SEM teto (item 1e): nem o post achado há 112 h
    // é dispensado — com o teto valendo, a própria descoberta já o barraria.
    cenario.descobertoEm = "2026-11-28T00:30:00.000Z";
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(statusGravados()).toEqual(["building", "used"]);
    const linha = linhasDoLog().find((l) => l.includes("Fase 14 (1g) conferência do post") && l.includes("sem teto"));
    expect(linha).toContain("112,0 h de idade (sem teto)");
  });

  it("fxtwitter fora (timeout na 1ª): uma leitura só, nada é gravado e a montagem segue", async () => {
    cenario.fx = { status: TIMEOUT, "2/status": V2_NAO_EXISTE, syndication: SYND_NAO_EXISTE };
    const r = await montar(AUTOMATICO);
    expect(r).toMatchObject({ ok: true });
    expect(releituras()).toEqual([`status/${STATUS_RECENTE}`]);
    expect(naTabelaDeApoio()).toEqual([]);
    expect(statusGravados()).toEqual(["building", "used"]);
  });

  it.each<[string, () => Promise<Response>, () => Promise<Response>]>([
    ["NOT_FOUND na 1ª e 500 na 2ª", V1_NAO_EXISTE, async () => json(500, { code: 500 })],
    ["500 na 1ª e o 404 explícito na 2ª", async () => json(500, { code: 500, message: "API_FAIL" }), V2_NAO_EXISTE],
    ["o 404 das timelines nas duas", async () => json(404, { code: 404, results: [] }), async () => json(404, { code: 404, results: [] })],
  ])("falha de leitura não dispensa (%s), nem com o 404 do syndication: a montagem segue", async (_caso, v1, v2) => {
    cenario.fx = { status: v1, "2/status": v2, syndication: SYND_NAO_EXISTE };
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(statusGravados()).toEqual(["building", "used"]);
  });

  it("NOT_FOUND na 1ª e o post na 2ª: segue, com os números da 2ª nos sinais", async () => {
    cenario.fx = {
      status: V1_NAO_EXISTE,
      "2/status": async () => json(200, { code: 200, status: { id: STATUS_RECENTE, views: 777, likes: 55 } }),
      syndication: SYND_NAO_EXISTE,
    };
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(naTabelaDeApoio()[0].params).toEqual(expect.arrayContaining([777, 55]));
  });

  it("sem a tabela de apoio (0024 não aplicada): os números não gravam, sai um aviso e a montagem segue", async () => {
    cenario.sinaisFalha = erroPg('relation "viral_candidate_signals" does not exist', "42P01");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(naTabelaDeApoio()).toHaveLength(1);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(linhasDoLog()).toContainEqual(expect.stringContaining("tabela viral_candidate_signals ausente"));
  });

  it("RADAR_SIGNALS=off: relê e confere, mas não grava os números", async () => {
    vi.stubEnv("RADAR_SIGNALS", "off");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(releituras()).toHaveLength(1);
    expect(naTabelaDeApoio()).toEqual([]);
  });
});

describe("Fase 14 (1g) — o clique manual no /radar nunca é dispensado", { timeout: 60_000 }, () => {
  it("post velho E fora do ar (as duas rotas e o syndication): monta 'pending' e só registra no log", async () => {
    cenario.link = linkDo(STATUS_VELHO);
    cenario.fx = { status: V1_NAO_EXISTE, "2/status": V2_NAO_EXISTE, syndication: SYND_NAO_EXISTE };
    const r = await montar(MANUAL);
    expect(r).toMatchObject({ ok: true });
    expect(releituras()).toEqual([
      `status/${STATUS_VELHO}`,
      `2/status/${STATUS_VELHO}`,
      `syndication/${STATUS_VELHO}`,
    ]);
    expect(baixouOClipe()).toBe(true);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(publicacaoGravada()).toMatchObject({ status: "pending" });
    const linha = linhasDoLog().find((l) => l.includes("Fase 14 (1g) conferência do post"));
    expect(linha).toContain("clique manual no /radar, só registro");
    expect(linha).toContain("76,5 h de idade real");
    expect(linha).toContain("post fora do ar no X");
  });
});

describe("Fase 14 (1g) — o que NÃO muda", { timeout: 60_000 }, () => {
  /** Post velho, fora do ar e com a janela do slot ocupada: tudo o que o 1g barraria. */
  function tudoQueO1gBarraria() {
    cenario.link = linkDo(STATUS_VELHO);
    cenario.fx = { status: V1_NAO_EXISTE, "2/status": V2_NAO_EXISTE, syndication: SYND_NAO_EXISTE };
    cenario.agenda = [{ scheduledFor: "2026-12-02T21:10:00.000Z", status: "pending" }];
  }

  it("CLIENTE: sem releitura, sem conferência de idade nem de janela — as consultas e a publicação são as de antes", async () => {
    tudoQueO1gBarraria();
    const r = await montar({ ...AUTOMATICO, userId: CLIENTE });
    expect(r).toMatchObject({ ok: true });
    expect(releituras()).toEqual([]);
    expect(sequencia()).toEqual(CONSULTAS_DE_ANTES);
    expect(publicacaoGravada()).toMatchObject({ user_id: CLIENTE, status: "approved", scheduled_for: SLOT });
  });

  it("CLIENTE, clique manual no painel: o M-138 de sempre, sem nada do 1g", async () => {
    tudoQueO1gBarraria();
    const r = await montar({ ...MANUAL, userId: CLIENTE });
    expect(r).toMatchObject({ ok: true });
    expect(releituras()).toEqual([]);
    // Uma consulta à agenda só: a do M-138 (só o horário).
    const daAgenda = consultas().filter((c) => c.sql.includes(' from "publications" '));
    expect(daAgenda.map((c) => colunasDoSelect(c.sql))).toEqual([["scheduled_for"]]);
  });

  it("RADAR_PRECHECK=off: o dono monta como antes do 1g", async () => {
    tudoQueO1gBarraria();
    vi.stubEnv("RADAR_PRECHECK", "off");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(releituras()).toEqual([]);
    expect(sequencia()).toEqual(CONSULTAS_DE_ANTES);
    expect(publicacaoGravada()).toMatchObject({ scheduled_for: SLOT });
  });

  it("X_TRENDS_ONLY=off: o dono fora do regime monta como antes do 1g", async () => {
    tudoQueO1gBarraria();
    vi.stubEnv("X_TRENDS_ONLY", "off");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(releituras()).toEqual([]);
    expect(sequencia()).toEqual(CONSULTAS_DE_ANTES);
  });

  it("sem VIRAL_RADAR_USER_ID ninguém é dono: a montagem de antes", async () => {
    tudoQueO1gBarraria();
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(releituras()).toEqual([]);
    expect(sequencia()).toEqual(CONSULTAS_DE_ANTES);
  });
});

describe("Fase 14 (1g) — a janela conferida na hora do INSERT (dono)", { timeout: 60_000 }, () => {
  /** O que o nextFreeSlot daria com a agenda do cenário (a régua do M-138). */
  const proximaJanelaLivre = () =>
    nextFreeSlot({
      niche: NICHO,
      scheduleTimes: cenario.scheduleTimes,
      postsPerDay: cenario.postsPerDay,
      taken: cenario.agenda.map((p) => new Date(p.scheduledFor)),
      now: AGORA,
      random: () => 0.5,
    });

  it("o post reposto chega DEPOIS do card do painel na mesma janela: vai para a próxima janela livre", async () => {
    // O card montado no /radar já está na agenda, 10 min depois do slot.
    cenario.agenda = [{ scheduledFor: "2026-12-02T21:10:00.000Z", status: "pending" }];
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    const esperado = proximaJanelaLivre();
    expect(esperado).not.toBeNull();
    const gravado = publicacaoGravada()?.scheduled_for;
    expect(gravado).toBe(esperado!.toISOString());
    expect(gravado).not.toBe(SLOT);
    expect(slotOcupado(new Date(String(gravado)), [new Date("2026-12-02T21:10:00.000Z")])).toBe(false);
    expect(linhasDoLog()).toContainEqual(
      expect.stringContaining(`Fase 14 (1g): ${SLOT} já tem post da conta a menos de 30 min — reagendado para`)
    );
    // A consulta da janela: só a conta do post, com os quatro status que ocupam o dia.
    const daJanela = consultas().find(
      (c) => c.sql.includes(' from "publications" ') && colunasDoSelect(c.sql).length === 2
    );
    expect(daJanela?.params).toEqual(
      expect.arrayContaining(["acc-1", "pending", "approved", "publishing", "published"])
    );
  });

  it("o card do painel chega DEPOIS do post reposto: o M-138 já pula a janela e a conferência confirma", async () => {
    cenario.agenda = [{ scheduledFor: SLOT, status: "approved" }];
    expect(await montar(MANUAL)).toMatchObject({ ok: true });
    const gravado = publicacaoGravada()?.scheduled_for;
    expect(gravado).toBe(proximaJanelaLivre()!.toISOString());
    expect(slotOcupado(new Date(String(gravado)), [new Date(SLOT)])).toBe(false);
    expect(linhasDoLog().some((l) => l.includes("reagendado para"))).toBe(false);
  });

  it("o post reposto entra na agenda ENTRE o cálculo do M-138 e o INSERT do card: a conferência reagenda o card", async () => {
    // O M-138 do card não enxerga o post reposto (ainda em montagem); na hora
    // do INSERT ele já está lá, na janela que o M-138 escolheu.
    const escolhaDoM138 = proximaJanelaLivre()!;
    cenario.agendaDoM138 = [];
    cenario.agenda = [{ scheduledFor: escolhaDoM138.toISOString(), status: "approved" }];
    expect(await montar(MANUAL)).toMatchObject({ ok: true });
    const gravado = String(publicacaoGravada()?.scheduled_for);
    expect(gravado).not.toBe(escolhaDoM138.toISOString());
    expect(gravado).toBe(proximaJanelaLivre()!.toISOString());
  });

  it("post publicado ou publicando perto da janela NÃO conta como colisão (só pending/approved)", async () => {
    cenario.agenda = [
      { scheduledFor: "2026-12-02T20:50:00.000Z", status: "published" },
      { scheduledFor: "2026-12-02T21:05:00.000Z", status: "publishing" },
    ];
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(publicacaoGravada()?.scheduled_for).toBe(SLOT);
  });

  it("post a 30 min ou mais não ocupa a janela: o horário do slot fica", async () => {
    cenario.agenda = [
      { scheduledFor: "2026-12-02T20:30:00.000Z", status: "pending" },
      { scheduledFor: "2026-12-02T21:30:00.000Z", status: "approved" },
    ];
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(publicacaoGravada()?.scheduled_for).toBe(SLOT);
  });

  it("sem janela livre em 7 dias: fica o horário que veio (e o log diz)", async () => {
    // Horário fixo das 18:00 (Brasília), um post por dia — e todos os dias da
    // semana já com post nesse horário.
    cenario.scheduleTimes = '["18:00"]';
    cenario.postsPerDay = 1;
    cenario.agenda = Array.from({ length: 8 }, (_, dia) => ({
      scheduledFor: new Date(Date.parse(SLOT) + dia * 86_400_000).toISOString(),
      status: "approved" as const,
    }));
    expect(proximaJanelaLivre()).toBeNull();
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(publicacaoGravada()?.scheduled_for).toBe(SLOT);
    expect(linhasDoLog()).toContainEqual(
      expect.stringContaining("sem outra janela livre em 7 dias, fica o horário que veio")
    );
  });

  it("banco de dados fora na conferência da janela: fica o horário que veio e a montagem termina", async () => {
    cenario.agenda = [{ scheduledFor: "2026-12-02T21:10:00.000Z", status: "pending" }];
    cenario.agendaFalha = new Error("connection terminated unexpectedly");
    expect(await montar(AUTOMATICO)).toMatchObject({ ok: true });
    expect(publicacaoGravada()?.scheduled_for).toBe(SLOT);
    expect(statusGravados()).toEqual(["building", "used"]);
    expect(linhasDoLog()).toContainEqual(expect.stringContaining("conferência da janela falhou"));
  });
});
