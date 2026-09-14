// src/orchestration/__tests__/refresh-threads-m210.test.ts
//
// M-210 — o token do Threads é renovado pelo endpoint PRÓPRIO do Threads, e
// um 190 em rede secundária com conta própria desativa essa conta.
//
// ── O CASO REAL ───────────────────────────────────────────────────────────
// Medido em 14/09/2026: social_accounts.threads com token_expires_at =
// 21/09/2026 15:08 BRT e updated_at = created_at = 23/07 (nunca renovado —
// 60 dias exatos). O refresh-tokens filtrava platform='instagram' e o
// Instagram tinha updated_at de 12/09: o lote RODAVA e não cobria o Threads.
// Sete dias depois, a rede com mais entregas do motor (72 posts em 30d, 0
// falhas) morreria em silêncio: 190 é FATAL → alvo 'failed', sem desativar
// a conta, sem aviso.
import { describe, it, expect, vi } from "vitest";
import {
  refreshThreadsToken,
  REFRESHABLE_PLATFORMS,
  THREADS_GRAPH_BASE,
  deveDesativarContaSecundaria,
} from "../refresh-token-core.js";

function fetchQueResponde(status: number, body: unknown) {
  const urls: string[] = [];
  const fn = vi.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, urls };
}

describe("M-210 — refreshThreadsToken", () => {
  it("chama o endpoint do THREADS com th_refresh_token (não o fb_exchange_token da Meta)", async () => {
    const { fn, urls } = fetchQueResponde(200, {
      access_token: "th_novo",
      token_type: "bearer",
      expires_in: 5_184_000, // 60 dias
    });
    const agora = Date.UTC(2026, 8, 14, 3, 0, 0);
    const r = await refreshThreadsToken({ currentToken: "th_atual", fetchFn: fn, now: () => agora });
    expect(urls).toHaveLength(1);
    const u = new URL(urls[0]);
    expect(u.origin + u.pathname).toBe(`${THREADS_GRAPH_BASE}/refresh_access_token`);
    expect(u.searchParams.get("grant_type")).toBe("th_refresh_token");
    expect(u.searchParams.get("access_token")).toBe("th_atual");
    // Sem app secret: a doc do Threads não pede e o motor não deve vazar o da Meta.
    expect(u.searchParams.has("client_secret")).toBe(false);
    expect(r.accessToken).toBe("th_novo");
    expect(r.expiresAt.getTime()).toBe(agora + 5_184_000 * 1000);
  });

  it("sem expires_in assume 60 dias (padrão de token de longa duração)", async () => {
    const { fn } = fetchQueResponde(200, { access_token: "x" });
    const agora = 1_700_000_000_000;
    const r = await refreshThreadsToken({ currentToken: "t", fetchFn: fn, now: () => agora });
    expect(r.expiresAt.getTime()).toBe(agora + 60 * 24 * 60 * 60 * 1000);
  });

  it("erro 190 da rede chega ao chamador com metaErrorCode (para desativar + avisar)", async () => {
    const { fn } = fetchQueResponde(400, {
      error: { message: "Invalid OAuth access token", code: 190, type: "OAuthException" },
    });
    await expect(
      refreshThreadsToken({ currentToken: "t", fetchFn: fn })
    ).rejects.toMatchObject({ metaErrorCode: 190 });
  });

  it("corpo não-JSON não vaza o token na mensagem", async () => {
    const fn = vi.fn(async () => new Response("<html>gateway timeout</html>", { status: 502 })) as unknown as typeof fetch;
    await expect(
      refreshThreadsToken({ currentToken: "SEGREDO", fetchFn: fn })
    ).rejects.toThrow(/corpo não-JSON/);
    await expect(
      refreshThreadsToken({ currentToken: "SEGREDO", fetchFn: fn })
    ).rejects.not.toThrow(/SEGREDO/);
  });
});

describe("M-210 — o lote do refresh cobre o Threads", () => {
  it("REFRESHABLE_PLATFORMS inclui instagram E threads", () => {
    // Era o filtro literal platform='instagram' (refresh-tokens.ts:61) que
    // deixou o Threads a 7 dias de morrer. A lista é a fonte da verdade do
    // WHERE do lote.
    expect([...REFRESHABLE_PLATFORMS]).toEqual(expect.arrayContaining(["instagram", "threads"]));
  });
});

describe("M-210 — 190 em rede secundária", () => {
  it("Threads (conta própria) com 190 → desativa", () => {
    expect(
      deveDesativarContaSecundaria({ platform: "threads", accountPlatform: "threads", metaCode: 190 })
    ).toBe(true);
  });

  it("facebook/instagram_story publicam com a conta do Instagram → NÃO desativa por aqui", () => {
    // O 190 delas é o token do IG morto, tratado pelo alvo primário (AUD-F2).
    expect(
      deveDesativarContaSecundaria({ platform: "facebook", accountPlatform: "instagram", metaCode: 190 })
    ).toBe(false);
    expect(
      deveDesativarContaSecundaria({ platform: "instagram_story", accountPlatform: "instagram", metaCode: 190 })
    ).toBe(false);
  });

  it("o próprio Instagram nunca passa por aqui (tem caminho próprio)", () => {
    expect(
      deveDesativarContaSecundaria({ platform: "instagram", accountPlatform: "instagram", metaCode: 190 })
    ).toBe(false);
  });

  it("outro código (transitório) ou sem código → não desativa", () => {
    expect(
      deveDesativarContaSecundaria({ platform: "threads", accountPlatform: "threads", metaCode: 100 })
    ).toBe(false);
    expect(
      deveDesativarContaSecundaria({ platform: "threads", accountPlatform: "threads", metaCode: undefined })
    ).toBe(false);
  });
});
