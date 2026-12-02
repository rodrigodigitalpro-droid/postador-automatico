// src/intelligence/__tests__/radar-signals.test.ts
//
// Fase 14 (item 1c) — tabela de apoio viral_candidate_signals.
//
// O que este arquivo cobre:
//   • a migration 0024 e as duas definições da tabela (canônico e espelho);
//   • o módulo radar-signals.ts: gravação parcial (saveSignals), leitura
//     (loadSignals), contador de falhas de legenda (bumpLegendFailure) e a
//     passagem do candidato em memória para a gravação (signalsFromCandidate);
//   • a conta LIDA (source_handle): nasce na leitura da timeline, viaja no
//     candidato até a gravação — feita pela task da varredura, logo depois de
//     inserir o candidato — e faz a conta que rende por repost virar "quente"
//     no rodízio;
//   • views que a fonte não mandou: ficam vazias na gravação, não zeradas;
//   • o que NÃO pode mudar: sem a tabela, ou com RADAR_SIGNALS=off, tudo se
//     comporta como antes; e conta de cliente não é tocada. O contrato de
//     escopo lê as tasks com o parser do TypeScript (o `typescript` que o
//     projeto já usa no typecheck): ele não roda o código, só o lê.
//
// SEM BANCO DE DADOS: o client de mentira é o driver "pg-proxy" do próprio
// Drizzle. A consulta é montada pelo Drizzle de verdade e chega aqui como SQL
// + parâmetros — é isso que os testes conferem (nenhuma migration é aplicada
// em lugar nenhum). Sem rede: fetch e sleep injetados (ou o fetch global
// trocado, na task da varredura). O juiz e a pauta de comentários, que a task
// chama, são de mentira.
//
// O aviso de falha do módulo sai uma vez POR PROCESSO; por isso cada teste
// carrega os módulos de novo (vi.resetModules + import dinâmico).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { getTableColumns } from "drizzle-orm";
import { viralCandidateSignals } from "../../db/schema.js";
import { passesHeuristicQuality, dedupeCandidates } from "../viral-radar.js";
import { groupByTopic } from "../topic-overlap.js";
import { mapFxStatusToCandidate } from "../external-candidates.js";
import { isXTrendCandidate } from "../../orchestration/x-trends-only.js";
import type { RadarSignalsInput } from "../radar-signals.js";

const { executar, mockJuiz, mockPauta, mockLogger } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockJuiz: vi.fn(),
  mockPauta: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../db/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: drizzle(async (sql: string, params: unknown[], method: string) =>
      executar(sql, params, method)
    ),
  };
});

// A task da varredura (trigger/discover-viral-clips.ts) carregada sem o
// Trigger.dev: `task` devolve a própria configuração, e o teste chama `run`.
vi.mock("@trigger.dev/sdk", () => ({
  task: (config: unknown) => config,
  schedules: { task: (config: unknown) => config },
  logger: mockLogger,
}));
// O juiz (Gemini) e a pauta de comentários que a varredura dispara no fim.
vi.mock("../radar-phrase.js", () => ({ judgeAndPhraseBatch: mockJuiz }));
vi.mock("../../../trigger/mount-comment-agenda.js", () => ({
  mountCommentAgendaTask: { trigger: mockPauta },
}));

/** O módulo dos sinais e o leitor do X, carregados de novo a cada teste. */
const sinaisDoRadar = () => import("../radar-signals.js");
const leitorDoX = () => import("../x-watchlist.js");

/** Roda a task da varredura como o cron roda, e devolve o resultado dela. */
async function rodarVarredura(): Promise<Record<string, unknown>> {
  const { discoverViralClipsRunTask } = await import(
    "../../../trigger/discover-viral-clips.js"
  );
  const task = discoverViralClipsRunTask as unknown as {
    run: (payload: { trigger: "cron" }) => Promise<Record<string, unknown>>;
  };
  return task.run({ trigger: "cron" });
}

// ─────────────────────────────────────────────────────────────────────────
// O banco de dados de mentira
// ─────────────────────────────────────────────────────────────────────────

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const ID_A = "0a1b2c3d-0000-4000-8000-00000000000a";
const ID_B = "0a1b2c3d-0000-4000-8000-00000000000b";
const ID_C = "0a1b2c3d-0000-4000-8000-00000000000c";
const ID_DO_CLIENTE = "0a1b2c3d-0000-4000-8000-0000000000c1";

/** As colunas da especificação (item 1c), mais a conta lida pedida na revisão do 1b. */
const COLUNAS_DA_ESPEC = [
  "candidate_id",
  "source_handle",
  "posted_at",
  "duration_s",
  "author_followers",
  "views_first",
  "likes_first",
  "sampled_first_at",
  "views_last",
  "likes_last",
  "sampled_last_at",
  "vph",
  "author_ratio",
  "pre_score",
  "judge_class",
  "judge_score",
  "clip_check",
  "clip_class",
  "legend_failures",
  "updated_at",
];

const T = '"viral_candidate_signals"';
const LISTA_DE_COLUNAS = COLUNAS_DA_ESPEC.map((c) => `"${c}"`).join(", ");

/** Chaves do espelho, na ordem das colunas (candidateId, sourceHandle, …). */
const CHAVES = Object.keys(getTableColumns(viralCandidateSignals));

/**
 * Uma linha de viral_candidate_signals como o driver a devolve: só os
 * valores, na ordem das colunas, com data em texto.
 */
function linhaDoBanco(o: Record<string, unknown> & { candidateId: string }): unknown[] {
  const cheia: Record<string, unknown> = {
    legendFailures: 0,
    updatedAt: "2026-12-01T08:30:00.000Z",
    ...o,
  };
  return CHAVES.map((chave) => cheia[chave] ?? null);
}

/** Erro como o driver postgres-js entrega: mensagem + código do Postgres. */
const erroPg = (message: string, code: string) =>
  Object.assign(new Error(message), { name: "PostgresError", code });
const semTabela = () =>
  erroPg('relation "viral_candidate_signals" does not exist', "42P01");

interface Banco {
  /** Linhas [id, author] de viral_candidates, por dono (o 1º parâmetro da consulta). */
  candidatos?: Record<string, Array<[string, string | null]>>;
  /** Linhas de viral_candidate_signals (linhaDoBanco) — ou o erro da leitura. */
  sinais?: unknown[][] | Error;
  /** Erro da gravação (saveSignals). */
  gravacao?: Error;
  /** Total que o contador de legenda devolve — ou o erro dele. */
  contador?: number | Error;
  /** Erro da limpeza do veredito da descoberta (clearJudgeVerdict). */
  limpeza?: Error;
  /**
   * Na task da varredura: o id que o INSERT em viral_candidates devolve. null =
   * o candidato já existia (ON CONFLICT DO NOTHING não devolve linha).
   */
  idDoCandidatoNovo?: string | null;
}

/** Programa o banco de dados de mentira. Consulta fora do roteiro reprova o teste. */
function banco(o: Banco = {}) {
  executar.mockImplementation(async (sql: string, params: unknown[]) => {
    // ── O que só a task da varredura consulta ──
    // Memória da varredura do X: sem linhas = 1ª do dia (varredura completa).
    if (/ from "x_watchlist_sweeps" /.test(sql)) return { rows: [] };
    if (sql.startsWith('insert into "x_watchlist_sweeps" ')) return { rows: [] };
    if (sql.startsWith('insert into "radar_runs" ')) return { rows: [] };
    // Dedup por URL (nada conhecido) e teto de 'new' vivos (ninguém a expirar).
    if (sql.startsWith('select "source_url" from "viral_candidates" ')) return { rows: [] };
    if (sql.startsWith('select "id" from "viral_candidates" ')) return { rows: [] };
    if (sql.startsWith('insert into "viral_candidates" ')) {
      const id = o.idDoCandidatoNovo === undefined ? ID_A : o.idDoCandidatoNovo;
      return { rows: id === null ? [] : [[id]] };
    }
    // ── Contas quentes e sinais ──
    if (sql.startsWith('select "id", "author" from "viral_candidates" ')) {
      return { rows: o.candidatos?.[String(params[0])] ?? [] };
    }
    if (/ from "viral_candidate_signals" /.test(sql)) {
      if (o.sinais instanceof Error) throw o.sinais;
      // Como o banco de verdade: só as linhas dos ids pedidos.
      return { rows: (o.sinais ?? []).filter((linha) => params.includes(linha[0])) };
    }
    if (sql.startsWith(`insert into ${T} `)) {
      if (/ returning /.test(sql)) {
        if (o.contador instanceof Error) throw o.contador;
        return { rows: [[o.contador ?? 1]] };
      }
      if (o.gravacao) throw o.gravacao;
      return { rows: [] };
    }
    if (sql.startsWith(`update ${T} `)) {
      if (o.limpeza) throw o.limpeza;
      return { rows: [] };
    }
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

interface Consulta {
  sql: string;
  params: unknown[];
  method: string;
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = (): Consulta[] =>
  executar.mock.calls.map(([sql, params, method]) => ({ sql, params, method }));

/** As partes de um upsert em viral_candidate_signals. */
function lerUpsert(sql: string) {
  const m =
    /^insert into "viral_candidate_signals" \((.+?)\) values \((.+?)\) on conflict \("candidate_id"\) do update set (.+?)(?: returning (.+))?$/.exec(
      sql.trim()
    );
  if (!m) throw new Error(`não é o upsert esperado: ${sql}`);
  return {
    colunas: m[1],
    /** "$n" ou "default", coluna a coluna. */
    valores: m[2].split(", "),
    /** O SET de quando a linha já existe, atribuição a atribuição. */
    set: m[3].split(/, (?="\w+" = )/),
    returning: m[4] ?? null,
  };
}

/** coluna → valor que a consulta manda gravar (só as colunas que vieram). */
function gravado(c: Consulta): Record<string, unknown> {
  const { valores } = lerUpsert(c.sql);
  const out: Record<string, unknown> = {};
  valores.forEach((marca, i) => {
    if (marca !== "default") out[COLUNAS_DA_ESPEC[i]] = c.params[Number(marca.slice(1)) - 1];
  });
  return out;
}

// As três formas do SET (o que acontece quando o candidato já tem linha):
/** a coluna recebe o valor desta gravação; */
const troca = (c: string) => `"${c}" = excluded."${c}"`;
/** fica o que já estava gravado — o valor novo só entra se a coluna estava vazia; */
const ficaODaDescoberta = (c: string) => `"${c}" = coalesce(${T}."${c}", excluded."${c}")`;
/** os números da 1ª leitura só entram enquanto não há 1ª leitura gravada. */
const ficaODaPrimeiraLeitura = (c: string) =>
  `"${c}" = case when ${T}."sampled_first_at" is null then excluded."${c}" else ${T}."${c}" end`;
const CARIMBO = '"updated_at" = now()';

// ─────────────────────────────────────────────────────────────────────────
// Posts do X de mentira
// ─────────────────────────────────────────────────────────────────────────

/** 01/12/2026 12:00 UTC — relógio da leitura. */
const NOW_MS = Date.UTC(2026, 11, 1, 12, 0, 0);
const HORA_MS = 3_600_000;

const TEXTO = "This AI video model turns one photo into a 20-second clip with synced audio.";

/** Um post no formato da timeline do fxtwitter, acima da régua do radar. */
function post(o: {
  id: string;
  autor: string;
  horas?: number;
  video?: boolean;
  repostadoPor?: string;
  texto?: string;
  /** Views do post; null = o fxtwitter respondeu `views: null`. Ausente: 60 mil. */
  views?: number | null;
}) {
  return {
    id: o.id,
    url: `https://x.com/${o.autor}/status/${o.id}`,
    text: o.texto ?? TEXTO,
    author: { screen_name: o.autor, followers: 250_000 },
    created_timestamp: Math.floor((NOW_MS - (o.horas ?? 3) * HORA_MS) / 1000),
    views: o.views === undefined ? 60_000 : o.views,
    likes: 900,
    reposts: 120,
    replying_to: null,
    reposted_by: o.repostadoPor ? { screen_name: o.repostadoPor } : null,
    media:
      o.video === false
        ? {}
        : {
            videos: [
              {
                url: `https://video.twimg.com/amplify_video/${o.id}/vid/avc1/1280x720/clipe.mp4`,
                duration: 48.6,
                type: "video",
              },
            ],
          },
  };
}

const pagina = (...results: unknown[]) => ({ code: 200, results });

/** fxtwitter de mentira: uma página por conta; conta sem página responde 404. */
function fxFalso(paginas: Record<string, unknown>) {
  const sleep = vi.fn(async () => {});
  const fetchFn = vi.fn(async (url: string | URL | Request) => {
    const m = /\/2\/profile\/([^/]+)\/(?:statuses|media)$/.exec(String(url));
    const daConta = m ? paginas[decodeURIComponent(m[1])] : undefined;
    return daConta
      ? new Response(JSON.stringify(daConta), { status: 200 })
      : new Response(JSON.stringify({ code: 404, results: [] }), { status: 404 });
  }) as unknown as typeof fetch;
  return { sleep, fetchFn };
}

/**
 * Envs do módulo, do leitor do X, da régua e da task da varredura: o teste
 * parte dos DEFAULTS do código, não do shell de quem roda. (Com
 * VIRAL_RADAR_USER_ID vazio não há dono: a task da varredura é no-op.)
 */
const ENVS = [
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
  "AGENT_REACH_WINDOW_HOURS",
];

beforeEach(() => {
  vi.resetModules();
  executar.mockReset();
  banco();
  // O juiz aprova tudo e devolve uma frase; a pauta "dispara".
  mockJuiz.mockReset();
  mockJuiz.mockImplementation(async (candidatos: readonly unknown[]) =>
    candidatos.map(() => ({ relevant: true, phrase: "Frase do juiz", note: null }))
  );
  mockPauta.mockReset();
  mockPauta.mockResolvedValue({ id: "run_pauta" });
  for (const fn of Object.values(mockLogger)) fn.mockReset();
  for (const nome of ENVS) vi.stubEnv(nome, "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────
// Leitura estática dos arquivos (migration, schemas, escopo)
// ─────────────────────────────────────────────────────────────────────────

const RAIZ = process.cwd();
/** O arquivo com fim de linha "\n" (no Windows o git entrega "\r\n"). */
const ler = (rel: string) =>
  readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
/** O arquivo sem as linhas que são só comentário. */
const codigo = (rel: string) =>
  ler(rel)
    .split("\n")
    .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
    .join("\n");

const MIGRATION = "web/drizzle/0024_m246_viral_candidate_signals.sql";

/** O SQL da migration sem as linhas de comentário. */
const sqlDaMigration = () =>
  ler(MIGRATION)
    .split("\n")
    .filter((linha) => !/^\s*--/.test(linha))
    .join("\n");

describe("Fase 14 (1c) — migration 0024 e as duas definições de viral_candidate_signals", () => {
  it("a migration cria SÓ a tabela nova, de forma idempotente, com a chave no candidato e FK ON DELETE CASCADE", () => {
    const sql = sqlDaMigration();
    expect(sql).toMatch(/^CREATE TABLE IF NOT EXISTS "viral_candidate_signals" \($/m);
    // Um statement só: a FK nasce junto com a tabela, ou não nasce nada. O
    // único ";" do ARQUIVO é o que fecha o CREATE TABLE — nem os comentários
    // têm outro (o SQL pode ser colado em ferramenta que divide por ";").
    expect(sql.match(/;/g)).toHaveLength(1);
    expect(ler(MIGRATION).match(/;/g)).toHaveLength(1);
    expect(sql.trimEnd().endsWith(");")).toBe(true);
    // O marcador de quebra de statement nunca aparece no meio de um comentário:
    // quem divide o arquivo por ele cortaria o comentário e deixaria SQL torto.
    const comMarcador = ler(MIGRATION)
      .split("\n")
      .filter((linha) => linha.includes("statement-breakpoint"));
    expect(comMarcador.filter((linha) => linha.trim() !== "--> statement-breakpoint")).toEqual([]);
    // Nenhuma coluna nova (nem outra mudança) em tabela existente.
    expect(sql).not.toMatch(/\b(?:ALTER|DROP|UPDATE|INSERT|TRUNCATE|DELETE FROM)\b/i);
    expect(sql).toMatch(/"candidate_id"\s+uuid PRIMARY KEY NOT NULL,/);
    expect(sql).toMatch(
      /FOREIGN KEY \("candidate_id"\) REFERENCES "viral_candidates" \("id"\) ON DELETE CASCADE/
    );
    expect(sql).toMatch(/"legend_failures"\s+integer NOT NULL DEFAULT 0,/);
    expect(sql).toMatch(/"updated_at"\s+timestamp with time zone DEFAULT now\(\) NOT NULL,/);
  });

  it("migration, canônico e espelho têm as MESMAS colunas — as da especificação —, com os mesmos tipos", () => {
    // Migration: nome e tipo de cada coluna.
    const daMigration = [
      ...sqlDaMigration().matchAll(
        /^\s+"(\w+)"\s+(uuid|text|integer|real|boolean|timestamp with time zone)\b/gm
      ),
    ].map((m) => [m[1], m[2]]);
    expect(daMigration.map(([nome]) => nome)).toEqual(COLUNAS_DA_ESPEC);

    // Espelho do motor: mesmos nomes, na mesma ordem, e o mesmo tipo SQL.
    const doEspelho = Object.values(getTableColumns(viralCandidateSignals));
    expect(doEspelho.map((c) => [c.name, c.getSQLType()])).toEqual(daMigration);
    expect(viralCandidateSignals.candidateId.primary).toBe(true);
    expect(viralCandidateSignals.legendFailures).toMatchObject({ notNull: true, default: 0 });
    expect(viralCandidateSignals.updatedAt).toMatchObject({ notNull: true, hasDefault: true });
    // Todo o resto pode ficar vazio: cada etapa grava só o que sabe.
    const obrigatorias = doEspelho.filter((c) => c.notNull).map((c) => c.name);
    expect(obrigatorias).toEqual(["candidate_id", "legend_failures", "updated_at"]);

    // Canônico (web): o bloco da tabela — daqui até a tabela seguinte —, lido
    // como o check-schema-drift lê.
    const web = ler("web/db/schema.ts");
    const inicio = web.indexOf("pgTable('viral_candidate_signals'");
    expect(inicio).toBeGreaterThan(-1);
    const seguinte = web.indexOf("pgTable(", inicio + 1);
    const bloco = web.slice(inicio, seguinte === -1 ? undefined : seguinte);
    const doCanonico = [...bloco.matchAll(/^\s+\w+: (\w+)\('(\w+)'/gm)];
    expect(doCanonico.map((m) => m[2])).toEqual(COLUNAS_DA_ESPEC);
    // Só tipos que scripts/check-schema-drift.mjs enxerga.
    const ENXERGADOS = ["text", "integer", "real", "boolean", "timestamp", "uuid"];
    expect(doCanonico.map((m) => m[1]).filter((tipo) => !ENXERGADOS.includes(tipo))).toEqual([]);
    // E a FK do canônico é a da migration.
    expect(bloco).toContain(".references(() => viralCandidates.id, { onDelete: 'cascade' })");
  });

  it("a exclusão de conta já cobre a tabela: o painel apaga os viral_candidates do usuário e a FK leva os sinais junto", () => {
    expect(ler("web/app/(dashboard)/settings/actions.ts")).toContain(
      "await tx.delete(viralCandidates).where(eq(viralCandidates.userId, userId));"
    );
    expect(sqlDaMigration()).toContain("ON DELETE CASCADE");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// saveSignals
// ─────────────────────────────────────────────────────────────────────────

const POSTADO_EM = new Date("2026-11-30T18:48:23.000Z");
const LIDO_EM = new Date("2026-12-01T08:30:00.000Z");

/** Tudo o que a descoberta e o juiz sabem de um candidato. */
const DA_DESCOBERTA: RadarSignalsInput = {
  sourceHandle: "_akhaliq",
  postedAt: POSTADO_EM,
  durationS: 48.6,
  authorFollowers: 250_000,
  sample: { views: 60_000, likes: 900, at: LIDO_EM },
  vph: 20_000,
  authorRatio: 1.5,
  preScore: 5.27,
  judgeClass: "demo-visual",
  judgeScore: 8,
};

describe("Fase 14 (1c) — saveSignals: grava o que cada etapa sabe, sem apagar o resto", () => {
  it("caminho feliz: a descoberta grava tudo numa consulta só — cria a linha ou atualiza a que existe", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { saveSignals } = await sinaisDoRadar();
    expect(await saveSignals(ID_A, DA_DESCOBERTA)).toBe(true);

    expect(consultas()).toHaveLength(1);
    const [c] = consultas();
    expect(lerUpsert(c.sql).colunas).toBe(LISTA_DE_COLUNAS);
    expect(gravado(c)).toEqual({
      candidate_id: ID_A,
      source_handle: "_akhaliq",
      posted_at: POSTADO_EM.toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      // A leitura da descoberta é a primeira E, por enquanto, a última.
      views_first: 60_000,
      likes_first: 900,
      sampled_first_at: LIDO_EM.toISOString(),
      views_last: 60_000,
      likes_last: 900,
      sampled_last_at: LIDO_EM.toISOString(),
      vph: 20_000,
      author_ratio: 1.5,
      pre_score: 5.27,
      judge_class: "demo-visual",
      judge_score: 8,
    });
    // legend_failures e updated_at ficam com o default do banco de dados.
    expect(lerUpsert(c.sql).valores.slice(-2)).toEqual(["default", "default"]);
    expect(lerUpsert(c.sql).set).toEqual([
      ficaODaDescoberta("source_handle"),
      troca("posted_at"),
      troca("duration_s"),
      troca("author_followers"),
      ficaODaPrimeiraLeitura("views_first"),
      ficaODaPrimeiraLeitura("likes_first"),
      ficaODaDescoberta("sampled_first_at"),
      troca("views_last"),
      troca("likes_last"),
      troca("sampled_last_at"),
      troca("vph"),
      troca("author_ratio"),
      troca("pre_score"),
      troca("judge_class"),
      troca("judge_score"),
      CARIMBO,
    ]);
    expect(lerUpsert(c.sql).returning).toBeNull();
    expect(aviso).not.toHaveBeenCalled();
  });

  it("a consulta inteira, como vai ao banco de dados (só a nota do juiz)", async () => {
    const { saveSignals } = await sinaisDoRadar();
    expect(await saveSignals(ID_A, { judgeScore: 7 })).toBe(true);
    const [c] = consultas();
    const valores = COLUNAS_DA_ESPEC.map((coluna) =>
      coluna === "candidate_id" ? "$1" : coluna === "judge_score" ? "$2" : "default"
    ).join(", ");
    expect(c.sql).toBe(
      `insert into ${T} (${LISTA_DE_COLUNAS}) values (${valores}) ` +
        `on conflict ("candidate_id") do update set "judge_score" = excluded."judge_score", "updated_at" = now()`
    );
    expect(c.params).toEqual([ID_A, 7]);
    expect(c.method).toBe("execute");
  });

  it("gravação parcial: a montagem relê o post e manda só os números novos — conta lida, juiz e pré-nota não são tocados", async () => {
    const { saveSignals } = await sinaisDoRadar();
    const relidoEm = new Date("2026-12-01T19:30:00.000Z");
    expect(
      await saveSignals(ID_A, { sample: { views: 410_000, likes: 7_300, at: relidoEm } })
    ).toBe(true);
    const [c] = consultas();
    expect(gravado(c)).toEqual({
      candidate_id: ID_A,
      views_first: 410_000,
      likes_first: 7_300,
      sampled_first_at: relidoEm.toISOString(),
      views_last: 410_000,
      likes_last: 7_300,
      sampled_last_at: relidoEm.toISOString(),
    });
    // Na linha que já existe: a 1ª leitura FICA (a da descoberta) e só a
    // última é trocada. Nenhuma outra coluna aparece no SET.
    expect(lerUpsert(c.sql).set).toEqual([
      ficaODaPrimeiraLeitura("views_first"),
      ficaODaPrimeiraLeitura("likes_first"),
      ficaODaDescoberta("sampled_first_at"),
      troca("views_last"),
      troca("likes_last"),
      troca("sampled_last_at"),
      CARIMBO,
    ]);
  });

  it("a última leitura troca os TRÊS campos juntos: número que não veio fica vazio, não herda o da leitura anterior", async () => {
    const { saveSignals } = await sinaisDoRadar();
    const relidoEm = new Date("2026-12-01T19:30:00.000Z");
    await saveSignals(ID_A, { sample: { views: 410_000, likes: null, at: relidoEm } });
    const [c] = consultas();
    // likes_last não vai como parâmetro (fica o default: vazio)…
    expect(gravado(c)).not.toHaveProperty("likes_last");
    expect(gravado(c)).toMatchObject({ views_last: 410_000, sampled_last_at: relidoEm.toISOString() });
    // …e mesmo assim entra no SET: o vazio desta leitura substitui o número velho.
    expect(lerUpsert(c.sql).set).toContain(troca("likes_last"));
  });

  it("conferência visual: objeto vira JSON, a classe vai ao lado — e só essas duas colunas são trocadas", async () => {
    const { saveSignals } = await sinaisDoRadar();
    const conferencia = {
      texto_na_tela: "pouco",
      entende_so_pela_imagem: true,
      apelo_visual: 8,
      motivo: "robô dobra a camisa sozinho",
    };
    expect(
      await saveSignals(ID_A, { clipCheck: conferencia, clipClass: "demo-visual" })
    ).toBe(true);
    const [c] = consultas();
    expect(gravado(c)).toEqual({
      candidate_id: ID_A,
      clip_check: JSON.stringify(conferencia),
      clip_class: "demo-visual",
    });
    expect(lerUpsert(c.sql).set).toEqual([troca("clip_check"), troca("clip_class"), CARIMBO]);
  });

  it("limpa a entrada: o que não cabe na coluna é ajustado ou fica de fora, sem derrubar o resto da gravação", async () => {
    const { saveSignals } = await sinaisDoRadar();
    const circular: Record<string, unknown> = {};
    circular.eu = circular;
    expect(
      await saveSignals(ID_A, {
        sourceHandle: " @minchoi  ", // a coluna guarda o handle sem @
        postedAt: new Date("isto não é data"),
        durationS: -1,
        authorFollowers: 3_000_000_000, // passa do integer do Postgres
        sample: { views: 1_234.6, likes: Number.NaN, at: LIDO_EM },
        vph: Number.POSITIVE_INFINITY,
        authorRatio: Number.NaN,
        preScore: 1e39, // passa do real do Postgres
        judgeClass: "x".repeat(200),
        judgeScore: 11,
        clipCheck: circular,
        clipClass: "   ",
      })
    ).toBe(true);
    const [c] = consultas();
    expect(gravado(c)).toEqual({
      candidate_id: ID_A,
      source_handle: "minchoi",
      author_followers: 2_147_483_647,
      views_first: 1_235,
      sampled_first_at: LIDO_EM.toISOString(),
      views_last: 1_235,
      sampled_last_at: LIDO_EM.toISOString(),
      judge_class: "x".repeat(80),
      judge_score: 10,
    });
  });

  it("nota do juiz fica entre 0 e 10; texto da conferência visual é aparado e tem teto", async () => {
    const { saveSignals } = await sinaisDoRadar();
    await saveSignals(ID_A, { judgeScore: -3, clipCheck: `  ${"a".repeat(5_000)}  ` });
    await saveSignals(ID_A, { judgeScore: 7.5 });
    const [primeira, segunda] = consultas().map(gravado);
    expect(primeira.judge_score).toBe(0);
    expect(primeira.clip_check).toBe("a".repeat(4_000));
    expect(segunda.judge_score).toBe(7.5);
  });

  it("sem nada de válido para gravar: false e NENHUMA consulta (não cria linha vazia)", async () => {
    const { saveSignals } = await sinaisDoRadar();
    const vazias: RadarSignalsInput[] = [
      {},
      { judgeScore: Number.NaN, judgeClass: "", sourceHandle: null, postedAt: null },
      // Leitura sem nenhum número, e leitura sem instante, não são leitura.
      { sample: { views: null, likes: undefined, at: LIDO_EM } },
      { sample: { views: 10, likes: 1, at: new Date(Number.NaN) } },
      { clipCheck: 42 },
    ];
    for (const entrada of vazias) {
      expect(await saveSignals(ID_A, entrada), JSON.stringify(entrada)).toBe(false);
    }
    expect(executar).not.toHaveBeenCalled();
  });

  it("id que não é uuid: false e nenhuma consulta (um id torto derrubaria a consulta no banco de dados)", async () => {
    const { saveSignals, bumpLegendFailure } = await sinaisDoRadar();
    for (const id of ["", "123", "nao-e-uuid", `${ID_A} `, undefined, null]) {
      expect(await saveSignals(id as string, DA_DESCOBERTA), String(id)).toBe(false);
      expect(await bumpLegendFailure(id as string), String(id)).toBeNull();
    }
    expect(executar).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// loadSignals e bumpLegendFailure
// ─────────────────────────────────────────────────────────────────────────

describe("Fase 14 (1c) — loadSignals: os sinais gravados, por candidato", () => {
  it("devolve Map id → linha, com datas e números já convertidos; candidato sem linha fica de fora", async () => {
    banco({
      sinais: [
        linhaDoBanco({
          candidateId: ID_A,
          sourceHandle: "_akhaliq",
          postedAt: "2026-11-30 18:48:23+00",
          durationS: "48.6",
          viewsFirst: 60_000,
          viewsLast: 410_000,
          vph: "20000",
          judgeClass: "demo-visual",
          judgeScore: 8,
          legendFailures: 2,
        }),
        linhaDoBanco({ candidateId: ID_B }),
      ],
    });
    const { loadSignals } = await sinaisDoRadar();
    // Repetido, vazio e torto na lista: a consulta leva cada id válido uma vez.
    const mapa = await loadSignals([ID_A, ID_B, ID_C, ID_A, null, undefined, "torto"]);

    expect(consultas()).toHaveLength(1);
    const [c] = consultas();
    expect(c.sql).toBe(
      `select ${LISTA_DE_COLUNAS} from ${T} where ${T}."candidate_id" in ($1, $2, $3)`
    );
    expect(c.params).toEqual([ID_A, ID_B, ID_C]);

    expect([...mapa.keys()]).toEqual([ID_A, ID_B]);
    expect(mapa.get(ID_A)).toMatchObject({
      candidateId: ID_A,
      sourceHandle: "_akhaliq",
      postedAt: POSTADO_EM,
      durationS: 48.6,
      viewsFirst: 60_000,
      viewsLast: 410_000,
      vph: 20_000,
      judgeClass: "demo-visual",
      judgeScore: 8,
      legendFailures: 2,
    });
    // Linha criada só pelo contador de legenda: o resto vem vazio.
    expect(mapa.get(ID_B)).toMatchObject({
      sourceHandle: null,
      postedAt: null,
      judgeScore: null,
      legendFailures: 0,
    });
    expect(mapa.has(ID_C)).toBe(false);
  });

  it("sem id válido: mapa vazio e nenhuma consulta", async () => {
    const { loadSignals } = await sinaisDoRadar();
    expect((await loadSignals([])).size).toBe(0);
    expect((await loadSignals([null, undefined, "", "torto"])).size).toBe(0);
    expect(executar).not.toHaveBeenCalled();
  });

  it("lista grande vai em lotes de 500 ids", async () => {
    const ids = Array.from(
      { length: 501 },
      (_, i) => `0a1b2c3d-0000-4000-8000-${String(i).padStart(12, "0")}`
    );
    banco({ sinais: [linhaDoBanco({ candidateId: ids[0] }), linhaDoBanco({ candidateId: ids[500] })] });
    const { loadSignals } = await sinaisDoRadar();
    const mapa = await loadSignals(ids);
    expect(consultas().map((c) => c.params.length)).toEqual([500, 1]);
    expect([...mapa.keys()]).toEqual([ids[0], ids[500]]);
  });

  it("falha no meio da leitura é tudo ou nada: mapa vazio (a fila não é ordenada por dois critérios misturados)", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ids = Array.from(
      { length: 501 },
      (_, i) => `0a1b2c3d-0000-4000-8000-${String(i).padStart(12, "0")}`
    );
    executar
      .mockResolvedValueOnce({ rows: [linhaDoBanco({ candidateId: ids[0] })] })
      .mockRejectedValueOnce(new Error("connection terminated unexpectedly"));
    const { loadSignals } = await sinaisDoRadar();
    expect((await loadSignals(ids)).size).toBe(0);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("leitura em viral_candidate_signals falhou"));
  });
});

describe("Fase 14 (1c) — bumpLegendFailure: conta a montagem que falhou por falta de legenda", () => {
  it("incrementa NO banco de dados, numa consulta só (cria a linha com 1 se não existe), e devolve o total", async () => {
    banco({ contador: 3 });
    const { bumpLegendFailure } = await sinaisDoRadar();
    expect(await bumpLegendFailure(ID_A)).toBe(3);

    expect(consultas()).toHaveLength(1);
    const [c] = consultas();
    expect(gravado(c)).toEqual({ candidate_id: ID_A, legend_failures: 1 });
    expect(lerUpsert(c.sql).set).toEqual([
      `"legend_failures" = ${T}."legend_failures" + 1`,
      CARIMBO,
    ]);
    expect(lerUpsert(c.sql).returning).toBe('"legend_failures"');
  });

  it("falha da consulta (candidato apagado, banco de dados fora do ar): null com aviso — nunca lança", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ contador: new Error("connect ECONNREFUSED 127.0.0.1:5432") });
    const { bumpLegendFailure } = await sinaisDoRadar();
    expect(await bumpLegendFailure(ID_A)).toBeNull();
    expect(aviso).toHaveBeenCalledWith(
      expect.stringContaining("contador de legenda em viral_candidate_signals falhou")
    );
  });
});

describe("Fase 14 (revisão do 1e) — clearJudgeVerdict: o veredito da descoberta sai quando o painel aprova o link de novo", () => {
  it("apaga SÓ a classe e a nota do juiz, numa consulta, na linha do candidato — o resto dos sinais fica", async () => {
    const { clearJudgeVerdict } = await sinaisDoRadar();
    expect(await clearJudgeVerdict(ID_A)).toBe(true);
    expect(consultas()).toHaveLength(1);
    const [c] = consultas();
    expect(c.sql).toBe(
      `update ${T} set "judge_class" = $1, "judge_score" = $2, "updated_at" = now() ` +
        `where ${T}."candidate_id" = $3`
    );
    expect(c.params).toEqual([null, null, ID_A]);
  });

  it("RADAR_SIGNALS=off ou id que não é uuid: false e nenhuma consulta", async () => {
    const { clearJudgeVerdict } = await sinaisDoRadar();
    for (const id of ["", "123", `${ID_A} `, undefined, null]) {
      expect(await clearJudgeVerdict(id as string), String(id)).toBe(false);
    }
    vi.stubEnv("RADAR_SIGNALS", "off");
    expect(await clearJudgeVerdict(ID_A)).toBe(false);
    expect(executar).not.toHaveBeenCalled();
  });

  it("sem a tabela (migration 0024 não aplicada): false, não lança — e o aviso de tabela ausente é o mesmo, um só", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ limpeza: semTabela(), sinais: semTabela() });
    const { clearJudgeVerdict, loadSignals } = await sinaisDoRadar();
    expect(await clearJudgeVerdict(ID_A)).toBe(false);
    expect(await clearJudgeVerdict(ID_B)).toBe(false);
    expect((await loadSignals([ID_A])).size).toBe(0);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
  });

  it("outra falha avisa com o motivo, uma vez — nunca lança", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ limpeza: new Error("connect ECONNREFUSED 127.0.0.1:5432") });
    const { clearJudgeVerdict } = await sinaisDoRadar();
    expect(await clearJudgeVerdict(ID_A)).toBe(false);
    expect(await clearJudgeVerdict(ID_B)).toBe(false);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain(
      "limpeza do veredito em viral_candidate_signals falhou"
    );
    expect(String(aviso.mock.calls[0][0])).toContain("ECONNREFUSED");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Sem a tabela, e com a flag desligada: o fluxo antigo continua
// ─────────────────────────────────────────────────────────────────────────

describe("Fase 14 (1c) — sem a tabela (migration 0024 não aplicada) nada quebra", () => {
  it("gravação, leitura e contador não lançam, não gravam nada — e o aviso é UM SÓ no processo", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ sinais: semTabela(), gravacao: semTabela(), contador: semTabela() });
    const { saveSignals, loadSignals, bumpLegendFailure } = await sinaisDoRadar();

    // Uma varredura inteira sem a tabela: 20 candidatos gravados, leitura, contador.
    for (let i = 0; i < 20; i++) expect(await saveSignals(ID_A, DA_DESCOBERTA)).toBe(false);
    expect((await loadSignals([ID_A, ID_B])).size).toBe(0);
    expect(await bumpLegendFailure(ID_A)).toBeNull();
    expect(await saveSignals(ID_B, { judgeScore: 5 })).toBe(false);

    expect(executar).toHaveBeenCalledTimes(23);
    expect(aviso).toHaveBeenCalledTimes(1);
    const texto = String(aviso.mock.calls[0][0]);
    expect(texto).toContain("tabela viral_candidate_signals ausente");
    expect(texto).toContain("0024");
    expect(texto).toContain("Aviso único");
    // O aviso não despeja a consulta nem os parâmetros (o Drizzle embrulha o
    // erro do driver numa mensagem "Failed query: …").
    expect(texto).not.toContain("Failed query");
    expect(texto).not.toContain(ID_A);
  });

  it("outra falha (o candidato foi apagado: a FK recusa) avisa com o motivo de verdade, uma vez por operação", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({
      gravacao: erroPg(
        'insert or update on table "viral_candidate_signals" violates foreign key constraint ' +
          '"viral_candidate_signals_candidate_id_viral_candidates_id_fk"',
        "23503"
      ),
      contador: new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    });
    const { saveSignals, bumpLegendFailure } = await sinaisDoRadar();
    expect(await saveSignals(ID_A, DA_DESCOBERTA)).toBe(false);
    expect(await saveSignals(ID_B, DA_DESCOBERTA)).toBe(false);
    expect(aviso).toHaveBeenCalledTimes(1);
    const daGravacao = String(aviso.mock.calls[0][0]);
    expect(daGravacao).toContain("gravação em viral_candidate_signals falhou");
    expect(daGravacao).toContain("violates foreign key constraint");
    expect(daGravacao).not.toContain("tabela viral_candidate_signals ausente");
    expect(daGravacao).not.toContain("Failed query");

    // Outra operação, outro problema: tem o próprio aviso.
    expect(await bumpLegendFailure(ID_A)).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(2);
    expect(String(aviso.mock.calls[1][0])).toContain("ECONNREFUSED");
  });

  it("reconhece a tabela ausente pelo código do Postgres; coluna ausente é outra falha", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Coluna que o código conhece e o banco de dados ainda não tem: mensagem
    // parecida, outro código — não é "tabela ausente".
    banco({
      gravacao: erroPg(
        'column "judge_score" of relation "viral_candidate_signals" does not exist',
        "42703"
      ),
      // Erro sem código (outro driver): vale a mensagem.
      sinais: new Error('relation "public.viral_candidate_signals" does not exist'),
    });
    const { saveSignals, loadSignals } = await sinaisDoRadar();
    expect(await saveSignals(ID_A, DA_DESCOBERTA)).toBe(false);
    expect(String(aviso.mock.calls[0][0])).toContain("gravação em viral_candidate_signals falhou");
    expect((await loadSignals([ID_A])).size).toBe(0);
    expect(String(aviso.mock.calls[1][0])).toContain("tabela viral_candidate_signals ausente");
    expect(aviso).toHaveBeenCalledTimes(2);
  });
});

describe("Fase 14 (1c) — RADAR_SIGNALS=off: nada é lido nem gravado", () => {
  it.each(["off", "0", "false", "OFF"])("RADAR_SIGNALS=%s → nenhuma consulta", async (valor) => {
    vi.stubEnv("RADAR_SIGNALS", valor);
    const { saveSignals, loadSignals, bumpLegendFailure, radarSignalsEnabled } =
      await sinaisDoRadar();
    expect(radarSignalsEnabled()).toBe(false);
    expect(await saveSignals(ID_A, DA_DESCOBERTA)).toBe(false);
    expect((await loadSignals([ID_A, ID_B])).size).toBe(0);
    expect(await bumpLegendFailure(ID_A)).toBeNull();
    expect(executar).not.toHaveBeenCalled();
  });

  it("ligada por padrão; valor torto na env avisa e segue ligada", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { radarSignalsEnabled } = await sinaisDoRadar();
    expect(radarSignalsEnabled()).toBe(true);
    vi.stubEnv("RADAR_SIGNALS", "talvez");
    expect(radarSignalsEnabled()).toBe(true);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("RADAR_SIGNALS=talvez"));
  });
});

// ─────────────────────────────────────────────────────────────────────────
// A conta LIDA: nasce na leitura, viaja no candidato, chega à gravação
// ─────────────────────────────────────────────────────────────────────────

describe("Fase 14 (1c) — a conta LIDA viaja no candidato em memória até a gravação", () => {
  it("mapFxTimeline carimba a conta da página (sem @) em vídeo e em texto; no repost ela NÃO é o autor", async () => {
    const { mapFxTimeline } = await leitorDoX();
    const out = mapFxTimeline(
      pagina(
        post({ id: "2127474840118702001", autor: "_akhaliq" }),
        post({ id: "2127474840118702002", autor: "_akhaliq", video: false }),
        post({ id: "2127474840118702003", autor: "outrolab", repostadoPor: "_akhaliq" })
      ),
      "@_akhaliq",
      { nowMs: NOW_MS }
    );
    expect(out.map((c) => [c.sourcePlatform, c.author, c.contaLida])).toEqual([
      ["x", "@_akhaliq", "_akhaliq"],
      ["x-text", "@_akhaliq", "_akhaliq"],
      // O crédito segue com o autor original; a conta lida é quem repostou.
      ["x", "@outrolab", "_akhaliq"],
    ]);
  });

  it("signalsFromCandidate: os sinais da leitura e a conta lida viram a entrada da gravação", async () => {
    const { mapFxTimeline } = await leitorDoX();
    const { signalsFromCandidate } = await sinaisDoRadar();
    const [c] = mapFxTimeline(
      pagina(post({ id: "2127474840118702003", autor: "outrolab", repostadoPor: "_akhaliq" })),
      "_akhaliq",
      { nowMs: NOW_MS }
    );
    expect(signalsFromCandidate(c)).toEqual({
      sourceHandle: "_akhaliq",
      postedAt: new Date(NOW_MS - 3 * HORA_MS),
      durationS: 48.6,
      authorFollowers: 250_000,
      sample: { views: 60_000, likes: 900, at: new Date(NOW_MS) },
      vph: 20_000,
      authorRatio: 1,
      preScore: expect.closeTo(Math.log10(20_001), 9),
    });
  });

  it("candidato de fonte que não mede sinais (YouTube, Reddit…): entrada vazia, e a gravação nem toca o banco de dados", async () => {
    const { signalsFromCandidate, saveSignals } = await sinaisDoRadar();
    expect(signalsFromCandidate({})).toEqual({});
    expect(await saveSignals(ID_A, signalsFromCandidate({}))).toBe(false);
    expect(executar).not.toHaveBeenCalled();
  });

  it("a ponte relê o post por id: o candidato sai SEM conta lida (ninguém leu a página de uma conta)", async () => {
    const { signalsFromCandidate } = await sinaisDoRadar();
    const t = post({ id: "2127474840118702004", autor: "Kling_ai" });
    const c = mapFxStatusToCandidate({ code: 200, tweet: t }, t.id, {
      nowMs: NOW_MS,
      windowHours: 48,
    });
    expect(c).toMatchObject({ sourcePlatform: "x", author: "@Kling_ai" });
    expect(c?.contaLida).toBeUndefined();
    // Os sinais da leitura seguem; só a conta lida fica de fora da gravação.
    const entrada = signalsFromCandidate(c!);
    expect(entrada).not.toHaveProperty("sourceHandle");
    expect(entrada).toMatchObject({ durationS: 48.6, vph: 20_000 });
  });

  it("da varredura à gravação: o candidato achado por repost atravessa os filtros e grava a conta LIDA em source_handle", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { readXWatchlist } = await leitorDoX();
    const { signalsFromCandidate, saveSignals } = await sinaisDoRadar();
    const fx = fxFalso({
      OpenAI: pagina(),
      _akhaliq: pagina(
        post({ id: "2127474840118702003", autor: "outrolab", repostadoPor: "_akhaliq" })
      ),
    });
    const { candidatos } = await readXWatchlist({
      sementes: ["OpenAI"],
      banco: ["@_akhaliq"],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    // O mesmo caminho da task da varredura: tema, heurística, assunto, dedup.
    const filtrados = candidatos.filter((c) => isXTrendCandidate(c)).filter(passesHeuristicQuality);
    const novos = dedupeCandidates(groupByTopic(filtrados).winners, new Set<string>());
    expect(novos).toHaveLength(1);
    expect(novos[0]).toMatchObject({ author: "@outrolab", contaLida: "_akhaliq" });

    // A gravação com a classe e a nota do juiz somadas aos sinais do candidato
    // (é o que o item 1d acrescenta à gravação que a varredura já faz).
    expect(
      await saveSignals(ID_A, {
        ...signalsFromCandidate(novos[0]),
        judgeClass: "demo-visual",
        judgeScore: 8,
      })
    ).toBe(true);
    const [c] = consultas();
    expect(gravado(c)).toEqual({
      candidate_id: ID_A,
      source_handle: "_akhaliq",
      posted_at: new Date(NOW_MS - 3 * HORA_MS).toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      views_first: 60_000,
      likes_first: 900,
      sampled_first_at: new Date(NOW_MS).toISOString(),
      views_last: 60_000,
      likes_last: 900,
      sampled_last_at: new Date(NOW_MS).toISOString(),
      vph: 20_000,
      author_ratio: 1,
      pre_score: expect.closeTo(Math.log10(20_001), 9),
      judge_class: "demo-visual",
      judge_score: 8,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Views que a fonte não mandou: desconhecidas, não zero
// ─────────────────────────────────────────────────────────────────────────

// Revisão do 1c. O fxtwitter às vezes responde `views: null` (ou sem o campo).
// A leitura segue com 0 — o post ainda passa a régua pelas curtidas —, mas
// esse 0 é "não sei", não uma medida. Gravado, diria que o post foi lido com
// zero views, velocidade 0 e pré-nota 0; e a 1ª leitura não é reescrita.
describe("Fase 14 (1c) — views que a fonte não mandou ficam VAZIAS na gravação, não zeradas", () => {
  const ID_DO_POST = "2127474840118702005";
  const { views: _foraDaResposta, ...SEM_O_CAMPO } = post({ id: ID_DO_POST, autor: "_akhaliq" });
  /** O mesmo vídeo em três respostas da fonte. */
  const SEM_VIEWS: Array<[string, unknown]> = [
    ["views: null", post({ id: ID_DO_POST, autor: "_akhaliq", views: null })],
    ["sem o campo views", SEM_O_CAMPO],
    ["views: 0", post({ id: ID_DO_POST, autor: "_akhaliq", views: 0 })],
  ];
  const POSTADO = new Date(NOW_MS - 3 * HORA_MS);
  const LIDO = new Date(NOW_MS);

  it.each(SEM_VIEWS)(
    "%s — o post passa a régua pelas curtidas, e a entrada da gravação sai sem as views e sem o que se calcula delas",
    async (_resposta, t) => {
      const { mapFxTimeline } = await leitorDoX();
      const { signalsFromCandidate } = await sinaisDoRadar();
      const out = mapFxTimeline(pagina(t), "_akhaliq", { nowMs: NOW_MS });
      expect(out).toHaveLength(1);
      // Em memória nada muda: a régua e a varredura seguem contando com 0.
      expect(out[0]).toMatchObject({ sourcePlatform: "x", score: 0 });
      expect(out[0].sinais).toMatchObject({ views: 0, likes: 900, viewsPorHora: 0, preScore: 0 });
      // Para o banco de dados, só vai o que foi medido.
      expect(signalsFromCandidate(out[0])).toEqual({
        sourceHandle: "_akhaliq",
        postedAt: POSTADO,
        durationS: 48.6,
        authorFollowers: 250_000,
        sample: { views: null, likes: 900, at: LIDO },
      });
    }
  );

  it("no banco de dados: views, velocidade, razão do autor e pré-nota ficam vazias; data, duração, seguidores e curtidas são gravados", async () => {
    const { mapFxTimeline } = await leitorDoX();
    const { signalsFromCandidate, saveSignals } = await sinaisDoRadar();
    const [c] = mapFxTimeline(pagina(SEM_VIEWS[0][1]), "_akhaliq", { nowMs: NOW_MS });
    expect(await saveSignals(ID_A, signalsFromCandidate(c))).toBe(true);

    const [q] = consultas();
    // Nenhum zero: views_first, views_last, vph, author_ratio e pre_score nem
    // vão como parâmetro (ficam com o default da coluna: vazio).
    expect(gravado(q)).toEqual({
      candidate_id: ID_A,
      source_handle: "_akhaliq",
      posted_at: POSTADO.toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      likes_first: 900,
      sampled_first_at: LIDO.toISOString(),
      likes_last: 900,
      sampled_last_at: LIDO.toISOString(),
    });
    // Velocidade, razão do autor e pré-nota também ficam fora do SET: se o
    // candidato já tiver linha, a gravação não apaga o que estava medido.
    expect(lerUpsert(q.sql).set).toEqual([
      ficaODaDescoberta("source_handle"),
      troca("posted_at"),
      troca("duration_s"),
      troca("author_followers"),
      ficaODaPrimeiraLeitura("views_first"),
      ficaODaPrimeiraLeitura("likes_first"),
      ficaODaDescoberta("sampled_first_at"),
      troca("views_last"),
      troca("likes_last"),
      troca("sampled_last_at"),
      CARIMBO,
    ]);
  });

  it("a razão do autor tirada de views desconhecidas (bate no piso, 0,25) não é gravada; com views medidas, segue como antes", async () => {
    const { mapFxTimeline } = await leitorDoX();
    const { signalsFromCandidate } = await sinaisDoRadar();
    // Cinco posts MADUROS do mesmo autor: fora da janela de 48 h não viram
    // candidato, mas são a régua com que o post novo é comparado.
    const maduros = [1, 2, 3, 4, 5].map((n) =>
      post({ id: `212747484011870201${n}`, autor: "_akhaliq", horas: 60 + n, video: false })
    );
    const lerPagina = (views: number | null) =>
      mapFxTimeline(
        pagina(post({ id: ID_DO_POST, autor: "_akhaliq", views }), ...maduros),
        "_akhaliq",
        { nowMs: NOW_MS }
      );

    const semViews = lerPagina(null);
    expect(semViews).toHaveLength(1);
    // Em memória a conta sai "1/4 do que o autor costuma render"…
    expect(semViews[0].sinais?.razaoAutor).toBe(0.25);
    // …e não é isso que foi medido.
    const entrada = signalsFromCandidate(semViews[0]);
    expect(entrada.authorRatio).toBeUndefined();
    expect(entrada.vph).toBeUndefined();
    expect(entrada.preScore).toBeUndefined();

    const comViews = lerPagina(60_000);
    expect(comViews).toHaveLength(1);
    const razao = comViews[0].sinais?.razaoAutor ?? 0;
    expect(razao).toBeGreaterThan(1);
    expect(signalsFromCandidate(comViews[0])).toMatchObject({
      sample: { views: 60_000, likes: 900, at: LIDO },
      vph: 20_000,
      authorRatio: razao,
      preScore: comViews[0].sinais?.preScore,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────
// A task da varredura: é ela que grava
// ─────────────────────────────────────────────────────────────────────────

// TEMPO PRÓPRIO: cada teste daqui carrega a task com o grafo inteiro de módulos
// dela, e a 1ª carga ainda os transforma. Com o disco ocupado isso já passou
// dos 5 s padrão do Vitest — e o teste seguinte recebia, no mesmo banco de
// dados de mentira, as consultas da varredura que seguia rodando no anterior.
describe("Fase 14 (1c) — a varredura grava os sinais e a conta LIDA do candidato que acabou de entrar", { timeout: 30_000 }, () => {
  const URL_DO_POST = "https://x.com/outrolab/status/2127474840118702003";
  /** A watchlist do teste: duas contas, e o vídeo chega pelo REPOST da segunda. */
  const PAGINAS = {
    OpenAI: pagina(),
    _akhaliq: pagina(
      post({ id: "2127474840118702003", autor: "outrolab", repostadoPor: "_akhaliq" })
    ),
  };
  let fetchDoX: typeof fetch;

  beforeEach(() => {
    // A task lê o relógio de verdade: a data fica fixa (os timers seguem reais).
    vi.useFakeTimers({ toFake: ["Date"], now: NOW_MS });
    vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
    vi.stubEnv("VIRAL_X_WATCHLIST", "OpenAI,_akhaliq");
    vi.stubEnv("VIRAL_X_BANK_PER_SWEEP", "0");
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    vi.stubEnv("VIRAL_X_RETRY_DELAY_MS", "0");
    fetchDoX = fxFalso(PAGINAS).fetchFn;
    vi.stubGlobal("fetch", fetchDoX);
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const doCandidato = () =>
    consultas().filter((c) => c.sql.startsWith('insert into "viral_candidates" '));
  const dosSinais = () => consultas().filter((c) => c.sql.startsWith(`insert into ${T} `));

  it("candidato achado por repost: entra em viral_candidates com o autor ORIGINAL e, logo depois, os sinais com a conta LIDA", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, xWatchlistFound: 1, inserted: 1 });

    // O candidato entra primeiro (a FK dos sinais aponta para ele)…
    const ordem = consultas().map((c) => c.sql);
    const iCandidato = ordem.findIndex((s) => s.startsWith('insert into "viral_candidates" '));
    const iSinais = ordem.findIndex((s) => s.startsWith(`insert into ${T} `));
    expect(iCandidato).toBeGreaterThan(-1);
    expect(iSinais).toBeGreaterThan(iCandidato);
    expect(doCandidato()).toHaveLength(1);
    const [candidato] = doCandidato();
    // …pedindo de volta o id da linha que acabou de entrar.
    expect(candidato.sql).toMatch(/ on conflict do nothing returning "id"$/);
    expect(candidato.params).toEqual(
      expect.arrayContaining([DONO, "x", URL_DO_POST, "@outrolab", "Frase do juiz", "new"])
    );

    // …e os sinais dele levam a conta lida e os números da leitura.
    expect(dosSinais()).toHaveLength(1);
    expect(gravado(dosSinais()[0])).toEqual({
      candidate_id: ID_A,
      source_handle: "_akhaliq",
      posted_at: new Date(NOW_MS - 3 * HORA_MS).toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      views_first: 60_000,
      likes_first: 900,
      sampled_first_at: new Date(NOW_MS).toISOString(),
      views_last: 60_000,
      likes_last: 900,
      sampled_last_at: new Date(NOW_MS).toISOString(),
      vph: 20_000,
      author_ratio: 1,
      pre_score: expect.closeTo(Math.log10(20_001), 9),
    });
    expect(aviso).not.toHaveBeenCalled();
  });

  it("vídeo que a fonte mandou SEM views: o candidato entra pelas curtidas, e os sinais dele vão sem views, sem velocidade e sem pré-nota", async () => {
    vi.stubGlobal(
      "fetch",
      fxFalso({
        OpenAI: pagina(),
        _akhaliq: pagina(
          post({
            id: "2127474840118702003",
            autor: "outrolab",
            repostadoPor: "_akhaliq",
            views: null,
          })
        ),
      }).fetchFn
    );
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, xWatchlistFound: 1, inserted: 1 });

    expect(dosSinais()).toHaveLength(1);
    // Nenhuma coluna de views nem das medidas que saem delas: ficam vazias,
    // em vez de dizer "zero views, velocidade 0, pré-nota 0" para sempre.
    expect(gravado(dosSinais()[0])).toEqual({
      candidate_id: ID_A,
      source_handle: "_akhaliq",
      posted_at: new Date(NOW_MS - 3 * HORA_MS).toISOString(),
      duration_s: 48.6,
      author_followers: 250_000,
      likes_first: 900,
      sampled_first_at: new Date(NOW_MS).toISOString(),
      likes_last: 900,
      sampled_last_at: new Date(NOW_MS).toISOString(),
    });
  });

  it("o candidato já existia (o INSERT não devolve linha): nada é gravado — os sinais da descoberta ficam como estão", async () => {
    banco({ idDoCandidatoNovo: null });
    await rodarVarredura();
    expect(doCandidato()).toHaveLength(1);
    expect(dosSinais()).toHaveLength(0);
  });

  it("sem a tabela de sinais (migration 0024 não aplicada): o candidato entra e a varredura conclui como antes, com um aviso só", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ gravacao: semTabela() });
    const resultado = await rodarVarredura();
    expect(resultado).toMatchObject({ enabled: true, inserted: 1 });
    expect(dosSinais()).toHaveLength(1); // tentou gravar, o banco de dados recusou
    // A falha dos sinais não é falha do candidato…
    const avisosDaTask = mockLogger.warn.mock.calls.map((c) => String(c[0]));
    expect(avisosDaTask.filter((a) => a.includes("insert de candidato falhou"))).toEqual([]);
    // …e a varredura vai até o fim: pauta disparada e telemetria gravada.
    expect(mockPauta).toHaveBeenCalledTimes(1);
    expect(consultas().some((c) => c.sql.startsWith('insert into "radar_runs" '))).toBe(true);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
  });

  it("RADAR_SIGNALS=off: a varredura faz as MESMAS consultas, menos a dos sinais", async () => {
    const semOsSinais = (cs: Consulta[]) =>
      cs.filter((c) => !c.sql.includes("viral_candidate_signals"));
    await rodarVarredura();
    const ligada = consultas();
    expect(ligada.length - semOsSinais(ligada).length).toBe(1);

    executar.mockClear();
    vi.stubEnv("RADAR_SIGNALS", "off");
    const resultado = await rodarVarredura();
    const desligada = consultas();
    expect(resultado).toMatchObject({ enabled: true, inserted: 1 });
    expect(desligada.every((c) => !c.sql.includes("viral_candidate_signals"))).toBe(true);
    expect(desligada).toEqual(semOsSinais(ligada));
  });

  it("sem dono do radar (VIRAL_RADAR_USER_ID vazio) a varredura sai antes de tudo: não lê o X nem toca o banco de dados", async () => {
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    expect(await rodarVarredura()).toMatchObject({ enabled: false, inserted: 0 });
    expect(executar).not.toHaveBeenCalled();
    expect(fetchDoX).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Contas quentes: a conta lida também esquenta
// ─────────────────────────────────────────────────────────────────────────

describe("Fase 14 (1c) — contas quentes: quem rende por repost entra na lista", () => {
  /** Três candidatos do dono: um achado por repost, um na página do autor, um colado no painel. */
  const DO_DONO: Banco = {
    candidatos: {
      [DONO]: [
        [ID_A, "@outrolab"],
        [ID_B, "@OpenAI"],
        [ID_C, "@minchoi"],
      ],
      [CLIENTE]: [[ID_DO_CLIENTE, "@perfilDoCliente"]],
    },
    sinais: [
      linhaDoBanco({ candidateId: ID_A, sourceHandle: "_akhaliq" }),
      linhaDoBanco({ candidateId: ID_B, sourceHandle: "OpenAI" }),
      // ID_C não tem linha de sinais (candidato colado no painel).
    ],
  };
  /** A lista de antes do 1c: só os autores. */
  const SO_OS_AUTORES = ["outrolab", "OpenAI", "minchoi"];

  it("loadHotXAuthors: a conta LIDA entra junto do autor; candidato sem sinais vale pelo autor, como antes", async () => {
    banco(DO_DONO);
    const { loadHotXAuthors } = await leitorDoX();
    expect(await loadHotXAuthors(DONO, NOW_MS)).toEqual([
      "_akhaliq",
      "outrolab",
      "OpenAI",
      "minchoi",
    ]);

    const [dosCandidatos, dosSinais] = consultas();
    expect(consultas()).toHaveLength(2);
    // A consulta dos candidatos é a do 1b (dono, fonte, não dispensado ou só
    // expirado, 7 dias) — agora trazendo também o id.
    expect(dosCandidatos.sql).toContain('select "id", "author" from "viral_candidates" where ');
    expect(dosCandidatos.sql).toContain(
      '("viral_candidates"."status" <> $4 or "viral_candidates"."fail_reason" = $5)'
    );
    expect(dosCandidatos.params.slice(0, 5)).toEqual([DONO, "x", "x-text", "dismissed", "expirado"]);
    // Os sinais são pedidos SÓ pelos ids que a consulta acima devolveu: o
    // candidato reprovado pelo juiz não esquenta nem o autor nem a conta lida.
    expect(dosSinais.sql).toBe(
      `select ${LISTA_DE_COLUNAS} from ${T} where ${T}."candidate_id" in ($1, $2, $3)`
    );
    expect(dosSinais.params).toEqual([ID_A, ID_B, ID_C]);
  });

  it("varredura de rodízio: a conta do banco que rendeu por repost é lida entre as quentes", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    banco({
      candidatos: { [DONO]: [[ID_A, "@outrolab"]] },
      sinais: [linhaDoBanco({ candidateId: ID_A, sourceHandle: "_akhaliq" })],
    });
    const { readXWatchlist } = await leitorDoX();
    const fx = fxFalso({ a: pagina(), b: pagina(), c: pagina(), _akhaliq: pagina() });
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c"],
      banco: ["_akhaliq"],
      nowMs: NOW_MS,
      completa: false,
      userId: DONO,
      seed: 7,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    // O autor (@outrolab) nem está na lista; quem esquenta é a conta lida.
    expect(leitura.contas[0]).toMatchObject({ handle: "_akhaliq", origem: "banco", motivo: "quente" });
    expect(leitura.contas.slice(1).map((c) => c.motivo)).toEqual(["rodizio", "rodizio", "rodizio"]);
  });

  it("RADAR_SIGNALS=off: a lista e a varredura são as de antes — só os autores, e a tabela de sinais nem é consultada", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("RADAR_SIGNALS", "off");
    banco(DO_DONO);
    const { loadHotXAuthors, readXWatchlist } = await leitorDoX();
    expect(await loadHotXAuthors(DONO, NOW_MS)).toEqual(SO_OS_AUTORES);
    expect(consultas()).toHaveLength(1);
    expect(consultas()[0].sql).toContain(' from "viral_candidates" ');

    // E no rodízio a conta do banco volta ao fim da fila, sem esquentar.
    const fx = fxFalso({ a: pagina(), b: pagina(), c: pagina(), _akhaliq: pagina() });
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c"],
      banco: ["_akhaliq"],
      nowMs: NOW_MS,
      completa: false,
      userId: DONO,
      seed: 7,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(leitura.contas.map((c) => c.motivo)).toEqual(["rodizio", "rodizio", "rodizio", "rodizio"]);
    expect(leitura.contas[3]).toMatchObject({ handle: "_akhaliq", origem: "banco" });
    expect(consultas().every((c) => !c.sql.includes("viral_candidate_signals"))).toBe(true);
  });

  it("sem a tabela de sinais: a lista é a de antes, com UM aviso — e a leitura dos candidatos não é dada como falha", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({ ...DO_DONO, sinais: semTabela() });
    const { loadHotXAuthors } = await leitorDoX();
    expect(await loadHotXAuthors(DONO, NOW_MS)).toEqual(SO_OS_AUTORES);
    expect(await loadHotXAuthors(DONO, NOW_MS)).toEqual(SO_OS_AUTORES);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
    expect(String(aviso.mock.calls[0][0])).not.toContain("contas quentes");
  });

  it("conta de cliente: lê só as próprias linhas e pede só os sinais dos próprios candidatos — nada do dono vaza", async () => {
    banco(DO_DONO);
    const { loadHotXAuthors } = await leitorDoX();
    expect(await loadHotXAuthors(CLIENTE, NOW_MS)).toEqual(["perfilDoCliente"]);
    const [dosCandidatos, dosSinais] = consultas();
    expect(dosCandidatos.params[0]).toBe(CLIENTE);
    expect(dosCandidatos.params).not.toContain(DONO);
    expect(dosSinais.params).toEqual([ID_DO_CLIENTE]);
    // E a conta lida gravada para o dono não aparece na lista do cliente.
    expect(await loadHotXAuthors("cliente-sem-candidato", NOW_MS)).toEqual([]);
    expect(consultas()).toHaveLength(3); // sem candidato, nem pergunta pelos sinais
  });
});

// ─────────────────────────────────────────────────────────────────────────
// Escopo: a tabela é do radar do dono
// ─────────────────────────────────────────────────────────────────────────

// "Conta de cliente não é afetada": o módulo não recebe conta nenhuma — grava
// e lê pelo id do candidato, e quem o chama é que roda para o dono do radar.
// O contrato abaixo é ESTÁTICO (lê os arquivos de verdade, no padrão do 1a e
// do 1b): se alguém ligar os sinais num caminho de cliente sem a guarda do
// dono, ou acessar a tabela por fora do módulo, o teste reprova.
//
// Revisão do 1c — o contrato das tasks de cliente comparava só a POSIÇÃO no
// texto da primeira guarda com a da primeira chamada, e aprovava guarda de
// outra coisa, guarda em outra função e guarda negada. Agora a task é lida
// com o parser do TypeScript e vale CADA uso, que tem de estar dentro do `if`
// da guarda. E quem importa o módulo virou lista fechada, src/ incluído.
describe("Fase 14 (1c) — escopo: os sinais não chegam a conta de cliente", () => {
  /**
   * O módulo dos sinais como aparece num import, de qualquer pasta:
   * "./radar-signals.js", "../src/intelligence/radar-signals.js"…
   */
  const IMPORTA_OS_SINAIS = /["'](?:[^"'\n]*\/)?radar-signals\.js["']/;
  const ehOModuloDosSinais = (especificador: string) =>
    IMPORTA_OS_SINAIS.test(`"${especificador}"`);
  const A_TABELA = /viralCandidateSignals|viral_candidate_signals/;
  const USA_OS_SINAIS = new RegExp(
    `${IMPORTA_OS_SINAIS.source}|\\bRADAR_SIGNALS\\b|${A_TABELA.source}`
  );
  /** Guarda da conta do dono: as duas funções, e o módulo de onde têm de vir. */
  const FUNCOES_DA_GUARDA = ["isOwnerAccount", "xTrendsOnlyFor"];
  const MODULO_DA_GUARDA = /(?:^|\/)orchestration\/x-trends-only\.js$/;

  /** Tasks que rodam para QUALQUER conta (clientes do SaaS e o painel). */
  const TASKS_DE_CLIENTE = [
    "enqueue-for-active-accounts.ts",
    "enqueue-content.ts",
    "generate-content.ts",
    "regenerate-for-account.ts",
    "post-custom.ts",
    "publish-approved.ts",
    "assemble-tweet-reel.ts",
    "assemble-tweet-print.ts",
  ];

  /**
   * Tasks que usam os sinais e rodam SÓ para o dono do radar (a conta delas é
   * VIRAL_RADAR_USER_ID). Quem entra aqui prova, como a varredura mais abaixo,
   * que sai antes de qualquer gravação quando não há dono.
   */
  const TASKS_SO_DO_DONO: readonly string[] = ["discover-viral-clips.ts"];

  /**
   * EXCEÇÃO EXPLÍCITA — task que atende mais de uma conta e usa os sinais só
   * atrás da guarda do dono. Hoje: a ponte Agent-Reach (item 1d), que aceita
   * `payload.userId` e grava os sinais do candidato dentro de
   * `if (isOwnerAccount(userId))` — o comportamento com conta de cliente está
   * em radar-descoberta-1d.test.ts —, e o link colado no painel (revisão do
   * 1e: enrich-radar-candidate.ts apaga o veredito da descoberta dentro de
   * `if (enriched && isOwnerAccount(userId))` — conta de cliente em
   * radar-revivido-1e.test.ts), e a montagem do tweet-reel (revisão do 1f:
   * assemble-tweet-reel.ts conta a falha de legenda dentro de
   * `if (isOwnerAccount(userId))` — conta de cliente em
   * radar-legenda-1f.test.ts). É pelo mesmo arquivo da montagem que entra a
   * releitura do post (item 1g). Estar na lista não basta: o teste confere que
   * CADA uso do que a task importa do módulo está dentro do `if` da guarda do
   * dono (usosSemGuardaDoDono).
   */
  const SO_ATRAS_DA_GUARDA_DO_DONO: readonly string[] = [
    "assemble-tweet-reel.ts",
    "enrich-radar-candidate.ts",
    "ingest-external-candidates.ts",
  ];

  /**
   * Módulos de src/ que importam os sinais — LISTA FECHADA. Um módulo de src/
   * pode ser chamado por task de cliente sem que task nenhuma importe os
   * sinais (o piloto automático, no item 1e), e aí o contrato das tasks não o
   * enxerga. Quem entra aqui usa os sinais só no caminho do dono e traz teste
   * com conta de cliente. Hoje: o leitor do X (contas quentes), com o teste
   * "conta de cliente: lê só as próprias linhas…" mais acima, e o piloto
   * automático (item 1e: lê os sinais só sob `xTrendsOnly`), com os testes
   * "conta de CLIENTE…" de radar-autopilot.test.ts.
   */
  const IMPORTAM_OS_SINAIS_EM_SRC: readonly string[] = [
    "src/intelligence/radar-autopilot.ts",
    "src/intelligence/x-watchlist.ts",
  ];

  /** O que usosSemGuardaDoDono devolve quando o módulo aparece fora de um import estático. */
  const FORA_DE_IMPORT_ESTATICO = "módulo dos sinais fora de import estático";

  /**
   * A condição de um `if` GARANTE a conta do dono? Só a chamada direta de uma
   * guarda (`guardas`: os nomes que o arquivo importa de x-trends-only.js),
   * sozinha ou somada a outras exigências com `&&`. Negada (`!`), como
   * alternativa (`||`) ou guardada antes numa variável, não é garantia que
   * este contrato saiba provar — e o que ele não prova, reprova.
   */
  function garanteODono(condicao: ts.Expression, guardas: ReadonlySet<string>): boolean {
    if (ts.isParenthesizedExpression(condicao)) {
      return garanteODono(condicao.expression, guardas);
    }
    if (ts.isBinaryExpression(condicao)) {
      return (
        condicao.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
        (garanteODono(condicao.left, guardas) || garanteODono(condicao.right, guardas))
      );
    }
    return (
      ts.isCallExpression(condicao) &&
      ts.isIdentifier(condicao.expression) &&
      guardas.has(condicao.expression.text)
    );
  }

  /**
   * O que a task importa do módulo dos sinais e usa SEM a guarda do dono
   * (cada nome uma vez, na ordem em que aparece). Lista vazia = aprovada.
   *
   * Vale CADA uso do nome importado — chamada, cópia para outra variável,
   * passagem como argumento —, e "atrás da guarda" é estar DENTRO do `if` cuja
   * condição garante o dono (garanteODono). No `else`, depois do `if` ou em
   * outra função, não vale. Import só de tipo não conta. O módulo citado fora
   * de um import estático (import dinâmico, reexportação) também reprova: o
   * contrato não teria como seguir os nomes.
   *
   * O que o contrato NÃO prova é o argumento da guarda (se a conta conferida é
   * a do post): isso fica com o teste de conta de cliente de cada item.
   */
  function usosSemGuardaDoDono(src: string): string[] {
    const arvore = ts.createSourceFile("task.ts", src, ts.ScriptTarget.Latest, true);
    /** Nomes, NESTE arquivo, do que vem do módulo dos sinais e das guardas do dono. */
    const dosSinais = new Set<string>();
    const guardas = new Set<string>();
    for (const declaracao of arvore.statements) {
      if (!ts.isImportDeclaration(declaracao)) continue;
      if (!ts.isStringLiteral(declaracao.moduleSpecifier)) continue;
      const modulo = declaracao.moduleSpecifier.text;
      const clausula = declaracao.importClause;
      // `import type { … }` não traz nada que rode.
      if (!clausula || clausula.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
      /** [nome neste arquivo, nome no módulo] de cada import de valor. */
      const nomes: Array<[string, string]> = [];
      if (clausula.name) nomes.push([clausula.name.text, "default"]);
      const lista = clausula.namedBindings;
      if (lista && ts.isNamespaceImport(lista)) nomes.push([lista.name.text, "*"]);
      if (lista && ts.isNamedImports(lista)) {
        for (const item of lista.elements) {
          // `a as b` é usado como `b`; `type T` não roda.
          if (!item.isTypeOnly) nomes.push([item.name.text, (item.propertyName ?? item.name).text]);
        }
      }
      for (const [local, original] of nomes) {
        if (ehOModuloDosSinais(modulo)) dosSinais.add(local);
        else if (MODULO_DA_GUARDA.test(modulo) && FUNCOES_DA_GUARDA.includes(original)) {
          guardas.add(local);
        }
      }
    }

    /** O nó está dentro do `if` (no bloco do "então") de uma guarda do dono? */
    const atrasDaGuarda = (no: ts.Node): boolean => {
      for (let filho = no, pai = no.parent; pai; filho = pai, pai = pai.parent) {
        if (
          ts.isIfStatement(pai) &&
          pai.thenStatement === filho &&
          garanteODono(pai.expression, guardas)
        ) {
          return true;
        }
      }
      return false;
    };
    /** `obj.nome` e `{ nome: valor }` só têm o mesmo nome: não são uso do import. */
    const ehSoNomeDePropriedade = (id: ts.Identifier): boolean =>
      (ts.isPropertyAccessExpression(id.parent) || ts.isPropertyAssignment(id.parent)) &&
      id.parent.name === id;

    const achados: string[] = [];
    const visitar = (no: ts.Node): void => {
      if (ts.isImportDeclaration(no)) return; // o import em si não é uso
      if (ts.isStringLiteralLike(no) && ehOModuloDosSinais(no.text)) {
        achados.push(FORA_DE_IMPORT_ESTATICO);
      } else if (
        ts.isIdentifier(no) &&
        dosSinais.has(no.text) &&
        !ehSoNomeDePropriedade(no) &&
        !atrasDaGuarda(no)
      ) {
        achados.push(no.text);
      }
      ts.forEachChild(no, visitar);
    };
    visitar(arvore);
    return [...new Set(achados)];
  }

  /** Arquivos .ts de src/ e trigger/ (fora os testes) cujo CÓDIGO casa com o padrão. */
  function arquivosQueUsam(padrao: RegExp): string[] {
    const achados: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(join(RAIZ, dir))) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const rel = `${dir}/${nome}`;
        if (statSync(join(RAIZ, rel)).isDirectory()) varrer(rel);
        else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts") && padrao.test(codigo(rel))) {
          achados.push(rel);
        }
      }
    };
    varrer("src");
    varrer("trigger");
    return achados.sort();
  }

  it("a tabela só é acessada pelo módulo dos sinais — é nele que mora o try/catch", () => {
    expect(
      arquivosQueUsam(A_TABELA),
      "leia e grave viral_candidate_signals por radar-signals.ts (saveSignals / loadSignals / bumpLegendFailure)"
    ).toEqual(["src/db/schema.ts", "src/intelligence/radar-signals.ts"]);
  });

  it("a flag RADAR_SIGNALS só é lida no módulo dos sinais", () => {
    expect(arquivosQueUsam(/\bRADAR_SIGNALS\b/)).toEqual(["src/intelligence/radar-signals.ts"]);
  });

  it("quem importa o módulo dos sinais é uma lista FECHADA, em src/ e em trigger/", () => {
    expect(
      arquivosQueUsam(IMPORTA_OS_SINAIS),
      "arquivo novo importando os sinais do radar. Em trigger/: a task roda só para o dono " +
        "(VIRAL_RADAR_USER_ID) e entra em TASKS_SO_DO_DONO, ou usa os sinais atrás da guarda do " +
        "dono e entra em SO_ATRAS_DA_GUARDA_DO_DONO. Em src/: o módulo usa os sinais só no " +
        "caminho do dono, traz teste com conta de cliente e entra em IMPORTAM_OS_SINAIS_EM_SRC"
    ).toEqual(
      [
        ...IMPORTAM_OS_SINAIS_EM_SRC,
        ...[...TASKS_SO_DO_DONO, ...SO_ATRAS_DA_GUARDA_DO_DONO].map((f) => `trigger/${f}`),
      ].sort()
    );
  });

  it("nas tasks, só a varredura do dono usa os sinais — e ela sai cedo quando não há dono", () => {
    const importam = readdirSync(join(RAIZ, "trigger"))
      .filter((f) => f.endsWith(".ts") && IMPORTA_OS_SINAIS.test(codigo(`trigger/${f}`)))
      .sort();
    expect(
      importam,
      "task nova usando os sinais do radar: ela tem de rodar só para o dono (VIRAL_RADAR_USER_ID) e entrar em TASKS_SO_DO_DONO — ou chamar atrás da guarda do dono e entrar em SO_ATRAS_DA_GUARDA_DO_DONO"
    ).toEqual([...TASKS_SO_DO_DONO, ...SO_ATRAS_DA_GUARDA_DO_DONO].sort());

    // A conta da varredura É o dono do radar, e sem dono ela sai antes de
    // qualquer gravação (o teste de comportamento disso está mais acima).
    const src = codigo("trigger/discover-viral-clips.ts");
    const dono = src.indexOf("const userId = process.env.VIRAL_RADAR_USER_ID?.trim();");
    expect(dono, "a conta da varredura tem de ser o dono do radar").toBeGreaterThan(-1);
    const saida = src.indexOf("if (!userId) {", dono);
    expect(saida, "saída cedo sem dono").toBeGreaterThan(dono);
    const gravacao = src.indexOf("saveSignals(");
    expect(gravacao, "a varredura grava os sinais").toBeGreaterThan(-1);
    expect(gravacao, "sinais só depois da saída sem dono").toBeGreaterThan(saida);
  });

  it("geração/publicação de clientes e posts manuais do painel não usam os sinais — só atrás da guarda do dono", () => {
    // Quem está na exceção é conferido uso a uso — esteja ou não entre as
    // tasks de cliente listadas acima.
    for (const f of SO_ATRAS_DA_GUARDA_DO_DONO) {
      expect(codigo(`trigger/${f}`), `${f}: a tabela e a flag são do módulo dos sinais`).not.toMatch(
        new RegExp(`\\bRADAR_SIGNALS\\b|${A_TABELA.source}`)
      );
      expect(
        // O arquivo inteiro, com os comentários: quem lê é o parser.
        usosSemGuardaDoDono(ler(`trigger/${f}`)),
        `${f}: sinais do radar usados fora da guarda do dono — cada uso tem de ficar DENTRO de ` +
          "`if (isOwnerAccount(…))` ou `if (xTrendsOnlyFor(…))`: a guarda chamada na própria " +
          "condição (variável não vale), sem negação e sem `||`"
      ).toEqual([]);
    }
    for (const f of TASKS_DE_CLIENTE) {
      if (SO_ATRAS_DA_GUARDA_DO_DONO.includes(f)) continue;
      expect(
        codigo(`trigger/${f}`),
        `${f} roda para clientes: os sinais do radar só podem entrar aqui atrás de guarda do dono (e o arquivo vai para SO_ATRAS_DA_GUARDA_DO_DONO)`
      ).not.toMatch(USA_OS_SINAIS);
    }
  });

  // ── O contrato das tasks de cliente, posto à prova com tasks de mentira ──
  const SINAIS =
    'import { bumpLegendFailure, saveSignals as gravar, type RadarSignals } from "../src/intelligence/radar-signals.js";';
  const TUDO_DOS_SINAIS = 'import * as sinais from "../src/intelligence/radar-signals.js";';
  const GUARDA =
    'import { isOwnerAccount, xTrendsOnlyFor } from "../src/orchestration/x-trends-only.js";';
  /** Task de mentira: importa os sinais e a guarda do dono, e segue com as linhas dadas. */
  const taskDeMentira = (...linhas: string[]) => [SINAIS, GUARDA, ...linhas].join("\n");

  it("o contrato enxerga o import dos sinais, de qualquer pasta — e só ele", () => {
    expect(taskDeMentira()).toMatch(USA_OS_SINAIS);
    expect('import { loadSignals } from "./radar-signals.js";').toMatch(USA_OS_SINAIS);
    expect('import { db } from "../src/db/client.js";').not.toMatch(USA_OS_SINAIS);
    expect('import { x } from "../src/intelligence/outro-radar-signals.js";').not.toMatch(
      USA_OS_SINAIS
    );
  });

  it.each<[string, string, string[]]>([
    [
      "sem guarda nenhuma",
      [SINAIS, "await bumpLegendFailure(candidateId);"].join("\n"),
      ["bumpLegendFailure"],
    ],
    [
      "a guarda vem DEPOIS do uso",
      taskDeMentira(
        "await gravar(candidateId, { sample });",
        "if (isOwnerAccount(userId)) await bumpLegendFailure(candidateId);"
      ),
      ["gravar"],
    ],
    [
      "a guarda está no arquivo, mas para outra coisa",
      taskDeMentira(
        "const xOnly = xTrendsOnlyFor(account.userId);",
        "if (xTrendsOnlyFor(account.userId)) logger.info('conta do dono');",
        "await bumpLegendFailure(candidateId);"
      ),
      ["bumpLegendFailure"],
    ],
    [
      "a guarda está numa função e o uso em outra",
      taskDeMentira(
        "function conferir(userId: string) {",
        "  if (isOwnerAccount(userId)) logger.info('conta do dono');",
        "}",
        "async function montar(candidateId: string) {",
        "  await bumpLegendFailure(candidateId);",
        "}"
      ),
      ["bumpLegendFailure"],
    ],
    [
      "a guarda está NEGADA (grava justamente para o cliente)",
      taskDeMentira("if (!isOwnerAccount(userId)) {", "  await gravar(candidateId, {});", "}"),
      ["gravar"],
    ],
    [
      "o uso está no else da guarda",
      taskDeMentira(
        "if (isOwnerAccount(userId)) {",
        "  logger.info('conta do dono');",
        "} else {",
        "  await gravar(candidateId, {});",
        "}"
      ),
      ["gravar"],
    ],
    [
      "a guarda é só uma alternativa (||)",
      taskDeMentira("if (isOwnerAccount(userId) || forcar) await gravar(candidateId, {});"),
      ["gravar"],
    ],
    [
      "um uso atrás da guarda e OUTRO solto",
      taskDeMentira(
        "if (isOwnerAccount(userId)) await bumpLegendFailure(candidateId);",
        "await bumpLegendFailure(outroCandidato);"
      ),
      ["bumpLegendFailure"],
    ],
    [
      "a guarda foi parar numa variável (o contrato não segue variável)",
      taskDeMentira(
        "const dono = isOwnerAccount(userId);",
        "if (dono) await bumpLegendFailure(candidateId);"
      ),
      ["bumpLegendFailure"],
    ],
    [
      "a função dos sinais sai da guarda com outro nome",
      taskDeMentira(
        "const contar = bumpLegendFailure;",
        "if (isOwnerAccount(userId)) await contar(candidateId);"
      ),
      ["bumpLegendFailure"],
    ],
    [
      "a guarda não é a de x-trends-only.js (função local com o mesmo nome)",
      [
        SINAIS,
        "const isOwnerAccount = (_id: string) => true;",
        "if (isOwnerAccount(userId)) await bumpLegendFailure(candidateId);",
      ].join("\n"),
      ["bumpLegendFailure"],
    ],
    [
      "o módulo inteiro importado (import * as) e usado fora da guarda",
      [TUDO_DOS_SINAIS, GUARDA, "await sinais.bumpLegendFailure(candidateId);"].join("\n"),
      ["sinais"],
    ],
    [
      "import dinâmico do módulo (nem dentro da guarda: o contrato só segue import estático)",
      [
        GUARDA,
        "if (isOwnerAccount(userId)) {",
        '  const { saveSignals } = await import("../src/intelligence/radar-signals.js");',
        "  await saveSignals(candidateId, {});",
        "}",
      ].join("\n"),
      [FORA_DE_IMPORT_ESTATICO],
    ],
    [
      "reexportação do módulo",
      'export { saveSignals } from "../src/intelligence/radar-signals.js";',
      [FORA_DE_IMPORT_ESTATICO],
    ],
  ])("o contrato REPROVA: %s", (_caso, src, esperado) => {
    expect(usosSemGuardaDoDono(src)).toEqual(esperado);
  });

  it.each<[string, string]>([
    [
      "cada uso dentro do bloco do `if` da guarda",
      taskDeMentira(
        "if (isOwnerAccount(userId)) {",
        "  await bumpLegendFailure(candidateId);",
        "  await gravar(candidateId, { sample });",
        "}"
      ),
    ],
    [
      "`if` de uma linha só, com xTrendsOnlyFor",
      taskDeMentira("if (xTrendsOnlyFor(userId)) await bumpLegendFailure(candidateId);"),
    ],
    [
      "guarda somada a outras exigências (&&), com try e laço por dentro",
      taskDeMentira(
        "if (linha && isOwnerAccount(userId) && precheckLigado) {",
        "  try {",
        "    for (const id of ids) await gravar(id, { sample });",
        "  } catch (err) {",
        "    logger.warn('releitura falhou', { err });",
        "  }",
        "}"
      ),
    ],
    [
      "guarda importada de x-trends-only.js com outro nome",
      [
        SINAIS,
        'import { isOwnerAccount as ehDono } from "../src/orchestration/x-trends-only.js";',
        "if (ehDono(userId)) await bumpLegendFailure(candidateId);",
      ].join("\n"),
    ],
    [
      "o módulo inteiro importado (import * as), usado dentro da guarda",
      [
        TUDO_DOS_SINAIS,
        GUARDA,
        "if (isOwnerAccount(userId)) await sinais.bumpLegendFailure(candidateId);",
      ].join("\n"),
    ],
    [
      "só o TIPO importado (não roda nada)",
      [
        'import type { RadarSignals } from "../src/intelligence/radar-signals.js";',
        "const lidos: RadarSignals[] = [];",
      ].join("\n"),
    ],
    [
      "tipo importado junto das funções (`type T`), usado fora da guarda",
      taskDeMentira(
        "const lidos: RadarSignals[] = [];",
        "if (isOwnerAccount(userId)) await bumpLegendFailure(candidateId);"
      ),
    ],
    [
      "nome igual em propriedade de outro objeto não é uso",
      taskDeMentira(
        "logger.info('montagem', { gravar: true, falhas: resultado.bumpLegendFailure });"
      ),
    ],
  ])("o contrato APROVA: %s", (_caso, src) => {
    expect(usosSemGuardaDoDono(src)).toEqual([]);
  });

  it("o contrato REPROVA a chamada solta numa task de VERDADE que já usa a guarda para outra coisa", () => {
    // Caso da revisão do 1c: o rodízio de formatos (M-239) chama xTrendsOnlyFor
    // nesta task. Pela posição no texto, qualquer chamada dos sinais escrita
    // depois dessa linha passava por "atrás da guarda".
    const TASK = "trigger/enqueue-for-active-accounts.ts";
    expect(codigo(TASK), "a task deixou de usar a guarda: troque o arquivo deste caso").toMatch(
      /\bxTrendsOnlyFor\(/
    );
    // O arquivo inteiro, com os comentários: quem lê é o parser.
    const real = ler(TASK);
    // Como está hoje, sem os sinais, a task passa…
    expect(usosSemGuardaDoDono(real)).toEqual([]);
    // …com os sinais importados e UMA chamada fora do `if` da guarda, reprova…
    const IMPORT = 'import { bumpLegendFailure } from "../src/intelligence/radar-signals.js";';
    const comChamadaSolta = [IMPORT, real, "await bumpLegendFailure(candidateId);"].join("\n");
    expect(usosSemGuardaDoDono(comChamadaSolta)).toEqual(["bumpLegendFailure"]);
    // …e a mesma chamada dentro do `if` da guarda que a task já importa, passa.
    const comChamadaGuardada = [
      IMPORT,
      real,
      "if (xTrendsOnlyFor(userId)) await bumpLegendFailure(candidateId);",
    ].join("\n");
    expect(usosSemGuardaDoDono(comChamadaGuardada)).toEqual([]);
  });

  it(".env.example documenta a flag com o default (só nome e valor)", () => {
    expect(ler(".env.example")).toMatch(/^# RADAR_SIGNALS=on\s/m);
  });
});
