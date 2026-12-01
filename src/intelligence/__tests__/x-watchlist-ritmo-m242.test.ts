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
// Tudo sem rede: fetch e sleep injetados (ou o fetch global trocado); onde o
// orçamento de tempo importa, o relógio também é de mentira.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { PgDialect } from "drizzle-orm/pg-core";

const { mockWhere } = vi.hoisted(() => ({ mockWhere: vi.fn() }));
// loadHotXAuthors importa o client Drizzle de forma LAZY (o client lança sem
// DATABASE_URL). db.select({...}).from(...).where(...) → as linhas do teste.
vi.mock("../../db/client.js", () => ({
  db: { select: () => ({ from: () => ({ where: mockWhere }) }) },
}));

import {
  fetchFxTimelinesPaced,
  fetchXWatchlistCandidates,
  fetchXAgendaCandidates,
  readXWatchlist,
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
  X_HOT_WINDOW_DAYS,
  type FxEndpoint,
  type XSweepPlanInput,
} from "../x-watchlist.js";
import { rotationWindowIndex } from "../viral-radar.js";

const ok = (body: unknown = { code: 200, results: [] }) =>
  new Response(JSON.stringify(body), { status: 200 });
const nf = () => new Response(JSON.stringify({ code: 404, results: [] }), { status: 404 });

/** Flags da Fase 14 (1b) e o ritmo do M-242. */
const ENVS_DO_LEITOR = [
  "VIRAL_X_PACE_MS",
  "VIRAL_X_RETRY_DELAY_MS",
  "VIRAL_X_READ_MODE",
  "VIRAL_X_SWEEP_BUDGET_MS",
  "VIRAL_X_MAX_ACCOUNTS_PER_SWEEP",
  "VIRAL_X_BANK_PER_SWEEP",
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
    expect(leitura.pendentes).toEqual(["a", "b", "c"]);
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

  it("loadHotXAuthors: autores de candidato do X NÃO dispensado, dos últimos 7 dias, SÓ do dono", async () => {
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
    expect(consulta.sql).toContain('"viral_candidates"."status" <> $4');
    expect(consulta.sql).toContain('"viral_candidates"."discovered_at" >= $5');
    // Tudo com "and": nenhuma condição alarga a outra.
    expect(consulta.sql).not.toMatch(/\bor\b/i);
    expect(consulta.params).toEqual([
      "user-dono",
      "x",
      "x-text",
      "dismissed",
      new Date(NOW_MS - X_HOT_WINDOW_DAYS * 86_400_000).toISOString(),
    ]);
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

  it("fetchXWatchlistCandidates (o que a varredura chama hoje): só as contas pedidas, só /statuses", async () => {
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

// "Conta de cliente não é afetada": como no item 1a, o leitor não recebe conta
// nenhuma — só é alcançável por tasks do dono do radar (contrato estático em
// x-watchlist.test.ts). O que este bloco acrescenta: o que nasceu no 1b
// (varredura, banco, rodízio, quentes e as quatro flags) não aparece em task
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
  const FLAGS_DO_1B =
    /VIRAL_X_(?:READ_MODE|SWEEP_BUDGET_MS|MAX_ACCOUNTS_PER_SWEEP|BANK_PER_SWEEP)/;
  const NASCEU_NO_1B = new RegExp(
    `${FLAGS_DO_1B.source}|readXWatchlist|planXWatchlistSweep|loadHotXAuthors|X_WATCHLIST_BANCO`
  );

  it("as quatro flags só são lidas no leitor", () => {
    const leem: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(join(RAIZ, dir))) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const rel = `${dir}/${nome}`;
        if (statSync(join(RAIZ, rel)).isDirectory()) varrer(rel);
        else if (
          nome.endsWith(".ts") &&
          !nome.endsWith(".test.ts") &&
          FLAGS_DO_1B.test(codigo(rel))
        ) {
          leem.push(rel);
        }
      }
    };
    varrer("src");
    varrer("trigger");
    expect(leem).toEqual(["src/intelligence/x-watchlist.ts"]);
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
});
