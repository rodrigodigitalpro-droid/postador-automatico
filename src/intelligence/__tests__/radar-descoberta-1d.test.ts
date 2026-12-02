// src/intelligence/__tests__/radar-descoberta-1d.test.ts
//
// Fase 14 (item 1d) — DESCOBERTA E JUIZ: a task da varredura
// (trigger/discover-viral-clips.ts), a casca do cron e a ponte Agent-Reach
// (trigger/ingest-external-candidates.ts).
//
// O que este arquivo cobre:
//   • a fila pela PRÉ-NOTA antes do teto de 20 por varredura, e o comparador
//     opcional do agrupamento por assunto;
//   • o reprovado pelo juiz gravado como dispensado, com o motivo — e o que
//     NÃO é gravado (juiz caído, item sem veredito, linha que já existe);
//   • classe e nota do juiz na tabela de apoio, de aprovados e reprovados;
//   • a pauta de comentários só na varredura completa do dia e no "Vasculhar
//     agora";
//   • o cron em 6 horas num schedule só, com a flag RADAR_ROUNDS;
//   • a ponte: para o dono, o mesmo caminho da varredura; para conta de
//     cliente, exatamente as consultas de antes;
//   • o que NÃO pode mudar: flags desligadas (e X_TRENDS_ONLY=off) devolvem a
//     varredura de antes, e sem as tabelas novas o fluxo segue.
// O juiz em si (prompt, temperatura, leitura da resposta) está em
// radar-phrase-juiz.test.ts.
//
// SEM BANCO DE DADOS E SEM REDE: o client é o driver "pg-proxy" do Drizzle
// (a consulta é montada pelo Drizzle de verdade e chega aqui como SQL +
// parâmetros), o fetch global é trocado por um fxtwitter de mentira, e o juiz
// e a pauta de comentários que as tasks chamam são de mentira. Mesmo arranjo
// de radar-signals.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  compararPorPreScore,
  ordenarPorPreScore,
} from "../radar-prescore.js";
import { groupByTopic } from "../topic-overlap.js";
import {
  judgeRejectedFailReason,
  radarRoundOf,
  JUDGE_REJECTED_FAIL_PREFIX,
  EXPIRED_FAIL_REASON,
  RADAR_MAIN_ROUND_UTC_HOUR,
  RADAR_ROUND_UTC_HOURS,
} from "../viral-radar.js";

const { executar, mockJuiz, mockPauta, mockLogger, mockTriggerAndWait, mockReposicao } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockJuiz: vi.fn(),
  mockPauta: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  mockTriggerAndWait: vi.fn(),
  // Fase 14 (1f) — a reposição do dono que a varredura dispara pelo id da task.
  mockReposicao: vi.fn(),
}));

vi.mock("../../db/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: drizzle(async (sql: string, params: unknown[], method: string) =>
      executar(sql, params, method)
    ),
  };
});

// As tasks carregadas sem o Trigger.dev: `task` devolve a própria configuração
// (o teste chama `run`) mais um `triggerAndWait` de mentira — é por ele que a
// casca do cron dispara a task de trabalho.
vi.mock("@trigger.dev/sdk", () => ({
  task: (config: Record<string, unknown>) => ({ ...config, triggerAndWait: mockTriggerAndWait }),
  schedules: { task: (config: unknown) => config },
  tasks: { trigger: mockReposicao },
  logger: mockLogger,
}));
vi.mock("../radar-phrase.js", () => ({ judgeAndPhraseBatch: mockJuiz }));
vi.mock("../../../trigger/mount-comment-agenda.js", () => ({
  mountCommentAgendaTask: { trigger: mockPauta },
}));

// ─────────────────────────────────────────────────────────────────────────
// As tasks
// ─────────────────────────────────────────────────────────────────────────

type Resultado = Record<string, unknown>;

/** Roda a task da varredura com o payload dado (sem payload: a rodada principal do cron). */
async function rodarVarredura(
  payload: Record<string, unknown> = { trigger: "cron", rodada: "principal" }
): Promise<Resultado> {
  const { discoverViralClipsRunTask } = await import(
    "../../../trigger/discover-viral-clips.js"
  );
  const task = discoverViralClipsRunTask as unknown as {
    run: (p: unknown) => Promise<Resultado>;
  };
  return task.run(payload);
}

/** A casca do cron, como o Trigger.dev a chama: com o horário do agendamento. */
async function rodarCron(timestamp: Date | undefined): Promise<Resultado> {
  const { discoverViralClipsTask } = await import(
    "../../../trigger/discover-viral-clips.js"
  );
  const casca = discoverViralClipsTask as unknown as {
    run: (p: unknown) => Promise<Resultado>;
  };
  return casca.run({ timestamp });
}

/** Roda a ponte Agent-Reach com os links dados. */
async function rodarPonte(o: { ids: string[]; userId?: string }): Promise<Resultado> {
  const { ingestExternalCandidatesTask } = await import(
    "../../../trigger/ingest-external-candidates.js"
  );
  const task = ingestExternalCandidatesTask as unknown as {
    run: (p: unknown) => Promise<Resultado>;
  };
  return task.run({
    source: "agent-reach-x",
    ...(o.userId ? { userId: o.userId } : {}),
    items: o.ids.map((id) => ({ url: `https://x.com/i/status/${id}` })),
  });
}

// ─────────────────────────────────────────────────────────────────────────
// O banco de dados de mentira
// ─────────────────────────────────────────────────────────────────────────

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const T = '"viral_candidate_signals"';

/** uuid previsível: o n-ésimo candidato que o banco de dados aceitou. */
const uuid = (n: number) => `0a1b2c3d-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** Erro como o driver postgres-js entrega: mensagem + código do Postgres. */
const erroPg = (message: string, code: string) =>
  Object.assign(new Error(message), { name: "PostgresError", code });
const semTabelaDeSinais = () =>
  erroPg('relation "viral_candidate_signals" does not exist', "42P01");
const semTabelaDeMemoria = () =>
  erroPg('relation "x_watchlist_sweeps" does not exist', "42P01");

interface Consulta {
  sql: string;
  params: unknown[];
}

/**
 * Um INSERT do Drizzle → coluna: valor que a consulta manda gravar (só as
 * colunas que vieram; as que ficam no default do banco de dados não aparecem).
 */
function lerInsert(c: Consulta): Record<string, unknown> {
  const m = /^insert into "\w+" \((.+?)\) values \((.+?)\)(?: on conflict .*| returning .*)?$/.exec(
    c.sql.trim()
  );
  if (!m) throw new Error(`não é um INSERT de uma linha: ${c.sql}`);
  const colunas = m[1].split(", ").map((s) => s.replace(/"/g, ""));
  const out: Record<string, unknown> = {};
  m[2].split(", ").forEach((marca, i) => {
    if (marca !== "default") out[colunas[i]] = c.params[Number(marca.slice(1)) - 1];
  });
  return out;
}

interface Banco {
  /** source_url já conhecidas do dono (o dedup por URL da varredura). */
  conhecidas?: string[];
  /**
   * Memória da varredura do X: linhas [ran_at, full_sweep, pending] — ou o
   * erro da tabela ausente. Sem linhas = ainda não houve varredura hoje.
   */
  memoria?: Array<[string, boolean, string]> | Error;
  /** Erro da gravação dos sinais (tabela de apoio ausente). */
  sinaisErro?: Error;
  /** source_url cujo INSERT não devolve linha: já existia (ON CONFLICT DO NOTHING). */
  conflito?: string[];
}

/** source_url → id que o banco de dados de mentira deu ao candidato. */
let idPorUrl = new Map<string, string>();

/** Programa o banco de dados de mentira. Consulta fora do roteiro reprova o teste. */
function banco(o: Banco = {}) {
  idPorUrl = new Map();
  executar.mockImplementation(async (sql: string, params: unknown[]) => {
    // Memória da varredura do X.
    if (/ from "x_watchlist_sweeps" /.test(sql)) {
      if (o.memoria instanceof Error) throw o.memoria;
      return { rows: o.memoria ?? [] };
    }
    if (sql.startsWith('insert into "x_watchlist_sweeps" ')) {
      if (o.memoria instanceof Error) throw o.memoria;
      return { rows: [] };
    }
    if (sql.startsWith('insert into "radar_runs" ')) return { rows: [] };
    // Dedup por URL, contas quentes do rodízio e teto de 'new' vivos.
    if (sql.startsWith('select "source_url" from "viral_candidates" ')) {
      return { rows: (o.conhecidas ?? []).map((url) => [url]) };
    }
    if (sql.startsWith('select "id", "author" from "viral_candidates" ')) return { rows: [] };
    if (sql.startsWith('select "id" from "viral_candidates" ')) return { rows: [] };
    if (sql.startsWith('insert into "viral_candidates" ')) {
      const url = String(lerInsert({ sql, params }).source_url);
      if (!/ returning "id"$/.test(sql)) return { rows: [] };
      if (o.conflito?.includes(url)) return { rows: [] };
      const id = uuid(idPorUrl.size + 1);
      idPorUrl.set(url, id);
      return { rows: [[id]] };
    }
    // Sinais do candidato.
    if (/ from "viral_candidate_signals" /.test(sql)) return { rows: [] };
    if (sql.startsWith(`insert into ${T} `)) {
      if (o.sinaisErro) throw o.sinaisErro;
      return { rows: [] };
    }
    // Com X_TRENDS_ONLY=off a varredura procura o canal do YouTube do dono.
    if (/ from "social_accounts" /.test(sql)) return { rows: [] };
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = (): Consulta[] =>
  executar.mock.calls.map(([sql, params]) => ({ sql, params }));
const comecamCom = (prefixo: string) => consultas().filter((c) => c.sql.startsWith(prefixo));
/** Candidatos que a task mandou gravar (aprovados e reprovados), coluna a coluna. */
const candidatosGravados = () => comecamCom('insert into "viral_candidates" ').map(lerInsert);
/** Sinais que a task mandou gravar, coluna a coluna. */
const sinaisGravados = () => comecamCom(`insert into ${T} `).map(lerInsert);
/** A linha de telemetria da varredura. */
const telemetria = () => lerInsert(comecamCom('insert into "radar_runs" ')[0]);

// ─────────────────────────────────────────────────────────────────────────
// Posts do X de mentira
// ─────────────────────────────────────────────────────────────────────────

/** 01/12/2026 12:00 UTC (09:00 em Brasília) — o relógio dos testes. */
const NOW_MS = Date.UTC(2026, 11, 1, 12, 0, 0);
const HORA_MS = 3_600_000;
/** A varredura completa de hoje (08:30 UTC), como fica na memória. */
const COMPLETA_DE_HOJE: [string, boolean, string] = [
  new Date(Date.UTC(2026, 11, 1, 8, 30, 0)).toISOString(),
  true,
  "[]",
];
/** A última varredura de ontem em Brasília (01:30 UTC de hoje), de rodízio. */
const RODIZIO_DE_ONTEM: [string, boolean, string] = [
  new Date(Date.UTC(2026, 11, 1, 1, 30, 0)).toISOString(),
  false,
  "[]",
];

/** Id de post (18 dígitos), um por número. */
const idDoPost = (n: number) => `21274748401187${String(1000 + n)}`;
const urlDoPost = (autor: string, n: number) => `https://x.com/${autor}/status/${idDoPost(n)}`;

/**
 * Um vídeo no formato da timeline do fxtwitter, acima da régua do radar. O
 * texto de cada post é feito de palavras só dele (`n`), para o agrupamento por
 * assunto não juntar posts diferentes.
 */
function post(o: {
  n: number;
  autor: string;
  views?: number;
  horas?: number;
  texto?: string;
}) {
  const id = idDoPost(o.n);
  return {
    id,
    url: `https://x.com/${o.autor}/status/${id}`,
    text: o.texto ?? `tema${o.n}a tema${o.n}b tema${o.n}c tema${o.n}d tema${o.n}e`,
    author: { screen_name: o.autor, followers: 250_000 },
    created_timestamp: Math.floor((NOW_MS - (o.horas ?? 3) * HORA_MS) / 1000),
    views: o.views ?? 60_000,
    likes: 900,
    reposts: 120,
    replying_to: null,
    reposted_by: null,
    media: {
      videos: [
        {
          url: `https://video.twimg.com/amplify_video/${id}/vid/avc1/1280x720/clipe.mp4`,
          duration: 48.6,
          type: "video",
        },
      ],
    },
  };
}

const pagina = (...results: unknown[]) => ({ code: 200, results });

/**
 * fxtwitter de mentira: uma página por conta (a varredura) e um post por id (a
 * ponte). Qualquer outra URL — conta sem página, as outras fontes do radar —
 * responde 404.
 */
function fxFalso(o: { paginas?: Record<string, unknown>; posts?: Record<string, unknown> }) {
  return vi.fn(async (url: string | URL | Request) => {
    const s = String(url);
    const perfil = /\/2\/profile\/([^/]+)\/(?:statuses|media)$/.exec(s);
    const daConta = perfil ? o.paginas?.[decodeURIComponent(perfil[1])] : undefined;
    if (daConta) return new Response(JSON.stringify(daConta), { status: 200 });
    const status = /api\.fxtwitter\.com\/status\/(\d+)$/.exec(s);
    const doPost = status ? o.posts?.[status[1]] : undefined;
    if (doPost) {
      return new Response(JSON.stringify({ code: 200, tweet: doPost }), { status: 200 });
    }
    return new Response(JSON.stringify({ code: 404, results: [] }), { status: 404 });
  }) as unknown as typeof fetch;
}

// ─────────────────────────────────────────────────────────────────────────
// O juiz de mentira
// ─────────────────────────────────────────────────────────────────────────

interface Veredito {
  relevant: boolean;
  phrase: string | null;
  note: string | null;
  judgeClass: string | null;
  judgeScore: number | null;
  judged: boolean;
}

const aprovado = (o: Partial<Veredito> = {}): Veredito => ({
  relevant: true,
  phrase: "Esse robô dobra roupa sozinho",
  note: null,
  judgeClass: "demo-visual",
  judgeScore: 8,
  judged: true,
  ...o,
});
const reprovado = (o: Partial<Veredito> = {}): Veredito => ({
  relevant: false,
  // M-181: o juiz escreve a frase mesmo quando reprova.
  phrase: "A empresa anunciou um modelo novo",
  note: "anúncio corporativo, sem demo",
  judgeClass: "anuncio-corporativo",
  judgeScore: 2,
  judged: true,
  ...o,
});
/** Item que o modelo não devolveu: o default por fonte da descoberta aberta. */
const semVeredito = (): Veredito => ({
  relevant: false,
  phrase: null,
  note: null,
  judgeClass: null,
  judgeScore: null,
  judged: false,
});

/** O juiz responde pelo TEXTO do post (a ordem do lote muda com a pré-nota). */
function juizPorTexto(vereditos: Record<string, Veredito>) {
  mockJuiz.mockImplementation(async (candidatos: ReadonlyArray<{ title: string | null }>) =>
    candidatos.map((c) => vereditos[String(c.title)] ?? aprovado())
  );
}

/** O lote que foi ao juiz (as source_url, na ordem) e as opções da chamada. */
const loteDoJuiz = () =>
  (mockJuiz.mock.calls[0][0] as ReadonlyArray<{ sourceUrl: string }>).map((c) => c.sourceUrl);
const opcoesDoJuiz = () => mockJuiz.mock.calls[0][1] as unknown;

// ─────────────────────────────────────────────────────────────────────────
// Arranjo
// ─────────────────────────────────────────────────────────────────────────

/**
 * Envs das tasks, do leitor do X, da régua e dos sinais: o teste parte dos
 * DEFAULTS do código, não do shell de quem roda.
 */
const ENVS = [
  "RADAR_ROUNDS",
  "RADAR_REPLAN_ROUNDS",
  "RADAR_PERSIST_REJECTED",
  "RADAR_JUDGE_V2",
  "RADAR_SIGNALS",
  "VIRAL_RADAR_USER_ID",
  "VIRAL_X_WATCHLIST",
  "VIRAL_X_WATCHLIST_ENABLED",
  "X_TRENDS_ONLY",
  "VIRAL_X_PACE_MS",
  "VIRAL_X_RETRY_DELAY_MS",
  "VIRAL_X_READ_MODE",
  "VIRAL_X_SWEEP_BUDGET_MS",
  "VIRAL_X_ROTATION_BUDGET_MS",
  "VIRAL_X_MAX_ACCOUNTS_PER_SWEEP",
  "VIRAL_X_BANK_PER_SWEEP",
  "VIRAL_X_SWEEP_MEMORY",
  "VIRAL_X_MIN_VIEWS",
  "VIRAL_X_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_VIEWS",
  "VIRAL_X_VIDEO_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_SECONDS",
  "VIRAL_X_VIDEO_MAX_HEIGHT",
  "AGENT_REACH_INGEST_ENABLED",
  "AGENT_REACH_WINDOW_HOURS",
  "BLUESKY_DISCOVERY_ENABLED",
  "MASTODON_DISCOVERY_ENABLED",
  "HN_DISCOVERY_ENABLED",
];

/** X_TRENDS_ONLY=off: a varredura de antes. As fontes abertas ficam desligadas (não são o assunto). */
function regimeDesligado() {
  vi.stubEnv("X_TRENDS_ONLY", "off");
  vi.stubEnv("BLUESKY_DISCOVERY_ENABLED", "0");
  vi.stubEnv("MASTODON_DISCOVERY_ENABLED", "0");
  vi.stubEnv("HN_DISCOVERY_ENABLED", "0");
}

beforeEach(() => {
  vi.resetModules();
  executar.mockReset();
  banco();
  mockJuiz.mockReset();
  mockJuiz.mockImplementation(async (candidatos: readonly unknown[]) =>
    candidatos.map(() => aprovado())
  );
  mockPauta.mockReset();
  mockPauta.mockResolvedValue({ id: "run_pauta" });
  mockReposicao.mockReset();
  mockReposicao.mockResolvedValue({ id: "run_reposicao" });
  mockTriggerAndWait.mockReset();
  mockTriggerAndWait.mockResolvedValue({ ok: true, id: "run_varredura", output: { enabled: true } });
  for (const fn of Object.values(mockLogger)) fn.mockReset();
  for (const nome of ENVS) vi.stubEnv(nome, "");
  // O dono do radar, a leitura sem pausas e o banco de contas desligado.
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  vi.stubEnv("VIRAL_X_BANK_PER_SWEEP", "0");
  vi.stubEnv("VIRAL_X_PACE_MS", "0");
  vi.stubEnv("VIRAL_X_RETRY_DELAY_MS", "0");
  // As tasks leem o relógio de verdade: a data fica fixa (os timers seguem reais).
  vi.useFakeTimers({ toFake: ["Date"], now: NOW_MS });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const RAIZ = process.cwd();
/** O arquivo com fim de linha "\n" (no Windows o git entrega "\r\n"). */
const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
/** O arquivo sem as linhas que são só comentário. */
const codigo = (rel: string) =>
  ler(rel)
    .split("\n")
    .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
    .join("\n");

// ═════════════════════════════════════════════════════════════════════════
// As peças puras
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1d) — a fila da varredura pela pré-nota (radar-prescore.ts)", () => {
  const c = (nome: string, preScore: number | undefined, score = 0) => ({
    nome,
    score,
    ...(preScore === undefined ? {} : { sinais: { preScore } }),
  });

  it("ordenarPorPreScore: da maior pré-nota para a menor, sem mexer na lista recebida", () => {
    const lista = [c("b", 2.1), c("a", 4.4), c("c", 0.3)];
    expect(ordenarPorPreScore(lista).map((x) => x.nome)).toEqual(["a", "b", "c"]);
    expect(lista.map((x) => x.nome)).toEqual(["b", "a", "c"]);
  });

  it("no empate de pré-nota vale o score cru; no empate total fica a ordem em que vieram", () => {
    const lista = [c("poucas", 3, 10_000), c("muitas", 3, 90_000), c("x", 1, 5), c("y", 1, 5)];
    expect(ordenarPorPreScore(lista).map((x) => x.nome)).toEqual(["muitas", "poucas", "x", "y"]);
  });

  it("candidato sem sinais (fonte que não mede) fica depois de qualquer um que os tenha — mesmo com pré-nota 0", () => {
    const lista = [c("youtube", undefined, 900_000), c("x-sem-views", 0, 0), c("x", 2.5, 40_000)];
    expect(ordenarPorPreScore(lista).map((x) => x.nome)).toEqual(["x", "x-sem-views", "youtube"]);
    // Pré-nota que não é número conta como ausente.
    expect(compararPorPreScore(c("a", Number.NaN, 1), c("b", 0, 0))).toBeLessThan(0);
  });

  it("compararPorPreScore: positivo quando o 1º vale mais, negativo quando vale menos, 0 no empate", () => {
    expect(compararPorPreScore(c("a", 4), c("b", 3))).toBeGreaterThan(0);
    expect(compararPorPreScore(c("a", 3), c("b", 4))).toBeLessThan(0);
    expect(compararPorPreScore(c("a", 3, 7), c("b", 3, 7))).toBe(0);
    // Score torto não vira NaN (um NaN no comparador bagunça a ordenação inteira).
    expect(compararPorPreScore(c("a", 3, Number.NaN), c("b", 3, 0))).toBe(0);
  });
});

describe("Fase 14 (1d) — groupByTopic com comparador opcional (topic-overlap.ts)", () => {
  const TEMA = "NVIDIA Jensen Huang coalizão modelos abertos";
  const velho = { title: TEMA, score: 300_000, sourceUrl: "u/velho", sinais: { preScore: 3.9 } };
  const novo = { title: `${TEMA} hoje`, score: 60_000, sourceUrl: "u/novo", sinais: { preScore: 4.5 } };

  it("sem comparador vale o maior score, como antes", () => {
    const { winners, dismissed } = groupByTopic([novo, velho]);
    expect(winners).toEqual([velho]);
    expect(dismissed.map((d) => d.candidate)).toEqual([novo]);
    expect(dismissed[0].winnerUrl).toBe("u/velho");
  });

  it("com o comparador da pré-nota, fica o que está estourando agora — em qualquer ordem de chegada", () => {
    for (const lista of [
      [velho, novo],
      [novo, velho],
    ]) {
      const { winners, dismissed } = groupByTopic(lista, compararPorPreScore);
      expect(winners).toEqual([novo]);
      expect(dismissed.map((d) => d.candidate)).toEqual([velho]);
      expect(dismissed[0].winnerUrl).toBe("u/novo");
    }
  });

  it("no empate do comparador fica quem já estava no grupo", () => {
    const gemeo = { ...velho, sourceUrl: "u/gemeo" };
    expect(groupByTopic([velho, gemeo], () => 0).winners).toEqual([velho]);
    expect(groupByTopic([gemeo, velho], () => 0).winners).toEqual([gemeo]);
  });

  it("assuntos diferentes não se comparam: os dois ficam", () => {
    const outro = { title: "Robô humanoide dobra roupa sozinho", score: 1, sourceUrl: "u/outro" };
    expect(groupByTopic([velho, outro], compararPorPreScore).winners).toEqual([velho, outro]);
  });
});

describe("Fase 14 (1d) — o motivo do reprovado e a rodada do cron (viral-radar.ts)", () => {
  it("judgeRejectedFailReason: 'reprovado pelo juiz: <nota>'; sem nota, a classe; sem as duas, diz que não houve motivo", () => {
    expect(JUDGE_REJECTED_FAIL_PREFIX).toBe("reprovado pelo juiz");
    expect(judgeRejectedFailReason("  anúncio sem demo ")).toBe(
      "reprovado pelo juiz: anúncio sem demo"
    );
    expect(judgeRejectedFailReason("anúncio sem demo", "anuncio-corporativo")).toBe(
      "reprovado pelo juiz: anúncio sem demo"
    );
    expect(judgeRejectedFailReason(null, "pessoa-falando")).toBe(
      "reprovado pelo juiz: classe pessoa-falando"
    );
    expect(judgeRejectedFailReason("   ", " ")).toBe("reprovado pelo juiz: sem motivo informado");
    expect(judgeRejectedFailReason(undefined)).toBe("reprovado pelo juiz: sem motivo informado");
    // Tem teto (a nota do juiz já vem cortada; isto é guarda contra payload absurdo).
    expect(judgeRejectedFailReason("x".repeat(5_000))).toHaveLength(400);
    // E nunca se confunde com o expirado, que SEGUE contando como material.
    expect(judgeRejectedFailReason("expirado")).not.toBe(EXPIRED_FAIL_REASON);
  });

  it("radarRoundOf: só a hora das 08 UTC é a principal; as outras cinco do cron são extras", () => {
    const as = (h: number, min = 30) => new Date(Date.UTC(2026, 11, 1, h, min, 0));
    expect(RADAR_MAIN_ROUND_UTC_HOUR).toBe(8);
    expect(RADAR_ROUND_UTC_HOURS.map((h) => radarRoundOf(as(h)))).toEqual([
      "extra",
      "principal",
      "extra",
      "extra",
      "extra",
      "extra",
    ]);
    // É a hora do AGENDAMENTO que vale, em UTC.
    expect(radarRoundOf(as(8, 0))).toBe("principal");
    expect(radarRoundOf(as(8, 59))).toBe("principal");
    expect(radarRoundOf(as(7, 59))).toBe("extra");
    expect(radarRoundOf(as(9, 0))).toBe("extra");
    expect(radarRoundOf(as(20))).toBe("extra");
  });

  it("sem horário válido a rodada é 'extra' (na dúvida, a que pode ser desligada)", () => {
    expect(radarRoundOf(undefined)).toBe("extra");
    expect(radarRoundOf(null)).toBe("extra");
    expect(radarRoundOf(new Date(Number.NaN))).toBe("extra");
    expect(radarRoundOf("2026-12-01T08:30:00Z" as unknown as Date)).toBe("extra");
  });
});

// ═════════════════════════════════════════════════════════════════════════
// A task da varredura
// ═════════════════════════════════════════════════════════════════════════

// O primeiro import da task (o Drizzle, o leitor do X…) passa dos 5 s padrão
// do Vitest numa máquina ocupada — mesmo motivo do tempo maior em
// radar-signals.test.ts.
describe("Fase 14 (1d) — a fila pela pré-nota ANTES do teto de 20 por varredura", { timeout: 60_000 }, () => {
  /** 5 sementes (autor confiável), 5 vídeos em cada: 25 achados para 20 vagas. */
  const CONTAS = ["OpenAI", "AnthropicAI", "GoogleDeepMind", "xai", "MistralAI"];
  /** Views do post n: crescem na ordem da lista — a ÚLTIMA conta tem os melhores. */
  const viewsDoPost = (n: number) => 10_000 + n * 1_000;
  const PAGINAS = Object.fromEntries(
    CONTAS.map((conta, a) => [
      conta,
      pagina(
        ...[0, 1, 2, 3, 4].map((k) => post({ n: a * 5 + k, autor: conta, views: viewsDoPost(a * 5 + k) }))
      ),
    ])
  );
  const urlDe = (n: number) => urlDoPost(CONTAS[Math.floor(n / 5)], n);

  beforeEach(() => {
    vi.stubEnv("VIRAL_X_WATCHLIST", CONTAS.join(","));
    vi.stubGlobal("fetch", fxFalso({ paginas: PAGINAS }));
  });

  it("25 achados: o juiz recebe os 20 de maior pré-nota, do melhor para o pior — quem fica de fora são os 5 piores, não a última conta lida", async () => {
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, xWatchlistFound: 25, inserted: 20 });

    // Mesma idade e mesmo autor por página (razão 1): a pré-nota cresce com as views.
    const esperado = Array.from({ length: 20 }, (_, i) => urlDe(24 - i));
    expect(mockJuiz).toHaveBeenCalledTimes(1);
    expect(loteDoJuiz()).toEqual(esperado);
    // A última conta lida (a de mais views) entrou INTEIRA; a 1ª ficou de fora.
    expect(loteDoJuiz().filter((u) => u.includes("/MistralAI/"))).toHaveLength(5);
    expect(loteDoJuiz().filter((u) => u.includes("/OpenAI/"))).toHaveLength(0);
    // E os candidatos são gravados nessa ordem.
    expect(candidatosGravados().map((g) => g.source_url)).toEqual(esperado);
    expect(telemetria()).toMatchObject({ found: 25, rejected_judge: 0, inserted: 20 });
  });

  it("X_TRENDS_ONLY=off: a ordem é a de antes — a da lista de contas — e o teto corta a última conta lida", async () => {
    regimeDesligado();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, xWatchlistFound: 25, inserted: 20 });
    expect(loteDoJuiz()).toEqual(Array.from({ length: 20 }, (_, n) => urlDe(n)));
    expect(loteDoJuiz().filter((u) => u.includes("/MistralAI/"))).toHaveLength(0);
  });

  it("é a PRÉ-NOTA que ordena, não as views: o vídeo de 2 horas passa na frente do de 40 horas com 5 vezes mais views", async () => {
    const velho = post({ n: 90, autor: "OpenAI", views: 300_000, horas: 40 });
    const novo = post({ n: 91, autor: "OpenAI", views: 60_000, horas: 2 });
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal("fetch", fxFalso({ paginas: { OpenAI: pagina(velho, novo) } }));
    await rodarVarredura();
    expect(loteDoJuiz()).toEqual([urlDoPost("OpenAI", 91), urlDoPost("OpenAI", 90)]);
  });

  it("…e com X_TRENDS_ONLY=off esse par segue na ordem da página", async () => {
    regimeDesligado();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const velho = post({ n: 90, autor: "OpenAI", views: 300_000, horas: 40 });
    const novo = post({ n: 91, autor: "OpenAI", views: 60_000, horas: 2 });
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal("fetch", fxFalso({ paginas: { OpenAI: pagina(velho, novo) } }));
    await rodarVarredura();
    expect(loteDoJuiz()).toEqual([urlDoPost("OpenAI", 90), urlDoPost("OpenAI", 91)]);
  });

  it("dois posts sobre o MESMO assunto: no regime do dono fica o de maior pré-nota; fora dele, o de mais views (como antes)", async () => {
    const ASSUNTO = "NVIDIA Jensen Huang coalizão modelos abertos anúncio";
    const velho = post({ n: 92, autor: "OpenAI", views: 300_000, horas: 40, texto: ASSUNTO });
    const novo = post({ n: 93, autor: "OpenAI", views: 60_000, horas: 2, texto: `${ASSUNTO} hoje` });
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal("fetch", fxFalso({ paginas: { OpenAI: pagina(velho, novo) } }));
    await rodarVarredura();
    expect(loteDoJuiz()).toEqual([urlDoPost("OpenAI", 93)]);

    vi.resetModules();
    mockJuiz.mockClear();
    regimeDesligado();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await rodarVarredura();
    expect(loteDoJuiz()).toEqual([urlDoPost("OpenAI", 92)]);
  });
});

describe("Fase 14 (1d) — o reprovado pelo juiz fica gravado, como dispensado", { timeout: 60_000 }, () => {
  const A = "robô humanoide dobra camisetas sozinho demonstração";
  const B = "empresa anuncia parceria estratégica corporativa trimestral";
  const C = "terceiro vídeo qualquer sobre chips fotônicos experimentais";
  const URL_A = urlDoPost("OpenAI", 1);
  const URL_B = urlDoPost("OpenAI", 2);
  const URL_C = urlDoPost("OpenAI", 3);

  beforeEach(() => {
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal(
      "fetch",
      fxFalso({
        paginas: {
          OpenAI: pagina(
            post({ n: 1, autor: "OpenAI", texto: A, views: 90_000 }),
            post({ n: 2, autor: "OpenAI", texto: B, views: 60_000 }),
            post({ n: 3, autor: "OpenAI", texto: C, views: 30_000 })
          ),
        },
      })
    );
    // A aprovado, B reprovado pelo juiz, C sem veredito (o modelo não o devolveu).
    juizPorTexto({ [A]: aprovado(), [B]: reprovado(), [C]: semVeredito() });
  });

  it("caminho feliz: o aprovado entra como 'new' com a frase; o reprovado, como 'dismissed' com o motivo e SEM frase; o item sem veredito não é gravado", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({
      enabled: true,
      xWatchlistFound: 3,
      inserted: 1,
      rejectedPersisted: 1,
    });
    // No regime do dono o lote vai ao juiz da descoberta.
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: true });

    const gravados = candidatosGravados();
    expect(gravados.map((g) => g.source_url)).toEqual([URL_A, URL_B]);
    expect(gravados[0]).toEqual({
      user_id: DONO,
      source_platform: "x",
      source_url: URL_A,
      video_url: expect.stringContaining("video.twimg.com"),
      audio_url: null,
      title: A,
      author: "@OpenAI",
      score: 90_000,
      thumbnail_url: null,
      suggested_phrase: "Esse robô dobra roupa sozinho",
      status: "new",
    });
    // O reprovado: mesmos dados do post, dispensado, com o motivo — e nenhuma
    // frase nem nota de painel (suggested_phrase e judge_note ficam vazias).
    expect(gravados[1]).toEqual({
      user_id: DONO,
      source_platform: "x",
      source_url: URL_B,
      video_url: expect.stringContaining("video.twimg.com"),
      audio_url: null,
      title: B,
      author: "@OpenAI",
      score: 60_000,
      thumbnail_url: null,
      status: "dismissed",
      fail_reason: "reprovado pelo juiz: anúncio corporativo, sem demo",
    });
    // O MESMO ON CONFLICT DO NOTHING dos aprovados: linha que já existe não é regravada.
    for (const c of comecamCom('insert into "viral_candidates" ')) {
      expect(c.sql).toMatch(/ on conflict do nothing returning "id"$/);
    }
    // A telemetria segue contando como rejeitado tudo o que não entrou (B e C).
    expect(telemetria()).toMatchObject({ found: 3, rejected_judge: 2, inserted: 1 });
    expect(aviso).not.toHaveBeenCalled();
  });

  it("classe e nota do juiz vão para a tabela de apoio — do aprovado e do reprovado, junto com os sinais da leitura", async () => {
    await rodarVarredura();
    const sinais = sinaisGravados();
    expect(sinais).toHaveLength(2);
    expect(sinais[0]).toEqual({
      candidate_id: idPorUrl.get(URL_A),
      source_handle: "OpenAI",
      posted_at: new Date(NOW_MS - 3 * HORA_MS).toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      views_first: 90_000,
      likes_first: 900,
      sampled_first_at: new Date(NOW_MS).toISOString(),
      views_last: 90_000,
      likes_last: 900,
      sampled_last_at: new Date(NOW_MS).toISOString(),
      vph: 30_000,
      author_ratio: 1,
      pre_score: expect.closeTo(Math.log10(30_001), 9),
      judge_class: "demo-visual",
      judge_score: 8,
    });
    expect(sinais[1]).toMatchObject({
      candidate_id: idPorUrl.get(URL_B),
      source_handle: "OpenAI",
      views_first: 60_000,
      vph: 20_000,
      judge_class: "anuncio-corporativo",
      judge_score: 2,
    });
    // Cada linha de sinais é gravada logo depois do candidato dela (a FK aponta para ele).
    const ordem = consultas()
      .map((c) => c.sql)
      .filter((s) => s.startsWith("insert into"))
      .map((s) => /^insert into "(\w+)"/.exec(s)?.[1]);
    expect(ordem.filter((t) => t === "viral_candidates" || t === "viral_candidate_signals")).toEqual([
      "viral_candidates",
      "viral_candidate_signals",
      "viral_candidates",
      "viral_candidate_signals",
    ]);
  });

  it("juiz de antes (sem classe e sem nota na resposta): os sinais da leitura são gravados sem as duas colunas", async () => {
    juizPorTexto({
      [A]: aprovado({ judgeClass: null, judgeScore: null }),
      [B]: reprovado({ judgeClass: null, judgeScore: null, note: null }),
      [C]: semVeredito(),
    });
    await rodarVarredura();
    const sinais = sinaisGravados();
    expect(sinais).toHaveLength(2);
    for (const linha of sinais) {
      expect(linha).not.toHaveProperty("judge_class");
      expect(linha).not.toHaveProperty("judge_score");
      expect(linha).toHaveProperty("pre_score");
    }
    // Sem nota e sem classe, o motivo diz que não houve.
    expect(candidatosGravados()[1].fail_reason).toBe("reprovado pelo juiz: sem motivo informado");
  });

  it("juiz CAÍDO: nada é gravado — nem aprovado, nem reprovado; a descoberta aberta volta na próxima varredura", async () => {
    mockJuiz.mockRejectedValue(new Error("429 RESOURCE_EXHAUSTED"));
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, inserted: 0, rejectedPersisted: 0 });
    expect(candidatosGravados()).toEqual([]);
    expect(sinaisGravados()).toEqual([]);
    expect(telemetria()).toMatchObject({ rejected_judge: 3, inserted: 0 });
  });

  it("juiz que devolve menos vereditos que o lote: o item sem veredito não é aprovado nem gravado", async () => {
    mockJuiz.mockImplementation(async (cands: readonly unknown[]) =>
      cands.slice(0, 1).map(() => aprovado())
    );
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new"]);
  });

  it("o reprovado já existia (o INSERT não devolve linha): nada é regravado — nem a linha, nem os sinais dela", async () => {
    banco({ conflito: [URL_B] });
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    // A consulta foi feita com ON CONFLICT DO NOTHING, e é só.
    expect(candidatosGravados().map((g) => g.source_url)).toEqual([URL_A, URL_B]);
    expect(sinaisGravados().map((s) => s.candidate_id)).toEqual([idPorUrl.get(URL_A)]);
    expect(consultas().some((c) => /^update /.test(c.sql))).toBe(false);
  });

  it("o reprovado gravado entra no dedup: na varredura seguinte ele NÃO volta ao juiz", async () => {
    // O que a 1ª varredura deixou no banco de dados: A ('new') e B ('dismissed').
    banco({ conhecidas: [URL_A, URL_B] });
    await rodarVarredura();
    expect(loteDoJuiz()).toEqual([URL_C]);
  });

  it("RADAR_PERSIST_REJECTED=off: o reprovado não é gravado, como antes — e o aprovado entra do mesmo jeito", async () => {
    await rodarVarredura();
    const ligada = consultas();

    executar.mockClear();
    vi.resetModules();
    vi.stubEnv("RADAR_PERSIST_REJECTED", "off");
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    expect(candidatosGravados().map((g) => [g.source_url, g.status])).toEqual([[URL_A, "new"]]);
    expect(sinaisGravados()).toHaveLength(1);
    // As MESMAS consultas da flag ligada, menos as duas do reprovado.
    const doReprovado = (c: Consulta) =>
      c.params.includes(URL_B) || c.params.includes(idPorUrl.get(URL_B) ?? uuid(2));
    expect(consultas().map((c) => c.sql)).toEqual(
      ligada.filter((c) => !doReprovado(c)).map((c) => c.sql)
    );
    expect(ligada.filter(doReprovado)).toHaveLength(2);
  });

  it("X_TRENDS_ONLY=off: juiz de antes (sem o modo da descoberta) e reprovado não gravado", async () => {
    regimeDesligado();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const resultado = await rodarVarredura();
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: false });
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    expect(candidatosGravados().map((g) => [g.source_url, g.status])).toEqual([[URL_A, "new"]]);
  });

  it("sem a tabela de apoio (migration 0024 não aplicada): aprovado e reprovado entram do mesmo jeito, com um aviso só", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ sinaisErro: semTabelaDeSinais() });
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, rejectedPersisted: 1 });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new", "dismissed"]);
    // A falha dos sinais não é falha do candidato…
    const avisosDaTask = mockLogger.warn.mock.calls.map((c) => String(c[0]));
    expect(avisosDaTask.filter((a) => /insert de candidato|gravação do reprovado/.test(a))).toEqual([]);
    // …e a varredura vai até o fim: pauta disparada e telemetria gravada.
    expect(mockPauta).toHaveBeenCalledTimes(1);
    expect(comecamCom('insert into "radar_runs" ')).toHaveLength(1);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
  });

  it("erro ao gravar o reprovado não derruba a varredura: avisa e segue", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const original = executar.getMockImplementation()!;
    executar.mockImplementation(async (sql: string, params: unknown[]) => {
      if (sql.startsWith('insert into "viral_candidates" ') && params.includes("dismissed")) {
        throw new Error("conexão caiu");
      }
      return original(sql, params);
    });
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, rejectedPersisted: 0 });
    expect(
      mockLogger.warn.mock.calls.map((c) => String(c[0])).filter((a) => a.includes("reprovado"))
    ).toEqual(["discover-viral-clips: gravação do reprovado pelo juiz falhou"]);
    expect(comecamCom('insert into "radar_runs" ')).toHaveLength(1);
  });

  it("o reprovado NÃO vira oferta: o teto de 'new' vivos só lê status 'new', e o motivo dele não é o do expirado", async () => {
    await rodarVarredura();
    const [teto] = comecamCom('select "id" from "viral_candidates" ');
    expect(teto.sql).toContain('"viral_candidates"."status" = $2');
    expect(teto.params).toEqual([DONO, "new"]);
    expect(candidatosGravados()[1].fail_reason).not.toBe(EXPIRED_FAIL_REASON);
  });
});

describe("Fase 14 (1d) — a pauta de comentários só sai da varredura completa do dia e do 'Vasculhar agora'", { timeout: 60_000 }, () => {
  beforeEach(() => {
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal("fetch", fxFalso({ paginas: { OpenAI: pagina(post({ n: 1, autor: "OpenAI" })) } }));
  });

  /** A linha de log do leitor do X que diz o tipo da varredura. */
  const tipoDaVarredura = () => {
    const linha = vi
      .mocked(console.log)
      .mock.calls.map((c) => String(c[0]))
      .find((l) => l.startsWith("[x-watchlist] varredura "));
    return linha?.includes("varredura completa") ? "completa" : linha ? "rodizio" : null;
  };

  it.each<[string, Record<string, unknown>, Banco, "completa" | "rodizio", boolean]>([
    // ── Com a memória de pé ──
    ["rodada principal, 1ª varredura do dia", { trigger: "cron", rodada: "principal" }, { memoria: [RODIZIO_DE_ONTEM] }, "completa", true],
    ["hora extra, a completa de hoje já rodou", { trigger: "cron", rodada: "extra" }, { memoria: [COMPLETA_DE_HOJE] }, "rodizio", false],
    ["guarda diária, a completa de hoje já rodou", { trigger: "guard", seedOffset: 1 }, { memoria: [COMPLETA_DE_HOJE] }, "rodizio", false],
    ["'Vasculhar agora' do painel (payload vazio), mesmo depois da completa", {}, { memoria: [COMPLETA_DE_HOJE] }, "completa", true],
    // A das 08:30 não rodou: a 1ª hora extra do dia É a varredura completa — e leva a pauta.
    ["hora extra, mas a completa de hoje NÃO rodou", { trigger: "cron", rodada: "extra" }, { memoria: [RODIZIO_DE_ONTEM] }, "completa", true],
    // ── Sem a tabela da memória (migration 0025 não aplicada) ──
    ["rodada principal, sem a tabela da memória", { trigger: "cron", rodada: "principal" }, { memoria: semTabelaDeMemoria() }, "completa", true],
    ["hora extra, sem a tabela da memória", { trigger: "cron", rodada: "extra" }, { memoria: semTabelaDeMemoria() }, "rodizio", false],
    ["guarda diária, sem a tabela da memória (como antes: completa)", { trigger: "guard", seedOffset: 1 }, { memoria: semTabelaDeMemoria() }, "completa", true],
    ["'Vasculhar agora', sem a tabela da memória", { trigger: "manual" }, { memoria: semTabelaDeMemoria() }, "completa", true],
  ])("%s", async (_caso, payload, noBanco, tipo, disparaPauta) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    banco(noBanco);
    const resultado = await rodarVarredura(payload);
    expect(resultado).toMatchObject({ enabled: true, inserted: 1 });
    expect(tipoDaVarredura()).toBe(tipo);
    expect(mockPauta).toHaveBeenCalledTimes(disparaPauta ? 1 : 0);
    expect(resultado.commentAgendaRunId).toBe(disparaPauta ? "run_pauta" : null);
  });

  it("um dia inteiro, com a memória: 6 horas de cron e a guarda → UMA varredura completa e UMA pauta", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // A memória de verdade: o que uma varredura grava, a seguinte lê.
    const linhas: Array<[string, boolean, string]> = [RODIZIO_DE_ONTEM];
    const original = executar.getMockImplementation()!;
    executar.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/ from "x_watchlist_sweeps" /.test(sql)) return { rows: linhas };
      if (sql.startsWith('insert into "x_watchlist_sweeps" ')) {
        const linha = lerInsert({ sql, params });
        linhas.push([String(linha.ran_at), Boolean(linha.full_sweep), String(linha.pending)]);
        return { rows: [] };
      }
      return original(sql, params);
    });
    const tipos: Array<string | null> = [];
    // 08:30 (principal), 11:00 (guarda), 12:30, 16:30, 19:30, 22:30 e 01:30 UTC
    // do dia seguinte — que ainda é o mesmo dia de Brasília (22:30).
    const rodadas: Array<[number, Record<string, unknown>]> = [
      [8.5, { trigger: "cron", rodada: "principal" }],
      [11, { trigger: "guard", seedOffset: 1 }],
      [12.5, { trigger: "cron", rodada: "extra" }],
      [16.5, { trigger: "cron", rodada: "extra" }],
      [19.5, { trigger: "cron", rodada: "extra" }],
      [22.5, { trigger: "cron", rodada: "extra" }],
      [25.5, { trigger: "cron", rodada: "extra" }],
    ];
    for (const [hora, payload] of rodadas) {
      vi.setSystemTime(Date.UTC(2026, 11, 1, 0, 0, 0) + hora * HORA_MS);
      vi.mocked(console.log).mockClear();
      vi.resetModules();
      await rodarVarredura(payload);
      tipos.push(tipoDaVarredura());
    }
    expect(tipos).toEqual(["completa", "rodizio", "rodizio", "rodizio", "rodizio", "rodizio", "rodizio"]);
    expect(mockPauta).toHaveBeenCalledTimes(1);
  });

  it("VIRAL_X_SWEEP_MEMORY=off: a principal é completa e leva a pauta; a hora extra é de rodízio e não leva", async () => {
    vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off");
    await rodarVarredura({ trigger: "cron", rodada: "principal" });
    expect(tipoDaVarredura()).toBe("completa");
    expect(mockPauta).toHaveBeenCalledTimes(1);

    vi.mocked(console.log).mockClear();
    vi.resetModules();
    await rodarVarredura({ trigger: "cron", rodada: "extra" });
    expect(tipoDaVarredura()).toBe("rodizio");
    expect(mockPauta).toHaveBeenCalledTimes(1);
    // Com a memória desligada a tabela dela nem é tocada.
    expect(consultas().some((c) => c.sql.includes("x_watchlist_sweeps"))).toBe(false);
  });

  it("fonte X desligada (VIRAL_X_WATCHLIST_ENABLED=0): sem leitura, a pauta sai de toda execução menos da hora extra do cron — como era antes", async () => {
    vi.stubEnv("VIRAL_X_WATCHLIST_ENABLED", "0");
    const dispara = async (payload: Record<string, unknown>) => {
      mockPauta.mockClear();
      vi.resetModules();
      await rodarVarredura(payload);
      return mockPauta.mock.calls.length;
    };
    expect(await dispara({ trigger: "cron", rodada: "principal" })).toBe(1);
    expect(await dispara({ trigger: "guard", seedOffset: 1 })).toBe(1);
    expect(await dispara({})).toBe(1);
    expect(await dispara({ trigger: "cron", rodada: "extra" })).toBe(0);
    expect(tipoDaVarredura()).toBeNull();
  });

  it("falha no disparo da pauta não derruba a varredura (como antes)", async () => {
    mockPauta.mockRejectedValue(new Error("fila cheia"));
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, commentAgendaRunId: null });
    expect(comecamCom('insert into "radar_runs" ')).toHaveLength(1);
  });

  it("a rodada só vale no gatilho do cron: guarda ou painel com 'extra' no payload não viram hora extra", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ memoria: semTabelaDeMemoria() });
    await rodarVarredura({ trigger: "guard", rodada: "extra" });
    expect(tipoDaVarredura()).toBe("completa");
    expect(mockPauta).toHaveBeenCalledTimes(1);
  });

  // Revisão do 1d — o dedup (sem try/catch) era lido DEPOIS da leitura do X,
  // e a memória é gravada no fim da leitura: um erro passageiro do banco de
  // dados no dedup derrubava a tentativa com a "completa de hoje" já gravada.
  // A repetição do Trigger.dev virava rodízio e o dia ficava sem pauta (a
  // guarda, com a memória, também é de rodízio).
  it("erro passageiro do banco de dados no dedup da rodada principal: a tentativa cai ANTES de ler o X e de gravar a memória — a repetição é a completa e monta a pauta", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // A memória de verdade: o que uma varredura grava, a seguinte lê.
    const linhas: Array<[string, boolean, string]> = [RODIZIO_DE_ONTEM];
    let quedas = 1;
    const original = executar.getMockImplementation()!;
    executar.mockImplementation(async (sql: string, params: unknown[]) => {
      if (/ from "x_watchlist_sweeps" /.test(sql)) return { rows: linhas };
      if (sql.startsWith('insert into "x_watchlist_sweeps" ')) {
        const linha = lerInsert({ sql, params });
        linhas.push([String(linha.ran_at), Boolean(linha.full_sweep), String(linha.pending)]);
        return { rows: [] };
      }
      if (sql.startsWith('select "source_url" from "viral_candidates" ') && quedas-- > 0) {
        throw new Error("Connection terminated unexpectedly");
      }
      return original(sql, params);
    });
    const principal = { trigger: "cron", rodada: "principal" };

    // 1ª tentativa: o banco de dados cai no dedup (o Drizzle embrulha o erro do driver).
    await expect(rodarVarredura(principal)).rejects.toMatchObject({
      message: expect.stringMatching(/^Failed query: select "source_url" from "viral_candidates" /),
      cause: expect.objectContaining({ message: "Connection terminated unexpectedly" }),
    });
    expect(linhas).toEqual([RODIZIO_DE_ONTEM]);
    expect(tipoDaVarredura()).toBeNull();
    expect(mockJuiz).not.toHaveBeenCalled();
    expect(mockPauta).not.toHaveBeenCalled();

    // A repetição do Trigger.dev: a completa de hoje não ficou gravada.
    vi.resetModules();
    vi.mocked(console.log).mockClear();
    const resultado = await rodarVarredura(principal);
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, commentAgendaRunId: "run_pauta" });
    expect(tipoDaVarredura()).toBe("completa");
    expect(mockPauta).toHaveBeenCalledTimes(1);
    expect(linhas.slice(1).map(([, completa]) => completa)).toEqual([true]);
  });
});

describe("Fase 14 (1d, revisão) — banco de dados fora do ar: a varredura cai em milissegundos, sem ler fonte nenhuma", { timeout: 60_000 }, () => {
  let fetchDasFontes: typeof fetch;

  beforeEach(() => {
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    fetchDasFontes = fxFalso({ paginas: { OpenAI: pagina(post({ n: 1, autor: "OpenAI" })) } });
    vi.stubGlobal("fetch", fetchDasFontes);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  // Antes cada tentativa lia o X inteiro (até 300 s na completa, 150 s no
  // rodízio) e só então caía no dedup: com as repetições do Trigger.dev (3 da
  // task × 3 da casca) e as 6 rodadas, até 54 leituras do X num dia.
  it.each<[string, () => void]>([
    ["no regime do dono", () => {}],
    // Fora dele, nem o Reddit (que é sempre lido) nem o YouTube são buscados.
    ["com X_TRENDS_ONLY=off", regimeDesligado],
  ])("%s: só a consulta do dedup é tentada — nada de fonte, juiz, memória, pauta ou telemetria", async (_caso, regime) => {
    regime();
    executar.mockRejectedValue(new Error("connect ECONNREFUSED"));
    // A tentativa cai no dedup (o Drizzle embrulha o erro do driver).
    await expect(rodarVarredura()).rejects.toMatchObject({
      message: expect.stringMatching(/^Failed query: select "source_url" from "viral_candidates" /),
      cause: expect.objectContaining({ message: "connect ECONNREFUSED" }),
    });
    expect(fetchDasFontes).not.toHaveBeenCalled();
    expect(mockJuiz).not.toHaveBeenCalled();
    expect(mockPauta).not.toHaveBeenCalled();
    expect(consultas().map((c) => c.sql)).toEqual([
      expect.stringMatching(/^select "source_url" from "viral_candidates" /),
    ]);
  });

  it("com o banco de dados de pé, o dedup continua valendo: o post já conhecido não volta ao juiz", async () => {
    banco({ conhecidas: [urlDoPost("OpenAI", 1)] });
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, xWatchlistFound: 1, inserted: 0 });
    expect(mockJuiz).not.toHaveBeenCalled();
    // E a consulta do dedup é a primeira — antes da memória do X e de tudo o mais.
    expect(consultas()[0].sql).toMatch(/^select "source_url" from "viral_candidates" /);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// A casca do cron
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1d) — o cron da descoberta: 6 horas num schedule só, com a flag RADAR_ROUNDS", { timeout: 60_000 }, () => {
  const as = (h: number) => new Date(Date.UTC(2026, 11, 1, h, 30, 0));
  const EXTRAS = RADAR_ROUND_UTC_HOURS.filter((h) => h !== RADAR_MAIN_ROUND_UTC_HOUR);
  let fetchDoX: typeof fetch;

  beforeEach(() => {
    fetchDoX = fxFalso({});
    vi.stubGlobal("fetch", fetchDoX);
  });

  it("o cron é o da especificação, e as horas dele são as que o motor conhece", async () => {
    const { discoverViralClipsTask } = await import("../../../trigger/discover-viral-clips.js");
    const cron = (discoverViralClipsTask as unknown as { cron: string }).cron;
    expect(cron).toBe("30 1,8,12,16,19,22 * * *");
    const [minuto, horas, ...resto] = cron.split(" ");
    expect(minuto).toBe("30");
    expect(horas.split(",").map(Number)).toEqual([...RADAR_ROUND_UTC_HOURS]);
    expect(resto).toEqual(["*", "*", "*"]);
    expect(RADAR_ROUND_UTC_HOURS).toContain(RADAR_MAIN_ROUND_UTC_HOUR);
    expect(EXTRAS).toHaveLength(5);
  });

  it("08:30 UTC: dispara a task de trabalho como rodada PRINCIPAL e devolve o resultado dela", async () => {
    expect(await rodarCron(as(8))).toEqual({ enabled: true });
    expect(mockTriggerAndWait).toHaveBeenCalledTimes(1);
    expect(mockTriggerAndWait).toHaveBeenCalledWith({ trigger: "cron", rodada: "principal" });
  });

  it("horas extras, no regime do dono e com a flag no default (ligada): disparam a task de trabalho como rodada EXTRA", async () => {
    for (const h of EXTRAS) await rodarCron(as(h));
    expect(mockTriggerAndWait.mock.calls.map((c) => c[0])).toEqual(
      EXTRAS.map(() => ({ trigger: "cron", rodada: "extra" }))
    );
  });

  it("RADAR_ROUNDS=off: só a das 08:30 trabalha — as outras retornam sem disparar nada, sem ler o X e sem tocar o banco de dados", async () => {
    vi.stubEnv("RADAR_ROUNDS", "off");
    for (const h of EXTRAS) {
      expect(await rodarCron(as(h))).toEqual({ enabled: false, skipped: true, rodada: "extra" });
    }
    expect(mockTriggerAndWait).not.toHaveBeenCalled();
    expect(executar).not.toHaveBeenCalled();
    expect(fetchDoX).not.toHaveBeenCalled();
    expect(mockPauta).not.toHaveBeenCalled();

    await rodarCron(as(8));
    expect(mockTriggerAndWait).toHaveBeenCalledTimes(1);
    expect(mockTriggerAndWait).toHaveBeenCalledWith({ trigger: "cron", rodada: "principal" });
  });

  it("X_TRENDS_ONLY=off: as horas extras desligam sozinhas (seis varreduras com YouTube e Reddit gastariam a cota do dia); a das 08:30 segue", async () => {
    vi.stubEnv("X_TRENDS_ONLY", "off");
    for (const h of EXTRAS) {
      expect(await rodarCron(as(h))).toMatchObject({ skipped: true });
    }
    expect(mockTriggerAndWait).not.toHaveBeenCalled();
    await rodarCron(as(8));
    expect(mockTriggerAndWait).toHaveBeenCalledTimes(1);
  });

  it("sem dono do radar (VIRAL_RADAR_USER_ID vazio): as horas extras não disparam nada; a das 08:30 dispara e a task de trabalho sai cedo, como antes", async () => {
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    for (const h of EXTRAS) {
      expect(await rodarCron(as(h))).toMatchObject({ skipped: true });
    }
    expect(mockTriggerAndWait).not.toHaveBeenCalled();
    await rodarCron(as(8));
    expect(mockTriggerAndWait).toHaveBeenCalledTimes(1);
    // …e a task de trabalho, sem dono, não lê o X nem toca o banco de dados.
    expect(await rodarVarredura({ trigger: "cron", rodada: "principal" })).toMatchObject({
      enabled: false,
      inserted: 0,
    });
    expect(executar).not.toHaveBeenCalled();
    expect(fetchDoX).not.toHaveBeenCalled();
  });

  it("execução sem horário de agendamento conta como hora extra: com a flag desligada não faz nada", async () => {
    vi.stubEnv("RADAR_ROUNDS", "off");
    expect(await rodarCron(undefined)).toMatchObject({ skipped: true, rodada: "extra" });
    expect(mockTriggerAndWait).not.toHaveBeenCalled();
  });

  it("a varredura falhou: o cron falha junto (não some em silêncio), como antes", async () => {
    mockTriggerAndWait.mockResolvedValue({ ok: false, id: "run_x", error: { message: "estourou" } });
    await expect(rodarCron(as(8))).rejects.toThrow(/varredura falhou/);
  });

  it("a task de trabalho roda UMA por vez (fila própria): cron, guarda e painel não varrem juntos", async () => {
    const { discoverViralClipsRunTask } = await import("../../../trigger/discover-viral-clips.js");
    expect(discoverViralClipsRunTask as unknown as Record<string, unknown>).toMatchObject({
      id: "discover-viral-clips-run",
      queue: { concurrencyLimit: 1 },
    });
  });

  it("contrato estático: um schedule só para as 6 horas, a flag lida na casca ANTES do disparo, e a guarda e o painel sem rodada", () => {
    const src = codigo("trigger/discover-viral-clips.ts");
    expect(src.match(/schedules\.task\(/g)).toHaveLength(1);
    expect(src.match(/\bcron:/g)).toHaveLength(1);
    const casca = src.slice(src.indexOf('id: "discover-viral-clips",'));
    const guarda = casca.indexOf('envFlag("RADAR_ROUNDS", true) && xTrendsOnlyFor(radarOwnerId())');
    const disparo = casca.indexOf("discoverViralClipsRunTask.triggerAndWait(");
    expect(guarda).toBeGreaterThan(-1);
    expect(disparo).toBeGreaterThan(guarda);
    expect(casca.slice(0, disparo)).toMatch(/skipped: true/);
    // Quem dispara a varredura fora do cron não manda rodada: nunca é "hora extra".
    expect(codigo("trigger/daily-guard.ts")).toContain(
      '.triggerAndWait({ seedOffset: 1, trigger: "guard" })'
    );
    expect(ler("web/app/(dashboard)/radar/actions.ts")).toContain(
      "triggerTask('discover-viral-clips-run', {})"
    );
    // Fase 14 (1f) — a reposição do dono no fim da varredura: o planejamento é
    // disparado SÓ com `somenteUserId` (nunca o de todas as contas) e sem
    // esperar (esta task roda uma por vez). O comportamento está em
    // src/orchestration/__tests__/reposicao-1f.test.ts.
    expect(src).toMatch(
      /tasks\.trigger<typeof enqueueForActiveAccountsRunTask>\(\s*"enqueue-for-active-accounts-run",\s*\{ somenteUserId: userId \}\s*\)/
    );
    expect(src.match(/"enqueue-for-active-accounts-run"/g)).toHaveLength(1);
    expect(src).not.toMatch(/enqueueForActiveAccountsRunTask\.trigger(?:AndWait)?\(|triggerAndWait<typeof enqueueForActiveAccountsRunTask>/);
  });

  it(".env.example documenta as duas flags com o default (só nome e valor)", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# RADAR_ROUNDS=on\s/m);
    expect(env).toMatch(/^# RADAR_PERSIST_REJECTED=on\s/m);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// A ponte Agent-Reach
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1d) — a ponte Agent-Reach: para o dono, o caminho da varredura; para conta de cliente, o de antes", { timeout: 60_000 }, () => {
  const BOM = "robô humanoide dobra camisetas sozinho demonstração";
  const RUIM = "empresa anuncia parceria estratégica corporativa trimestral";
  const ID_BOM = idDoPost(1);
  const ID_RUIM = idDoPost(2);
  const URL_BOM = urlDoPost("labdemo", 1);
  const URL_RUIM = urlDoPost("megacorp", 2);

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      fxFalso({
        posts: {
          [ID_BOM]: post({ n: 1, autor: "labdemo", texto: BOM, views: 90_000 }),
          [ID_RUIM]: post({ n: 2, autor: "megacorp", texto: RUIM, views: 60_000 }),
        },
      })
    );
    juizPorTexto({ [BOM]: aprovado(), [RUIM]: reprovado() });
  });

  /** As consultas da ponte ANTES do item 1d, para um aprovado e um reprovado. */
  const CONSULTAS_DE_ANTES = [
    /^select "source_url" from "viral_candidates" /,
    /^insert into "viral_candidates" .* on conflict do nothing$/,
    /^select "id" from "viral_candidates" /,
    /^insert into "radar_runs" /,
  ];

  it("dono (o disparo não diz a conta): juiz da descoberta, sinais com classe e nota, e o reprovado gravado como dispensado", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({
      enabled: true,
      candidatos: 2,
      rejectedByJudge: 1,
      rejectedPersisted: 1,
      inserted: 1,
    });
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: true });

    const gravados = candidatosGravados();
    expect(gravados.map((g) => [g.user_id, g.source_url, g.status])).toEqual([
      [DONO, URL_BOM, "new"],
      [DONO, URL_RUIM, "dismissed"],
    ]);
    expect(gravados[0].suggested_phrase).toBe("Esse robô dobra roupa sozinho");
    expect(gravados[1]).not.toHaveProperty("suggested_phrase");
    expect(gravados[1].fail_reason).toBe("reprovado pelo juiz: anúncio corporativo, sem demo");

    const sinais = sinaisGravados();
    expect(sinais).toHaveLength(2);
    expect(sinais[0]).toEqual({
      candidate_id: idPorUrl.get(URL_BOM),
      // A ponte relê o post por id: não há conta lida a gravar.
      posted_at: new Date(NOW_MS - 3 * HORA_MS).toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      views_first: 90_000,
      likes_first: 900,
      sampled_first_at: new Date(NOW_MS).toISOString(),
      views_last: 90_000,
      likes_last: 900,
      sampled_last_at: new Date(NOW_MS).toISOString(),
      vph: 30_000,
      author_ratio: 1,
      pre_score: expect.closeTo(Math.log10(30_001), 9),
      judge_class: "demo-visual",
      judge_score: 8,
    });
    expect(sinais[1]).toMatchObject({
      candidate_id: idPorUrl.get(URL_RUIM),
      judge_class: "anuncio-corporativo",
      judge_score: 2,
    });
    expect(aviso).not.toHaveBeenCalled();
  });

  it("dono informado no disparo (o que o script local manda): o mesmo caminho", async () => {
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM], userId: DONO });
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 1 });
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: true });
    expect(sinaisGravados()).toHaveLength(2);
  });

  it("CONTA DE CLIENTE: juiz de antes, nenhum sinal, reprovado não gravado — as consultas são exatamente as de antes", async () => {
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM], userId: CLIENTE });
    expect(resultado).toMatchObject({
      enabled: true,
      rejectedByJudge: 1,
      rejectedPersisted: 0,
      inserted: 1,
    });
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: false });

    const feitas = consultas().map((c) => c.sql);
    expect(feitas).toHaveLength(CONSULTAS_DE_ANTES.length);
    CONSULTAS_DE_ANTES.forEach((padrao, i) => expect(feitas[i]).toMatch(padrao));
    // O INSERT do cliente não pede o id de volta e é só o do aprovado.
    expect(candidatosGravados()).toEqual([
      expect.objectContaining({ user_id: CLIENTE, source_url: URL_BOM, status: "new" }),
    ]);
    expect(feitas.some((s) => s.includes("viral_candidate_signals"))).toBe(false);
    // Nada do dono é lido nem gravado: toda consulta com conta leva a do cliente.
    for (const c of consultas()) expect(c.params).not.toContain(DONO);
  });

  it("dono com X_TRENDS_ONLY=off: os sinais da leitura são gravados (a conta é a dele), mas o juiz é o de antes e o reprovado não é gravado", async () => {
    vi.stubEnv("X_TRENDS_ONLY", "off");
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    expect(opcoesDoJuiz()).toEqual({ descobertaDoDono: false });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new"]);
    expect(sinaisGravados().map((s) => s.candidate_id)).toEqual([idPorUrl.get(URL_BOM)]);
  });

  it("RADAR_PERSIST_REJECTED=off: o reprovado da ponte não é gravado", async () => {
    vi.stubEnv("RADAR_PERSIST_REJECTED", "off");
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 0 });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new"]);
  });

  it("juiz caído: a descoberta aberta é segurada e nada é gravado (nem como dispensado)", async () => {
    mockJuiz.mockRejectedValue(new Error("503 overloaded"));
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ rejectedByJudge: 2, rejectedPersisted: 0, inserted: 0 });
    expect(candidatosGravados()).toEqual([]);
    expect(sinaisGravados()).toEqual([]);
  });

  it("item sem veredito do modelo (judged=false): não é gravado como dispensado", async () => {
    juizPorTexto({ [BOM]: aprovado(), [RUIM]: semVeredito() });
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ rejectedByJudge: 1, rejectedPersisted: 0, inserted: 1 });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new"]);
  });

  it("o candidato já existia (o INSERT não devolve linha): nenhum sinal é regravado", async () => {
    banco({ conflito: [URL_BOM, URL_RUIM] });
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ rejectedPersisted: 0 });
    expect(sinaisGravados()).toEqual([]);
  });

  it("sem a tabela de apoio (migration 0024 não aplicada): o candidato entra, o reprovado é gravado e a ponte conclui — com um aviso só", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ sinaisErro: semTabelaDeSinais() });
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, rejectedPersisted: 1 });
    expect(candidatosGravados().map((g) => g.status)).toEqual(["new", "dismissed"]);
    expect(comecamCom('insert into "radar_runs" ')).toHaveLength(1);
    expect(mockLogger.warn).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
  });

  it("RADAR_SIGNALS=off: a ponte do dono faz as mesmas consultas, menos as dos sinais", async () => {
    await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    const ligada = consultas().map((c) => c.sql);
    executar.mockClear();
    vi.resetModules();
    vi.stubEnv("RADAR_SIGNALS", "off");
    const resultado = await rodarPonte({ ids: [ID_BOM, ID_RUIM] });
    expect(resultado).toMatchObject({ inserted: 1, rejectedPersisted: 1 });
    expect(consultas().map((c) => c.sql)).toEqual(
      ligada.filter((s) => !s.includes("viral_candidate_signals"))
    );
  });

  it("a ponte não dispara a pauta de comentários nem conhece as rodadas do cron", async () => {
    await rodarPonte({ ids: [ID_BOM] });
    expect(mockPauta).not.toHaveBeenCalled();
    expect(codigo("trigger/ingest-external-candidates.ts")).not.toMatch(
      /RADAR_ROUNDS|mount-comment-agenda|radarRoundOf/
    );
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1f) — a reposição do dono no fim da varredura
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — no fim da varredura que não é a das 08:30 nem a da guarda, a reposição do dono", { timeout: 60_000 }, () => {
  beforeEach(() => {
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI");
    vi.stubGlobal("fetch", fxFalso({ paginas: { OpenAI: pagina(post({ n: 1, autor: "OpenAI" })) } }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it.each<[string, Record<string, unknown>]>([
    ["hora extra do cron", { trigger: "cron", rodada: "extra" }],
    ["'Vasculhar agora' do painel (payload vazio)", {}],
    ["'Vasculhar agora' (gatilho manual explícito)", { trigger: "manual" }],
  ])("%s: dispara o planejamento SÓ do dono, sem esperar, depois de gravar o que achou", async (_caso, payload) => {
    const resultado = await rodarVarredura(payload);
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, reposicaoRunId: "run_reposicao" });
    expect(mockReposicao).toHaveBeenCalledTimes(1);
    expect(mockReposicao).toHaveBeenCalledWith("enqueue-for-active-accounts-run", { somenteUserId: DONO });
    // O candidato novo já está no banco quando a reposição é pedida.
    const insert = executar.mock.calls.findIndex(([sql]) => String(sql).startsWith('insert into "viral_candidates" '));
    expect(insert).toBeGreaterThan(-1);
    expect(executar.mock.invocationCallOrder[insert]).toBeLessThan(mockReposicao.mock.invocationCallOrder[0]);
    // A varredura nunca espera o planejamento (ela roda uma por vez).
    expect(mockTriggerAndWait).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, unknown>]>([
    ["rodada principal (08:30 UTC — o planejamento de todas as contas roda às 09:00)", { trigger: "cron", rodada: "principal" }],
    ["varredura de resgate da guarda (a guarda replaneja ela mesma)", { trigger: "guard", seedOffset: 1 }],
    ["gatilho do cron sem rodada (na dúvida, não repõe)", { trigger: "cron" }],
  ])("%s: não dispara a reposição", async (_caso, payload) => {
    const resultado = await rodarVarredura(payload);
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, reposicaoRunId: null });
    expect(mockReposicao).not.toHaveBeenCalled();
  });

  it("RADAR_REPLAN_ROUNDS=off: nem a hora extra nem o painel disparam a reposição", async () => {
    vi.stubEnv("RADAR_REPLAN_ROUNDS", "off");
    await rodarVarredura({ trigger: "cron", rodada: "extra" });
    vi.resetModules();
    await rodarVarredura({});
    expect(mockReposicao).not.toHaveBeenCalled();
  });

  it("X_TRENDS_ONLY=off: a varredura é a de antes — sem reposição (o dono fora do regime não ganha comportamento novo)", async () => {
    regimeDesligado();
    const resultado = await rodarVarredura({});
    expect(resultado).toMatchObject({ enabled: true, reposicaoRunId: null });
    expect(mockReposicao).not.toHaveBeenCalled();
  });

  it("sem dono do radar: a varredura sai cedo e nada é disparado", async () => {
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    await rodarVarredura({});
    expect(mockReposicao).not.toHaveBeenCalled();
  });

  it("falha no disparo da reposição não derruba a varredura: avisa e segue até a telemetria", async () => {
    mockReposicao.mockRejectedValue(new Error("fila cheia"));
    const resultado = await rodarVarredura({ trigger: "cron", rodada: "extra" });
    expect(resultado).toMatchObject({ enabled: true, inserted: 1, reposicaoRunId: null });
    expect(comecamCom('insert into "radar_runs" ')).toHaveLength(1);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      "discover-viral-clips: Fase 14 (1f) — disparo da reposição do dono falhou (a varredura segue OK)",
      { error: "fila cheia" }
    );
  });

  it(".env.example documenta a flag com o default", () => {
    expect(ler(".env.example")).toMatch(/^# RADAR_REPLAN_ROUNDS=on\s/m);
  });
});
