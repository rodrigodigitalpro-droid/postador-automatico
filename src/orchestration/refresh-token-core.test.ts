import { describe, it, expect, vi } from "vitest";
import { refreshLongLivedToken } from "./refresh-token-core.js";

function makeFetch(
  body: unknown,
  init: { ok?: boolean; status?: number; statusText?: string } = {}
): typeof fetch {
  const { ok = true, status = 200, statusText = "OK" } = init;
  return vi.fn(async () => ({
    ok,
    status,
    statusText,
    json: async () => body,
  })) as unknown as typeof fetch;
}

describe("refreshLongLivedToken", () => {
  it("retorna novo token + expiresAt = now + expires_in segundos", async () => {
    const fixedNow = 1_000_000_000_000; // ms
    const fetchFn = makeFetch({
      access_token: "NOVO_TOKEN_LONGO",
      token_type: "bearer",
      expires_in: 5184000, // 60 dias em segundos
    });

    const result = await refreshLongLivedToken({
      currentToken: "TOKEN_ATUAL",
      metaAppId: "app-id",
      metaAppSecret: "app-secret",
      fetchFn,
      now: () => fixedNow,
    });

    expect(result.accessToken).toBe("NOVO_TOKEN_LONGO");
    expect(result.expiresAt.getTime()).toBe(fixedNow + 5184000 * 1000);
  });

  it("monta a URL com grant_type=fb_exchange_token e credenciais", async () => {
    const fetchFn = makeFetch({ access_token: "T", expires_in: 100 });
    await refreshLongLivedToken({
      currentToken: "CUR",
      metaAppId: "APPID",
      metaAppSecret: "SECRET",
      fetchFn,
    });

    const calledUrl = (fetchFn as unknown as { mock: { calls: unknown[][] } })
      .mock.calls[0][0] as string;
    expect(calledUrl).toContain("/oauth/access_token");
    expect(calledUrl).toContain("grant_type=fb_exchange_token");
    expect(calledUrl).toContain("client_id=APPID");
    expect(calledUrl).toContain("client_secret=SECRET");
    expect(calledUrl).toContain("fb_exchange_token=CUR");
  });

  it("usa fallback de 60 dias quando expires_in ausente", async () => {
    const fixedNow = 2_000_000_000_000;
    const fetchFn = makeFetch({ access_token: "T" }); // sem expires_in
    const result = await refreshLongLivedToken({
      currentToken: "CUR",
      metaAppId: "a",
      metaAppSecret: "b",
      fetchFn,
      now: () => fixedNow,
    });
    expect(result.expiresAt.getTime()).toBe(
      fixedNow + 60 * 24 * 60 * 60 * 1000
    );
  });

  it("propaga erro em resposta não-ok", async () => {
    const fetchFn = makeFetch(
      { error: { message: "Invalid OAuth access token" } },
      { ok: false, status: 400, statusText: "Bad Request" }
    );
    await expect(
      refreshLongLivedToken({
        currentToken: "CUR",
        metaAppId: "a",
        metaAppSecret: "b",
        fetchFn,
      })
    ).rejects.toThrow(/Invalid OAuth access token/);
  });

  it("erro quando a resposta é ok mas sem access_token", async () => {
    const fetchFn = makeFetch({ token_type: "bearer" });
    await expect(
      refreshLongLivedToken({
        currentToken: "CUR",
        metaAppId: "a",
        metaAppSecret: "b",
        fetchFn,
      })
    ).rejects.toThrow(/falha no exchange/i);
  });
});
