// src/intelligence/__tests__/radar-releitura-1g.test.ts
//
// Fase 14 (1g) — A RELEITURA DO POST NA MONTAGEM, peça por peça (puro + fetch
// de mentira; sem banco de dados e sem rede):
//   • lerRespostaDoPost: o que UMA resposta do fxtwitter diz, nos formatos
//     MEDIDOS em 02/12/2026 (post no ar e id inexistente, nos dois caminhos) e
//     no aviso do X no lugar do post (tombstone — do código do fxtwitter);
//   • lerRespostaDoSyndication: o que o syndication do X diz (formatos MEDIDOS
//     em 02/12/2026);
//   • relerPostDoX: "fora do ar" só com o "não existe"/"privado" EXPLÍCITO nas
//     duas rotas do fxtwitter CONFIRMADO pelo syndication do X — revisão do
//     1g: as duas rotas devolvem o mesmo 404 do id inexistente quando o
//     fxtwitter não consegue ler o X; qualquer outra falha segue; sem resposta
//     na 1ª, nada mais é tentado (teto de ~10 s, em duas rodadas);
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
  lerRespostaDoSyndication,
  radarPrecheckEnabled,
  relerPostDoX,
  tokenDoSyndication,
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
/**
 * /status/{id} de id que não existe — HTTP 404, corpo exato da medição. É
 * também, byte a byte, o que o fxtwitter responde quando a consulta dele ao X
 * falha (revisão do 1g, pelo código do fxtwitter).
 */
const V1_NAO_EXISTE = { code: 404, message: "NOT_FOUND", tweet: null };
/** /2/status/{id} de id que não existe — HTTP 404, sem `message` (idem). */
const V2_NAO_EXISTE = { status: null, thread: null, author: null, code: 404 };
/** Post privado (não medido: o fxtwitter o responde como PRIVATE_TWEET, 401). */
const V1_PRIVADO = { code: 401, message: "PRIVATE_TWEET", tweet: null };
const V2_PRIVADO = { status: null, thread: null, author: null, code: 401 };
/** A falha típica das timelines (404 que NÃO quer dizer "não existe"). */
const TIMELINE_404 = { code: 404, results: [] };
/**
 * O aviso do X no lugar do post, como a /2/status o manda com 404 (formato do
 * código do fxtwitter, não medido: não havia post removido à mão).
 */
const v2Aviso = (reason: string, id: string = ID) => ({
  status: {
    type: "tombstone",
    provider: "twitter",
    reason,
    message: "This post is unavailable",
    id,
    url: `https://x.com/i/status/${id}`,
  },
  thread: null,
  author: null,
  code: 404,
});

// ── Syndication do X (cdn.syndication.twimg.com), MEDIDO em 02/12/2026 ────
/** O endereço que o X respondeu, com o token que ele aceitou para este id. */
const SYNDICATION = `https://cdn.syndication.twimg.com/tweet-result?id=${ID}&token=55nnqhmjxak`;
/** Post no ar: 200 com o post em JSON (sem views). */
const SYND_NO_AR = {
  __typename: "Tweet",
  favorite_count: 5_586,
  lang: "en",
  created_at: "2026-11-30T18:48:23.000Z",
  id_str: ID,
  text: "Our new robot folds laundry on its own",
};
/** Id que não existe: 404 com a página HTML do X. */
const synd404 = () =>
  new Response('<!DOCTYPE html>\n<html lang="en" class="dog">\n  <head>\n    <title>X / ?</title>', {
    status: 404,
    headers: { "content-type": "text/html;charset=utf-8" },
  });
/** O aviso do X no lugar do post (não medido: o formato que os embeds tratam). */
const SYND_AVISO = {
  __typename: "TweetTombstone",
  tombstone: { text: { text: "This Post is from a suspended account. Learn more", entities: [] } },
};

/** Uma resposta HTTP com corpo JSON. */
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Erro de timeout como o fetch o entrega quando o AbortSignal.timeout dispara. */
const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

type Fonte = "status" | "2/status" | "syndication";
type Roteiro = Record<Fonte, () => Promise<Response>>;
/** A fonte que uma URL lê, para o post dos testes (null = nenhuma). */
function fonteDaUrl(u: string): Fonte | null {
  if (u === SYNDICATION) return "syndication";
  if (u.startsWith(`https://api.fxtwitter.com/2/status/${ID}`)) return "2/status";
  if (u.startsWith(`https://api.fxtwitter.com/status/${ID}`)) return "status";
  return null;
}
/**
 * fetch de mentira: responde por fonte. Fora do roteiro (o syndication com o
 * token errado, inclusive) a requisição falha — e a lista do que foi lido, que
 * os testes conferem, mostra a URL inteira.
 */
function fxtwitter(roteiro: Partial<Roteiro>) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    const fonte = fonteDaUrl(u);
    if (!fonte || !roteiro[fonte]) throw new Error(`requisição inesperada: ${u}`);
    return roteiro[fonte]!();
  });
}
const caminhosLidos = (f: ReturnType<typeof fxtwitter>) =>
  f.mock.calls.map(([url]) => {
    const u = String(url);
    return u === SYNDICATION ? "syndication" : u.replace("https://api.fxtwitter.com/", "");
  });
/** O fxtwitter respondendo "não existe" pelas duas rotas — o corpo medido. */
const NAO_EXISTE_NAS_DUAS_ROTAS = {
  status: async () => json(404, V1_NAO_EXISTE),
  "2/status": async () => json(404, V2_NAO_EXISTE),
};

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

  it("REVISÃO DO 1g — o aviso do X no lugar do post (tombstone com 404) por post removido, de conta suspensa ou privada: fora do ar", () => {
    for (const motivo of ["deleted", "suspended", "private"] as const) {
      expect(lerRespostaDoPost("2/status", 404, v2Aviso(motivo), ID)).toEqual({
        tipo: "fora-do-ar",
        marca: `tombstone (${motivo})`,
      });
      // Se a API antiga mandar o aviso (em `tweet`, com a mensagem NOT_FOUND), vale o mesmo.
      const naApiAntiga = { code: 404, message: "NOT_FOUND", tweet: v2Aviso(motivo).status };
      expect(lerRespostaDoPost("status", 404, naApiAntiga, ID)).toEqual({
        tipo: "fora-do-ar",
        marca: `tombstone (${motivo})`,
      });
    }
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
    ["aviso 'unavailable' (post sensível ou genérico)", "2/status", 404, v2Aviso("unavailable")],
    ["aviso 'blocked' (bloqueio de quem lê, não do post)", "2/status", 404, v2Aviso("blocked")],
    ["aviso sem motivo", "2/status", 404, { ...V2_NAO_EXISTE, status: { type: "tombstone", id: ID } }],
    ["aviso de OUTRO post", "2/status", 404, v2Aviso("deleted", "1")],
    ["aviso com HTTP 500", "2/status", 500, { ...v2Aviso("deleted"), code: 500 }],
    ["aviso com HTTP 200 e 404 no corpo", "2/status", 200, v2Aviso("deleted")],
    ["aviso com 404 no HTTP e outro código no corpo", "2/status", 404, { ...v2Aviso("deleted"), code: 500 }],
    ["aviso no campo do OUTRO caminho", "status", 404, v2Aviso("deleted")],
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

describe("Fase 14 (revisão do 1g) — lerRespostaDoSyndication: o que o syndication do X diz", () => {
  it("formatos MEDIDOS: post no ar = 200 com o post (sem números); id que não existe = 404 (HTML: o corpo não importa)", () => {
    expect(lerRespostaDoSyndication(200, SYND_NO_AR, ID)).toEqual({ tipo: "post", views: null, likes: null });
    expect(lerRespostaDoSyndication(404, null, ID)).toEqual({ tipo: "fora-do-ar", marca: "NOT_FOUND" });
  });

  it("o aviso do X no lugar do post (TweetTombstone): fora do ar", () => {
    expect(lerRespostaDoSyndication(200, SYND_AVISO, ID)).toEqual({ tipo: "fora-do-ar", marca: "TweetTombstone" });
  });

  it.each<[string, number, unknown]>([
    ["200 com {} — o que o X responde sem o token (medido)", 200, {}],
    ["200 com o post de OUTRO id", 200, { ...SYND_NO_AR, id_str: "1" }],
    ["200 com o post sem id", 200, { ...SYND_NO_AR, id_str: undefined }],
    ["200 que não é JSON", 200, null],
    ["lista no lugar do objeto", 200, [SYND_NO_AR]],
    ["limite de taxa (429)", 429, { errors: [{ message: "Rate limit exceeded" }] }],
    ["500", 500, null],
    ["503 com JSON", 503, { error: "unavailable" }],
    ["403", 403, null],
    ["aviso com HTTP 500", 500, SYND_AVISO],
  ])("falha (não confirma nada): %s", (_caso, http, corpo) => {
    expect(lerRespostaDoSyndication(http, corpo, ID)).toMatchObject({ tipo: "falha", respondeu: true });
  });

  it("o token é o que o X aceitou para os ids medidos (o post dos testes e o 1º post do X)", () => {
    expect(tokenDoSyndication(ID)).toBe("55nnqhmjxak");
    expect(tokenDoSyndication("20")).toBe("6dq1a2xwd93");
  });
});

describe("Fase 14 (1g) — relerPostDoX: fora do ar só com o fxtwitter pelas duas rotas E o syndication do X", () => {
  it("post no ar: UMA leitura (/status) basta, com os números dela", async () => {
    const f = fxtwitter({ status: async () => json(200, V1_NO_AR) });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r).toMatchObject({ estado: "no-ar", views: 884_978, likes: 2_267 });
    expect(caminhosLidos(f)).toEqual([`status/${ID}`]);
  });

  it("NOT_FOUND nas duas rotas do fxtwitter e o 404 do syndication do X: fora do ar", async () => {
    const f = fxtwitter({ ...NAO_EXISTE_NAS_DUAS_ROTAS, syndication: async () => synd404() });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r).toEqual({
      estado: "fora-do-ar",
      leituras: ["/status: NOT_FOUND", "/2/status: NOT_FOUND", "syndication: NOT_FOUND"],
    });
    // O syndication vai no endereço (e com o token) que o X respondeu na medição.
    expect(caminhosLidos(f)).toEqual([`status/${ID}`, `2/status/${ID}`, "syndication"]);
  });

  it.each<[string, () => Promise<Response>]>([
    ["timeout", async () => Promise.reject(timeout())],
    ["erro de rede", async () => Promise.reject(new TypeError("fetch failed"))],
    ["500", async () => new Response("erro", { status: 500 })],
    ["limite de taxa (429)", async () => json(429, { errors: [{ message: "Rate limit exceeded" }] })],
    ["200 com {}, o que o X responde sem o token", async () => json(200, {})],
    ["200 com o post de OUTRO id", async () => json(200, { ...SYND_NO_AR, id_str: "1" })],
    ["200 com HTML", async () => new Response("<html></html>", { status: 200 })],
  ])(
    "REVISÃO DO 1g — o NOT_FOUND MEDIDO nas duas rotas (é também o que elas respondem quando o fxtwitter não consegue ler o X) sem a confirmação do syndication (%s): NÃO dispensa",
    async (_caso, synd) => {
      const f = fxtwitter({ ...NAO_EXISTE_NAS_DUAS_ROTAS, syndication: synd });
      const r = await relerPostDoX(LINK, { fetchImpl: f });
      expect(r.estado).toBe("sem-resposta");
      expect(caminhosLidos(f)).toEqual([`status/${ID}`, `2/status/${ID}`, "syndication"]);
    }
  );

  it("REVISÃO DO 1g — o syndication do X mostra o post que o fxtwitter disse não existir: no ar (quem falhou foi o fxtwitter), sem números", async () => {
    const f = fxtwitter({ ...NAO_EXISTE_NAS_DUAS_ROTAS, syndication: async () => json(200, SYND_NO_AR) });
    expect(await relerPostDoX(LINK, { fetchImpl: f })).toEqual({
      estado: "no-ar",
      views: null,
      likes: null,
      leituras: ["/status: NOT_FOUND", "/2/status: NOT_FOUND", "syndication: no ar"],
    });
  });

  it("privado nas duas rotas (ou um privado e um não existe), com o syndication confirmando (404 ou o aviso): fora do ar", async () => {
    for (const [v1, v2, synd] of [
      [json(401, V1_PRIVADO), json(401, V2_PRIVADO), synd404()],
      [json(401, V1_PRIVADO), json(404, V2_NAO_EXISTE), json(200, SYND_AVISO)],
      [json(404, V1_NAO_EXISTE), json(401, V2_PRIVADO), synd404()],
    ] as const) {
      const f = fxtwitter({ status: async () => v1, "2/status": async () => v2, syndication: async () => synd });
      expect((await relerPostDoX(LINK, { fetchImpl: f })).estado).toBe("fora-do-ar");
    }
  });

  it("REVISÃO DO 1g — post removido, de conta suspensa ou privada (o aviso do X na /2/status), com o syndication confirmando: fora do ar", async () => {
    for (const motivo of ["deleted", "suspended", "private"]) {
      const f = fxtwitter({
        status: async () => json(404, V1_NAO_EXISTE),
        "2/status": async () => json(404, v2Aviso(motivo)),
        syndication: async () => synd404(),
      });
      expect(await relerPostDoX(LINK, { fetchImpl: f })).toEqual({
        estado: "fora-do-ar",
        leituras: ["/status: NOT_FOUND", `/2/status: tombstone (${motivo})`, "syndication: NOT_FOUND"],
      });
    }
  });

  it("NOT_FOUND na 1ª e o post na 2ª: no ar, com os números da 2ª (a 1ª era falha passageira)", async () => {
    const f = fxtwitter({
      status: async () => json(404, V1_NAO_EXISTE),
      "2/status": async () => json(200, V2_NO_AR),
      syndication: async () => synd404(),
    });
    expect(await relerPostDoX(LINK, { fetchImpl: f })).toMatchObject({
      estado: "no-ar",
      views: 901_112,
      likes: 2_301,
    });
  });

  it.each<[string, () => Promise<Response>, () => Promise<Response>, string[]]>([
    ["NOT_FOUND na 1ª, timeout na 2ª", async () => json(404, V1_NAO_EXISTE), async () => Promise.reject(timeout()), ["status", "2/status", "syndication"]],
    ["NOT_FOUND na 1ª, 500 na 2ª", async () => json(404, V1_NAO_EXISTE), async () => json(500, { code: 500 }), ["status", "2/status", "syndication"]],
    ["NOT_FOUND na 1ª, 404 das timelines na 2ª", async () => json(404, V1_NAO_EXISTE), async () => json(404, TIMELINE_404), ["status", "2/status", "syndication"]],
    ["NOT_FOUND na 1ª, HTML na 2ª", async () => json(404, V1_NAO_EXISTE), async () => new Response("<html>404</html>", { status: 404 }), ["status", "2/status", "syndication"]],
    ["NOT_FOUND na 1ª, aviso 'unavailable' na 2ª", async () => json(404, V1_NAO_EXISTE), async () => json(404, v2Aviso("unavailable")), ["status", "2/status", "syndication"]],
    // Sem a 1ª dizer que o post não está no ar, nada seria dispensado: o syndication nem é lido.
    ["500 na 1ª, 404 explícito na 2ª (uma leitura só não prova)", async () => json(500, { code: 500, message: "API_FAIL", tweet: null }), async () => json(404, V2_NAO_EXISTE), ["status", "2/status"]],
    ["JSON estranho na 1ª, 404 explícito na 2ª", async () => new Response("{oi", { status: 200 }), async () => json(404, V2_NAO_EXISTE), ["status", "2/status"]],
  ])("falha de leitura NÃO dispensa — mesmo com o syndication dizendo 404, a montagem segue: %s", async (_caso, v1, v2, lidas) => {
    const f = fxtwitter({ status: v1, "2/status": v2, syndication: async () => synd404() });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r.estado).toBe("sem-resposta");
    expect(caminhosLidos(f).map((c) => c.replace(`/${ID}`, ""))).toEqual(lidas);
  });

  it("500 na 1ª e o post na 2ª: no ar (a /2 serve de segunda tentativa para os números), sem ler o syndication", async () => {
    const f = fxtwitter({
      status: async () => json(500, { code: 500, message: "API_FAIL", tweet: null }),
      "2/status": async () => json(200, V2_NO_AR),
      syndication: async () => synd404(),
    });
    expect(await relerPostDoX(LINK, { fetchImpl: f })).toMatchObject({ estado: "no-ar", views: 901_112 });
    expect(caminhosLidos(f)).toEqual([`status/${ID}`, `2/status/${ID}`]);
  });

  it.each<[string, () => Promise<Response>]>([
    ["timeout", async () => Promise.reject(timeout())],
    ["erro de rede", async () => Promise.reject(new TypeError("fetch failed"))],
  ])("sem resposta nenhuma na 1ª (%s, o fxtwitter está fora): nada mais é tentado", async (_caso, v1) => {
    const f = fxtwitter({
      status: v1,
      "2/status": async () => json(404, V2_NAO_EXISTE),
      syndication: async () => synd404(),
    });
    const r = await relerPostDoX(LINK, { fetchImpl: f });
    expect(r.estado).toBe("sem-resposta");
    expect(caminhosLidos(f)).toEqual([`status/${ID}`]);
  });

  it("REVISÃO DO 1g — a confirmação sai JUNTO com a 2ª leitura, não depois dela: duas rodadas, ~10 s no máximo", async () => {
    let soltar!: () => void;
    const presas = new Promise<void>((ok) => {
      soltar = ok;
    });
    const f = fxtwitter({
      status: async () => json(404, V1_NAO_EXISTE),
      "2/status": async () => {
        await presas;
        return json(404, V2_NAO_EXISTE);
      },
      syndication: async () => {
        await presas;
        return synd404();
      },
    });
    const releitura = relerPostDoX(LINK, { fetchImpl: f });
    // As duas saem antes de qualquer uma das duas responder.
    await vi.waitFor(() =>
      expect(caminhosLidos(f)).toEqual([`status/${ID}`, `2/status/${ID}`, "syndication"])
    );
    soltar();
    expect((await releitura).estado).toBe("fora-do-ar");
  });

  it("cada leitura vai com o User-Agent do radar e com timeout próprio", async () => {
    const f = fxtwitter({ ...NAO_EXISTE_NAS_DUAS_ROTAS, syndication: async () => synd404() });
    await relerPostDoX(LINK, { fetchImpl: f });
    expect(f).toHaveBeenCalledTimes(3);
    for (const [, init] of f.mock.calls) {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect((init?.headers as Record<string, string>)["User-Agent"]).toBe(
        "PostadorAutomatico/1.0 (radar de virais)"
      );
    }
  });

  it("REVISÃO DO 1g — sem timeoutMs (como a montagem chama), CADA leitura leva o teto de RELEITURA_TIMEOUT_MS: 5 s", async () => {
    expect(RELEITURA_TIMEOUT_MS).toBe(5_000);
    const teto = vi.spyOn(AbortSignal, "timeout");
    const f = fxtwitter({ ...NAO_EXISTE_NAS_DUAS_ROTAS, syndication: async () => synd404() });
    await relerPostDoX(LINK, { fetchImpl: f });
    expect(teto.mock.calls).toEqual([[5_000], [5_000], [5_000]]);
    // E cada requisição leva o sinal desse teto (a i-ésima, o i-ésimo).
    expect(f).toHaveBeenCalledTimes(3);
    f.mock.calls.forEach(([, init], i) => expect(init?.signal).toBe(teto.mock.results[i]?.value));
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
  const FORA: ReleituraDoPost = {
    estado: "fora-do-ar",
    leituras: ["/status: NOT_FOUND", "/2/status: NOT_FOUND", "syndication: NOT_FOUND"],
  };
  const SEM_RESPOSTA: ReleituraDoPost = { estado: "sem-resposta", leituras: ["/status: sem resposta (TimeoutError)"] };
  const base = { manual: false, idadeH: 20, idadeMaximaH: 72, releitura: NO_AR };

  it("post no ar e dentro do teto: segue, sem motivo", () => {
    expect(destinoDaConferencia(base)).toMatchObject({ acao: "seguir", motivo: null });
  });

  it("fora do ar (as duas rotas e o syndication): dispensa, com as leituras no motivo", () => {
    const d = destinoDaConferencia({ ...base, releitura: FORA });
    expect(d.acao).toBe("dispensar");
    expect(d.motivo).toBe(
      `${PRECHECK_FAIL_PREFIX}: post fora do ar no X, removido ou privado (/status: NOT_FOUND · /2/status: NOT_FOUND · syndication: NOT_FOUND)`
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
