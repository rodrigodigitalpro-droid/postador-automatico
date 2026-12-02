// src/intelligence/__tests__/radar-revivido-1e.test.ts
//
// Fase 14 (revisão do 1e) — O LINK COLADO DE NOVO NO PAINEL.
//
// O post que o juiz da descoberta reprovou fica gravado como dispensado, com a
// classe e a nota na tabela de apoio (item 1d). Colar o mesmo link no /radar
// revive a linha como 'new' (M-131: colar de novo é INTENÇÃO), e a task do
// painel (trigger/enrich-radar-candidate.ts) julga de novo, com o juiz de
// antes. Aprovado ali, o veredito da descoberta é opinião do passado — mas a
// nota dele ordenaria a fila do piloto automático (item 1e), quase sempre em
// último. O que este arquivo cobre:
//   • dono, juiz do painel aprova: a frase entra, a judge_note sai e a classe
//     e a nota da descoberta também (a fila, em radar-autopilot.test.ts, põe o
//     candidato sem nota pelo caminho antigo);
//   • o que NÃO muda: conta de cliente (as consultas de antes), juiz do
//     painel reprovando, candidato que saiu de 'new' no meio, juiz fora do
//     ar; sem a tabela (0024 não aplicada) ou com RADAR_SIGNALS=off a task
//     conclui igual.
//
// SEM BANCO DE DADOS E SEM REDE: o client é o driver "pg-proxy" do Drizzle (a
// consulta é montada pelo Drizzle de verdade e chega aqui como SQL +
// parâmetros) e o juiz é de mentira — o mesmo arranjo de radar-signals.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { executar, mockJuiz, mockLogger } = vi.hoisted(() => ({
  executar: vi.fn(),
  mockJuiz: vi.fn(),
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
// A task carregada sem o Trigger.dev: `task` devolve a própria configuração, e
// o teste chama `run`.
vi.mock("@trigger.dev/sdk", () => ({
  task: (config: unknown) => config,
  logger: mockLogger,
}));
// O juiz (Gemini) é de mentira; o resto do módulo é o de verdade.
vi.mock("../radar-phrase.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../radar-phrase.js")>()),
  judgeAndPhraseBatch: mockJuiz,
}));

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const ID = "0a1b2c3d-0000-4000-8000-0000000000e1";
const T = '"viral_candidate_signals"';
const FRASE = "Uma IA montou a cena inteira a partir de uma foto só";

interface Banco {
  /** O UPDATE da frase devolve a linha? false = o candidato saiu de 'new' no meio. */
  aindaNew?: boolean;
  /** Erro da limpeza do veredito da descoberta. */
  limpeza?: Error;
}

/** Programa o banco de dados de mentira. Consulta fora do roteiro reprova o teste. */
function banco(o: Banco = {}) {
  executar.mockImplementation(async (sql: string) => {
    // O candidato revivido: 'new', sem frase (o reprovado é gravado sem frase).
    if (sql.startsWith('select "id", "status", "suggested_phrase", "source_platform", "title", "author" from "viral_candidates" ')) {
      return {
        rows: [[ID, "new", null, "x", "New AI video model turns one photo into a full scene", "@criador"]],
      };
    }
    if (sql.startsWith('update "viral_candidates" ')) {
      return { rows: / returning /.test(sql) && o.aindaNew !== false ? [[ID]] : [] };
    }
    if (sql.startsWith(`update ${T} `)) {
      if (o.limpeza) throw o.limpeza;
      return { rows: [] };
    }
    throw new Error(`consulta inesperada: ${sql}`);
  });
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = () =>
  executar.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));
const naTabelaDeApoio = () => consultas().filter((c) => c.sql.includes(T));

/** Roda a task do painel como o disparo do addManualCandidate (web) a roda. */
async function rodarEnrich(userId: string): Promise<Record<string, unknown>> {
  const { enrichRadarCandidate } = await import("../../../trigger/enrich-radar-candidate.js");
  const task = enrichRadarCandidate as unknown as {
    run: (payload: { candidateId: string; userId: string }) => Promise<Record<string, unknown>>;
  };
  return task.run({ candidateId: ID, userId });
}

const aprova = () => mockJuiz.mockResolvedValue([{ relevant: true, phrase: FRASE, note: null }]);

beforeEach(() => {
  // O aviso do módulo dos sinais sai uma vez POR PROCESSO: módulos novos a cada teste.
  vi.resetModules();
  executar.mockReset();
  banco();
  mockJuiz.mockReset();
  aprova();
  for (const fn of Object.values(mockLogger)) fn.mockReset();
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  vi.stubEnv("RADAR_SIGNALS", "");
  vi.stubEnv("X_TRENDS_ONLY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Fase 14 (revisão do 1e) — o link do dono colado de novo: aprovado no painel, o veredito da descoberta sai", () => {
  it("DONO, juiz do painel aprova: a frase entra, a judge_note sai — e a classe e a nota da descoberta também", async () => {
    const r = await rodarEnrich(DONO);
    expect(r).toEqual({ ok: true, enriched: true, reason: "frase preenchida" });
    const [select, frase, limpeza, ...resto] = consultas();
    expect(select.sql).toMatch(/^select .* from "viral_candidates" /);
    expect(frase.sql).toMatch(/^update "viral_candidates" set "suggested_phrase" = \$1, "judge_note" = \$2 /);
    expect(frase.params.slice(0, 2)).toEqual([FRASE, null]);
    // Depois da frase gravada, e só na linha do candidato.
    expect(limpeza.sql).toBe(
      `update ${T} set "judge_class" = $1, "judge_score" = $2, "updated_at" = now() ` +
        `where ${T}."candidate_id" = $3`
    );
    expect(limpeza.params).toEqual([null, null, ID]);
    expect(resto).toEqual([]);
  });

  it("CLIENTE: as consultas de antes — nenhuma à tabela de apoio", async () => {
    const r = await rodarEnrich(CLIENTE);
    expect(r).toEqual({ ok: true, enriched: true, reason: "frase preenchida" });
    expect(consultas().map((c) => c.sql.split(" ")[0])).toEqual(["select", "update"]);
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("sem dono do radar (VIRAL_RADAR_USER_ID vazio): ninguém é o dono, nada na tabela de apoio", async () => {
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    expect(await rodarEnrich(DONO)).toMatchObject({ enriched: true });
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("DONO, juiz do painel REPROVA: a nota vai para o card e o veredito da descoberta fica", async () => {
    // O candidato sai da fila automática pela judge_note (M-181): a classe e a
    // nota da descoberta não ordenam nada.
    mockJuiz.mockResolvedValue([{ relevant: false, phrase: null, note: "anúncio sem demonstração" }]);
    expect(await rodarEnrich(DONO)).toMatchObject({ ok: true, enriched: false, reason: "juiz-reprovou" });
    expect(consultas().map((c) => c.sql.split(" ")[0])).toEqual(["select", "update"]);
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("DONO, o candidato saiu de 'new' entre o SELECT e o UPDATE: nada é apagado", async () => {
    banco({ aindaNew: false });
    expect(await rodarEnrich(DONO)).toMatchObject({ ok: true, enriched: false, reason: "estado mudou" });
    expect(naTabelaDeApoio()).toEqual([]);
  });

  it("DONO, juiz fora do ar: a task sai como antes, sem tocar em nada", async () => {
    mockJuiz.mockRejectedValue(new Error("429 RESOURCE_EXHAUSTED"));
    expect(await rodarEnrich(DONO)).toMatchObject({ ok: false, reason: "juiz indisponível" });
    expect(consultas()).toHaveLength(1);
  });

  it("DONO sem a tabela (migration 0024 não aplicada): a task conclui igual, com UM aviso", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    banco({
      limpeza: Object.assign(new Error('relation "viral_candidate_signals" does not exist'), {
        name: "PostgresError",
        code: "42P01",
      }),
    });
    expect(await rodarEnrich(DONO)).toEqual({ ok: true, enriched: true, reason: "frase preenchida" });
    expect(naTabelaDeApoio()).toHaveLength(1);
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain("tabela viral_candidate_signals ausente");
  });

  it("DONO com RADAR_SIGNALS=off: nenhuma consulta à tabela de apoio", async () => {
    vi.stubEnv("RADAR_SIGNALS", "off");
    expect(await rodarEnrich(DONO)).toEqual({ ok: true, enriched: true, reason: "frase preenchida" });
    expect(naTabelaDeApoio()).toEqual([]);
  });
});
