// src/publish/__tests__/facebook-client.test.ts
//
// M-175 — publicador da Página do Facebook: resolução determinística da
// Página vinculada ao IG e os fluxos de foto/carrossel (mock de fetch).
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  resolveFacebookPage,
  publishPagePhoto,
  publishPageCarousel,
} from "../facebook-client.js";

const USER_TOKEN = "user-token-nunca-logar";
const IG_ID = "1789999";

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, status: ok ? 200 : 400, json: async () => body } as Response;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("resolveFacebookPage (M-175)", () => {
  it("escolhe a Página VINCULADA à conta IG (nunca 'a primeira da lista')", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          data: [
            { id: "p1", name: "Outra Página", access_token: "t1" },
            {
              id: "p2",
              name: "Página Certa",
              access_token: "t2",
              instagram_business_account: { id: IG_ID },
            },
          ],
        })
      )
    );
    const page = await resolveFacebookPage(USER_TOKEN, IG_ID);
    expect(page).toEqual({
      pageId: "p2",
      pageName: "Página Certa",
      pageToken: "t2",
    });
  });

  it("sem vínculo explícito mas com UMA única Página → usa ela", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          data: [{ id: "p1", name: "Única", access_token: "t1" }],
        })
      )
    );
    const page = await resolveFacebookPage(USER_TOKEN, IG_ID);
    expect(page?.pageId).toBe("p1");
  });

  it("nenhuma Página utilizável → null (o alvo falha com motivo legível)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ data: [] })));
    expect(await resolveFacebookPage(USER_TOKEN, IG_ID)).toBeNull();
  });

  it("erro da Graph propaga com a mensagem da Meta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { error: { code: 190, message: "Invalid OAuth access token" } },
          false
        )
      )
    );
    await expect(resolveFacebookPage(USER_TOKEN, IG_ID)).rejects.toThrow(
      "Invalid OAuth access token"
    );
  });
});

describe("publishPagePhoto / publishPageCarousel (M-175)", () => {
  const PAGE = { pageId: "p2", pageName: "Página", pageToken: "t2" };

  it("foto única: POST /photos com url+caption → id do post", async () => {
    // Assinatura (input, init) espelha o fetch real — sem ela o vi.fn() tipa
    // mock.calls[i] como tupla vazia e o tsc rejeita (mesma lição do AUD-F1).
    const fetchMock = vi.fn(async (_input: string | URL, _init?: RequestInit) =>
      jsonResponse({ id: "photo1", post_id: "post123" })
    );
    vi.stubGlobal("fetch", fetchMock);
    const id = await publishPagePhoto(PAGE, "https://r2/img.png", "legenda");
    expect(id).toBe("post123");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url as string).toContain("/p2/photos");
    const body = init?.body as URLSearchParams;
    expect(body.get("url")).toBe("https://r2/img.png");
    expect(body.get("caption")).toBe("legenda");
  });

  it("carrossel: N fotos unpublished + /feed com attached_media", async () => {
    const fetchMock = vi
      .fn(async (_input: string | URL, _init?: RequestInit) =>
        jsonResponse({})
      )
      .mockResolvedValueOnce(jsonResponse({ id: "m1" }))
      .mockResolvedValueOnce(jsonResponse({ id: "m2" }))
      .mockResolvedValueOnce(jsonResponse({ id: "feedpost" }));
    vi.stubGlobal("fetch", fetchMock);
    const id = await publishPageCarousel(
      PAGE,
      ["https://r2/1.png", "https://r2/2.png"],
      "legenda"
    );
    expect(id).toBe("feedpost");
    // As 2 primeiras chamadas: fotos published=false.
    const photoBody = fetchMock.mock.calls[0][1]?.body as URLSearchParams;
    expect(photoBody.get("published")).toBe("false");
    // A 3ª: feed com attached_media dos 2 ids.
    const [feedUrl, feedInit] = fetchMock.mock.calls[2];
    expect(feedUrl as string).toContain("/p2/feed");
    const feedBody = feedInit?.body as URLSearchParams;
    expect(JSON.parse(feedBody.get("attached_media")!)).toEqual([
      { media_fbid: "m1" },
      { media_fbid: "m2" },
    ]);
  });
});
