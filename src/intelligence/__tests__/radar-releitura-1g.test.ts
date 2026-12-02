// src/intelligence/__tests__/radar-releitura-1g.test.ts
//
// Fase 14 (1g) — A RELEITURA DO POST NA MONTAGEM, peça por peça (puro + fetch
// de mentira; sem banco de dados e sem rede):
//   • lerRespostaDoPost: o que UMA resposta do fxtwitter diz, nos formatos
//     MEDIDOS em 02/12/2026 (post no ar e id inexistente, nos dois caminhos);
//   • relerPostDoX: as duas leituras — "fora do ar" só com o "não existe" ou
//     "privado" EXPLÍCITO nas duas, por caminhos diferentes; qualquer outra
//     falha segue; sem resposta na 1ª, a 2ª nem é tentada (teto de ~10 s);
//   • destinoDaConferencia: dispensa por idade real ou por fora do ar; o
//     clique manual no /radar nunca é dispensado;
//   • slotOcupado: a régua de janela ocupada do M-138, usada na hora do
//     INSERT.
// A montagem de verdade, com o banco de dados, está em
// radar-conferencia-1g.test.ts.
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  destinoDaConferencia,
  lerRespostaDoPost,
  radarPrecheckEnabled,
  relerPostDoX,
  RELEITURA_TIMEOUT_MS,
  PRECHECK_FAIL_PREFIX,
  type ReleituraDoPost,
} from "../external-candidates.js";
import { nextFreeSlot, slotOcupado } from "../../scheduling/schedule-plan.js";

const ID = "2127474840118702200";
/** Link do post no X; a releitura usa o id dele. */
const LINK = `https://x.com/OpenAI/status/${ID}`;

// ── Respostas no formato MEDIDO (GETs de diagnóstico, 02/12/2026) ─────────
/** /status/{id}, post no ar: o post em `tweet`, os reposts em `retweets`. */
const V1_NO_AR = {
  code: 200,
  message: "OK",
  tweet: {
    url: LINK,
    id: ID,
    text: "Our new robot folds laundry on its own",
    author: { screen_name: "OpenAI", followers: 4_000_000 },
    replies: 40,
    retweets: 385,
    likes: 2_267,
    views: 884_978,
    created_timestamp: 1_764_528_503,
    replying_to: null,
  },
};
/** /2/status/{id}, post no ar: o post em `status`, os reposts em `reposts`. */
const V2_NO_AR = {
  status: {
    type: "status",
    url: LINK,
    id: ID,
    text: "Our new robot folds laundry on its own",
    replies: 40,
    reposts: 385,
    likes: 2_301,
    views: 901_112,
    created_timestamp: 1_764_528_503,
    replying_to: null,
  },
  thread: null,
  author: { screen_name: "OpenAI" },
  code: 200,
};
/** /status/{id} de id que não existe — HTTP 404, corpo exato da medição. */
const V1_NAO_EXISTE = { code: 404, message: "NOT_FOUND", tweet: null };
/** /2/status/{id} de id que não existe — HTTP 404, sem `message`. */
const V2_NAO_EXISTE = { status: null, thread: null, author: null, code: 404 };
/** Post privado (não medido: o fxtwitter o responde como PRIVATE_TWEET, 401). */
const V1_PRIVADO = { code: 401, message: "PRIVATE_TWEET", tweet: null };
const V2_PRIVADO = { status: null, thread: null, author: null, code: 401 };
/** A falha típica das timelines (404 que NÃO quer dizer "não existe"). */
const TIMELINE_404 = { code: 404, results: [] };

/** Uma resposta HTTP com corpo JSON. */
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Erro de timeout como o fetch o entrega quando o AbortSignal.timeout dispara. */
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

type Roteiro = Record<"status" | "2/status", () => Promise<Response>>;
/** fetch de mentira: responde por caminho; o que não é do fxtwitter reprova o teste. */
function fxtwitter(roteiro: Partial<Roteiro>) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    const caminho = u.startsWith(`https://api.fxtwitter.com/2/status/${ID}`)
      ? "2/status"
      : u.startsWith(`https://api.fxtwitter.com/status/${ID}`)
        ? "status"
        : null;
    if (!caminho || !roteiro[caminho]) throw new Error(`requisição inesperada: ${u}`);
    return roteiro[caminho]!();
  });
}
const caminhosLidos = (f: ReturnType<typeof fxtwitter>) =>
  f.mock.calls.map(([url]) => String(url).replace("https://api.fxtwitter.com/", ""));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Fase 14 (1g) — lerRespostaDoPost: o que UMA resposta do fxtwitter diz", () => {
  it("post no ar nos dois caminhos: os números do próprio post (views e curtidas)", () => {
    expect(lerRespostaDoPost("status", 200, V1_NO_AR, ID)).toEqual({
      tipo: "post",
      views: 884_978,
      likes: 2_267,
    });
    expect(lerRespostaDoPost("2/status", 200, V2_NO_AR, ID)).toEqual({
      tipo: "post",
      views: 901_112,
      likes: 2_301,
    });
  });

  it("id que não existe, nos dois caminhos (corpos MEDIDOS): fora do ar, NOT_FOUND", () => {
    expect(lerRespostaDoPost("status", 404, V1_NAO_EXISTE, ID)).toEqual({
      tipo: "fora-do-ar",
      marca: "NOT_FOUND",
    });
    expect(lerRespostaDoPost("2/status", 404, V2_NAO_EXISTE, ID)).toEqual({
      tipo: "fora-do-ar",
      marca: "NOT_FOUND",
    });
  });

  it("post privado: fora do ar, PRIVATE_TWEET (401)", () => {
    expect(lerRespostaDoPost("status", 401, V1_PRIVADO, ID)).toEqual({
      tipo: "fora-do-ar",
      marca: "PRIVATE_TWEET",
    });
    expect(lerRespostaDoPost("2/status", 401, V2_PRIVADO, ID)).toEqual({
      tipo: "fora-do-ar",
      marca: "PRIVATE_TWEET",
    });
  });

  it.each<[string, "status" | "2/status", number, unknown]>([
    ["404 das timelines ({code:404, results:[]}) — não diz que o post não existe", "status", 404, TIMELINE_404],
    ["o mesmo 404 das timelines na /2", "2/status", 404, TIMELINE_404],
    ["404 da API antiga sem a mensagem NOT_FOUND", "status", 404, { code: 404, tweet: null }],
    ["404 da API antiga com outra mensagem", "status", 404, { code: 404, message: "API_FAIL", tweet: null }],
    ["404 com o post AUSENTE (não `null`)", "2/status", 404, { code: 404 }],
    ["404 no HTTP e outro código no corpo", "2/status", 404, { ...V2_NAO_EXISTE, code: 500 }],
    ["corpo diz 404 com HTTP 200", "status", 200, V1_NAO_EXISTE],
    ["corpo diz 404 com HTTP 500", "2/status", 500, V2_NAO_EXISTE],
    ["500 da API antiga (API_FAIL)", "status", 500, { code: 500, message: "API_FAIL", tweet: null }],
    ["503 sem corpo JSON", "2/status", 503, null],
    ["PRIVATE_TWEET da API antiga com HTTP 404", "status", 404, { ...V1_PRIVADO, code: 404 }],
    ["mensagem da /2 que não é a marca", "2/status", 404, { ...V2_NAO_EXISTE, message: "API_FAIL" }],
    ["HTTP 200 sem o post", "status", 200, { code: 200, message: "OK" }],
    ["HTTP 200 com o post de OUTRO id", "status", 200, { ...V1_NO_AR, tweet: { ...V1_NO_AR.tweet, id: "1" } }],
    ["HTTP 200 com o post no campo do OUTRO caminho", "2/status", 200, V1_NO_AR],
    ["lista no lugar do objeto", "status", 200, [V1_NO_AR]],
  ])("falha de leitura (a montagem segue): %s", (_caso, caminho, http, corpo) => {
    expect(lerRespostaDoPost(caminho, http, corpo, ID)).toMatchObject({
      tipo: "falha",
      respondeu: true,
    });
  });

  it("views que a fonte não mandou (null, ausente ou 0) ficam vazias — a regra do item 1c; curtidas 0 valem", () => {
    const com = (tweet: Record<string, unknown>) => ({ ...V1_NO_AR, tweet: { ...V1_NO_AR.tweet, ...tweet } });
    expect(lerRespostaDoPost("status", 200, com({ views: null }), ID)).toMatchObject({ views: null, likes: 2_267 });
    expect(lerRespostaDoPost("status", 200, com({ views: undefined }), ID)).toMatchObject({ views: null });
    expect(lerRespostaDoPost("status", 200, com({ views: 0, likes: 0 }), ID)).toMatchObject({ views: null, likes: 0 });
    expect(lerRespostaDoPost("status", 200, com({ views: "12", likes: -3 }), ID)).toMatchObject({
      views: null,
      likes: null,
    });
  });
});

describe("Fase 14 (1g) — relerPostDoX: fora do ar só com o 'não existe' explícito nas DUAS leituras", () => {
  it("post no ar: UMA leitura (/status) basta, com os números dela", async () => {
    const f = fxtwitter({ status: async () => json(200, V1_NO_AR) });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r).toMatchObject({ estado: "no-ar", views: 884_978, likes: 2_267 });
    expect(caminhosLidos(f)).toEqual([`status/${ID}`]);
  });

  it("NOT_FOUND nas duas leituras, por caminhos diferentes: fora do ar", async () => {
    const f = fxtwitter({
      status: async () => json(404, V1_NAO_EXISTE),
      "2/status": async () => json(404, V2_NAO_EXISTE),
    });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r).toEqual({
      estado: "fora-do-ar",
      leituras: ["/status: NOT_FOUND", "/2/status: NOT_FOUND"],
    });
    expect(caminhosLidos(f)).toEqual([`status/${ID}`, `2/status/${ID}`]);
  });

  it("privado nas duas leituras (ou um privado e um não existe): fora do ar", async () => {
    for (const [v1, v2] of [
      [json(401, V1_PRIVADO), json(401, V2_PRIVADO)],
      [json(401, V1_PRIVADO), json(404, V2_NAO_EXISTE)],
      [json(404, V1_NAO_EXISTE), json(401, V2_PRIVADO)],
    ] as const) {
      const f = fxtwitter({ status: async () => v1, "2/status": async () => v2 });
      expect((await relerPostDoX(LINK, { fetchImpl: f })).estado).toBe("fora-do-ar");
    }
  });

  it("NOT_FOUND na 1ª e o post na 2ª: no ar, com os números da 2ª (a 1ª era falha passageira)", async () => {
    const f = fxtwitter({
      status: async () => json(404, V1_NAO_EXISTE),
      "2/status": async () => json(200, V2_NO_AR),
    });
    expect(await relerPostDoX(LINK, { fetchImpl: f })).toMatchObject({
      estado: "no-ar",
      views: 901_112,
      likes: 2_301,
    });
  });

  it.each<[string, () => Promise<Response>, () => Promise<Response>]>([
    ["NOT_FOUND na 1ª, timeout na 2ª", async () => json(404, V1_NAO_EXISTE), async () => Promise.reject(timeout())],
    ["NOT_FOUND na 1ª, 500 na 2ª", async () => json(404, V1_NAO_EXISTE), async () => json(500, { code: 500 })],
    ["NOT_FOUND na 1ª, 404 das timelines na 2ª", async () => json(404, V1_NAO_EXISTE), async () => json(404, TIMELINE_404)],
    ["NOT_FOUND na 1ª, HTML na 2ª", async () => json(404, V1_NAO_EXISTE), async () => new Response("<html>404</html>", { status: 404 })],
    ["500 na 1ª, 404 explícito na 2ª (uma leitura só não prova)", async () => json(500, { code: 500, message: "API_FAIL", tweet: null }), async () => json(404, V2_NAO_EXISTE)],
    ["JSON estranho na 1ª, 404 explícito na 2ª", async () => new Response("{oi", { status: 200 }), async () => json(404, V2_NAO_EXISTE)],
  ])("falha de leitura NÃO dispensa — sem resposta, a montagem segue: %s", async (_caso, v1, v2) => {
    const f = fxtwitter({ status: v1, "2/status": v2 });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r.estado).toBe("sem-resposta");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("500 na 1ª e o post na 2ª: no ar (a /2 serve de segunda tentativa para os números)", async () => {
    const f = fxtwitter({
      status: async () => json(500, { code: 500, message: "API_FAIL", tweet: null }),
      "2/status": async () => json(200, V2_NO_AR),
    });
    expect(await relerPostDoX(LINK, { fetchImpl: f })).toMatchObject({ estado: "no-ar", views: 901_112 });
  });

  it.each<[string, () => Promise<Response>]>([
    ["timeout", async () => Promise.reject(timeout())],
    ["erro de rede", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("sem resposta nenhuma na 1ª (%s, o fxtwitter está fora): a 2ª nem é tentada", async (_caso, v1) => {
    const f = fxtwitter({ status: v1, "2/status": async () => json(404, V2_NAO_EXISTE) });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r.estado).toBe("sem-resposta");
    expect(caminhosLidos(f)).toEqual([`status/${ID}`]);
  });

  it("cada leitura vai com o User-Agent do radar e com timeout próprio; o teto é ~10 s (duas de 5 s)", async () => {
    expect(RELEITURA_TIMEOUT_MS).toBe(5_000);
    expect(2 * RELEITURA_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
    const f = fxtwitter({
      status: async () => json(404, V1_NAO_EXISTE),
      "2/status": async () => json(404, V2_NAO_EXISTE),
    });
    await relerPostDoX(LINK, { fetchImpl: f });
    for (const [, init] of f.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect((init?.headers as Record<string, string>)["User-Agent"]).toBe(
        "PostadorAutomatico/1.0 (radar de virais)"
      );
    }
  });

  it("o timeout corta de verdade a leitura pendurada (fetch que só termina quando o sinal aborta)", async () => {
    const pendurado = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_ok, falha) => {
          init?.signal?.addEventListener("abort", () => falha(init.signal!.reason));
        })
    );
    const inicio = Date.now();
    const r = await relerPostDoX(LINK, { fetchImpl: pendurado, timeoutMs: 40 });
    expect(r.estado).toBe("sem-resposta");
    expect(pendurado).toHaveBeenCalledTimes(1);
    expect(Date.now() - inicio).toBeLessThan(2_000);
  });

  it("espelho de embed (fxtwitter.com, vxtwitter.com) é lido pelo mesmo id; link que não é do X não lê nada", async () => {
    const f = fxtwitter({ status: async () => json(200, V1_NO_AR) });
    expect((await relerPostDoX(`https://fxtwitter.com/OpenAI/status/${ID}`, { fetchImpl: f })).estado).toBe("no-ar");
    expect((await relerPostDoX(`https://vxtwitter.com/OpenAI/status/${ID}?s=20`, { fetchImpl: f })).estado).toBe("no-ar");
    expect(caminhosLidos(f)).toEqual([`status/${ID}`, `status/${ID}`]);

    const nada = vi.fn();
    for (const link of [null, undefined, "", "https://www.youtube.com/watch?v=abc", "https://x.com/OpenAI"]) {
      expect(await relerPostDoX(link, { fetchImpl: nada as unknown as typeof fetch })).toEqual({ estado: "sem-id" });
    }
    expect(nada).not.toHaveBeenCalled();
  });

  it("nunca lança: fetch que explode de forma inesperada vira 'sem resposta'", async () => {
    const explode = vi.fn(() => {
      throw new Error("explodiu antes de devolver a promessa");
    });
    expect((await relerPostDoX(LINK, { fetchImpl: explode as unknown as typeof fetch })).estado).toBe(
      "sem-resposta"
    );
  });
});

describe("Fase 14 (1g) — destinoDaConferencia: dispensa por idade real ou por fora do ar; o clique manual nunca", () => {
  const NO_AR: ReleituraDoPost = { estado: "no-ar", views: 9_000, likes: 300, leituras: ["/status: no ar (9000 views, 300 curtidas)"] };
  const FORA: ReleituraDoPost = { estado: "fora-do-ar", leituras: ["/status: NOT_FOUND", "/2/status: NOT_FOUND"] };
  const SEM_RESPOSTA: ReleituraDoPost = { estado: "sem-resposta", leituras: ["/status: sem resposta (TimeoutError)"] };
  const base = { manual: false, idadeH: 20, idadeMaximaH: 72, releitura: NO_AR };

  it("post no ar e dentro do teto: segue, sem motivo", () => {
    expect(destinoDaConferencia(base)).toMatchObject({ acao: "seguir", motivo: null });
  });

  it("fora do ar nas duas leituras: dispensa, com as leituras no motivo", () => {
    const d = destinoDaConferencia({ ...base, releitura: FORA });
    expect(d.acao).toBe("dispensar");
    expect(d.motivo).toBe(
      `${PRECHECK_FAIL_PREFIX}: post fora do ar no X, removido ou privado (/status: NOT_FOUND · /2/status: NOT_FOUND)`
    );
  });

  it("acima do teto de idade real: dispensa — mesmo sem releitura (a task nem relê)", () => {
    const d = destinoDaConferencia({ ...base, idadeH: 72.4, releitura: null });
    expect(d).toMatchObject({ acao: "dispensar" });
    expect(d.motivo).toBe(
      `${PRECHECK_FAIL_PREFIX}: post com 72,4 h de idade real, acima do teto de 72 h da fila automática`
    );
    expect(d.linha).toContain("releitura: não relido");
  });

  it("os dois motivos juntos, no mesmo fail_reason", () => {
    const d = destinoDaConferencia({ ...base, idadeH: 100, releitura: FORA });
    expect(d.motivo).toContain("100,0 h de idade real");
    expect(d.motivo).toContain("post fora do ar no X");
  });

  it("no teto exato ainda segue (a régua do picker é 'acima de'); teto 0 = sem teto; sem data = segue", () => {
    expect(destinoDaConferencia({ ...base, idadeH: 72 }).acao).toBe("seguir");
    expect(destinoDaConferencia({ ...base, idadeH: 500, idadeMaximaH: 0 }).acao).toBe("seguir");
    expect(destinoDaConferencia({ ...base, idadeH: null }).acao).toBe("seguir");
  });

  it("falha de leitura e link sem id seguem", () => {
    expect(destinoDaConferencia({ ...base, releitura: SEM_RESPOSTA }).acao).toBe("seguir");
    expect(destinoDaConferencia({ ...base, releitura: { estado: "sem-id" } }).acao).toBe("seguir");
  });

  it("CLIQUE MANUAL no /radar: nunca dispensa — velho e fora do ar, segue e só registra no log", () => {
    const d = destinoDaConferencia({ manual: true, idadeH: 200, idadeMaximaH: 72, releitura: FORA });
    expect(d.acao).toBe("seguir");
    expect(d.motivo).toContain("200,0 h de idade real");
    expect(d.linha).toContain("clique manual no /radar, só registro");
    expect(d.linha).toContain("a montagem segue");
  });

  it("a linha do log diz a releitura, a idade e o desfecho", () => {
    expect(destinoDaConferencia(base).linha).toBe(
      "Fase 14 (1g) conferência do post — releitura: no-ar (/status: no ar (9000 views, 300 curtidas)); " +
        "20,0 h de idade real (teto 72 h) → a montagem segue"
    );
    // Sem teto a idade pode ser a da descoberta (RADAR_REAL_AGE=off): o log não a chama de real.
    expect(destinoDaConferencia({ ...base, idadeMaximaH: 0 }).linha).toContain("; 20,0 h de idade (sem teto) →");
    expect(destinoDaConferencia({ ...base, idadeH: null }).linha).toContain("; idade desconhecida →");
  });
});

describe("Fase 14 (1g) — RADAR_PRECHECK", () => {
  it("default ligada; off desliga; valor torto cai no default", () => {
    vi.stubEnv("RADAR_PRECHECK", "");
    expect(radarPrecheckEnabled()).toBe(true);
    vi.stubEnv("RADAR_PRECHECK", "off");
    expect(radarPrecheckEnabled()).toBe(false);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("RADAR_PRECHECK", "talvez");
    expect(radarPrecheckEnabled()).toBe(true);
  });

  it(".env.example documenta a flag com o default (só nome e valor)", () => {
    expect(readFileSync(join(process.cwd(), ".env.example"), "utf8")).toMatch(/^# RADAR_PRECHECK=on\s/m);
  });
});

describe("Fase 14 (1g) — slotOcupado: a régua de janela ocupada do M-138", () => {
  const SLOT = new Date("2026-12-02T21:00:00.000Z");
  const min = (m: number) => new Date(SLOT.getTime() + m * 60_000);

  it("post a menos de 30 min (antes ou depois) ocupa a janela; a 30 min ou mais, não", () => {
    expect(slotOcupado(SLOT, [min(10)])).toBe(true);
    expect(slotOcupado(SLOT, [min(-29)])).toBe(true);
    expect(slotOcupado(SLOT, [min(0)])).toBe(true);
    expect(slotOcupado(SLOT, [min(30)])).toBe(false);
    expect(slotOcupado(SLOT, [min(-45), min(90)])).toBe(false);
    expect(slotOcupado(SLOT, [])).toBe(false);
  });

  it("é a mesma régua do nextFreeSlot: o slot que ele devolve nunca está ocupado", () => {
    const agora = new Date("2026-12-02T12:00:00.000Z");
    const taken = [new Date("2026-12-02T15:05:00.000Z"), new Date("2026-12-02T21:10:00.000Z")];
    const livre = nextFreeSlot({ niche: "inteligência artificial", postsPerDay: 3, taken, now: agora, random: () => 0.5 });
    expect(livre).not.toBeNull();
    expect(slotOcupado(livre!, taken)).toBe(false);
  });
});
