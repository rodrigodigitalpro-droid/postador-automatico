// src/intelligence/__tests__/x-watchlist-ritmo-m242.test.ts
//
// M-242/M-243 — o radar lê as contas do X com pausa e retentativa, e a lista
// cresceu por oferta medida.
//
// ── O QUE FOI MEDIDO (25/11/2026, função de produção) ─────────────────────
// A API pública do fxtwitter responde 404 a chamadas em RAJADA. Como o radar
// fazia (14 contas em sequência, sem pausa, desistindo no 1º erro): 8 de 14
// contas lidas, 12 candidatos, 5 vídeos de IA. Com 2,5 s de pausa + 1
// retentativa: 12 de 14 contas, 25 candidatos, 7 vídeos de IA. Em novembro o
// radar achou ~1,2 vídeo novo do X por dia — o slot de reel ficava sem oferta.
//
// ── Fase 14 (1b) — LEITOR RESILIENTE E BANCO DE CONTAS ────────────────────
// MEDIDO em produção em 01/12/2026 (IP de datacenter, já com o M-242 no ar):
// 11 de 18 contas falharam mesmo com pausa e retentativa no MESMO endpoint, e
// a varredura levou 150 s para 4 candidatos. A segunda metade do arquivo cobre
// o que mudou: a 2ª tentativa no OUTRO endpoint, o timeout de 8 s, o
// orçamento de tempo, a 2ª passada, o banco de contas e o rodízio — e o que
// NÃO pode mudar: com as flags nos valores de antes, a leitura é a do M-242,
// requisição por requisição.
//
// ── Fase 14 (1b) — AJUSTES DA REVISÃO ─────────────────────────────────────
// A revisão mostrou que as regras do 1b não agiam em produção: a casca fazia
// sempre varredura completa e nada levava as pendentes de uma varredura para
// a outra; e que a de rodízio, com o orçamento da completa, custava o mesmo
// que ela. O fim do arquivo cobre a varredura COM MEMÓRIA (runXWatchlistSweep
// + tabela x_watchlist_sweeps), o orçamento próprio do rodízio, a fila das
// pendentes e os ajustes menores (handle torto na lista, banco com
// X_TRENDS_ONLY=off, autor de candidato expirado, leitura da pauta).
//
// Tudo sem rede: fetch e sleep injetados (ou o fetch global trocado); onde o
// orçamento de tempo importa, o relógio também é de mentira.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";

const { mockWhere, mockSweepsWhere, mockSweepsInsert } = vi.hoisted(() => ({
  mockWhere: vi.fn(),
  mockSweepsWhere: vi.fn(),
  mockSweepsInsert: vi.fn(),
}));
// loadHotXAuthors e a memória da varredura importam o client Drizzle de forma
// LAZY (o client lança sem DATABASE_URL). O banco de dados de mentira separa
// as duas tabelas pelo nome:
//   • db.select({...}).from(viral_candidates).where(filtro)   → mockWhere
//   • db.select({...}).from(x_watchlist_sweeps).where(filtro) → mockSweepsWhere
//   • db.insert(x_watchlist_sweeps).values(linha)             → mockSweepsInsert
vi.mock("../../db/client.js", async () => {
  const { getTableName } = await import("drizzle-orm");
  const nomeDa = (tabela: unknown) =>
    getTableName(tabela as Parameters<typeof getTableName>[0]);
  return {
    db: {
      select: () => ({
        from: (tabela: unknown) => ({
          where: (filtro: unknown) =>
            nomeDa(tabela) === "x_watchlist_sweeps"
              ? mockSweepsWhere(filtro)
              : mockWhere(filtro),
        }),
      }),
      insert: (tabela: unknown) => ({
        values: (linha: unknown) => mockSweepsInsert(linha, nomeDa(tabela)),
      }),
    },
  };
});

import {
  fetchFxTimelinesPaced,
  fetchXWatchlistCandidates,
  fetchXAgendaCandidates,
  readXWatchlist,
  runXWatchlistSweep,
  loadXSweepState,
  recordXSweep,
  planXWatchlistSweep,
  loadHotXAuthors,
  summarizeFxReads,
  formatFxReadSummary,
  fxEndpointOrder,
  mapFxTimeline,
  DEFAULT_X_WATCHLIST,
  X_WATCHLIST_BANCO,
  X_FETCH_PACE_MS_DEFAULT,
  X_FETCH_RETRY_DELAY_MS_DEFAULT,
  X_FETCH_TIMEOUT_MS,
  X_FETCH_NO_BUDGET_REASON,
  X_SWEEP_BUDGET_MS_DEFAULT,
  X_READ_MODE_DEFAULT,
  X_MAX_ACCOUNTS_PER_SWEEP_DEFAULT,
  X_BANK_PER_SWEEP_DEFAULT,
  X_ROTATION_BUDGET_MS_DEFAULT,
  X_AGENDA_READ_MODE,
  X_AGENDA_BUDGET_MS,
  X_SWEEP_MEMORY_HOURS,
  X_HOT_WINDOW_DAYS,
  type FxEndpoint,
  type XSweepPlanInput,
  type XWatchlistLeitura,
} from "../x-watchlist.js";
import { rotationWindowIndex, EXPIRED_FAIL_REASON } from "../viral-radar.js";
import { X_TRENDS_ONLY_ENV } from "../../orchestration/x-trends-only.js";

const ok = (body: unknown = { code: 200, results: [] }) =>
  new Response(JSON.stringify(body), { status: 200 });
const nf = () => new Response(JSON.stringify({ code: 404, results: [] }), { status: 404 });

/** Flags da Fase 14 (1b), as do ajuste da revisão e o ritmo do M-242. */
const ENVS_DO_LEITOR = [
  "VIRAL_X_PACE_MS",
  "VIRAL_X_RETRY_DELAY_MS",
  "VIRAL_X_READ_MODE",
  "VIRAL_X_SWEEP_BUDGET_MS",
  "VIRAL_X_MAX_ACCOUNTS_PER_SWEEP",
  "VIRAL_X_BANK_PER_SWEEP",
  "VIRAL_X_ROTATION_BUDGET_MS",
  "VIRAL_X_SWEEP_MEMORY",
  // O banco de contas desliga com X_TRENDS_ONLY=off (cotaPadraoDoBanco).
  "X_TRENDS_ONLY",
];
/** Régua do post (Fase 14, 1a): os testes partem dos defaults do código. */
const ENVS_DA_REGUA = [
  "VIRAL_X_MIN_VIEWS",
  "VIRAL_X_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_VIEWS",
  "VIRAL_X_VIDEO_MIN_LIKES",
  "VIRAL_X_VIDEO_MIN_SECONDS",
  "VIRAL_X_VIDEO_MAX_HEIGHT",
];

/** Zera as envs: o teste parte dos DEFAULTS do código, não do shell de quem roda. */
function envsPadrao() {
  for (const nome of [...ENVS_DO_LEITOR, ...ENVS_DA_REGUA]) vi.stubEnv(nome, "");
}

/** As quatro flags da Fase 14 (1b) nos valores de antes: statuses / 0 / 0 / 0. */
function flagsDeAntes() {
  envsPadrao();
  vi.stubEnv("VIRAL_X_READ_MODE", "statuses");
  vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "0");
  vi.stubEnv("VIRAL_X_MAX_ACCOUNTS_PER_SWEEP", "0");
  vi.stubEnv("VIRAL_X_BANK_PER_SWEEP", "0");
}

function limpar() {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mockWhere.mockReset();
  mockSweepsWhere.mockReset();
  mockSweepsInsert.mockReset();
}

/** O que o fxtwitter de mentira responde a uma requisição. */
type Resposta = "ok" | 404 | 500 | "cai" | "vazio" | { pagina: unknown };

/** Relógio de mentira: só anda quando alguém espera ou faz uma requisição. */
function relogioFalso() {
  let t = Date.UTC(2026, 11, 1, 8, 30, 0);
  const inicio = t;
  return {
    agora: () => t,
    avanca: (ms: number) => {
      t += ms;
    },
    decorrido: () => t - inicio,
  };
}

/**
 * fxtwitter de mentira. `roteiro` decide a resposta por conta, endpoint e vez
 * (1ª, 2ª… requisição daquela conta naquele endpoint). Anota, na ordem, cada
 * requisição ("GET conta/endpoint") e cada espera ("espera N") — é a
 * sequência que os testes comparam. Com `relogio`, a espera e a requisição
 * gastam tempo (ok 2 s, erro 3 s, timeout 8 s).
 */
function fxFalso(
  roteiro: (handle: string, endpoint: FxEndpoint, vez: number) => Resposta,
  relogio?: ReturnType<typeof relogioFalso>
) {
  const eventos: string[] = [];
  const vezes = new Map<string, number>();
  const sleep = vi.fn(async (ms: number) => {
    eventos.push(`espera ${ms}`);
    relogio?.avanca(ms);
  });
  const fetchFn = vi.fn(async (url: string | URL | Request) => {
    const m = /^https:\/\/api\.fxtwitter\.com\/2\/profile\/([^/]+)\/(statuses|media)$/.exec(
      String(url)
    );
    if (!m) throw new Error(`URL inesperada: ${String(url)}`);
    const handle = decodeURIComponent(m[1]);
    const endpoint = m[2] as FxEndpoint;
    const chave = `${handle}/${endpoint}`;
    eventos.push(`GET ${chave}`);
    const vez = (vezes.get(chave) ?? 0) + 1;
    vezes.set(chave, vez);
    const r = roteiro(handle, endpoint, vez);
    if (r === "cai") {
      relogio?.avanca(X_FETCH_TIMEOUT_MS);
      throw new Error("timeout");
    }
    if (r === "ok" || typeof r === "object") {
      relogio?.avanca(2_000);
      return ok(r === "ok" ? undefined : r.pagina);
    }
    relogio?.avanca(3_000);
    if (r === "vazio") return new Response("null", { status: 200 });
    return new Response(JSON.stringify({ code: r, results: [] }), { status: r });
  }) as unknown as typeof fetch;
  const requisicoes = () => eventos.filter((e) => e.startsWith("GET ")).map((e) => e.slice(4));
  return { fetchFn, sleep, eventos, requisicoes };
}

/**
 * A leitura do M-242 como era ANTES da Fase 14 (1b) — cópia do laço antigo,
 * guardada aqui só para servir de gabarito ("flags de antes = leitura de
 * antes"). Não é código de produção.
 */
async function leituraDoM242(
  handles: readonly string[],
  o: { pace: number; retryDelay: number; sleep: (ms: number) => Promise<void>; fetchFn: typeof fetch }
) {
  const out: Array<{ handle: string; json: unknown; tentativas: number; erro: string | null }> = [];
  let primeira = true;
  for (const raw of handles) {
    const handle = raw.trim().replace(/^@/, "");
    if (!handle) continue;
    if (!primeira && o.pace > 0) await o.sleep(o.pace);
    primeira = false;
    const r = { handle, json: null as unknown, tentativas: 0, erro: null as string | null };
    for (let t = 1; t <= 2; t++) {
      r.tentativas = t;
      try {
        const res = await o.fetchFn(
          `https://api.fxtwitter.com/2/profile/${encodeURIComponent(handle)}/statuses`
        );
        if (res.ok) {
          r.json = await res.json();
          r.erro = null;
          break;
        }
        r.erro = `respondeu ${res.status}`;
      } catch (err) {
        r.erro = `falhou (${err instanceof Error ? err.message : String(err)})`;
      }
      if (t < 2 && o.retryDelay > 0) await o.sleep(o.retryDelay);
    }
    out.push(r);
  }
  return out;
}

// ═════════════════════════════════════════════════════════════════════════
// M-242 — os testes de antes, INTACTOS, com as flags da Fase 14 (1b) nos
// valores de antes. É a prova de que "flag desligada" devolve a leitura antiga.
// ═════════════════════════════════════════════════════════════════════════
describe("M-242 — leitura compassada das timelines (flags da Fase 14 nos valores de antes)", () => {
  beforeEach(flagsDeAntes);
  afterEach(limpar);

  it("pausa ENTRE contas (não antes da primeira), com o ritmo padrão", async () => {
    const sleep = vi.fn(async () => {});
    const fetchFn = vi.fn(async () => ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["a", "b", "c"], { sleep, fetchFn });
    expect(r.map((x) => x.json !== null)).toEqual([true, true, true]);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(X_FETCH_PACE_MS_DEFAULT);
    expect(X_FETCH_PACE_MS_DEFAULT).toBeGreaterThanOrEqual(2_000);
  });

  it("o caso real: 404 na 1ª chamada, 200 na 2ª → conta LIDA (antes era 'pulando')", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(ok({ code: 200, results: [{ id: "1" }] })) as unknown as typeof fetch;
    const sleep = vi.fn(async () => {});
    const [r] = await fetchFxTimelinesPaced(["GoogleDeepMind"], { sleep, fetchFn, retryDelayMs: 6_000 });
    expect(r.json).not.toBeNull();
    expect(r.tentativas).toBe(2);
    expect(sleep).toHaveBeenCalledWith(6_000); // espera antes de tentar de novo
  });

  it("2 falhas → conta perdida com o motivo, e as próximas seguem", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(nf())
      .mockResolvedValueOnce(ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["minchoi", "testingcatalog"], {
      sleep: async () => {},
      fetchFn,
    });
    expect(r[0]).toMatchObject({ handle: "minchoi", json: null, tentativas: 2, erro: "respondeu 404" });
    expect(r[1].json).not.toBeNull();
  });

  it("exceção de rede conta como tentativa e nunca propaga", async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;
    const [r] = await fetchFxTimelinesPaced(["x"], { sleep: async () => {}, fetchFn });
    expect(r.json).toBeNull();
    expect(r.erro).toContain("timeout");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("handle vazio é ignorado e @ é removido", async () => {
    const fetchFn = vi.fn(async () => ok()) as unknown as typeof fetch;
    const r = await fetchFxTimelinesPaced(["@claudeai", "  "], { sleep: async () => {}, fetchFn });
    expect(r.map((x) => x.handle)).toEqual(["claudeai"]);
  });

  it("as duas tentativas vão ao MESMO endpoint (/statuses), com a espera de 6 s, e não há 2ª passada", async () => {
    const fx = fxFalso(() => 404);
    const r = await fetchFxTimelinesPaced(["a", "b"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.eventos).toEqual([
      "GET a/statuses",
      `espera ${X_FETCH_RETRY_DELAY_MS_DEFAULT}`,
      "GET a/statuses",
      `espera ${X_FETCH_PACE_MS_DEFAULT}`,
      "GET b/statuses",
      `espera ${X_FETCH_RETRY_DELAY_MS_DEFAULT}`,
      "GET b/statuses",
    ]);
    expect(r.map((x) => [x.tentativas, x.passada, x.endpoint])).toEqual([
      [2, null, null],
      [2, null, null],
    ]);
  });

  it("requisição por requisição e espera por espera, é a leitura do M-242", async () => {
    // a lê de primeira; b recupera na retentativa; c falha duas vezes; d cai e
    // depois responde 500; e lê de primeira. Com "@" e handle vazio no meio.
    const roteiro = (handle: string, _e: FxEndpoint, vez: number): Resposta => {
      if (handle === "b") return vez === 1 ? 404 : { pagina: { code: 200, results: [{ id: "7" }] } };
      if (handle === "c") return 404;
      if (handle === "d") return vez === 1 ? "cai" : 500;
      return "ok";
    };
    const handles = ["a", "@b", "  ", "c", "d", "e"];

    const antes = fxFalso(roteiro);
    const gabarito = await leituraDoM242(handles, {
      pace: X_FETCH_PACE_MS_DEFAULT,
      retryDelay: X_FETCH_RETRY_DELAY_MS_DEFAULT,
      sleep: antes.sleep,
      fetchFn: antes.fetchFn,
    });

    const agora = fxFalso(roteiro);
    const lidas = await fetchFxTimelinesPaced(handles, {
      sleep: agora.sleep,
      fetchFn: agora.fetchFn,
    });

    expect(agora.eventos).toEqual(antes.eventos);
    expect(agora.requisicoes()).toHaveLength(8);
    expect(
      lidas.map(({ handle, json, tentativas, erro }) => ({ handle, json, tentativas, erro }))
    ).toEqual(gabarito);
  });

  it("o pior caso (25 contas travadas nas duas tentativas) cabe no maxDuration de 900 s", async () => {
    // Com o timeout antigo de 15 s eram 960 s. O timeout de 8 s não tem flag.
    const relogio = relogioFalso();
    const fx = fxFalso(() => "cai", relogio);
    const contas = Array.from({ length: 25 }, (_, i) => `conta${i}`);
    await fetchFxTimelinesPaced(contas, {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
    });
    expect(fx.requisicoes()).toHaveLength(50);
    expect(relogio.decorrido()).toBe(25 * (8_000 + 6_000 + 8_000) + 24 * 2_500); // 610 s
    expect(relogio.decorrido()).toBeLessThan(900_000);
  });
});

describe("M-243 — watchlist ampliada por oferta medida", () => {
  it("inclui as contas medidas e não tem duplicata (sem diferenciar maiúsculas)", () => {
    const lower = DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase());
    for (const h of ["geminiapp", "perplexity_ai", "claudeai", "deevid_ai"]) expect(lower).toContain(h);
    expect(new Set(lower).size).toBe(lower.length);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1b) — LEITOR RESILIENTE
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1b) — a 2ª tentativa vai ao OUTRO endpoint", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("os defaults são os da especificação: alternado, 8 s por requisição, 300 s por varredura", () => {
    expect([X_READ_MODE_DEFAULT, X_FETCH_TIMEOUT_MS, X_SWEEP_BUDGET_MS_DEFAULT]).toEqual([
      "alternado",
      8_000,
      300_000,
    ]);
  });

  it("fxEndpointOrder: alternado começa pelo endpoint que NÃO foi o último tentado", () => {
    expect(fxEndpointOrder("alternado", null)).toEqual(["statuses", "media"]);
    expect(fxEndpointOrder("alternado", "media")).toEqual(["statuses", "media"]);
    expect(fxEndpointOrder("alternado", "statuses")).toEqual(["media", "statuses"]);
    // Modos de um endpoint só: é ele nas duas tentativas, em qualquer passada.
    expect(fxEndpointOrder("statuses", "statuses")).toEqual(["statuses", "statuses"]);
    expect(fxEndpointOrder("media", null)).toEqual(["media", "media"]);
  });

  it("404 em /statuses → /media logo depois da pausa normal, sem os 6 s no mesmo endpoint", async () => {
    const pagina = { code: 200, results: [{ id: "1" }] };
    const fx = fxFalso((_h, endpoint) => (endpoint === "statuses" ? 404 : { pagina }));
    const [r] = await fetchFxTimelinesPaced(["GoogleDeepMind"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(fx.eventos).toEqual([
      "GET GoogleDeepMind/statuses",
      `espera ${X_FETCH_PACE_MS_DEFAULT}`,
      "GET GoogleDeepMind/media",
    ]);
    expect(fx.sleep).not.toHaveBeenCalledWith(X_FETCH_RETRY_DELAY_MS_DEFAULT);
    expect(r).toEqual({
      handle: "GoogleDeepMind",
      json: pagina,
      tentativas: 2,
      erro: null,
      endpoint: "media",
      passada: 1,
      tentativasPorEndpoint: { statuses: 1, media: 1 },
    });
  });

  it("conta que responde de primeira é lida por /statuses e não gasta a 2ª tentativa", async () => {
    const fx = fxFalso(() => "ok");
    const r = await fetchFxTimelinesPaced(["a", "b"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.eventos).toEqual(["GET a/statuses", `espera ${X_FETCH_PACE_MS_DEFAULT}`, "GET b/statuses"]);
    expect(r.map((x) => [x.endpoint, x.passada, x.tentativas])).toEqual([
      ["statuses", 1, 1],
      ["statuses", 1, 1],
    ]);
  });

  it("a pausa vale entre QUAISQUER duas requisições (nunca duas em rajada)", async () => {
    const fx = fxFalso((handle) => (handle === "a" ? 404 : "ok"));
    await fetchFxTimelinesPaced(["a", "b"], { sleep: fx.sleep, fetchFn: fx.fetchFn, paceMs: 1_000 });
    // Toda requisição depois da primeira vem precedida de uma espera.
    fx.eventos.forEach((evento, i) => {
      if (i > 0 && evento.startsWith("GET ")) expect(fx.eventos[i - 1]).toBe("espera 1000");
    });
    expect(fx.requisicoes()).toEqual([
      "a/statuses",
      "a/media",
      "b/statuses",
      // 2ª passada da conta que falhou
      "a/statuses",
      "a/media",
    ]);
  });

  it("VIRAL_X_READ_MODE=media: só /media, repetindo o endpoint depois da espera de 6 s", async () => {
    vi.stubEnv("VIRAL_X_READ_MODE", "media");
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "0");
    const fx = fxFalso((_h, _e, vez) => (vez === 1 ? 500 : "ok"));
    const [r] = await fetchFxTimelinesPaced(["a"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.eventos).toEqual([
      "GET a/media",
      `espera ${X_FETCH_RETRY_DELAY_MS_DEFAULT}`,
      "GET a/media",
    ]);
    expect(r).toMatchObject({ endpoint: "media", passada: 1, tentativas: 2 });
  });

  it("a opção `modo` vence a env", async () => {
    vi.stubEnv("VIRAL_X_READ_MODE", "media");
    const fx = fxFalso(() => "ok");
    await fetchFxTimelinesPaced(["a"], { sleep: fx.sleep, fetchFn: fx.fetchFn, modo: "statuses" });
    expect(fx.requisicoes()).toEqual(["a/statuses"]);
  });

  it("valor inválido em VIRAL_X_READ_MODE cai no alternado COM aviso", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_READ_MODE", "os-dois");
    const fx = fxFalso((_h, endpoint) => (endpoint === "statuses" ? 404 : "ok"));
    await fetchFxTimelinesPaced(["a"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.requisicoes()).toEqual(["a/statuses", "a/media"]);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("VIRAL_X_READ_MODE"));
  });

  it("cada requisição sai com timeout de 8 s (eram 15 s) e o handle codificado na URL", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const fetchFn = vi.fn(async () => ok()) as unknown as typeof fetch;
    await fetchFxTimelinesPaced(["conta estranha/á"], { sleep: async () => {}, fetchFn });
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledWith(8_000);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://api.fxtwitter.com/2/profile/conta%20estranha%2F%C3%A1/statuses",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("queda de rede, 500 e 200 sem corpo contam como falha, e nada propaga", async () => {
    const fx = fxFalso((handle, endpoint) => {
      if (handle === "cai") return "cai";
      if (handle === "erro") return 500;
      return endpoint === "statuses" ? "vazio" : "ok";
    });
    const r = await fetchFxTimelinesPaced(["cai", "erro", "vazio"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      budgetMs: 0,
    });
    expect(r.map((x) => [x.handle, x.json !== null, x.tentativas, x.erro])).toEqual([
      ["cai", false, 2, "falhou (timeout)"],
      ["erro", false, 2, "respondeu 500"],
      // 200 com corpo "null" não é leitura: vai ao outro endpoint
      ["vazio", true, 2, null],
    ]);
    expect(r[2].endpoint).toBe("media");
  });
});

describe("Fase 14 (1b) — 2ª passada: só as contas que falharam, enquanto houver orçamento", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("relê só quem falhou, começando pelo endpoint que não foi o último tentado", async () => {
    // b falha nos dois endpoints na 1ª passada e volta por /statuses na 2ª.
    const fx = fxFalso((handle, endpoint, vez) => {
      if (handle !== "b") return "ok";
      return endpoint === "statuses" && vez === 2 ? "ok" : 404;
    });
    const r = await fetchFxTimelinesPaced(["a", "b", "c"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.requisicoes()).toEqual([
      "a/statuses",
      "b/statuses",
      "b/media", // última tentativa da 1ª passada
      "c/statuses",
      "b/statuses", // 2ª passada: recomeça pelo OUTRO endpoint
    ]);
    expect(r.map((x) => [x.handle, x.passada, x.endpoint, x.tentativas])).toEqual([
      ["a", 1, "statuses", 1],
      ["b", 2, "statuses", 3],
      ["c", 1, "statuses", 1],
    ]);
    expect(r[1].erro).toBeNull();
  });

  it("na 2ª passada a conta também tem as duas tentativas (recupera por /media)", async () => {
    const fx = fxFalso((_h, endpoint, vez) => (endpoint === "media" && vez === 2 ? "ok" : 500));
    const [r] = await fetchFxTimelinesPaced(["a"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.requisicoes()).toEqual(["a/statuses", "a/media", "a/statuses", "a/media"]);
    expect(r).toMatchObject({
      passada: 2,
      endpoint: "media",
      tentativas: 4,
      tentativasPorEndpoint: { statuses: 2, media: 2 },
      erro: null,
    });
  });

  it("quem falha nas duas passadas fica sem leitura, com o último motivo — e nada propaga", async () => {
    const fx = fxFalso((_h, endpoint) => (endpoint === "statuses" ? 404 : "cai"));
    const [r] = await fetchFxTimelinesPaced(["xai"], { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(r).toEqual({
      handle: "xai",
      json: null,
      tentativas: 4,
      erro: "falhou (timeout)",
      endpoint: null,
      passada: null,
      tentativasPorEndpoint: { statuses: 2, media: 2 },
    });
  });

  it("sem orçamento (0) não há 2ª passada", async () => {
    const fx = fxFalso(() => 404);
    const [r] = await fetchFxTimelinesPaced(["a"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      budgetMs: 0,
    });
    expect(fx.requisicoes()).toEqual(["a/statuses", "a/media"]);
    expect(r.tentativas).toBe(2);
  });

  it("a 2ª passada para quando o orçamento não comporta mais uma tentativa inteira", async () => {
    // 4 contas que só respondem 404 (3 s cada), pausa de 2,5 s, orçamento de 60 s.
    // 1ª passada: 4 × (3 + 2,5 + 3) + 3 pausas = 41,5 s. Sobram 18,5 s: cabe a
    // 2ª passada de UMA conta (2,5 + 3 + 2,5 + 3 = 11 s); a seguinte precisaria
    // de 2,5 + 8 s e só restam 7,5 s.
    const relogio = relogioFalso();
    const fx = fxFalso(() => 404, relogio);
    const r = await fetchFxTimelinesPaced(["a", "b", "c", "d"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
      budgetMs: 60_000,
    });
    expect(fx.requisicoes()).toEqual([
      "a/statuses",
      "a/media",
      "b/statuses",
      "b/media",
      "c/statuses",
      "c/media",
      "d/statuses",
      "d/media",
      "a/statuses",
      "a/media",
    ]);
    expect(r.map((x) => x.tentativas)).toEqual([4, 2, 2, 2]);
    expect(relogio.decorrido()).toBe(52_500);
    expect(relogio.decorrido()).toBeLessThanOrEqual(60_000);
  });

  it("summarizeFxReads / formatFxReadSummary: lidas na 1ª, recuperadas na 2ª e por qual endpoint", async () => {
    // a: /statuses de primeira. b: /media na 1ª passada. c: /statuses na 2ª.
    // d: /media na 2ª. e: sem leitura.
    const fx = fxFalso((handle, endpoint, vez) => {
      if (handle === "a") return "ok";
      if (handle === "b") return endpoint === "media" ? "ok" : 404;
      if (handle === "c") return endpoint === "statuses" && vez === 2 ? "ok" : 404;
      if (handle === "d") return endpoint === "media" && vez === 2 ? "ok" : 500;
      return 404;
    });
    const lidas = await fetchFxTimelinesPaced(["a", "b", "c", "d", "e"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    const resumo = summarizeFxReads(lidas);
    expect(resumo).toEqual({
      contas: 5,
      lidasNa1a: 2,
      recuperadasNa2a: 2,
      semLeitura: 1,
      semTentativa: 0,
      porEndpoint: {
        // a(1) + b(1) + c(2) + d(2) + e(2) requisições em /statuses
        statuses: { tentativas: 8, lidasNa1a: 1, recuperadasNa2a: 1 },
        // b(1) + c(1) + d(2) + e(2) em /media
        media: { tentativas: 6, lidasNa1a: 1, recuperadasNa2a: 1 },
      },
    });
    expect(resumo.porEndpoint.statuses.tentativas + resumo.porEndpoint.media.tentativas).toBe(
      fx.requisicoes().length
    );
    expect(formatFxReadSummary(resumo)).toBe(
      "4/5 contas lidas — lidas na 1ª passada: 2 (statuses 1, media 1); " +
        "recuperadas na 2ª: 2 (statuses 1, media 1); sem leitura: 1; " +
        "acertos por requisição: statuses 2/8, media 2/6"
    );
  });

  it("summarizeFxReads: lista vazia e conta sem tentativa (faltou tempo)", () => {
    expect(summarizeFxReads([])).toMatchObject({ contas: 0, lidasNa1a: 0, semLeitura: 0 });
    const semTempo = {
      handle: "z",
      json: null,
      tentativas: 0,
      erro: X_FETCH_NO_BUDGET_REASON,
      endpoint: null,
      passada: null,
      tentativasPorEndpoint: { statuses: 0, media: 0 },
    };
    const resumo = summarizeFxReads([semTempo]);
    expect(resumo).toMatchObject({ contas: 1, semLeitura: 1, semTentativa: 1 });
    expect(formatFxReadSummary(resumo)).toContain(
      "sem leitura: 1 (1 sem tentativa: faltou tempo)"
    );
  });
});

describe("Fase 14 (1b) — orçamento de tempo da varredura (teto duro)", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("pior caso — 25 contas travadas nos dois endpoints: para dentro dos 300 s", async () => {
    const relogio = relogioFalso();
    const fx = fxFalso(() => "cai", relogio);
    const contas = Array.from({ length: 25 }, (_, i) => `conta${i}`);
    const r = await fetchFxTimelinesPaced(contas, {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
    });
    expect(relogio.decorrido()).toBeLessThanOrEqual(X_SWEEP_BUDGET_MS_DEFAULT);
    // 14 contas × 2 tentativas de 8 s (+ pausas) = 291,5 s; a 15ª não cabe mais.
    expect(relogio.decorrido()).toBe(291_500);
    expect(fx.requisicoes()).toHaveLength(28);
    // Quem ficou sem tentativa é o FIM da fila — a ordem é a prioridade.
    expect(r.map((x) => x.tentativas)).toEqual([...Array(14).fill(2), ...Array(11).fill(0)]);
    expect(r.slice(14).every((x) => x.erro === X_FETCH_NO_BUDGET_REASON && x.json === null)).toBe(true);
    expect(r[0].erro).toBe("falhou (timeout)");
    expect(summarizeFxReads(r)).toMatchObject({ semLeitura: 25, semTentativa: 11 });
  });

  it("uma tentativa só começa se couber INTEIRA: nunca estoura o orçamento", async () => {
    for (const budgetMs of [9_000, 20_000, 33_333, 75_000, 150_000]) {
      const relogio = relogioFalso();
      const fx = fxFalso((_h, _e, vez) => (vez % 2 === 0 ? "cai" : 404), relogio);
      await fetchFxTimelinesPaced(
        Array.from({ length: 12 }, (_, i) => `c${i}`),
        { sleep: fx.sleep, fetchFn: fx.fetchFn, agora: relogio.agora, budgetMs }
      );
      expect(relogio.decorrido(), `orçamento de ${budgetMs} ms`).toBeLessThanOrEqual(budgetMs);
      expect(fx.requisicoes().length, `orçamento de ${budgetMs} ms`).toBeGreaterThan(0);
    }
  });

  it("orçamento menor que o timeout: a requisição não pode durar mais que ele", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const relogio = relogioFalso();
    const fx = fxFalso(() => 404, relogio);
    const r = await fetchFxTimelinesPaced(["a", "b"], {
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
      budgetMs: 5_000,
    });
    expect(timeout).toHaveBeenCalledWith(5_000);
    expect(fx.requisicoes()).toEqual(["a/statuses"]);
    expect(r.map((x) => [x.tentativas, x.erro])).toEqual([
      [1, "respondeu 404"],
      [0, X_FETCH_NO_BUDGET_REASON],
    ]);
  });

  it("VIRAL_X_SWEEP_BUDGET_MS=0: sem teto — lê as 25 contas, por mais que demore", async () => {
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "0");
    const relogio = relogioFalso();
    const fx = fxFalso(() => "cai", relogio);
    const r = await fetchFxTimelinesPaced(
      Array.from({ length: 25 }, (_, i) => `conta${i}`),
      { sleep: fx.sleep, fetchFn: fx.fetchFn, agora: relogio.agora }
    );
    expect(r.every((x) => x.tentativas === 2)).toBe(true);
    expect(relogio.decorrido()).toBeGreaterThan(X_SWEEP_BUDGET_MS_DEFAULT);
  });

  it("valor inválido em VIRAL_X_SWEEP_BUDGET_MS cai nos 300 s COM aviso", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "cinco minutos");
    const relogio = relogioFalso();
    const fx = fxFalso(() => "cai", relogio);
    await fetchFxTimelinesPaced(
      Array.from({ length: 25 }, (_, i) => `conta${i}`),
      { sleep: fx.sleep, fetchFn: fx.fetchFn, agora: relogio.agora }
    );
    expect(relogio.decorrido()).toBeLessThanOrEqual(X_SWEEP_BUDGET_MS_DEFAULT);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("VIRAL_X_SWEEP_BUDGET_MS"));
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1b) — BANCO DE CONTAS E RODÍZIO
// ═════════════════════════════════════════════════════════════════════════

/** Plano com os números da especificação (25 contas por varredura, 6 do banco). */
function plano(o: Partial<XSweepPlanInput> = {}) {
  return planXWatchlistSweep({
    sementes: DEFAULT_X_WATCHLIST,
    banco: X_WATCHLIST_BANCO,
    completa: false,
    seed: 100,
    maxContas: X_MAX_ACCOUNTS_PER_SWEEP_DEFAULT,
    bancoPorVarredura: X_BANK_PER_SWEEP_DEFAULT,
    ...o,
  });
}
const handlesDe = (contas: Array<{ handle: string }>) => contas.map((c) => c.handle);
const ordenado = (lista: readonly string[]) => [...lista].sort();

describe("Fase 14 (1b) — banco de contas, separado das sementes", () => {
  it("são as 7 contas da especificação, sem @ e sem repetir semente", () => {
    expect(X_WATCHLIST_BANCO).toEqual([
      "_akhaliq",
      "bilawalsidhu",
      "TheHumanoidHub",
      "LumaLabsAI",
      "heyshrutimishra",
      "UnitreeRobotics",
      "aisearchio",
    ]);
    for (const h of X_WATCHLIST_BANCO) expect(h).toMatch(/^[A-Za-z0-9_]{1,15}$/);
    const sementes = new Set(DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase()));
    expect(X_WATCHLIST_BANCO.filter((h) => sementes.has(h.toLowerCase()))).toEqual([]);
    // As sementes seguem as 18 de antes: o banco não entrou na lista confiável.
    expect(DEFAULT_X_WATCHLIST).toHaveLength(18);
  });

  it("os defaults são os da especificação: 25 contas por varredura, 6 do banco, quentes de 7 dias", () => {
    expect([
      X_MAX_ACCOUNTS_PER_SWEEP_DEFAULT,
      X_BANK_PER_SWEEP_DEFAULT,
      X_HOT_WINDOW_DAYS,
    ]).toEqual([25, 6, 7]);
  });
});

describe("Fase 14 (1b) — planXWatchlistSweep: quem a varredura lê, e em que ordem", () => {
  it("1ª varredura do dia: lê TODAS — as 18 sementes e o banco inteiro, na ordem da lista", () => {
    const p = plano({ completa: true });
    expect(handlesDe(p.contas)).toEqual([...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO]);
    expect(p.contas).toHaveLength(25);
    expect(p.fora).toEqual([]);
    expect(p.contas[0]).toEqual({ handle: "OpenAI", origem: "semente", motivo: "completa" });
    expect(p.contas[24]).toEqual({ handle: "aisearchio", origem: "banco", motivo: "completa" });
  });

  it("demais varreduras: as quentes primeiro, depois o resto em rodízio; do banco, só a cota", () => {
    const p = plano({ quentes: ["@minchoi", "GEMINIAPP", "@LumaLabsAI", "@contadefora"] });
    // Quentes na frente (semente antes de banco); autor que não está na lista é ignorado.
    expect(p.contas.slice(0, 3).map((c) => [c.handle, c.origem, c.motivo])).toEqual(
      expect.arrayContaining([
        ["minchoi", "semente", "quente"],
        ["GeminiApp", "semente", "quente"],
        ["LumaLabsAI", "banco", "quente"],
      ])
    );
    expect(p.contas[2].origem).toBe("banco");
    expect(p.contas.slice(3).every((c) => c.motivo === "rodizio")).toBe(true);
    // Todas as sementes entram; do banco, 6 de 7.
    expect(ordenado(handlesDe(p.contas.filter((c) => c.origem === "semente")))).toEqual(
      ordenado(DEFAULT_X_WATCHLIST)
    );
    expect(p.contas.filter((c) => c.origem === "banco")).toHaveLength(6);
    expect(p.contas).toHaveLength(24);
    expect(p.fora).toHaveLength(1);
    expect(p.fora[0]).toMatchObject({ origem: "banco", motivo: "rodizio" });
  });

  it("o rodízio é determinístico por semente e muda de uma varredura para outra", () => {
    expect(plano({ seed: 7 })).toEqual(plano({ seed: 7 }));
    const ordens = new Set(
      Array.from({ length: 6 }, (_, i) => handlesDe(plano({ seed: 500 + i }).contas).join(","))
    );
    expect(ordens.size).toBe(6);
    // No rodízio a ordem NÃO é a da lista (senão o fim da fila seria sempre o mesmo).
    expect(handlesDe(plano({ seed: 500 }).contas).slice(0, 18)).not.toEqual(DEFAULT_X_WATCHLIST);
  });

  it("quem ficou sem leitura na varredura anterior entra PRIMEIRO — na completa e no rodízio", () => {
    const pendentes = ["@xai", "UNITREEROBOTICS", "kimmonismus"];
    for (const completa of [true, false]) {
      const p = plano({ completa, pendentes, quentes: ["minchoi"] });
      expect(p.contas.slice(0, 3).map((c) => c.motivo)).toEqual(["pendente", "pendente", "pendente"]);
      expect(ordenado(handlesDe(p.contas.slice(0, 3)))).toEqual(
        ordenado(["xai", "UnitreeRobotics", "kimmonismus"])
      );
      // Pendente passa na frente até de conta quente.
      expect(p.contas[3]).toMatchObject({ handle: "minchoi", motivo: "quente" });
    }
    // Na completa, o resto continua na ordem da lista.
    const completa = plano({ completa: true, pendentes });
    expect(handlesDe(completa.contas.slice(3))).toEqual(
      [...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO].filter(
        (h) => !["xai", "UnitreeRobotics", "kimmonismus"].includes(h)
      )
    );
  });

  it("FALHA DE LEITURA NUNCA REBAIXA: a conta que falha varredura após varredura é sempre a primeira, mesmo com teto apertado", () => {
    // Teto de 5 contas para uma lista de 25: a cada varredura 20 ficam de fora.
    const varreduras = Array.from({ length: 12 }, (_, i) => 900 + i);
    // Sem a regra, o rodízio deixaria a conta de fora em várias dessas varreduras…
    const foraSemARegra = varreduras.filter((seed) =>
      handlesDe(plano({ seed, maxContas: 5 }).fora).includes("GoogleDeepMind")
    );
    expect(foraSemARegra.length).toBeGreaterThan(0);
    // …mas a conta que não foi lida volta como pendente e é a PRIMEIRA, sempre.
    for (const seed of varreduras) {
      const p = plano({ seed, maxContas: 5, pendentes: ["GoogleDeepMind"] });
      expect(p.contas[0]).toEqual({
        handle: "GoogleDeepMind",
        origem: "semente",
        motivo: "pendente",
      });
      expect(handlesDe(p.fora)).not.toContain("GoogleDeepMind");
    }
    // Nem com TODAS pendentes alguém é punido: o plano segue cheio, na ordem de base.
    const todas = [...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO];
    const tudoFalhou = plano({ completa: true, pendentes: todas });
    expect(handlesDe(tudoFalhou.contas)).toEqual(todas);
    expect(tudoFalhou.contas.every((c) => c.motivo === "pendente")).toBe(true);
  });

  it("o teto corta o FIM da fila: pendentes e quentes ficam, sementes passam na frente do banco", () => {
    const p = plano({
      maxContas: 10,
      pendentes: ["aisearchio"],
      quentes: ["OpenAI", "claudeai"],
    });
    expect(p.contas).toHaveLength(10);
    expect(p.contas[0]).toEqual({ handle: "aisearchio", origem: "banco", motivo: "pendente" });
    expect(ordenado(handlesDe(p.contas.slice(1, 3)))).toEqual(["OpenAI", "claudeai"]);
    // As 7 vagas que sobram são de sementes; o resto do banco fica de fora.
    expect(p.contas.slice(3).every((c) => c.origem === "semente")).toBe(true);
    expect(p.fora).toHaveLength(18 + 7 - 10);
    expect(ordenado(handlesDe([...p.contas, ...p.fora]))).toEqual(
      ordenado([...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO])
    );
  });

  it("com teto menor que a lista, o rodízio alcança todas as sementes em poucas varreduras", () => {
    const lidas = new Set<string>();
    for (let seed = 0; seed < 12; seed++) {
      const p = plano({ seed, maxContas: 8 });
      expect(p.contas).toHaveLength(8);
      // Teto menor que as sementes: o banco espera (só entra no que sobra).
      expect(p.contas.every((c) => c.origem === "semente")).toBe(true);
      for (const c of p.contas) lidas.add(c.handle);
    }
    expect(ordenado([...lidas])).toEqual(ordenado(DEFAULT_X_WATCHLIST));
  });

  it("o banco também roda: com a cota de 6, as 7 contas se revezam", () => {
    const lidas = new Set<string>();
    const fora = new Set<string>();
    for (let seed = 0; seed < 12; seed++) {
      const p = plano({ seed });
      for (const c of p.contas) if (c.origem === "banco") lidas.add(c.handle);
      for (const c of p.fora) fora.add(c.handle);
    }
    expect(ordenado([...lidas])).toEqual(ordenado(X_WATCHLIST_BANCO));
    // Quem fica de fora muda de uma varredura para outra.
    expect(fora.size).toBeGreaterThan(1);
  });

  it("a cota do banco conta pendente e quente primeiro; 1 por varredura = 1 conta do banco", () => {
    const p = plano({ bancoPorVarredura: 1, quentes: ["bilawalsidhu"] });
    expect(p.contas.filter((c) => c.origem === "banco")).toEqual([
      { handle: "bilawalsidhu", origem: "banco", motivo: "quente" },
    ]);
    expect(p.fora).toHaveLength(6);
  });

  it("VIRAL_X_BANK_PER_SWEEP=0 desliga o banco em TODA varredura (inclusive na 1ª do dia)", () => {
    for (const completa of [true, false]) {
      const p = plano({ completa, bancoPorVarredura: 0, pendentes: ["LumaLabsAI"] });
      expect(p.contas.every((c) => c.origem === "semente")).toBe(true);
      expect(p.contas).toHaveLength(18);
      expect(p.fora).toEqual([]);
    }
  });

  it("flags de antes (sem banco, sem teto, varredura completa): o plano é a lista que veio, na ordem", () => {
    const lista = ["OpenAI", "xai", "minchoi", "contaqualquer"];
    const p = planXWatchlistSweep({
      sementes: lista,
      banco: X_WATCHLIST_BANCO,
      completa: true,
      seed: 3,
      maxContas: 0,
      bancoPorVarredura: 0,
    });
    expect(handlesDe(p.contas)).toEqual(lista);
    expect(p.fora).toEqual([]);
  });

  it("sem teto (0) lê a lista inteira, por maior que seja", () => {
    const sementes = Array.from({ length: 60 }, (_, i) => `conta${i}`);
    const p = plano({ sementes, maxContas: 0, completa: true });
    expect(p.contas).toHaveLength(60 + 7);
  });

  it("limpa a lista: tira @, espaço e repetida; conta que está nas duas listas vale como semente", () => {
    const p = planXWatchlistSweep({
      sementes: ["@OpenAI", " openai ", "", "LumaLabsAI"],
      banco: ["lumalabsai", "@_akhaliq", "_AKHALIQ"],
      completa: true,
      seed: 1,
      maxContas: 25,
      bancoPorVarredura: 6,
    });
    expect(p.contas).toEqual([
      { handle: "OpenAI", origem: "semente", motivo: "completa" },
      { handle: "LumaLabsAI", origem: "semente", motivo: "completa" },
      { handle: "_akhaliq", origem: "banco", motivo: "completa" },
    ]);
  });

  it("sem semente não há varredura: o banco só complementa", () => {
    expect(plano({ sementes: [], completa: true })).toEqual({ contas: [], fora: [] });
    expect(plano({ sementes: ["  ", "@"] })).toEqual({ contas: [], fora: [] });
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1b) — readXWatchlist: candidatos + leitura por conta
// ═════════════════════════════════════════════════════════════════════════

/** 01/12/2026 12:00 UTC — relógio da leitura nos testes da varredura. */
const NOW_MS = Date.UTC(2026, 11, 1, 12, 0, 0);

/** Página com `n` posts de vídeo que passam na régua do radar (60 mil views, 30 s). */
function paginaComVideo(handle: string, n = 1) {
  return {
    code: 200,
    results: Array.from({ length: n }, (_, i) => ({
      id: `21274748401187${handle.length}${i}`,
      url: `https://x.com/${handle}/status/21274748401187${handle.length}${i}`,
      text: "Our new video model turns a single photo into a 20-second clip with synced audio.",
      author: { screen_name: handle, followers: 250_000 },
      created_timestamp: Math.floor(NOW_MS / 1000) - 3 * 3_600,
      views: 60_000,
      likes: 900,
      replying_to: null,
      media: {
        videos: [
          {
            url: `https://video.twimg.com/amplify_video/${i + 1}/vid/avc1/1280x720/${handle}.mp4`,
            duration: 30,
            type: "video",
          },
        ],
      },
    })),
    cursor: { top: "DAABCgAB", bottom: "DAABCgAC" },
  };
}

describe("Fase 14 (1b) — readXWatchlist: candidatos + leitura conta a conta", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("caminho feliz: lê sementes e banco, e diz por qual endpoint e em qual passada cada conta veio", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    // semA: /statuses de primeira (2 vídeos). semB: /media na 1ª passada.
    // bancoC: recuperada por /statuses na 2ª passada. bancoD: sem leitura.
    const fx = fxFalso((handle, endpoint, vez) => {
      if (handle === "semA") return { pagina: paginaComVideo("semA", 2) };
      if (handle === "semB") {
        return endpoint === "media" ? { pagina: paginaComVideo("semB") } : 404;
      }
      if (handle === "bancoC") {
        return endpoint === "statuses" && vez === 2 ? { pagina: paginaComVideo("bancoC") } : 500;
      }
      return 404;
    });
    const { candidatos, leitura } = await readXWatchlist({
      sementes: ["semA", "semB"],
      banco: ["bancoC", "bancoD"],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });

    expect(candidatos.map((c) => [c.sourcePlatform, c.author])).toEqual([
      ["x", "@semA"],
      ["x", "@semA"],
      ["x", "@semB"],
      ["x", "@bancoC"],
    ]);
    expect(candidatos[0].sinais).toMatchObject({ views: 60_000, idadeH: 3 });

    expect(leitura.contas).toEqual([
      {
        handle: "semA",
        origem: "semente",
        motivo: "completa",
        lida: true,
        endpoint: "statuses",
        passada: 1,
        tentativas: 1,
        erro: null,
        candidatos: 2,
      },
      {
        handle: "semB",
        origem: "semente",
        motivo: "completa",
        lida: true,
        endpoint: "media",
        passada: 1,
        tentativas: 2,
        erro: null,
        candidatos: 1,
      },
      {
        handle: "bancoC",
        origem: "banco",
        motivo: "completa",
        lida: true,
        endpoint: "statuses",
        passada: 2,
        tentativas: 3,
        erro: null,
        candidatos: 1,
      },
      {
        handle: "bancoD",
        origem: "banco",
        motivo: "completa",
        lida: false,
        endpoint: null,
        passada: null,
        tentativas: 4,
        erro: "respondeu 404",
        candidatos: 0,
      },
    ]);
    expect(leitura).toMatchObject({
      pendentes: ["bancoD"],
      fora: [],
      completa: true,
      candidatos: 4,
      seed: rotationWindowIndex(new Date(NOW_MS)),
      resumo: { contas: 4, lidasNa1a: 2, recuperadasNa2a: 1, semLeitura: 1 },
    });

    // O log final: 1ª passada, 2ª passada e por qual endpoint.
    const linha = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes("contas lidas"));
    expect(linha).toContain("[x-watchlist] varredura completa (2 sementes + 2 do banco)");
    expect(linha).toContain("3/4 contas lidas — lidas na 1ª passada: 2 (statuses 1, media 1)");
    expect(linha).toContain("recuperadas na 2ª: 1 (statuses 1, media 0)");
    expect(linha).toContain("sem leitura: 1");
    expect(linha).toContain("acertos por requisição: statuses 2/6, media 1/4");
    expect(linha).toContain("4 candidatos");
    // A conta sem leitura tem o próprio aviso; nem todas falharam.
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("@bancoD respondeu 404 (4 tentativas)"));
    expect(aviso).not.toHaveBeenCalledWith(expect.stringContaining("TODAS as contas falharam"));
  });

  it("as pendentes de uma varredura entram primeiro na seguinte", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sementes = ["a", "b", "c", "d"];
    const primeira = fxFalso((handle) => (handle === "c" ? 404 : "ok"));
    const { leitura } = await readXWatchlist({
      sementes,
      banco: [],
      nowMs: NOW_MS,
      sleep: primeira.sleep,
      fetchFn: primeira.fetchFn,
    });
    expect(leitura.pendentes).toEqual(["c"]);

    const seguinte = fxFalso(() => "ok");
    const depois = await readXWatchlist({
      sementes,
      banco: [],
      nowMs: NOW_MS,
      pendentes: leitura.pendentes,
      sleep: seguinte.sleep,
      fetchFn: seguinte.fetchFn,
    });
    expect(seguinte.requisicoes()).toEqual(["c/statuses", "a/statuses", "b/statuses", "d/statuses"]);
    expect(depois.leitura.contas[0]).toMatchObject({ handle: "c", motivo: "pendente", lida: true });
    expect(depois.leitura.pendentes).toEqual([]);
  });

  it("conta sem tempo no orçamento também volta como pendente", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const relogio = relogioFalso();
    const fx = fxFalso(() => "cai", relogio);
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c"],
      banco: [],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
      budgetMs: 20_000,
    });
    expect(leitura.contas.map((c) => [c.handle, c.tentativas, c.erro])).toEqual([
      ["a", 2, "falhou (timeout)"],
      ["b", 0, X_FETCH_NO_BUDGET_REASON],
      ["c", 0, X_FETCH_NO_BUDGET_REASON],
    ]);
    // Revisão do 1b — a ordem das pendentes é a prioridade da varredura
    // seguinte: quem ficou sem tentativa (b, c) vem ANTES de quem foi tentada e
    // falhou (a).
    expect(leitura.pendentes).toEqual(["b", "c", "a"]);
    expect(leitura.duracaoMs).toBe(18_500);
    expect(leitura.resumo).toMatchObject({ semLeitura: 3, semTentativa: 2 });
  });

  it("todas as contas falhando: lista vazia e o aviso destacado (nunca lança)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fx = fxFalso(() => "cai");
    const { candidatos, leitura } = await readXWatchlist({
      sementes: ["a", "b"],
      banco: [],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(candidatos).toEqual([]);
    expect(leitura.pendentes).toEqual(["a", "b"]);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("TODAS as contas falharam"));
  });

  it("sem opções: lê as 18 sementes e o banco inteiro (varredura completa), 25 contas", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fx = fxFalso(() => "ok");
    const { leitura } = await readXWatchlist({ sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(fx.requisicoes()).toEqual(
      [...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO].map((h) => `${h}/statuses`)
    );
    expect(leitura.contas).toHaveLength(25);
    expect(leitura.completa).toBe(true);
    // Varredura completa não consulta o banco de dados.
    expect(mockWhere).not.toHaveBeenCalled();
  });

  it("as envs VIRAL_X_MAX_ACCOUNTS_PER_SWEEP e VIRAL_X_BANK_PER_SWEEP valem (e a opção vence a env)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_MAX_ACCOUNTS_PER_SWEEP", "20");
    vi.stubEnv("VIRAL_X_BANK_PER_SWEEP", "3");
    const fx = fxFalso(() => "ok");
    const pelaEnv = await readXWatchlist({
      completa: false,
      quentes: [],
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    // 18 sementes + 2 do banco (a cota é 3, mas o teto de 20 corta antes).
    expect(pelaEnv.leitura.contas).toHaveLength(20);
    expect(pelaEnv.leitura.contas.filter((c) => c.origem === "banco")).toHaveLength(2);
    expect(pelaEnv.leitura.fora).toHaveLength(5);

    const fx2 = fxFalso(() => "ok");
    const pelaOpcao = await readXWatchlist({
      completa: false,
      quentes: [],
      maxContas: 0,
      bancoPorVarredura: 1,
      sleep: fx2.sleep,
      fetchFn: fx2.fetchFn,
    });
    expect(pelaOpcao.leitura.contas).toHaveLength(19);
  });

  it("fetchXWatchlistCandidates é a CASCA: mesmos candidatos da varredura completa", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    const pagina = (url: string) =>
      paginaComVideo(decodeURIComponent(/profile\/([^/]+)\//.exec(url)?.[1] ?? "x"));
    const fetchGlobal = vi.fn(
      async (url: string | URL | Request) => new Response(JSON.stringify(pagina(String(url))))
    );
    vi.stubGlobal("fetch", fetchGlobal);
    const daCasca = await fetchXWatchlistCandidates(["semA", "semB"], NOW_MS);
    // As sementes pedidas + o banco inteiro (a flag do banco está no default).
    expect(fetchGlobal).toHaveBeenCalledTimes(2 + X_WATCHLIST_BANCO.length);
    expect(daCasca.map((c) => c.author)).toEqual([
      "@semA",
      "@semB",
      ...X_WATCHLIST_BANCO.map((h) => `@${h}`),
    ]);

    const daVarredura = await readXWatchlist({ sementes: ["semA", "semB"], nowMs: NOW_MS });
    expect(daCasca).toEqual(daVarredura.candidatos);
  });

  it("a pauta de comentários usa o mesmo leitor resiliente — sem banco e sem rodízio", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const [, handle, endpoint] = /profile\/([^/]+)\/(statuses|media)$/.exec(String(url)) ?? [];
        urls.push(`${handle}/${endpoint}`);
        // perfilB só responde por /media; perfilC falha sempre.
        if (handle === "perfilC" || (handle === "perfilB" && endpoint === "statuses")) return nf();
        return new Response(JSON.stringify(paginaComVideo(handle)));
      })
    );
    const out = await fetchXAgendaCandidates({
      handles: ["perfilA", "perfilB", "perfilC"],
      nowMs: NOW_MS,
      minViews: 15_000,
      minLikes: 300,
    });
    expect(urls).toEqual([
      "perfilA/statuses",
      "perfilB/statuses",
      "perfilB/media", // a 2ª tentativa vai ao outro endpoint
      "perfilC/statuses",
      "perfilC/media",
      "perfilC/statuses", // 2ª passada
      "perfilC/media",
    ]);
    // Só os perfis pedidos: nenhuma conta do banco foi lida.
    expect(urls.some((u) => X_WATCHLIST_BANCO.some((h) => u.startsWith(`${h}/`)))).toBe(false);
    expect(out.map((c) => c.author)).toEqual(["@perfilA", "@perfilB"]);
  });
});

describe("Fase 14 (1b) — contas quentes e rodízio na varredura", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("loadHotXAuthors: autores de candidato do X NÃO dispensado (ou só expirado), dos últimos 7 dias, SÓ do dono", async () => {
    mockWhere.mockResolvedValue([
      { author: "@OpenAI" },
      { author: "@openai" },
      { author: " @minchoi " },
      { author: null },
      { author: "@" },
    ]);
    expect(await loadHotXAuthors("user-dono", NOW_MS)).toEqual(["OpenAI", "minchoi"]);

    // A consulta de verdade (o filtro que o Drizzle monta), sem banco de dados.
    expect(mockWhere).toHaveBeenCalledTimes(1);
    const consulta = new PgDialect().sqlToQuery(mockWhere.mock.calls[0][0]);
    expect(consulta.sql).toContain('"viral_candidates"."user_id" = $1');
    expect(consulta.sql).toContain('"viral_candidates"."source_platform" in ($2, $3)');
    // Revisão do 1b — o dispensado só conta quando o motivo é o teto de 30
    // 'new' vivos ('expirado'): o juiz tinha aprovado, só não deu tempo de
    // usar. Reprovado pelo juiz e dispensado pelo dono seguem de fora.
    expect(consulta.sql).toContain(
      '("viral_candidates"."status" <> $4 or "viral_candidates"."fail_reason" = $5)'
    );
    expect(consulta.sql).toContain('"viral_candidates"."discovered_at" >= $6');
    // O único "or" é esse, entre parênteses: as outras condições são "and" e
    // nenhuma alarga a outra (dono, fonte e janela valem para as duas pontas).
    expect(consulta.sql.match(/\bor\b/gi)).toHaveLength(1);
    expect(consulta.sql.match(/\band\b/gi)).toHaveLength(3);
    expect(consulta.params).toEqual([
      "user-dono",
      "x",
      "x-text",
      "dismissed",
      EXPIRED_FAIL_REASON,
      new Date(NOW_MS - X_HOT_WINDOW_DAYS * 86_400_000).toISOString(),
    ]);
    expect(EXPIRED_FAIL_REASON).toBe("expirado");
  });

  it("a consulta é sempre de UMA conta, a informada: candidato de cliente nunca esquenta conta para o dono", async () => {
    mockWhere.mockResolvedValue([]);
    await loadHotXAuthors("user-dono", NOW_MS);
    await loadHotXAuthors("cliente-1", NOW_MS);
    const [doDono, doCliente] = mockWhere.mock.calls.map((c) =>
      new PgDialect().sqlToQuery(c[0])
    );
    expect(doDono.params[0]).toBe("user-dono");
    expect(doDono.params).not.toContain("cliente-1");
    expect(doCliente.params[0]).toBe("cliente-1");
    expect(doCliente.params).not.toContain("user-dono");
    expect(doDono.sql.match(/"user_id" = \$1/g)).toHaveLength(1);
  });

  it("banco de dados fora do ar: lista vazia com aviso — o rodízio segue sem as quentes", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockWhere.mockRejectedValue(new Error("relation does not exist"));
    expect(await loadHotXAuthors("user-dono", NOW_MS)).toEqual([]);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("contas quentes"));
  });

  it("varredura de rodízio com o dono: as quentes saem de viral_candidates e são lidas primeiro", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    mockWhere.mockResolvedValue([{ author: "@d" }, { author: "@B" }, { author: "@naoestanalista" }]);
    const fx = fxFalso(() => "ok");
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c", "d", "e"],
      banco: [],
      nowMs: NOW_MS,
      completa: false,
      userId: "user-dono",
      seed: 42,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(new PgDialect().sqlToQuery(mockWhere.mock.calls[0][0]).params[0]).toBe("user-dono");
    expect(ordenado(handlesDe(leitura.contas.slice(0, 2)))).toEqual(["b", "d"]);
    expect(leitura.contas.map((c) => c.motivo)).toEqual([
      "quente",
      "quente",
      "rodizio",
      "rodizio",
      "rodizio",
    ]);
    expect(leitura).toMatchObject({ completa: false, seed: 42 });
    // A ordem de leitura é a do plano.
    expect(fx.requisicoes()).toEqual(leitura.contas.map((c) => `${c.handle}/statuses`));
  });

  it("o banco de dados só é consultado no rodízio E com o dono informado", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const ler = async (o: Parameters<typeof readXWatchlist>[0]) => {
      const fx = fxFalso(() => "ok");
      await readXWatchlist({
        sementes: ["a", "b"],
        banco: [],
        nowMs: NOW_MS,
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
        ...o,
      });
    };
    await ler({ completa: true, userId: "user-dono" }); // 1ª do dia: lê todas
    await ler({ completa: false }); // sem dono
    await ler({ completa: false, userId: "user-dono", quentes: ["a"] }); // quentes já resolvidas
    expect(mockWhere).not.toHaveBeenCalled();
  });

  it("consulta das quentes falhou: a varredura de rodízio lê todas do mesmo jeito", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockWhere.mockRejectedValue(new Error("connection refused"));
    const fx = fxFalso((handle) => ({ pagina: paginaComVideo(handle) }));
    const { candidatos, leitura } = await readXWatchlist({
      sementes: ["a", "b", "c"],
      banco: [],
      nowMs: NOW_MS,
      completa: false,
      userId: "user-dono",
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(candidatos).toHaveLength(3);
    expect(leitura.contas.every((c) => c.lida && c.motivo === "rodizio")).toBe(true);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("rodízio segue sem elas"));
  });
});

describe("Fase 14 (1b) — flags nos valores de antes (statuses / 0 / 0 / 0) devolvem a varredura de antes", () => {
  beforeEach(flagsDeAntes);
  afterEach(limpar);

  it("readXWatchlist: mesmas requisições, mesmas esperas e mesmos candidatos do M-242 — sem banco, sem 2ª passada", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sementes = ["OpenAI", "@xai", "minchoi", "kimmonismus", "Deevid_AI"];
    const roteiro = (handle: string, _e: FxEndpoint, vez: number): Resposta => {
      if (handle === "xai") return vez === 1 ? 404 : { pagina: paginaComVideo("xai", 2) };
      if (handle === "minchoi") return 500;
      if (handle === "kimmonismus") return "cai";
      return { pagina: paginaComVideo(handle) };
    };

    const antes = fxFalso(roteiro);
    const gabarito = await leituraDoM242(sementes, {
      pace: X_FETCH_PACE_MS_DEFAULT,
      retryDelay: X_FETCH_RETRY_DELAY_MS_DEFAULT,
      sleep: antes.sleep,
      fetchFn: antes.fetchFn,
    });
    const candidatosDeAntes = gabarito.flatMap((r) =>
      r.json ? mapFxTimeline(r.json, r.handle, { nowMs: NOW_MS }) : []
    );

    const agora = fxFalso(roteiro);
    const { candidatos, leitura } = await readXWatchlist({
      sementes,
      nowMs: NOW_MS,
      sleep: agora.sleep,
      fetchFn: agora.fetchFn,
    });

    expect(agora.eventos).toEqual(antes.eventos);
    expect(agora.requisicoes().every((r) => r.endsWith("/statuses"))).toBe(true);
    expect(candidatos).toEqual(candidatosDeAntes);
    expect(candidatos).toHaveLength(4);
    expect(leitura.contas.map((c) => [c.handle, c.origem, c.lida, c.tentativas])).toEqual([
      ["OpenAI", "semente", true, 1],
      ["xai", "semente", true, 2],
      ["minchoi", "semente", false, 2],
      ["kimmonismus", "semente", false, 2],
      ["Deevid_AI", "semente", true, 1],
    ]);
    expect(leitura.fora).toEqual([]);
  });

  it("fetchXWatchlistCandidates (a casca, sem memória): só as contas pedidas, só /statuses", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    vi.stubEnv("VIRAL_X_RETRY_DELAY_MS", "0");
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        urls.push(String(url).replace("https://api.fxtwitter.com/2/profile/", ""));
        return String(url).includes("/b/")
          ? nf()
          : new Response(JSON.stringify(paginaComVideo("a")));
      })
    );
    const out = await fetchXWatchlistCandidates(["a", "b"], NOW_MS);
    expect(urls).toEqual(["a/statuses", "b/statuses", "b/statuses"]);
    expect(out).toHaveLength(1);
  });

  it("runXWatchlistSweep (o que a task chama) com VIRAL_X_SWEEP_MEMORY=off: requisição por requisição, a varredura do M-242 — sem tocar no banco de dados", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off");
    const sementes = ["OpenAI", "@xai", "minchoi", "Deevid_AI"];
    const roteiro = (handle: string, _e: FxEndpoint, vez: number): Resposta => {
      if (handle === "xai") return vez === 1 ? 404 : "ok";
      if (handle === "minchoi") return 500;
      return "ok";
    };

    const antes = fxFalso(roteiro);
    await leituraDoM242(sementes, {
      pace: X_FETCH_PACE_MS_DEFAULT,
      retryDelay: X_FETCH_RETRY_DELAY_MS_DEFAULT,
      sleep: antes.sleep,
      fetchFn: antes.fetchFn,
    });

    // Duas varreduras seguidas no mesmo dia: as duas completas, na ordem da
    // lista, e a segunda não sabe das pendentes da primeira.
    for (const hora of [0, 4]) {
      const agora = fxFalso(roteiro);
      const { leitura } = await runXWatchlistSweep({
        userId: "user-dono",
        sementes,
        nowMs: NOW_MS + hora * 3_600_000,
        sleep: agora.sleep,
        fetchFn: agora.fetchFn,
      });
      expect(agora.eventos, `varredura ${hora} h depois`).toEqual(antes.eventos);
      expect(leitura).toMatchObject({ completa: true, pendentes: ["minchoi"], fora: [] });
    }
    expect(mockSweepsWhere).not.toHaveBeenCalled();
    expect(mockSweepsInsert).not.toHaveBeenCalled();
    expect(mockWhere).not.toHaveBeenCalled();
  });

  it("uma flag de cada vez: cada uma liga só a própria parte", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const requisicoesCom = async (env: string, valor: string) => {
      flagsDeAntes();
      vi.stubEnv(env, valor);
      const fx = fxFalso((handle) => (handle === "b" ? 404 : "ok"));
      await readXWatchlist({
        sementes: ["a", "b"],
        banco: ["z"],
        nowMs: NOW_MS,
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
      });
      return fx.requisicoes();
    };
    const deAntes = ["a/statuses", "b/statuses", "b/statuses"];
    // Só o modo: a 2ª tentativa troca de endpoint; sem banco e sem 2ª passada.
    expect(await requisicoesCom("VIRAL_X_READ_MODE", "alternado")).toEqual([
      "a/statuses",
      "b/statuses",
      "b/media",
    ]);
    // Só o orçamento: aparece a 2ª passada, no mesmo endpoint.
    expect(await requisicoesCom("VIRAL_X_SWEEP_BUDGET_MS", "300000")).toEqual([
      ...deAntes,
      "b/statuses",
      "b/statuses",
    ]);
    // Só o banco: entra a conta do banco, lida do jeito antigo.
    expect(await requisicoesCom("VIRAL_X_BANK_PER_SWEEP", "6")).toEqual([...deAntes, "z/statuses"]);
    // Só o teto: corta a lista.
    expect(await requisicoesCom("VIRAL_X_MAX_ACCOUNTS_PER_SWEEP", "1")).toEqual(["a/statuses"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Fase 14 (1b) — AJUSTES DA REVISÃO
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1b, revisão) — a varredura de rodízio tem orçamento próprio", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  /** Varredura com relógio de mentira; devolve a leitura e as requisições que saíram. */
  async function medir(
    roteiro: Parameters<typeof fxFalso>[0],
    opcoes: Parameters<typeof readXWatchlist>[0]
  ) {
    const relogio = relogioFalso();
    const fx = fxFalso(roteiro, relogio);
    const { leitura } = await readXWatchlist({
      quentes: [],
      seed: 7,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
      ...opcoes,
    });
    return { leitura, requisicoes: fx.requisicoes() };
  }

  /** Perfil do datacenter: 1 conta em 3 falha nos dois endpoints, 1 em 3 só responde pelo /media. */
  const TODAS = [...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO];
  const perfilDoDatacenter = (handle: string, endpoint: FxEndpoint): Resposta => {
    const tipo = TODAS.indexOf(handle) % 3;
    if (tipo === 0) return "ok";
    if (tipo === 1) return endpoint === "media" ? "ok" : 404;
    return 404;
  };

  it("o default: 150 s no rodízio — metade dos 300 s da completa", () => {
    expect(X_ROTATION_BUDGET_MS_DEFAULT).toBe(150_000);
    expect(X_ROTATION_BUDGET_MS_DEFAULT).toBe(X_SWEEP_BUDGET_MS_DEFAULT / 2);
  });

  it("pior caso — tudo travado: a de rodízio para dentro de 150 s e a completa, de 300 s", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const rodizio = await medir(() => "cai", { completa: false });
    // 7 contas × 2 tentativas de 8 s (+ pausas) = 144,5 s; a 8ª não cabe mais.
    expect(rodizio.leitura.duracaoMs).toBe(144_500);
    expect(rodizio.leitura.duracaoMs).toBeLessThanOrEqual(X_ROTATION_BUDGET_MS_DEFAULT);
    expect(rodizio.requisicoes).toHaveLength(14);

    const completa = await medir(() => "cai", {});
    expect(completa.leitura.duracaoMs).toBe(291_500);
    expect(completa.requisicoes).toHaveLength(28);
  });

  it("perfil do datacenter: a de rodízio para em 150 s onde a completa leva 294 s — e antes do ajuste custava o mesmo que ela", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const completa = await medir(perfilDoDatacenter, {});
    // 1ª passada das 25 (206 s) + 2ª passada nas 8 que falharam (88 s).
    expect(completa.leitura.duracaoMs).toBe(294_000);

    const rodizio = await medir(perfilDoDatacenter, { completa: false });
    expect(rodizio.leitura.duracaoMs).toBeLessThanOrEqual(150_000);
    expect(rodizio.leitura.duracaoMs).toBeLessThan(completa.leitura.duracaoMs * 0.55);
    // O orçamento corta o TEMPO, não a lista: o plano segue o do 1b (as 18
    // sementes + a cota de 6 do banco) e as contas que renderam foram lidas.
    expect(rodizio.leitura.contas).toHaveLength(24);
    expect(rodizio.leitura.resumo.lidasNa1a).toBeGreaterThanOrEqual(8);

    // O que a revisão mediu: com o orçamento da completa (0 = sem orçamento
    // próprio), a varredura de rodízio custava o mesmo que ela.
    vi.stubEnv("VIRAL_X_ROTATION_BUDGET_MS", "0");
    const semOrcamentoProprio = await medir(perfilDoDatacenter, { completa: false });
    expect(semOrcamentoProprio.leitura.contas).toHaveLength(24);
    expect(semOrcamentoProprio.leitura.duracaoMs).toBeGreaterThan(250_000);
  });

  it("quem não coube nos 150 s volta como pendente e é TENTADA na varredura seguinte", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const antes = await medir(perfilDoDatacenter, { completa: false, seed: 7 });
    const semTentativa = antes.leitura.contas.filter((c) => c.tentativas === 0).map((c) => c.handle);
    expect(semTentativa.length).toBeGreaterThan(0);
    // Na fila das pendentes, quem ficou sem tentativa vem antes de quem falhou.
    expect(antes.leitura.pendentes.slice(0, semTentativa.length)).toEqual(semTentativa);

    const depois = await medir(perfilDoDatacenter, {
      completa: false,
      seed: 8,
      pendentes: antes.leitura.pendentes,
    });
    const tentadasDepois = new Set(
      depois.leitura.contas.filter((c) => c.tentativas > 0).map((c) => c.handle)
    );
    expect(semTentativa.filter((h) => !tentadasDepois.has(h))).toEqual([]);
    // É por elas que a leitura começa.
    expect(depois.requisicoes[0]).toBe(`${semTentativa[0]}/statuses`);
    expect(depois.leitura.duracaoMs).toBeLessThanOrEqual(150_000);
  });

  it("com o fxtwitter respondendo tudo, a de rodízio lê o plano inteiro (os 150 s são teto, não meta)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const { leitura } = await medir(() => "ok", { completa: false });
    expect(leitura.contas).toHaveLength(24);
    expect(leitura.contas.every((c) => c.lida)).toBe(true);
    expect(leitura.pendentes).toEqual([]);
    // 24 leituras de 2 s + 23 pausas de 2,5 s.
    expect(leitura.duracaoMs).toBe(105_500);
  });

  it("vale o MENOR dos orçamentos ligados: o do rodízio nunca passa do geral", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "60000");
    const peloGeral = await medir(() => "cai", { completa: false });
    expect(peloGeral.leitura.duracaoMs).toBeLessThanOrEqual(60_000);
    expect(peloGeral.leitura.duracaoMs).toBeGreaterThan(40_000);

    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "300000");
    vi.stubEnv("VIRAL_X_ROTATION_BUDGET_MS", "40000");
    const peloRodizio = await medir(() => "cai", { completa: false });
    expect(peloRodizio.leitura.duracaoMs).toBeLessThanOrEqual(40_000);

    // Geral desligado (sem teto) e o do rodízio ligado: o rodízio tem teto.
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "0");
    vi.stubEnv("VIRAL_X_ROTATION_BUDGET_MS", "150000");
    const soORodizio = await medir(() => "cai", { completa: false });
    expect(soORodizio.leitura.duracaoMs).toBe(144_500);
  });

  it("a flag do rodízio não mexe na varredura completa", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_ROTATION_BUDGET_MS", "20000");
    const completa = await medir(() => "cai", { completa: true });
    expect(completa.leitura.contas).toHaveLength(25);
    expect(completa.leitura.duracaoMs).toBe(291_500);
  });

  it("a opção do chamador vence a env (budgetMs)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { leitura, requisicoes } = await medir(() => 404, {
      completa: false,
      maxContas: 20,
      budgetMs: 0,
    });
    // 18 sementes + 2 do banco; sem orçamento não há 2ª passada: 2 por conta.
    expect(leitura.contas).toHaveLength(20);
    expect(requisicoes).toHaveLength(40);
  });

  it("valor inválido em VIRAL_X_ROTATION_BUDGET_MS cai nos 150 s COM aviso", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_ROTATION_BUDGET_MS", "dois minutos e meio");
    const { leitura } = await medir(() => "cai", { completa: false });
    expect(leitura.duracaoMs).toBe(144_500);
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("VIRAL_X_ROTATION_BUDGET_MS"));
  });
});

describe("Fase 14 (1b, revisão) — a fila das pendentes", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("as pendentes entram na ORDEM em que vieram (a fila de quem espera), não na ordem da lista de contas", () => {
    const pendentes = ["aisearchio", "@deevid_ai", "contaquesaiu", "OpenAI", "OPENAI"];
    for (const completa of [true, false]) {
      const p = plano({ completa, pendentes });
      expect(p.contas.slice(0, 3)).toEqual([
        { handle: "aisearchio", origem: "banco", motivo: "pendente" },
        { handle: "Deevid_AI", origem: "semente", motivo: "pendente" },
        { handle: "OpenAI", origem: "semente", motivo: "pendente" },
      ]);
      expect(p.contas[3].motivo).not.toBe("pendente");
    }
  });

  it("no rodízio as pendentes passam na frente em até METADE das vagas (13 das 25); as outras disputam o resto", () => {
    // 16 sementes sem leitura na varredura anterior. Sem o limite, as 16 iam
    // na frente — e, se elas falham sempre (do datacenter isso acontece),
    // gastavam os 150 s do rodízio inteiros sem render nada.
    const pendentes = DEFAULT_X_WATCHLIST.slice(0, 16);
    const p = plano({ pendentes, quentes: ["GeminiApp", "claudeai"], seed: 5 });
    expect(p.contas.slice(0, 13)).toEqual(
      pendentes.slice(0, 13).map((handle) => ({ handle, origem: "semente", motivo: "pendente" }))
    );
    // GeminiApp é a 15ª pendente: não coube na frente e entra pelo motivo que
    // teria de qualquer jeito (é quente). As outras duas voltam ao rodízio.
    expect(p.contas.slice(13, 15).map((c) => c.motivo)).toEqual(["quente", "quente"]);
    expect(ordenado(handlesDe(p.contas.slice(13, 15)))).toEqual(["GeminiApp", "claudeai"]);
    expect(p.contas.slice(15).every((c) => c.motivo === "rodizio")).toBe(true);
    const noRodizio = handlesDe(p.contas.slice(15));
    expect(noRodizio).toContain(pendentes[13]);
    expect(noRodizio).toContain(pendentes[15]);
    // O plano segue do tamanho de sempre (18 sementes + 6 do banco) e ninguém
    // some da lista: quem não coube está em `fora`.
    expect(p.contas).toHaveLength(24);
    expect(ordenado(handlesDe([...p.contas, ...p.fora]))).toEqual(
      ordenado([...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO])
    );
  });

  it("com teto menor que a lista é metade do TETO, e as vagas que sobram são de quentes e rodízio", () => {
    const pendentes = DEFAULT_X_WATCHLIST.slice(0, 10);
    const p = plano({ maxContas: 12, pendentes, quentes: ["GeminiApp", "claudeai"], seed: 5 });
    expect(p.contas).toHaveLength(12);
    expect(p.contas.slice(0, 6)).toEqual(
      pendentes.slice(0, 6).map((handle) => ({ handle, origem: "semente", motivo: "pendente" }))
    );
    expect(p.contas.slice(6, 8).map((c) => c.motivo)).toEqual(["quente", "quente"]);
    expect(p.contas.slice(8).every((c) => c.motivo === "rodizio")).toBe(true);
    expect(ordenado(handlesDe([...p.contas, ...p.fora]))).toEqual(
      ordenado([...DEFAULT_X_WATCHLIST, ...X_WATCHLIST_BANCO])
    );
  });

  it("metade arredonda para cima, e conta que saiu da lista não ocupa vaga na frente", () => {
    const p = plano({
      maxContas: 5,
      pendentes: ["contaquesaiu", "outraquesaiu", "xai", "minchoi", "OpenAI", "mreflow"],
    });
    expect(p.contas).toHaveLength(5);
    expect(p.contas.slice(0, 3)).toEqual([
      { handle: "xai", origem: "semente", motivo: "pendente" },
      { handle: "minchoi", origem: "semente", motivo: "pendente" },
      { handle: "OpenAI", origem: "semente", motivo: "pendente" },
    ]);
    expect(p.contas.slice(3).every((c) => c.motivo === "rodizio")).toBe(true);
  });

  it("na varredura completa não há limite (ela lê todas); no rodízio SEM teto vale metade da lista", () => {
    const pendentes = DEFAULT_X_WATCHLIST.slice(0, 16);
    const completa = plano({ completa: true, pendentes });
    expect(handlesDe(completa.contas.slice(0, 16))).toEqual(pendentes);
    expect(completa.contas.slice(0, 16).every((c) => c.motivo === "pendente")).toBe(true);
    expect(completa.contas[16].motivo).toBe("completa");

    const semTeto = plano({ completa: false, maxContas: 0, pendentes });
    expect(handlesDe(semTeto.contas.slice(0, 13))).toEqual(pendentes.slice(0, 13));
    expect(semTeto.contas.filter((c) => c.motivo === "pendente")).toHaveLength(13);
  });

  it("a pendente que não coube na varredura CONTINUA pendente, com a vez que tinha", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const fx = fxFalso(() => "ok");
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c", "d", "e", "f", "g", "h"],
      banco: [],
      nowMs: NOW_MS,
      completa: false,
      quentes: [],
      seed: 11,
      maxContas: 4,
      pendentes: ["h", "g", "f", "e", "d"],
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    // Teto de 4: duas vagas na frente (h, g); as outras duas saem do rodízio.
    expect(leitura.contas).toHaveLength(4);
    expect(leitura.contas.slice(0, 2)).toMatchObject([
      { handle: "h", motivo: "pendente", lida: true },
      { handle: "g", motivo: "pendente", lida: true },
    ]);
    // f, e, d: quem o rodízio não sorteou segue na fila, na mesma ordem.
    const lidas = new Set(handlesDe(leitura.contas));
    const aindaNaFila = ["f", "e", "d"].filter((h) => !lidas.has(h));
    expect(aindaNaFila.length).toBeGreaterThan(0);
    expect(leitura.pendentes).toEqual(aindaNaFila);
  });

  it("quem ficou sem TENTATIVA passa na frente de quem foi tentada e falhou — e é lida primeiro na varredura seguinte", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sementes = ["a", "b", "c", "d"];
    // 1ª varredura: a e b travam e o orçamento acaba antes de c e d.
    const relogio = relogioFalso();
    const primeira = fxFalso(() => "cai", relogio);
    const antes = await readXWatchlist({
      sementes,
      banco: [],
      nowMs: NOW_MS,
      budgetMs: 40_000,
      sleep: primeira.sleep,
      fetchFn: primeira.fetchFn,
      agora: relogio.agora,
    });
    expect(antes.leitura.contas.map((c) => [c.handle, c.tentativas])).toEqual([
      ["a", 2],
      ["b", 2],
      ["c", 0],
      ["d", 0],
    ]);
    expect(antes.leitura.pendentes).toEqual(["c", "d", "a", "b"]);

    // 2ª varredura, com as pendentes devolvidas: começa pelo fim da fila de antes.
    const seguinte = fxFalso(() => "ok");
    await readXWatchlist({
      sementes,
      banco: [],
      nowMs: NOW_MS,
      pendentes: antes.leitura.pendentes,
      sleep: seguinte.sleep,
      fetchFn: seguinte.fetchFn,
    });
    expect(seguinte.requisicoes()).toEqual(["c/statuses", "d/statuses", "a/statuses", "b/statuses"]);
  });
});

describe("Fase 14 (1b, revisão) — handle torto na lista não desloca as contas seguintes", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("o plano e a leitura limpam o handle do MESMO jeito: '@@' e '@ @' somem nos dois", async () => {
    const lista = ["a", "@@", "@@b", "@ @", " @ c "];
    const p = planXWatchlistSweep({
      sementes: lista,
      completa: true,
      seed: 1,
      maxContas: 0,
      bancoPorVarredura: 0,
    });
    expect(handlesDe(p.contas)).toEqual(["a", "b", "c"]);

    const fx = fxFalso(() => "ok");
    const lidas = await fetchFxTimelinesPaced(lista, { sleep: fx.sleep, fetchFn: fx.fetchFn });
    expect(lidas.map((r) => r.handle)).toEqual(["a", "b", "c"]);
    expect(fx.requisicoes()).toEqual(["a/statuses", "b/statuses", "c/statuses"]);
  });

  it("'@@' no meio de VIRAL_X_WATCHLIST: cada conta fica com a PRÓPRIA leitura", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Era o defeito: o plano guardava "@" (tirava um @ só), a leitura pulava a
    // entrada, e dali em diante cada conta recebia a leitura da vizinha — "@"
    // aparecia como a conta que falhou, b como lida e c como "sem resposta".
    const fx = fxFalso((handle) => (handle === "b" ? 404 : { pagina: paginaComVideo(handle) }));
    const { candidatos, leitura } = await readXWatchlist({
      sementes: ["a", "@@", "b", "c"],
      banco: [],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(leitura.contas.map((c) => [c.handle, c.lida, c.tentativas, c.candidatos])).toEqual([
      ["a", true, 1, 1],
      ["b", false, 4, 0],
      ["c", true, 1, 1],
    ]);
    expect(leitura.pendentes).toEqual(["b"]);
    expect(candidatos.map((c) => c.author)).toEqual(["@a", "@c"]);
  });
});

describe("Fase 14 (1b, revisão) — com X_TRENDS_ONLY=off o banco de contas desliga sozinho", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  async function ler(opcoes: Parameters<typeof readXWatchlist>[0] = {}) {
    const fx = fxFalso(() => "ok");
    const { leitura } = await readXWatchlist({
      sementes: ["semA", "semB"],
      nowMs: NOW_MS,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      ...opcoes,
    });
    return { leitura, requisicoes: fx.requisicoes() };
  }

  it("regime padrão (X_TRENDS_ONLY ligado): a varredura lê as sementes e o banco", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    for (const valor of ["", "on"]) {
      vi.stubEnv("X_TRENDS_ONLY", valor);
      const { leitura } = await ler();
      expect(leitura.contas.filter((c) => c.origem === "banco")).toHaveLength(
        X_WATCHLIST_BANCO.length
      );
    }
  });

  it("X_TRENDS_ONLY=off: só as sementes — sem o filtro de tema, o post de conta em teste iria direto ao juiz", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("X_TRENDS_ONLY", "off");
    for (const completa of [true, false]) {
      const { leitura, requisicoes } = await ler({ completa, quentes: [], seed: 3 });
      expect(ordenado(requisicoes), `completa=${completa}`).toEqual([
        "semA/statuses",
        "semB/statuses",
      ]);
      expect(leitura.contas.every((c) => c.origem === "semente")).toBe(true);
      expect(leitura.fora).toEqual([]);
    }
    // Nem a conta do banco que tinha ficado pendente volta.
    const comPendente = await ler({ pendentes: ["LumaLabsAI"] });
    expect(handlesDe(comPendente.leitura.contas)).toEqual(["semA", "semB"]);
    expect(comPendente.leitura.pendentes).toEqual([]);
  });

  it("a cota pedida pelo chamador vence (quem liga o banco à mão sabe o regime)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubEnv("X_TRENDS_ONLY", "off");
    const { leitura } = await ler({ completa: false, quentes: [], bancoPorVarredura: 2 });
    expect(leitura.contas.filter((c) => c.origem === "banco")).toHaveLength(2);
  });

  it("o leitor lê a MESMA env do kill-switch do M-239", () => {
    expect(X_TRENDS_ONLY_ENV).toBe("X_TRENDS_ONLY");
    const leitor = readFileSync(join(process.cwd(), "src/intelligence/x-watchlist.ts"), "utf8");
    expect(leitor).toContain(`envFlag("${X_TRENDS_ONLY_ENV}", true)`);
  });
});

describe("Fase 14 (1b, revisão) — a pauta de comentários tem modo e orçamento próprios", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  it("os valores: modo alternado fixo e 120 s (menos que os 300 s da varredura)", () => {
    expect([X_AGENDA_READ_MODE, X_AGENDA_BUDGET_MS]).toEqual(["alternado", 120_000]);
    expect(X_AGENDA_BUDGET_MS).toBeLessThan(X_SWEEP_BUDGET_MS_DEFAULT);
  });

  it("as flags do radar não mexem na pauta: VIRAL_X_READ_MODE=media não tira o post de texto e VIRAL_X_SWEEP_BUDGET_MS=0 não tira a 2ª passada", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    vi.stubEnv("VIRAL_X_READ_MODE", "media");
    vi.stubEnv("VIRAL_X_SWEEP_BUDGET_MS", "0");
    // perfilA: um post de TEXTO, que só o /statuses traz. perfilB: falha sempre.
    const soTexto = {
      code: 200,
      results: [
        {
          id: "2127474840118702200",
          url: "https://x.com/perfilA/status/2127474840118702200",
          text: "The new reasoning model now plans a whole week of meals from a single photo of your fridge.",
          author: { screen_name: "perfilA" },
          created_timestamp: Math.floor(NOW_MS / 1000) - 3 * 3_600,
          views: 90_000,
          likes: 2_000,
          replying_to: null,
        },
      ],
    };
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const [, handle, endpoint] = /profile\/([^/]+)\/(statuses|media)$/.exec(String(url)) ?? [];
        urls.push(`${handle}/${endpoint}`);
        if (handle === "perfilB") return nf();
        return new Response(
          JSON.stringify(endpoint === "statuses" ? soTexto : { code: 200, results: [] })
        );
      })
    );
    const out = await fetchXAgendaCandidates({
      handles: ["perfilA", "perfilB"],
      nowMs: NOW_MS,
      minViews: 15_000,
      minLikes: 300,
    });
    expect(urls).toEqual([
      "perfilA/statuses", // com VIRAL_X_READ_MODE=media valendo aqui, seria perfilA/media
      "perfilB/statuses",
      "perfilB/media",
      "perfilB/statuses", // 2ª passada
      "perfilB/media",
    ]);
    expect(out.map((c) => [c.sourcePlatform, c.author])).toEqual([["x-text", "@perfilA"]]);
  });

  it("a leitura da pauta para em 120 s: os 300 s da varredura não valem aqui", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("VIRAL_X_PACE_MS", "0");
    // Relógio de mentira no Date.now (a pauta não recebe relógio): cada
    // requisição trava os 8 s do timeout.
    let t = NOW_MS;
    vi.spyOn(Date, "now").mockImplementation(() => t);
    const fetchGlobal = vi.fn(async () => {
      t += X_FETCH_TIMEOUT_MS;
      throw new Error("timeout");
    });
    vi.stubGlobal("fetch", fetchGlobal);
    const out = await fetchXAgendaCandidates({
      handles: Array.from({ length: 18 }, (_, i) => `perfil${i}`),
      nowMs: NOW_MS,
    });
    expect(out).toEqual([]);
    expect(t - NOW_MS).toBeLessThanOrEqual(X_AGENDA_BUDGET_MS);
    // 120 s ÷ 8 s por requisição = 15. Com os 300 s do radar seriam 37.
    expect(fetchGlobal).toHaveBeenCalledTimes(15);
  });
});

// ─── A VARREDURA COM MEMÓRIA ──────────────────────────────────────────────

/** Uma linha de x_watchlist_sweeps, como recordXSweep grava. */
interface LinhaDaMemoria {
  userId: string;
  ranAt: Date;
  fullSweep: boolean;
  seed: number;
  accounts: number;
  accountsRead: number;
  candidates: number;
  durationMs: number;
  summary: string;
  pending: string;
}

/**
 * Tabela x_watchlist_sweeps de mentira: o que uma varredura grava, a seguinte
 * lê — com o filtro DE VERDADE da consulta (dono e janela), tirado do SQL que
 * o Drizzle monta.
 */
function memoriaFalsa(iniciais: Array<Partial<LinhaDaMemoria>> = []) {
  const linhas = iniciais.map((l) => ({ ...l })) as LinhaDaMemoria[];
  mockSweepsWhere.mockImplementation(async (filtro: never) => {
    const [userId, desde] = new PgDialect().sqlToQuery(filtro).params as [string, string];
    return linhas
      .filter((l) => l.userId === userId && l.ranAt.getTime() >= Date.parse(desde))
      .map((l) => ({ ...l }));
  });
  mockSweepsInsert.mockImplementation(async (linha: LinhaDaMemoria) => {
    linhas.push({ ...linha });
  });
  return linhas;
}

const DONO = "user-dono";
/** 01/12/2026 05:30 de Brasília — a varredura das 08:30 UTC. */
const DIA_0830 = Date.UTC(2026, 11, 1, 8, 30, 0);
const HORA = 3_600_000;

describe("Fase 14 (1b, revisão) — memória das varreduras (tabela x_watchlist_sweeps)", () => {
  beforeEach(envsPadrao);
  afterEach(limpar);

  const linha = (o: Partial<LinhaDaMemoria>): Partial<LinhaDaMemoria> => ({
    userId: DONO,
    fullSweep: false,
    pending: "[]",
    ...o,
  });

  it("loadXSweepState: pendentes da varredura MAIS RECENTE, a completa de hoje e a rodada — pelo dia de Brasília", async () => {
    memoriaFalsa([
      // Ontem (BRT): a completa de ontem não vale para hoje.
      linha({ ranAt: new Date(DIA_0830 - 20 * HORA), fullSweep: true, pending: '["velha"]' }),
      // 01:30 UTC de hoje = 22:30 de ONTEM em Brasília.
      linha({ ranAt: new Date(DIA_0830 - 7 * HORA), pending: '["OpenAI","@xai"," "]' }),
    ]);
    // Às 08:30 UTC (05:30 BRT) ainda não houve varredura hoje.
    expect(await loadXSweepState(DONO, DIA_0830)).toEqual({
      pendentes: ["OpenAI", "xai"],
      completaHoje: false,
      rodadasHoje: 0,
    });
  });

  it("loadXSweepState: depois da completa de hoje, as seguintes são rodadas 1, 2…", async () => {
    const linhas = memoriaFalsa([
      linha({ ranAt: new Date(DIA_0830), fullSweep: true, pending: '["minchoi"]' }),
    ]);
    expect(await loadXSweepState(DONO, DIA_0830 + 4 * HORA)).toEqual({
      pendentes: ["minchoi"],
      completaHoje: true,
      rodadasHoje: 1,
    });
    // A das 01:30 UTC do dia seguinte ainda é o MESMO dia de Brasília (22:30).
    linhas.push(linha({ ranAt: new Date(DIA_0830 + 4 * HORA), pending: "[]" }) as LinhaDaMemoria);
    expect(await loadXSweepState(DONO, DIA_0830 + 17 * HORA)).toEqual({
      pendentes: [],
      completaHoje: true,
      rodadasHoje: 2,
    });
    // 08:30 UTC do dia seguinte: outro dia — a completa volta a ser devida.
    expect(await loadXSweepState(DONO, DIA_0830 + 24 * HORA)).toMatchObject({
      completaHoje: false,
      rodadasHoje: 0,
    });
  });

  it("loadXSweepState: a consulta é do DONO informado e das últimas 48 h — linha de outra conta não entra", async () => {
    memoriaFalsa([
      linha({ userId: "cliente-1", ranAt: new Date(DIA_0830 - HORA), fullSweep: true, pending: '["x"]' }),
      // Mais velha que a janela da memória.
      linha({ ranAt: new Date(DIA_0830 - (X_SWEEP_MEMORY_HOURS + 1) * HORA), pending: '["antiga"]' }),
    ]);
    expect(await loadXSweepState(DONO, DIA_0830)).toEqual({
      pendentes: [],
      completaHoje: false,
      rodadasHoje: 0,
    });
    expect(mockSweepsWhere).toHaveBeenCalledTimes(1);
    const consulta = new PgDialect().sqlToQuery(mockSweepsWhere.mock.calls[0][0]);
    expect(consulta.sql).toBe(
      '("x_watchlist_sweeps"."user_id" = $1 and "x_watchlist_sweeps"."ran_at" >= $2)'
    );
    expect(consulta.params).toEqual([
      DONO,
      new Date(DIA_0830 - X_SWEEP_MEMORY_HOURS * HORA).toISOString(),
    ]);
    // E a de um cliente só leria as próprias linhas (ele nem tem varredura).
    await loadXSweepState("cliente-1", DIA_0830);
    const doCliente = new PgDialect().sqlToQuery(mockSweepsWhere.mock.calls[1][0]);
    expect(doCliente.params[0]).toBe("cliente-1");
    expect(doCliente.params).not.toContain(DONO);
  });

  it("loadXSweepState: `pending` ilegível vira lista vazia (nunca lança)", async () => {
    for (const pending of ["não é json", '{"a":1}', "null", ""]) {
      memoriaFalsa([linha({ ranAt: new Date(DIA_0830 - HORA), pending })]);
      expect((await loadXSweepState(DONO, DIA_0830))?.pendentes, pending).toEqual([]);
    }
  });

  it("recordXSweep: grava uma linha com o tipo, a semente, a duração, o resumo e as pendentes na ordem", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const linhas = memoriaFalsa();
    const relogio = relogioFalso();
    const fx = fxFalso((handle) => (handle === "b" ? 404 : { pagina: paginaComVideo(handle) }), relogio);
    const { leitura } = await readXWatchlist({
      sementes: ["a", "b", "c"],
      banco: [],
      nowMs: DIA_0830,
      seed: 77,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
      agora: relogio.agora,
    });
    await recordXSweep(DONO, leitura, DIA_0830);
    expect(mockSweepsInsert).toHaveBeenCalledTimes(1);
    expect(mockSweepsInsert.mock.calls[0][1]).toBe("x_watchlist_sweeps");
    expect(linhas).toEqual([
      {
        userId: DONO,
        ranAt: new Date(DIA_0830),
        fullSweep: true,
        seed: 77,
        accounts: 3,
        accountsRead: 2,
        candidates: 2,
        durationMs: leitura.duracaoMs,
        summary: formatFxReadSummary(leitura.resumo),
        pending: '["b"]',
      },
    ]);
    expect(linhas[0].durationMs).toBeGreaterThan(0);
    expect(linhas[0].summary).toContain("2/3 contas lidas");
  });

  it("sem a tabela (migration não aplicada): leitura devolve null e gravação só avisa — nada lança", async () => {
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    const semTabela = new Error('relation "x_watchlist_sweeps" does not exist');
    mockSweepsWhere.mockRejectedValue(semTabela);
    mockSweepsInsert.mockRejectedValue(semTabela);
    expect(await loadXSweepState(DONO, DIA_0830)).toBeNull();
    await expect(
      recordXSweep(DONO, { contas: [], pendentes: [], resumo: summarizeFxReads([]) } as unknown as XWatchlistLeitura, DIA_0830)
    ).resolves.toBeUndefined();
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("leitura de x_watchlist_sweeps falhou"));
    expect(aviso).toHaveBeenCalledWith(expect.stringContaining("gravação em x_watchlist_sweeps falhou"));
  });
});

describe("Fase 14 (1b, revisão) — runXWatchlistSweep: a varredura que a task chama", () => {
  beforeEach(() => {
    envsPadrao();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(limpar);

  it("a varredura seguinte COMEÇA pela conta que falhou na anterior", async () => {
    const linhas = memoriaFalsa();
    const sementes = ["a", "b", "c", "d"];
    // 1ª do dia: c falha nas duas passadas.
    const primeira = fxFalso((handle) => (handle === "c" ? 404 : "ok"));
    const antes = await runXWatchlistSweep({
      userId: DONO,
      sementes,
      banco: [],
      nowMs: DIA_0830,
      sleep: primeira.sleep,
      fetchFn: primeira.fetchFn,
    });
    expect(antes.leitura).toMatchObject({ completa: true, pendentes: ["c"] });
    expect(primeira.requisicoes().slice(0, 2)).toEqual(["a/statuses", "b/statuses"]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ userId: DONO, fullSweep: true, pending: '["c"]' });

    // 4 horas depois: ninguém passou as pendentes — elas vêm da memória.
    const seguinte = fxFalso(() => "ok");
    const depois = await runXWatchlistSweep({
      userId: DONO,
      sementes,
      banco: [],
      nowMs: DIA_0830 + 4 * HORA,
      quentes: [],
      sleep: seguinte.sleep,
      fetchFn: seguinte.fetchFn,
    });
    expect(seguinte.requisicoes()[0]).toBe("c/statuses");
    expect(depois.leitura.contas[0]).toMatchObject({ handle: "c", motivo: "pendente", lida: true });
    expect(depois.leitura).toMatchObject({ completa: false, pendentes: [] });
    expect(linhas).toHaveLength(2);
    expect(linhas[1]).toMatchObject({ fullSweep: false, pending: "[]" });
    // O log da varredura diz o tipo e quantas pendentes passaram na frente.
    const logs = vi.mocked(console.log).mock.calls.map((c) => String(c[0]));
    expect(logs.filter((l) => l.includes("[x-watchlist] varredura"))).toEqual([
      expect.stringContaining("varredura completa (4 sementes + 0 do banco):"),
      expect.stringContaining("varredura de rodízio (4 sementes + 0 do banco, pendentes na frente: 1):"),
    ]);
  });

  it("a 1ª do dia é COMPLETA, as outras são de RODÍZIO com a semente deslocada pela rodada; no dia seguinte, completa de novo", async () => {
    memoriaFalsa();
    const sementes = ["a", "b", "c", "d", "e", "f"];
    // As horas do cron da Etapa 1 (UTC): 08:30, 12:30, 16:30, 19:30, 22:30 e
    // 01:30 — esta última ainda é o mesmo dia de Brasília (22:30).
    const horas = [0, 4, 8, 11, 14, 17, 24].map((h) => DIA_0830 + h * HORA);
    const leituras = [];
    for (const nowMs of horas) {
      const fx = fxFalso(() => "ok");
      const { leitura } = await runXWatchlistSweep({
        userId: DONO,
        sementes,
        banco: [],
        nowMs,
        quentes: [],
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
      });
      leituras.push(leitura);
    }
    expect(leituras.map((l) => l.completa)).toEqual([true, false, false, false, false, false, true]);
    // A semente: janela de 6 h + a rodada do dia.
    expect(leituras.map((l) => l.seed)).toEqual(
      horas.map((nowMs, i) => rotationWindowIndex(new Date(nowMs)) + (i === 6 ? 0 : i))
    );
    // 12:30 e 16:30 UTC caem na MESMA janela de 6 h: sem a rodada, sorteariam o
    // mesmo rodízio.
    expect(rotationWindowIndex(new Date(horas[1]))).toBe(rotationWindowIndex(new Date(horas[2])));
    expect(leituras[1].seed).not.toBe(leituras[2].seed);
    expect(new Set(leituras.slice(0, 6).map((l) => l.seed)).size).toBe(6);
  });

  it("`completa: true` força a completa (o 'Vasculhar agora' do painel) e `seedOffset` desloca a semente (a guarda passa 1)", async () => {
    const ler = async (o: { completa?: boolean; seedOffset?: number }) => {
      // A completa de hoje já rodou e deixou `b` sem leitura.
      memoriaFalsa([
        { userId: DONO, ranAt: new Date(DIA_0830), fullSweep: true, pending: '["b"]' },
      ]);
      const fx = fxFalso(() => "ok");
      const { leitura } = await runXWatchlistSweep({
        userId: DONO,
        sementes: ["a", "b", "c"],
        banco: [],
        nowMs: DIA_0830 + 2 * HORA,
        quentes: [],
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
        ...o,
      });
      return { leitura, requisicoes: fx.requisicoes() };
    };
    const janela = rotationWindowIndex(new Date(DIA_0830 + 2 * HORA));
    // A completa de hoje já rodou: a guarda faz rodízio, com a semente dela.
    const daGuarda = await ler({ seedOffset: 1 });
    expect(daGuarda.leitura).toMatchObject({ completa: false, seed: janela + 1 + 1 });
    // O dono pediu: lê todas, na ordem da lista — com a pendente na frente.
    const manual = await ler({ completa: true });
    expect(manual.leitura.completa).toBe(true);
    expect(manual.requisicoes).toEqual(["b/statuses", "a/statuses", "c/statuses"]);
  });

  it("o caso da revisão: o fim de fila que ficou sem tentativa volta para a FRENTE", async () => {
    memoriaFalsa();
    // 1ª do dia com tudo travado em 8 s: o orçamento acaba na 14ª conta e
    // ficam sem tentativa as 4 últimas sementes e o banco inteiro.
    const relogio = relogioFalso();
    const travado = fxFalso(() => "cai", relogio);
    const antes = await runXWatchlistSweep({
      userId: DONO,
      nowMs: DIA_0830,
      sleep: travado.sleep,
      fetchFn: travado.fetchFn,
      agora: relogio.agora,
    });
    const semTentativa = [
      "GeminiApp",
      "perplexity_ai",
      "claudeai",
      "Deevid_AI",
      ...X_WATCHLIST_BANCO,
    ];
    expect(
      antes.leitura.contas.filter((c) => c.tentativas === 0).map((c) => c.handle)
    ).toEqual(semTentativa);
    // Quem não foi tentada vem antes de quem falhou.
    expect(antes.leitura.pendentes.slice(0, 11)).toEqual(semTentativa);
    expect(antes.leitura.pendentes).toHaveLength(25);

    // Varredura seguinte (rodízio): antes do ajuste o fim de fila era sempre
    // o mesmo; agora é por ele que a leitura começa.
    const seguinte = fxFalso(() => "ok");
    const depois = await runXWatchlistSweep({
      userId: DONO,
      nowMs: DIA_0830 + 4 * HORA,
      quentes: [],
      sleep: seguinte.sleep,
      fetchFn: seguinte.fetchFn,
    });
    expect(depois.leitura.completa).toBe(false);
    // As 4 sementes e 6 contas do banco (a cota do rodízio) que tinham ficado
    // sem tentativa são as 10 primeiras requisições.
    expect(seguinte.requisicoes().slice(0, 10)).toEqual(
      semTentativa.slice(0, 10).map((h) => `${h}/statuses`)
    );
    expect(depois.leitura.contas.slice(0, 10).every((c) => c.motivo === "pendente")).toBe(true);
    // A 7ª do banco não coube na cota desta varredura: continua na fila.
    expect(depois.leitura.contas).toHaveLength(24);
    expect(depois.leitura.pendentes).toEqual(["aisearchio"]);
  });

  it("um dia de 6 varreduras, no pior caso (tudo travado): 300 s na completa e no máximo 150 s em cada uma das outras", async () => {
    const linhas = memoriaFalsa();
    const duracoes: number[] = [];
    for (const h of [0, 4, 8, 11, 14, 17]) {
      const relogio = relogioFalso();
      const fx = fxFalso(() => "cai", relogio);
      const { leitura } = await runXWatchlistSweep({
        userId: DONO,
        nowMs: DIA_0830 + h * HORA,
        quentes: [],
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
        agora: relogio.agora,
      });
      duracoes.push(leitura.duracaoMs);
    }
    expect(duracoes[0]).toBe(291_500);
    for (const d of duracoes.slice(1)) expect(d).toBeLessThanOrEqual(X_ROTATION_BUDGET_MS_DEFAULT);
    const total = duracoes.reduce((a, b) => a + b, 0);
    expect(total).toBeLessThanOrEqual(X_SWEEP_BUDGET_MS_DEFAULT + 5 * X_ROTATION_BUDGET_MS_DEFAULT);
    // Antes do ajuste eram 6 × 291,5 s (toda varredura era completa).
    expect(total).toBeLessThan(6 * 291_500 * 0.65);
    // A duração real de cada varredura fica gravada — é o que se confere em
    // produção antes de ligar as 6 varreduras.
    expect(linhas.map((l) => l.durationMs)).toEqual(duracoes);
    expect(linhas.map((l) => l.fullSweep)).toEqual([true, false, false, false, false, false]);
  });

  it("a memória é do dono: lê e grava só as linhas do userId informado", async () => {
    const linhas = memoriaFalsa([
      // Linha de OUTRA conta, de hoje e completa: não pode fazer a do dono virar rodízio.
      { userId: "cliente-1", ranAt: new Date(DIA_0830 - HORA), fullSweep: true, pending: '["b"]' },
    ]);
    const fx = fxFalso(() => "ok");
    const { leitura } = await runXWatchlistSweep({
      userId: DONO,
      sementes: ["a", "b", "c"],
      banco: [],
      nowMs: DIA_0830,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(leitura.completa).toBe(true);
    expect(fx.requisicoes()).toEqual(["a/statuses", "b/statuses", "c/statuses"]);
    expect(linhas.map((l) => l.userId)).toEqual(["cliente-1", DONO]);
    for (const [filtro] of mockSweepsWhere.mock.calls) {
      expect(new PgDialect().sqlToQuery(filtro).params[0]).toBe(DONO);
    }
  });

  it("sem a tabela (migration não aplicada), a varredura é a de antes: completa, sem pendentes — e não lança", async () => {
    const semTabela = new Error('relation "x_watchlist_sweeps" does not exist');
    mockSweepsWhere.mockRejectedValue(semTabela);
    mockSweepsInsert.mockRejectedValue(semTabela);
    const requisicoesDe = async (ler: (fx: ReturnType<typeof fxFalso>) => Promise<unknown>) => {
      const fx = fxFalso((handle) => (handle === "semB" ? 404 : "ok"));
      await ler(fx);
      return fx.requisicoes();
    };
    const comMemoriaQuebrada = await requisicoesDe((fx) =>
      runXWatchlistSweep({
        userId: DONO,
        sementes: ["semA", "semB"],
        nowMs: DIA_0830,
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
      })
    );
    const daCasca = await requisicoesDe((fx) =>
      readXWatchlist({
        sementes: ["semA", "semB"],
        nowMs: DIA_0830,
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
      })
    );
    expect(comMemoriaQuebrada).toEqual(daCasca);
    expect(comMemoriaQuebrada).toHaveLength(2 + 3 + X_WATCHLIST_BANCO.length);
  });

  it("VIRAL_X_SWEEP_MEMORY=off: a casca de antes — toda varredura completa, sem ler nem gravar a memória", async () => {
    vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off");
    memoriaFalsa([
      { userId: DONO, ranAt: new Date(DIA_0830), fullSweep: true, pending: '["c"]' },
    ]);
    const fx = fxFalso(() => "ok");
    const { leitura } = await runXWatchlistSweep({
      userId: DONO,
      sementes: ["a", "b", "c"],
      banco: [],
      nowMs: DIA_0830 + 4 * HORA,
      seedOffset: 1,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(leitura).toMatchObject({
      completa: true,
      seed: rotationWindowIndex(new Date(DIA_0830 + 4 * HORA)) + 1,
    });
    expect(fx.requisicoes()).toEqual(["a/statuses", "b/statuses", "c/statuses"]);
    expect(mockSweepsWhere).not.toHaveBeenCalled();
    expect(mockSweepsInsert).not.toHaveBeenCalled();
    expect(mockWhere).not.toHaveBeenCalled();
  });

  // Fase 14 (1d) — as horas extras do cron passam `completaSemMemoria: false`:
  // sem a memória não dá para saber que a completa de hoje já rodou, e as 6
  // varreduras do dia seriam TODAS completas.
  describe("Fase 14 (1d) — completaSemMemoria: o tipo da varredura quando a memória não responde", () => {
    /** Lê três sementes às 12:30 UTC (hora extra) e devolve a leitura. */
    const lerNaHoraExtra = async (o: { completa?: boolean; completaSemMemoria?: boolean }) => {
      const fx = fxFalso(() => "ok");
      const { leitura } = await runXWatchlistSweep({
        userId: DONO,
        sementes: ["a", "b", "c"],
        banco: [],
        nowMs: DIA_0830 + 4 * HORA,
        quentes: [],
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
        ...o,
      });
      return leitura;
    };
    const semTabela = () => {
      const erro = new Error('relation "x_watchlist_sweeps" does not exist');
      mockSweepsWhere.mockRejectedValue(erro);
      mockSweepsInsert.mockRejectedValue(erro);
    };

    it("sem a tabela: com false a varredura é de RODÍZIO; sem a opção (ou com true) segue completa, como antes", async () => {
      semTabela();
      expect((await lerNaHoraExtra({ completaSemMemoria: false })).completa).toBe(false);
      expect((await lerNaHoraExtra({})).completa).toBe(true);
      expect((await lerNaHoraExtra({ completaSemMemoria: true })).completa).toBe(true);
    });

    it("VIRAL_X_SWEEP_MEMORY=off: com false a varredura é de rodízio — e continua sem ler nem gravar a memória", async () => {
      vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off");
      const leitura = await lerNaHoraExtra({ completaSemMemoria: false });
      expect(leitura).toMatchObject({
        completa: false,
        pendentes: [],
        // Sem memória não há rodada do dia: a de rodízio sorteia pela HORA
        // (revisão do 1d — ver o teste das horas extras na mesma janela).
        seed: Math.floor((DIA_0830 + 4 * HORA) / HORA),
      });
      expect(leitura.contas.map((c) => c.motivo)).toEqual(["rodizio", "rodizio", "rodizio"]);
      expect(mockSweepsWhere).not.toHaveBeenCalled();
      expect(mockSweepsInsert).not.toHaveBeenCalled();
      // Sem a opção, a flag desligada segue sendo "toda varredura completa".
      expect((await lerNaHoraExtra({})).completa).toBe(true);
    });

    it("um dia de 6 varreduras SEM a tabela: só a das 08:30 é completa — as 5 horas extras somam no máximo 5 × 150 s", async () => {
      semTabela();
      const duracoes: number[] = [];
      const tipos: boolean[] = [];
      for (const h of [0, 4, 8, 11, 14, 17]) {
        const relogio = relogioFalso();
        const fx = fxFalso(() => "cai", relogio);
        const { leitura } = await runXWatchlistSweep({
          userId: DONO,
          nowMs: DIA_0830 + h * HORA,
          quentes: [],
          // É o que a task manda: principal às 08:30, extra nas outras horas.
          completaSemMemoria: h === 0,
          sleep: fx.sleep,
          fetchFn: fx.fetchFn,
          agora: relogio.agora,
        });
        duracoes.push(leitura.duracaoMs);
        tipos.push(leitura.completa);
      }
      expect(tipos).toEqual([true, false, false, false, false, false]);
      expect(duracoes[0]).toBe(291_500);
      for (const d of duracoes.slice(1)) expect(d).toBeLessThanOrEqual(X_ROTATION_BUDGET_MS_DEFAULT);
      // Sem a opção seriam 6 completas: 6 × 291,5 s.
      expect(duracoes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(
        X_SWEEP_BUDGET_MS_DEFAULT + 5 * X_ROTATION_BUDGET_MS_DEFAULT
      );
    });

    it("com a memória de pé a opção NÃO age: se a das 08:30 não rodou, a 1ª hora extra do dia é a completa; se rodou, é de rodízio", async () => {
      // A completa de hoje não rodou (a última varredura é de ontem, 22:30 BRT).
      memoriaFalsa([
        { userId: DONO, ranAt: new Date(DIA_0830 - 7 * HORA), fullSweep: false, pending: "[]" },
      ]);
      expect((await lerNaHoraExtra({ completaSemMemoria: false })).completa).toBe(true);
      // Agora a memória já tem a completa de hoje (a que acabou de ser gravada).
      expect((await lerNaHoraExtra({ completaSemMemoria: false })).completa).toBe(false);
      expect((await lerNaHoraExtra({ completaSemMemoria: true })).completa).toBe(false);
    });

    // Revisão do 1d — sem a memória não há rodada do dia para deslocar a
    // semente, e as horas extras 12:30/16:30 e 19:30/22:30 UTC caem, duas a
    // duas, na mesma janela de 6 h. Com a semente da janela, cada par sorteava
    // o MESMO rodízio — e, com o orçamento de 150 s lendo só parte das contas
    // do datacenter, relia as mesmas contas.
    it.each<[string, () => void]>([
      ["sem a tabela", semTabela],
      ["VIRAL_X_SWEEP_MEMORY=off", () => vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off")],
    ])("%s: as horas extras na MESMA janela de 6 h sorteiam rodízios DIFERENTES — a semente é a hora", async (_caso, semMemoria) => {
      semMemoria();
      const sementes = ["a", "b", "c", "d", "e", "f", "g", "h"];
      // 12:30, 16:30, 19:30 e 22:30 UTC — as horas extras dentro do dia UTC.
      const horas = [4, 8, 11, 14].map((h) => DIA_0830 + h * HORA);
      const lidas = [];
      for (const nowMs of horas) {
        const fx = fxFalso(() => "ok");
        const { leitura } = await runXWatchlistSweep({
          userId: DONO,
          sementes,
          banco: [],
          nowMs,
          quentes: [],
          completaSemMemoria: false,
          sleep: fx.sleep,
          fetchFn: fx.fetchFn,
        });
        expect(leitura.completa).toBe(false);
        lidas.push({ seed: leitura.seed, ordem: fx.requisicoes() });
      }
      // As duas de cada par estão na mesma janela de 6 h…
      expect(rotationWindowIndex(new Date(horas[0]))).toBe(rotationWindowIndex(new Date(horas[1])));
      expect(rotationWindowIndex(new Date(horas[2]))).toBe(rotationWindowIndex(new Date(horas[3])));
      // …mas cada hora tem a própria semente e a própria ordem de leitura.
      expect(lidas.map((l) => l.seed)).toEqual(horas.map((nowMs) => Math.floor(nowMs / HORA)));
      expect(lidas[0].ordem).not.toEqual(lidas[1].ordem);
      expect(lidas[2].ordem).not.toEqual(lidas[3].ordem);
      // O deslocamento da guarda (seedOffset) continua somando.
      const fx = fxFalso(() => "ok");
      const { leitura } = await runXWatchlistSweep({
        userId: DONO,
        sementes,
        banco: [],
        nowMs: horas[0],
        quentes: [],
        completaSemMemoria: false,
        seedOffset: 1,
        sleep: fx.sleep,
        fetchFn: fx.fetchFn,
      });
      expect(leitura.seed).toBe(Math.floor(horas[0] / HORA) + 1);
    });

    it("sem memória, a COMPLETA segue com a semente da janela de 6 h (lê a lista na ordem, como antes)", async () => {
      semTabela();
      const leitura = await lerNaHoraExtra({ completaSemMemoria: true });
      expect(leitura).toMatchObject({
        completa: true,
        seed: rotationWindowIndex(new Date(DIA_0830 + 4 * HORA)),
      });
    });

    it("`completa: true` (o 'Vasculhar agora') vence a opção, com ou sem memória", async () => {
      semTabela();
      expect((await lerNaHoraExtra({ completa: true, completaSemMemoria: false })).completa).toBe(true);
      vi.stubEnv("VIRAL_X_SWEEP_MEMORY", "off");
      expect((await lerNaHoraExtra({ completa: true, completaSemMemoria: false })).completa).toBe(true);
    });
  });

  it("na varredura de rodízio as contas quentes saem do banco de dados do DONO", async () => {
    memoriaFalsa([{ userId: DONO, ranAt: new Date(DIA_0830), fullSweep: true, pending: "[]" }]);
    mockWhere.mockResolvedValue([{ author: "@e" }]);
    const fx = fxFalso(() => "ok");
    const { leitura } = await runXWatchlistSweep({
      userId: DONO,
      sementes: ["a", "b", "c", "d", "e"],
      banco: [],
      nowMs: DIA_0830 + 4 * HORA,
      sleep: fx.sleep,
      fetchFn: fx.fetchFn,
    });
    expect(leitura.contas[0]).toMatchObject({ handle: "e", motivo: "quente" });
    expect(mockWhere).toHaveBeenCalledTimes(1);
    expect(new PgDialect().sqlToQuery(mockWhere.mock.calls[0][0]).params[0]).toBe(DONO);
  });
});

// "Conta de cliente não é afetada": como no item 1a, o leitor não recebe conta
// nenhuma — só é alcançável por tasks do dono do radar (contrato estático em
// x-watchlist.test.ts). O que este bloco acrescenta: o que nasceu no 1b
// (varredura, banco, rodízio, quentes, memória e as flags) não aparece em task
// nenhuma que roda para clientes, e as flags só são lidas no leitor.
describe("Fase 14 (1b) — escopo: banco, rodízio e flags não chegam a conta de cliente", () => {
  const RAIZ = process.cwd();
  const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");
  /** O arquivo sem as linhas que são só comentário. */
  const codigo = (rel: string) =>
    ler(rel)
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");
  // As quatro flags do 1b e as duas do ajuste da revisão.
  const FLAGS_DO_1B =
    /VIRAL_X_(?:READ_MODE|SWEEP_BUDGET_MS|MAX_ACCOUNTS_PER_SWEEP|BANK_PER_SWEEP|ROTATION_BUDGET_MS|SWEEP_MEMORY)/;
  /** A memória da varredura (tabela nova do ajuste da revisão). */
  const MEMORIA_DA_VARREDURA = /xWatchlistSweeps|x_watchlist_sweeps/;
  const NASCEU_NO_1B = new RegExp(
    `${FLAGS_DO_1B.source}|readXWatchlist|runXWatchlistSweep|loadXSweepState|recordXSweep|` +
      `planXWatchlistSweep|loadHotXAuthors|X_WATCHLIST_BANCO|${MEMORIA_DA_VARREDURA.source}`
  );

  /** Arquivos .ts de src/ e trigger/ (fora os testes) cujo CÓDIGO casa com o padrão. */
  function arquivosQueUsam(padrao: RegExp): string[] {
    const achados: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(join(RAIZ, dir))) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const rel = `${dir}/${nome}`;
        if (statSync(join(RAIZ, rel)).isDirectory()) varrer(rel);
        else if (
          nome.endsWith(".ts") &&
          !nome.endsWith(".test.ts") &&
          padrao.test(codigo(rel))
        ) {
          achados.push(rel);
        }
      }
    };
    varrer("src");
    varrer("trigger");
    return achados;
  }

  it("as flags do 1b (e as do ajuste da revisão) só são lidas no leitor", () => {
    expect(arquivosQueUsam(FLAGS_DO_1B)).toEqual(["src/intelligence/x-watchlist.ts"]);
  });

  it("a tabela da memória só existe no espelho do schema e no leitor", () => {
    expect(arquivosQueUsam(MEMORIA_DA_VARREDURA)).toEqual([
      "src/db/schema.ts",
      "src/intelligence/x-watchlist.ts",
    ]);
    // Tabela nova, sem coluna nova em tabela existente — e a migration existe.
    const migration = ler("web/drizzle/0025_fase14_x_watchlist_sweeps.sql");
    expect(migration).toContain('CREATE TABLE IF NOT EXISTS "x_watchlist_sweeps"');
    expect(migration).not.toMatch(/ALTER TABLE/i);
    expect(ler("web/db/schema.ts")).toContain("'x_watchlist_sweeps'");
  });

  it("a task da varredura chama a varredura COM MEMÓRIA — com o dono, o deslocamento da semente e o 'Vasculhar agora' lendo todas", () => {
    const src = codigo("trigger/discover-viral-clips.ts");
    // A casca (sempre completa, sem levar as pendentes) saiu da task.
    expect(src).not.toContain("fetchXWatchlistCandidates");
    // A flag que desliga a fonte segue valendo, na frente da chamada.
    expect(src).toMatch(
      /envFlag\("VIRAL_X_WATCHLIST_ENABLED", true\)\s*\?\s*await runXWatchlistSweep\(\{/
    );
    const chamada = /runXWatchlistSweep\(\{([\s\S]*?)\}\)/.exec(src)?.[1] ?? "";
    expect(chamada).toMatch(/\buserId,/);
    expect(chamada).toMatch(/\bseedOffset,/);
    expect(chamada).toContain(
      "sementes: parseCsvEnv(process.env.VIRAL_X_WATCHLIST, DEFAULT_X_WATCHLIST)"
    );
    expect(chamada).toContain('completa: gatilho === "manual" ? true : undefined');
    // E o dono da varredura é o dono do radar (a guarda de saída sem dono é
    // conferida no contrato do 1a, em x-watchlist.test.ts).
    expect(src).toContain("const userId = process.env.VIRAL_RADAR_USER_ID?.trim();");
  });

  it("geração/publicação de clientes e posts manuais do painel não conhecem a varredura nova", () => {
    for (const f of [
      "enqueue-for-active-accounts.ts",
      "enqueue-content.ts",
      "generate-content.ts",
      "regenerate-for-account.ts",
      "post-custom.ts",
      "publish-approved.ts",
      "assemble-tweet-reel.ts",
      "assemble-tweet-print.ts",
    ]) {
      expect(codigo(`trigger/${f}`), `${f} roda para clientes`).not.toMatch(NASCEU_NO_1B);
    }
  });

  it("o piloto automático (que escolhe o post de TODA conta) não conhece o banco nem o rodízio", () => {
    expect(codigo("src/intelligence/radar-autopilot.ts")).not.toMatch(NASCEU_NO_1B);
  });

  it(".env.example documenta as quatro flags com o default (só nomes e valores)", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# VIRAL_X_READ_MODE=alternado\s/m);
    expect(env).toMatch(/^# VIRAL_X_SWEEP_BUDGET_MS=300000\s/m);
    expect(env).toMatch(/^# VIRAL_X_MAX_ACCOUNTS_PER_SWEEP=25\s/m);
    expect(env).toMatch(/^# VIRAL_X_BANK_PER_SWEEP=6\s/m);
  });

  it(".env.example documenta as duas flags do ajuste da revisão com o default", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# VIRAL_X_ROTATION_BUDGET_MS=150000\s/m);
    expect(env).toMatch(/^# VIRAL_X_SWEEP_MEMORY=on\s/m);
  });
});
