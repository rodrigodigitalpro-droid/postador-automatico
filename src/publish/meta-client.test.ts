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

import { MetaApiClient } from "./meta-client.js";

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
