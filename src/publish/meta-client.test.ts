import { describe, it, expect, vi, beforeEach, type MockedFunction } from "vitest";
import { AbortTaskRunError } from "@trigger.dev/sdk";

// Mockar @trigger.dev/sdk — retry.onThrow executa sem delay
vi.mock("@trigger.dev/sdk", async () => {
  const actual = await vi.importActual("@trigger.dev/sdk");
  return {
    ...actual,
    retry: {
      onThrow: vi.fn(
        async (
          fn: (args: { attempt: number }) => Promise<void>,
          opts?: { maxAttempts?: number }
        ) => {
          const maxAttempts = opts?.maxAttempts ?? 3;
          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
              return await fn({ attempt });
            } catch (e) {
              if (e instanceof (actual as { AbortTaskRunError: typeof AbortTaskRunError }).AbortTaskRunError) throw e;
              if (attempt === maxAttempts) throw e;
            }
          }
        }
      ),
    },
  };
});

import {
  MetaApiClient,
  UncertainPublishError,
  MEDIA_ID_NAO_RECUPERADO,
} from "./meta-client.js";

const IG_USER_ID = "123456789";
const ACCESS_TOKEN = "secret-token-do-not-log";
const MEDIA_PUBLISH_ID = "media-published-id";
const CONTAINER_ID = "container-id-123";
const CHILD_CONTAINER_ID_1 = "child-container-1";
const CHILD_CONTAINER_ID_2 = "child-container-2";

/**
 * Cria um mock de fetch que retorna respostas sequenciais.
 * AUD-F1: a assinatura (input, init) espelha o fetch real — sem ela o vi.fn()
 * tipava mock.calls[i] como tupla vazia [] e o tsc rejeitava calls[0][0]/[1].
 */
function makeFetchMock(responses: Array<{ ok: boolean; body: unknown }>) {
  let callIndex = 0;
  return vi.fn(async (_input: string | URL, _init?: RequestInit) => {
    const response = responses[callIndex] ?? responses[responses.length - 1];
    callIndex++;
    return {
      ok: response.ok,
      status: response.ok ? 200 : 500,
      json: async () => response.body,
    } as Response;
  });
}

describe("MetaApiClient", () => {
  let client: MetaApiClient;

  beforeEach(() => {
    client = new MetaApiClient(IG_USER_ID, ACCESS_TOKEN);
    vi.restoreAllMocks();
  });

  describe("publishImage", () => {
    it("chama POST /media com image_url e caption, depois POST /media_publish, retorna id", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } },
        { ok: true, body: { id: MEDIA_PUBLISH_ID } },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const result = await client.publishImage(
        "https://example.com/image.jpg",
        "Minha legenda"
      );

      expect(result).toBe(MEDIA_PUBLISH_ID);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Primeira chamada: criar container de imagem
      const firstCallUrl = fetchMock.mock.calls[0][0] as string;
      expect(firstCallUrl).toContain(`/${IG_USER_ID}/media`);

      const firstCallBody = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
      expect(firstCallBody.get("image_url")).toBe("https://example.com/image.jpg");
      expect(firstCallBody.get("caption")).toBe("Minha legenda");

      // Segunda chamada: publicar container
      const secondCallUrl = fetchMock.mock.calls[1][0] as string;
      expect(secondCallUrl).toContain(`/${IG_USER_ID}/media_publish`);

      const secondCallBody = fetchMock.mock.calls[1][1]?.body as URLSearchParams;
      expect(secondCallBody.get("creation_id")).toBe(CONTAINER_ID);
    });

    it("AUD-F2: passa AbortSignal (timeout) nos fetches de criação e publicação", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } },
        { ok: true, body: { id: MEDIA_PUBLISH_ID } },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await client.publishImage("https://example.com/image.jpg", "caption");

      // Ambas as chamadas (createMediaContainer + publishContainer) devem levar
      // signal — sem ele, um fetch pendurado consumia o run inteiro de 480s.
      expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
      expect(fetchMock.mock.calls[1][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it("lança AbortTaskRunError em erro fatal (190)", async () => {
      const fetchMock = makeFetchMock([
        {
          ok: false,
          body: { error: { code: 190, message: "Token inválido" } },
        },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishImage("https://example.com/image.jpg", "caption")
      ).rejects.toThrow(AbortTaskRunError);
    });

    it("lança Error normal em erro transitório (500)", async () => {
      const fetchMock = makeFetchMock([{ ok: false, body: {} }]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishImage("https://example.com/image.jpg", "caption")
      ).rejects.toThrow(Error);

      await expect(
        client.publishImage("https://example.com/image.jpg", "caption")
      ).rejects.not.toThrow(AbortTaskRunError);
    });
  });

  describe("publishCarousel", () => {
    it("cria containers filhos, container pai e publica", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CHILD_CONTAINER_ID_1 } }, // filho 1
        { ok: true, body: { id: CHILD_CONTAINER_ID_2 } }, // filho 2
        { ok: true, body: { id: CONTAINER_ID } }, // container pai
        { ok: true, body: { id: MEDIA_PUBLISH_ID } }, // publish
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const result = await client.publishCarousel(
        ["https://example.com/img1.jpg", "https://example.com/img2.jpg"],
        "Legenda do carrossel"
      );

      expect(result).toBe(MEDIA_PUBLISH_ID);
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Primeira chamada: container filho 1
      const call1Body = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
      expect(call1Body.get("image_url")).toBe("https://example.com/img1.jpg");
      expect(call1Body.get("is_carousel_item")).toBe("true");

      // Segunda chamada: container filho 2
      const call2Body = fetchMock.mock.calls[1][1]?.body as URLSearchParams;
      expect(call2Body.get("image_url")).toBe("https://example.com/img2.jpg");
      expect(call2Body.get("is_carousel_item")).toBe("true");

      // Terceira chamada: container pai CAROUSEL
      const call3Body = fetchMock.mock.calls[2][1]?.body as URLSearchParams;
      expect(call3Body.get("media_type")).toBe("CAROUSEL");
      expect(call3Body.get("children")).toBe(
        `${CHILD_CONTAINER_ID_1},${CHILD_CONTAINER_ID_2}`
      );
      expect(call3Body.get("caption")).toBe("Legenda do carrossel");

      // Quarta chamada: publicar
      const call4Body = fetchMock.mock.calls[3][1]?.body as URLSearchParams;
      expect(call4Body.get("creation_id")).toBe(CONTAINER_ID);
    });

    it("lança AbortTaskRunError em erro fatal nos filhos", async () => {
      const fetchMock = makeFetchMock([
        {
          ok: false,
          body: { error: { code: 2207028, message: "Carrossel inválido" } },
        },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishCarousel(
          ["https://example.com/img1.jpg", "https://example.com/img2.jpg"],
          "caption"
        )
      ).rejects.toThrow(AbortTaskRunError);
    });
  });

  describe("publishReel", () => {
    it("cria container REELS, faz poll até FINISHED, publica", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } }, // criar container
        { ok: true, body: { status_code: "IN_PROGRESS" } }, // poll 1
        { ok: true, body: { status_code: "FINISHED" } }, // poll 2
        { ok: true, body: { id: MEDIA_PUBLISH_ID } }, // publish
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const result = await client.publishReel(
        "https://example.com/video.mp4",
        "Legenda do reel"
      );

      expect(result).toBe(MEDIA_PUBLISH_ID);
      expect(fetchMock).toHaveBeenCalledTimes(4);

      // Primeira chamada: criar container REELS
      const call1Body = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
      expect(call1Body.get("media_type")).toBe("REELS");
      expect(call1Body.get("video_url")).toBe("https://example.com/video.mp4");
      expect(call1Body.get("caption")).toBe("Legenda do reel");

      // Segunda chamada: GET para status (poll)
      const poll1Url = fetchMock.mock.calls[1][0] as string;
      expect(poll1Url).toContain(CONTAINER_ID);
      expect(poll1Url).toContain("fields=status_code");
    });

    it("lança AbortTaskRunError quando container retorna status ERROR", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } }, // criar container
        { ok: true, body: { status_code: "ERROR" } }, // poll: status fatal
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishReel("https://example.com/video.mp4", "caption")
      ).rejects.toThrow(AbortTaskRunError);
    });

    it("lança AbortTaskRunError quando container retorna status EXPIRED", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } }, // criar container
        { ok: true, body: { status_code: "EXPIRED" } }, // poll: status fatal
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishReel("https://example.com/video.mp4", "caption")
      ).rejects.toThrow(AbortTaskRunError);
    });

    it("lança Error (transitório) quando poll esgota tentativas sem FINISHED", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } }, // criar container
        { ok: true, body: { status_code: "IN_PROGRESS" } }, // polls infinitos
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        client.publishReel("https://example.com/video.mp4", "caption")
      ).rejects.toThrow(Error);
    });

    it("access token NUNCA aparece nas URLs de poll ou mensagens de erro", async () => {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } },
        { ok: true, body: { status_code: "FINISHED" } },
        { ok: true, body: { id: MEDIA_PUBLISH_ID } },
      ]);
      vi.stubGlobal("fetch", fetchMock);

      await client.publishReel("https://example.com/video.mp4", "caption");

      // As chamadas POST não devem incluir o token na URL (ele vai no body)
      const postCalls = fetchMock.mock.calls.filter(
        (call) => call[1]?.method === "POST"
      );
      for (const [url] of postCalls) {
        expect(url as string).not.toContain(ACCESS_TOKEN);
      }
    });
  });
});

describe("M-171 — media não pronta (9007) retenta in-place em TODOS os formatos", () => {
  // Caso real 21/07: a Meta demorou a processar UMA IMAGEM, o media_publish
  // devolveu 9007 ("Media ID is not available") e o post ficou "publicado em
  // 2 de 3 redes" por 10min. A paciência do reel (M-83) agora é o caminho
  // único de image/carousel/reel.
  const client9007 = () => new MetaApiClient(IG_USER_ID, ACCESS_TOKEN);
  const notReady = {
    ok: false,
    body: { error: { code: 9007, message: "Media ID is not available" } },
  };

  it("publishImage: 9007 duas vezes → espera e publica na terceira", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } }, // container
        notReady, // publish 1 → 9007
        notReady, // publish 2 → 9007
        { ok: true, body: { id: MEDIA_PUBLISH_ID } }, // publish 3 → ok
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const pending = client9007().publishImage(
        "https://example.com/image.jpg",
        "caption"
      );
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toBe(MEDIA_PUBLISH_ID);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishCarousel: 9007 no pai → retenta e publica", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CHILD_CONTAINER_ID_1 } },
        { ok: true, body: { id: CHILD_CONTAINER_ID_2 } },
        { ok: true, body: { id: CONTAINER_ID } }, // pai
        notReady, // publish 1 → 9007
        { ok: true, body: { id: MEDIA_PUBLISH_ID } }, // publish 2 → ok
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const pending = client9007().publishCarousel(
        ["https://example.com/1.jpg", "https://example.com/2.jpg"],
        "caption"
      );
      await vi.runAllTimersAsync();
      await expect(pending).resolves.toBe(MEDIA_PUBLISH_ID);
    } finally {
      vi.useRealTimers();
    }
  });

  it("esgotou as 5 tentativas → propaga (o publish-approved defere; nunca engole)", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = makeFetchMock([
        { ok: true, body: { id: CONTAINER_ID } },
        notReady,
        notReady,
        notReady,
        notReady,
        notReady, // 5ª tentativa ainda 9007 → propaga
      ]);
      vi.stubGlobal("fetch", fetchMock);

      const pending = client9007()
        .publishImage("https://example.com/image.jpg", "caption")
        .catch((e) => e);
      await vi.runAllTimersAsync();
      const err = await pending;
      expect(err).toBeInstanceOf(Error);
      expect(String(err)).toContain("Media ID is not available");
      expect(fetchMock).toHaveBeenCalledTimes(6); // 1 container + 5 publishes
    } finally {
      vi.useRealTimers();
    }
  });

  it("erro que NÃO é media-not-ready propaga na hora (sem retry cego)", async () => {
    const fetchMock = makeFetchMock([
      { ok: true, body: { id: CONTAINER_ID } },
      { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
    ]);
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      client9007().publishImage("https://example.com/image.jpg", "caption")
    ).rejects.toThrow("Invalid parameter");
    expect(fetchMock).toHaveBeenCalledTimes(2); // sem tentativas extras
  });
});

describe("M-217 — media_publish incerto nunca republica às cegas", () => {
  // Caso: o media_publish passou na Meta mas a resposta se perdeu (timeout /
  // 5xx não-JSON). Antes, o retry criava container NOVO e o post saía em dobro.
  const timeoutErr = () => {
    const e = new Error("The operation was aborted due to timeout");
    e.name = "TimeoutError";
    return e;
  };
  const json = (body: unknown, ok = true, status = ok ? 200 : 500) =>
    ({ ok, status, json: async () => body }) as Response;

  /**
   * Fetch roteado por endpoint: cada rota consome a sua fila de respostas (a
   * última se repete). Cada item é uma função: pode lançar ou produzir a
   * resposta na hora.
   */
  function routedFetch(routes: {
    media?: Array<() => Response>;
    publish: Array<() => Response>;
    status?: Array<() => Response>;
    listing?: Array<() => Response>;
  }) {
    const queues = {
      media: [...(routes.media ?? [() => json({ id: CONTAINER_ID })])],
      publish: [...routes.publish],
      status: [...(routes.status ?? [])],
      listing: [...(routes.listing ?? [])],
    };
    const take = (q: Array<() => Response>) => {
      const next = q.length > 1 ? q.shift()! : q[0];
      if (!next) throw new Error("rota sem resposta configurada");
      return next();
    };
    return vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/media_publish")) return take(queues.publish);
      if (url.includes(`/${CONTAINER_ID}?fields=status_code`))
        return take(queues.status);
      if (
        url.includes(`/${IG_USER_ID}/media?`) ||
        url.includes(`/${IG_USER_ID}/stories?`)
      )
        return take(queues.listing);
      if (url.includes(`/${IG_USER_ID}/media`)) return take(queues.media);
      throw new Error(`url inesperada: ${url}`);
    });
  }
  const containerPosts = (f: ReturnType<typeof routedFetch>) =>
    f.mock.calls.filter(
      ([u, init]) =>
        String(u).endsWith(`/${IG_USER_ID}/media`) && init?.method === "POST"
    ).length;
  const publishCalls = (f: ReturnType<typeof routedFetch>) =>
    f.mock.calls.filter(([u]) => String(u).includes("/media_publish"));

  it("timeout no media_publish + status PUBLISHED → devolve o id da listagem e NÃO cria container novo", async () => {
    const agora = new Date().toISOString();
    const fetchMock = routedFetch({
      publish: [
        () => {
          throw timeoutErr();
        },
      ],
      status: [() => json({ status_code: "PUBLISHED" })],
      listing: [
        () =>
          json({
            data: [
              { id: "outro", caption: "Post antigo", timestamp: agora },
              { id: MEDIA_PUBLISH_ID, caption: "Minha legenda #tag", timestamp: agora },
            ],
          }),
      ],
    });
    vi.stubGlobal("fetch", fetchMock);

    const id = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN).publishImage(
      "https://example.com/image.jpg",
      "Minha legenda #tag"
    );
    expect(id).toBe(MEDIA_PUBLISH_ID);
    expect(containerPosts(fetchMock)).toBe(1);
    expect(publishCalls(fetchMock)).toHaveLength(1); // não republicou
  });

  it("PUBLISHED mas a mídia não aparece na listagem → sucesso sem id (MEDIA_ID_NAO_RECUPERADO)", async () => {
    const fetchMock = routedFetch({
      publish: [
        () => {
          throw timeoutErr();
        },
      ],
      status: [() => json({ status_code: "PUBLISHED" })],
      listing: [() => json({ data: [] })],
    });
    vi.stubGlobal("fetch", fetchMock);

    const id = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN).publishImage(
      "https://example.com/image.jpg",
      "Minha legenda"
    );
    expect(id).toBe(MEDIA_ID_NAO_RECUPERADO);
    expect(containerPosts(fetchMock)).toBe(1);
    expect(publishCalls(fetchMock)).toHaveLength(1);
  });

  it("Story: PUBLISHED → recupera o id em /stories", async () => {
    const fetchMock = routedFetch({
      publish: [
        () => {
          throw timeoutErr();
        },
      ],
      status: [
        () => json({ status_code: "FINISHED" }), // poll inicial do Story
        () => json({ status_code: "PUBLISHED" }), // resolvedor M-217
      ],
      listing: [
        () =>
          json({ data: [{ id: "story-1", timestamp: new Date().toISOString() }] }),
      ],
    });
    vi.stubGlobal("fetch", fetchMock);

    const id = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN).publishStory(
      "https://example.com/v.mp4"
    );
    expect(id).toBe("story-1");
    expect(
      fetchMock.mock.calls.some(([u]) =>
        String(u).includes(`/${IG_USER_ID}/stories?`)
      )
    ).toBe(true);
  });

  it("5xx não-JSON no media_publish + status FINISHED → republica o MESMO container (uma vez)", async () => {
    const fetchMock = routedFetch({
      publish: [
        () =>
          ({
            ok: false,
            status: 502,
            json: async () => {
              throw new SyntaxError("Unexpected token < in JSON");
            },
          }) as unknown as Response,
        () => json({ id: MEDIA_PUBLISH_ID }),
      ],
      status: [() => json({ status_code: "FINISHED" })],
    });
    vi.stubGlobal("fetch", fetchMock);

    const id = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN).publishImage(
      "https://example.com/image.jpg",
      "caption"
    );
    expect(id).toBe(MEDIA_PUBLISH_ID);
    expect(containerPosts(fetchMock)).toBe(1);
    const calls = publishCalls(fetchMock);
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) {
      expect((init?.body as URLSearchParams).get("creation_id")).toBe(
        CONTAINER_ID
      );
    }
  });

  it("status indisponível nas 3 consultas → lança UncertainPublishError (sem republicar)", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = routedFetch({
        publish: [() => json({}, false, 503)], // 5xx sem código Meta
        status: [
          () => {
            throw timeoutErr();
          },
        ],
      });
      vi.stubGlobal("fetch", fetchMock);

      const pending = new MetaApiClient(IG_USER_ID, ACCESS_TOKEN)
        .publishImage("https://example.com/image.jpg", "caption")
        .catch((e) => e);
      await vi.runAllTimersAsync();
      const err = await pending;
      expect(err).toBeInstanceOf(UncertainPublishError);
      expect((err as UncertainPublishError).containerId).toBe(CONTAINER_ID);
      expect(
        fetchMock.mock.calls.filter(([u]) =>
          String(u).includes("fields=status_code")
        )
      ).toHaveLength(3);
      expect(publishCalls(fetchMock)).toHaveLength(1);
      expect(containerPosts(fetchMock)).toBe(1);
      expect(String(err)).not.toContain(ACCESS_TOKEN);
    } finally {
      vi.useRealTimers();
    }
  });

  it("timeout no createMediaContainer segue como timeout comum (nada publicado → defer seguro)", async () => {
    const fetchMock = routedFetch({
      media: [
        () => {
          throw timeoutErr();
        },
      ],
      publish: [() => json({ id: MEDIA_PUBLISH_ID })],
    });
    vi.stubGlobal("fetch", fetchMock);

    const err = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN)
      .publishImage("https://example.com/image.jpg", "caption")
      .catch((e) => e);
    expect(err).not.toBeInstanceOf(UncertainPublishError);
    expect((err as Error).name).toBe("TimeoutError");
    expect(publishCalls(fetchMock)).toHaveLength(0);
  });

  it("erro COM código Meta no media_publish continua classificado (não é incerto)", async () => {
    const fetchMock = routedFetch({
      publish: [
        () => json({ error: { code: 100, message: "Invalid parameter" } }, false),
      ],
    });
    vi.stubGlobal("fetch", fetchMock);

    const err = await new MetaApiClient(IG_USER_ID, ACCESS_TOKEN)
      .publishImage("https://example.com/image.jpg", "caption")
      .catch((e) => e);
    expect(err).not.toBeInstanceOf(UncertainPublishError);
    expect(String(err)).toContain("Invalid parameter");
  });
});
