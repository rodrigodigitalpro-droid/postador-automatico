import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ThreadsApiClient,
  fitThreadsText,
  buildThreadsCaption,
} from "../threads-client.js";

const USER_ID = "th-user-123";
const TOKEN = "secret-threads-token-do-not-log";

/** Mock de fetch que grava as chamadas (url + body) e responde em sequência.
 *  M-176b — GETs de STATUS de container (?fields=status) respondem FINISHED
 *  SEM consumir a fila: o wait dos children do carrossel é transparente pros
 *  testes de sequência (create/publish continuam na ordem esperada). */
function makeRecordingFetch(responses: Array<{ ok: boolean; body: unknown }>) {
  const calls: Array<{ url: string; body?: URLSearchParams }> = [];
  let i = 0;
  const fn = vi.fn(async (url: string, init?: { body?: unknown }) => {
    if (/fields=status/.test(url)) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: "FINISHED" }),
      } as Response;
    }
    calls.push({ url, body: init?.body as URLSearchParams | undefined });
    const r = responses[i] ?? responses[responses.length - 1];
    i++;
    return {
      ok: r.ok,
      status: r.ok ? 200 : 500,
      json: async () => r.body,
    } as Response;
  });
  return { fn, calls };
}

describe("ThreadsApiClient.publishCarousel", () => {
  let client: ThreadsApiClient;
  beforeEach(() => {
    client = new ThreadsApiClient(USER_ID, TOKEN);
    vi.restoreAllMocks();
  });

  it("cria 1 item-container (is_carousel_item) por imagem, depois CAROUSEL com children, depois publica", async () => {
    const { fn, calls } = makeRecordingFetch([
      { ok: true, body: { id: "child-1" } },
      { ok: true, body: { id: "child-2" } },
      { ok: true, body: { id: "child-3" } },
      { ok: true, body: { id: "carousel-1" } },
      { ok: true, body: { id: "published-1" } },
    ]);
    vi.stubGlobal("fetch", fn);

    const id = await client.publishCarousel(
      ["https://r2/1.png", "https://r2/2.png", "https://r2/3.png"],
      "minha legenda"
    );

    expect(id).toBe("published-1");
    expect(fn).toHaveBeenCalledTimes(8); // 3 filhos + 3 status (M-176b) + 1 carousel + 1 publish

    // filhos: media_type=IMAGE, is_carousel_item=true, image_url correto, SEM children
    for (let k = 0; k < 3; k++) {
      expect(calls[k].url).toMatch(/\/threads$/);
      expect(calls[k].body?.get("media_type")).toBe("IMAGE");
      expect(calls[k].body?.get("is_carousel_item")).toBe("true");
    }
    expect(calls[0].body?.get("image_url")).toBe("https://r2/1.png");
    expect(calls[2].body?.get("image_url")).toBe("https://r2/3.png");

    // container CAROUSEL: children na ordem, legenda no pai
    expect(calls[3].url).toMatch(/\/threads$/);
    expect(calls[3].body?.get("media_type")).toBe("CAROUSEL");
    expect(calls[3].body?.get("children")).toBe("child-1,child-2,child-3");
    expect(calls[3].body?.get("text")).toBe("minha legenda");
    // o container PAI não pode ter is_carousel_item (só os filhos têm)
    expect(calls[3].body?.has("is_carousel_item")).toBe(false);

    // publish: creation_id = id do container CAROUSEL
    expect(calls[4].url).toMatch(/\/threads_publish$/);
    expect(calls[4].body?.get("creation_id")).toBe("carousel-1");
  });

  it("rejeita carrossel com menos de 2 imagens", async () => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(
      client.publishCarousel(["só-uma.png"], "x")
    ).rejects.toThrow(/pelo menos 2/);
  });

  it("limita a 7 itens (teto prático do Threads — carrossel completo p/ todos)", async () => {
    const urls = Array.from({ length: 12 }, (_, i) => `u${i}.png`);
    const responses = [
      ...Array.from({ length: 7 }, (_, i) => ({
        ok: true,
        body: { id: `c${i}` },
      })),
      { ok: true, body: { id: "carousel" } },
      { ok: true, body: { id: "pub" } },
    ];
    const { fn, calls } = makeRecordingFetch(responses);
    vi.stubGlobal("fetch", fn);

    await client.publishCarousel(urls, "cap");

    // 7 item-containers + 7 status (M-176b) + 1 CAROUSEL + 1 publish = 16
    expect(fn).toHaveBeenCalledTimes(16);
    const carouselCall = calls.find(
      (c) => c.body?.get("media_type") === "CAROUSEL"
    );
    expect(carouselCall?.body?.get("children")?.split(",").length).toBe(7);
  });

  it("trunca a legenda do carrossel a 500 chars (fitThreadsText no pai)", async () => {
    const { fn, calls } = makeRecordingFetch([
      { ok: true, body: { id: "c1" } },
      { ok: true, body: { id: "c2" } },
      { ok: true, body: { id: "carousel" } },
      { ok: true, body: { id: "pub" } },
    ]);
    vi.stubGlobal("fetch", fn);

    await client.publishCarousel(["a.png", "b.png"], "palavra ".repeat(100));

    const carouselCall = calls.find(
      (c) => c.body?.get("media_type") === "CAROUSEL"
    );
    expect((carouselCall?.body?.get("text") ?? "").length).toBeLessThanOrEqual(
      500
    );
  });
});

describe("ThreadsApiClient — M-85 retry na corrida do publish (erro 24)", () => {
  let client: ThreadsApiClient;
  beforeEach(() => {
    client = new ThreadsApiClient(USER_ID, TOKEN);
    vi.restoreAllMocks();
  });

  it("retenta o MESMO container quando o publish devolve 24 e depois publica", async () => {
    vi.useFakeTimers();
    try {
      // create OK → publish 24 (container ainda não indexou) → publish OK
      const { fn, calls } = makeRecordingFetch([
        { ok: true, body: { id: "container-1" } },
        { ok: false, body: { error: { code: 24, message: "resource does not exist" } } },
        { ok: true, body: { id: "published-1" } },
      ]);
      vi.stubGlobal("fetch", fn);

      const p = client.publishText("meu texto");
      await vi.runAllTimersAsync(); // avança o backoff de 8s
      const id = await p;

      expect(id).toBe("published-1");
      expect(fn).toHaveBeenCalledTimes(3); // 1 create + 2 publish (1 falho, 1 ok)
      // o retry usa o MESMO creation_id (não re-cria container)
      const publishCalls = calls.filter((c) => /\/threads_publish$/.test(c.url));
      expect(publishCalls).toHaveLength(2);
      expect(publishCalls[0].body?.get("creation_id")).toBe("container-1");
      expect(publishCalls[1].body?.get("creation_id")).toBe("container-1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("desiste após 5 tentativas se o 24 persistir (não trava pra sempre)", async () => {
    vi.useFakeTimers();
    try {
      const { fn } = makeRecordingFetch([
        { ok: true, body: { id: "container-1" } },
        // todas as publicações seguintes devolvem 24
        { ok: false, body: { error: { code: 24, message: "resource does not exist" } } },
      ]);
      vi.stubGlobal("fetch", fn);

      const p = client.publishText("meu texto");
      const assertion = expect(p).rejects.toThrow(/\[24\]/);
      await vi.runAllTimersAsync();
      await assertion;

      // 1 create + 5 publish (MAX_TRIES) = 6 chamadas
      expect(fn).toHaveBeenCalledTimes(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it("NÃO retenta erro fora da família 'not ready' (ex.: 190 token morto)", async () => {
    const { fn } = makeRecordingFetch([
      { ok: true, body: { id: "container-1" } },
      { ok: false, body: { error: { code: 190, message: "token expirado" } } },
    ]);
    vi.stubGlobal("fetch", fn);

    await expect(client.publishText("x")).rejects.toThrow(/\[190\]/);
    expect(fn).toHaveBeenCalledTimes(2); // 1 create + 1 publish (sem retry)
  });
});

describe("fitThreadsText", () => {
  it("mantém textos ≤500 chars", () => {
    expect(fitThreadsText("oi")).toBe("oi");
  });
  it("trunca >500 chars preservando palavra + reticências", () => {
    const out = fitThreadsText("palavra ".repeat(100)); // ~800 chars
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("buildThreadsCaption (legenda enxuta text-first)", () => {
  it("legenda de 1 parágrafo → mantém o texto, descarta hashtags", () => {
    expect(
      buildThreadsCaption("Pare de perder tempo com IA.", "#ia #produtividade")
    ).toBe("Pare de perder tempo com IA.");
  });

  it("multi-parágrafo → hook + CTA, descarta o miolo (que duplica os slides)", () => {
    const cap =
      "HOOK que para o scroll.\n\nmiolo um que repete os slides.\n\nmiolo dois.\n\nSalva e me segue.";
    const out = buildThreadsCaption(cap, "#x");
    expect(out).toContain("HOOK que para o scroll.");
    expect(out).toContain("Salva e me segue.");
    expect(out).not.toContain("miolo um");
    expect(out).not.toContain("miolo dois");
    expect(out).not.toContain("#x");
  });

  it("preserva links reais mesmo se estavam no miolo cortado", () => {
    const cap = "Hook.\n\nveja em https://exemplo.com/tool aqui.\n\nComenta!";
    const out = buildThreadsCaption(cap, null);
    expect(out).toContain("https://exemplo.com/tool");
  });

  it("respeita o teto de 500 chars", () => {
    expect(buildThreadsCaption("palavra ".repeat(200), null).length).toBeLessThanOrEqual(500);
  });

  it("legenda vazia → usa hashtags como último recurso; tudo vazio → string vazia", () => {
    expect(buildThreadsCaption("", "#a #b")).toBe("#a #b");
    expect(buildThreadsCaption(null, null)).toBe("");
  });
});

describe("ThreadsApiClient — M-176 retry no engasgo da CRIAÇÃO de container ([100])", () => {
  let client: ThreadsApiClient;
  beforeEach(() => {
    client = new ThreadsApiClient(USER_ID, TOKEN);
    vi.restoreAllMocks();
  });

  it("caso real 22/07: create devolve [100] pontual → retenta e publica", async () => {
    vi.useFakeTimers();
    try {
      const { fn } = makeRecordingFetch([
        { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
        { ok: true, body: { id: "container-1" } }, // 2ª tentativa do create
        { ok: true, body: { id: "published-1" } }, // publish
      ]);
      vi.stubGlobal("fetch", fn);

      const p = client.publishText("meu texto");
      await vi.runAllTimersAsync(); // avança o backoff de 5s
      const id = await p;

      expect(id).toBe("published-1");
      expect(fn).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("[100] PERSISTENTE (parâmetro inválido real) → desiste após 3 tentativas", async () => {
    vi.useFakeTimers();
    try {
      const { fn } = makeRecordingFetch([
        { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
        { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
        { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
      ]);
      vi.stubGlobal("fetch", fn);

      const p = client.publishText("meu texto").catch((e) => e);
      await vi.runAllTimersAsync();
      const err = await p;
      expect(String(err)).toContain("Invalid parameter");
      expect(fn).toHaveBeenCalledTimes(3); // 3 creates, nenhum publish
    } finally {
      vi.useRealTimers();
    }
  });

  it("erro FATAL (190) no create NÃO retenta", async () => {
    const { fn } = makeRecordingFetch([
      { ok: false, body: { error: { code: 190, message: "Invalid OAuth token" } } },
    ]);
    vi.stubGlobal("fetch", fn);
    await expect(client.publishText("meu texto")).rejects.toThrow(
      "Invalid OAuth token"
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
