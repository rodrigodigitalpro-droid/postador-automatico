// M-142 — testes do client do Zernio (payload puro, idempotência, parse e
// chamada com fetch mockado; nunca toca a rede; chave nunca logada).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  zernioEnabled,
  zernioAccountIdFor,
  isZernioOwner,
  buildZernioPostPayload,
  zernioRequestId,
  parseZernioCreateResponse,
  clampZernioCaption,
  publishViaZernio,
} from "../zernio-client.js";

const OWNER = "user-dono";

beforeEach(() => {
  vi.stubEnv("ZERNIO_API_KEY", "sk_teste");
  vi.stubEnv("ZERNIO_USER_ID", OWNER);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("gating por env (adormecido sem chave)", () => {
  it("sem ZERNIO_API_KEY → tudo desligado", () => {
    vi.stubEnv("ZERNIO_API_KEY", "");
    vi.stubEnv("ZERNIO_ACCOUNT_TIKTOK", "abc123");
    expect(zernioEnabled()).toBe(false);
    expect(zernioAccountIdFor("tiktok", OWNER)).toBeNull();
  });

  it("com chave + conta → habilitado só pra rede mapeada", () => {
    vi.stubEnv("ZERNIO_ACCOUNT_TIKTOK", "64e1abc");
    expect(zernioEnabled()).toBe(true);
    expect(zernioAccountIdFor("tiktok", OWNER)).toBe("64e1abc");
    expect(zernioAccountIdFor("linkedin", OWNER)).toBeNull();
  });

  it("CROSS-TENANT: só o DONO (ZERNIO_USER_ID) publica via Zernio", () => {
    vi.stubEnv("ZERNIO_ACCOUNT_TIKTOK", "64e1abc");
    expect(isZernioOwner(OWNER)).toBe(true);
    expect(isZernioOwner("outro-usuario")).toBe(false);
    // outro usuário do SaaS NUNCA resolve a conta do dono
    expect(zernioAccountIdFor("tiktok", "outro-usuario")).toBeNull();
    expect(zernioAccountIdFor("tiktok", null)).toBeNull();
  });

  it("ALLOWLIST: env ZERNIO_ACCOUNT_INSTAGRAM não sequestra o fluxo Meta", () => {
    vi.stubEnv("ZERNIO_ACCOUNT_INSTAGRAM", "hack");
    expect(zernioAccountIdFor("instagram", OWNER)).toBeNull();
    expect(zernioAccountIdFor("youtube", OWNER)).toBeNull();
  });

  it("sem ZERNIO_USER_ID → ninguém (fail-closed)", () => {
    vi.stubEnv("ZERNIO_USER_ID", "");
    vi.stubEnv("ZERNIO_ACCOUNT_TIKTOK", "64e1abc");
    expect(zernioAccountIdFor("tiktok", OWNER)).toBeNull();
  });
});

describe("buildZernioPostPayload (M-142)", () => {
  it("TikTok leva os flags legais + privacy_level + publishNow + metadata", () => {
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "acc1",
      caption: "5 IAs grátis que substituem apps pagos",
      media: [{ type: "video", url: "https://r2.example.com/reel.mp4" }],
      publicationId: "pub-123",
    }) as Record<string, unknown>;
    expect(p.publishNow).toBe(true);
    expect(p.metadata).toEqual({ publicationId: "pub-123" });
    expect(p.platforms).toEqual([{ platform: "tiktok", accountId: "acc1" }]);
    const tk = p.tiktokSettings as Record<string, unknown>;
    expect(tk.privacy_level).toBe("PUBLIC_TO_EVERYONE");
    // Exigência legal do TikTok via API de terceiro — sempre true.
    expect(tk.content_preview_confirmed).toBe(true);
    expect(tk.express_consent_given).toBe(true);
  });

  it("ZERNIO_TIKTOK_PRIVACY override (o post de TESTE da fase 0 roda SELF_ONLY)", () => {
    vi.stubEnv("ZERNIO_TIKTOK_PRIVACY", "SELF_ONLY");
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "acc1",
      caption: "teste",
      media: [{ type: "video", url: "https://x/v.mp4" }],
      publicationId: "pub-1",
    }) as Record<string, unknown>;
    expect((p.tiktokSettings as Record<string, unknown>).privacy_level).toBe(
      "SELF_ONLY"
    );
  });

  it("LinkedIn não leva tiktokSettings", () => {
    const p = buildZernioPostPayload({
      platform: "linkedin",
      accountId: "acc2",
      caption: "post",
      media: [{ type: "image", url: "https://x/i.png" }],
      publicationId: "pub-2",
    }) as Record<string, unknown>;
    expect(p.tiktokSettings).toBeUndefined();
  });

  it("legenda estourada é clampada por palavra (TikTok 2200 oficial)", () => {
    const long = "palavra ".repeat(400); // 3200 chars
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "a",
      caption: long,
      media: [{ type: "video", url: "https://x/v.mp4" }],
      publicationId: "p",
    }) as Record<string, unknown>;
    const content = p.content as string;
    expect(content.length).toBeLessThanOrEqual(2200);
    expect(content.endsWith("…")).toBe(true);
    expect(clampZernioCaption("curta", 2200)).toBe("curta");
  });
});

describe("zernioRequestId (idempotência entre retries)", () => {
  it("determinístico por (publicação, rede) e em formato UUID", () => {
    const a = zernioRequestId("pub-1", "tiktok");
    expect(a).toBe(zernioRequestId("pub-1", "tiktok"));
    expect(a).not.toBe(zernioRequestId("pub-1", "linkedin"));
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });
});

describe("parseZernioCreateResponse", () => {
  it("201 normal: extrai id + status/platformPostId da entrada da rede", () => {
    const out = parseZernioCreateResponse(
      {
        post: {
          _id: "zp1",
          status: "published",
          platforms: [
            {
              platform: "tiktok",
              status: "published",
              platformPostId: "7345",
              publishedUrl: "https://tiktok.com/@x/video/7345",
            },
          ],
        },
      },
      "tiktok"
    )!;
    expect(out.zernioPostId).toBe("zp1");
    expect(out.platformPostId).toBe("7345");
    expect(out.platformStatus).toBe("published");
  });

  it("200 idempotente (retry com mesmo x-request-id): lê existingPost", () => {
    const out = parseZernioCreateResponse(
      { existingPost: { _id: "zp2", status: "published", platforms: [] } },
      "tiktok"
    )!;
    expect(out.zernioPostId).toBe("zp2");
  });

  it("fora do contrato → null", () => {
    expect(parseZernioCreateResponse({}, "tiktok")).toBeNull();
  });
});

describe("publishViaZernio (fetch mockado)", () => {
  const input = {
    platform: "tiktok" as const,
    accountId: "acc1",
    caption: "legenda",
    media: [{ type: "video" as const, url: "https://r2/v.mp4" }],
    publicationId: "pub-9",
  };

  it("sucesso síncrono → retorna o platformPostId", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            post: {
              _id: "zp1",
              platforms: [
                { platform: "tiktok", status: "published", platformPostId: "777" },
              ],
            },
          }),
          { status: 201 }
        )
      )
    );
    expect(await publishViaZernio(input)).toBe("777");
  });

  it("TikTok sem id resolvido ainda → placeholder zernio:<postId> (webhook consolida)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            post: {
              _id: "zp1",
              platforms: [{ platform: "tiktok", status: "published" }],
            },
          }),
          { status: 201 }
        )
      )
    );
    expect(await publishViaZernio(input)).toBe("zernio:zp1");
  });

  it("409 (dedup 24h): checa o status REAL do post existente (GET) — published → idempotente", async () => {
    // POST → 409; GET /posts/zp-old → published (o post idêntico saiu).
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init || init.method === "POST") {
          return new Response(
            JSON.stringify({ details: { existingPostId: "zp-old" } }),
            { status: 409 }
          );
        }
        return new Response(
          JSON.stringify({
            post: {
              _id: "zp-old",
              platforms: [
                { platform: "tiktok", status: "published", platformPostId: "999" },
              ],
            },
          }),
          { status: 200 }
        );
      })
    );
    expect(await publishViaZernio(input)).toBe("999");
  });

  it("409 mas o post existente FALHOU na rede → lança (não mascara como published)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (!init || init.method === "POST") {
          return new Response(
            JSON.stringify({ details: { existingPostId: "zp-x" } }),
            { status: 409 }
          );
        }
        return new Response(
          JSON.stringify({
            post: {
              _id: "zp-x",
              platforms: [
                { platform: "tiktok", status: "failed", error: "duplicate" },
              ],
            },
          }),
          { status: 200 }
        );
      })
    );
    await expect(publishViaZernio(input)).rejects.toThrow(/FALHOU na rede/);
  });

  it("429/5xx → ZernioTransientError (o publish-approved DEFERE, não marca failed)", async () => {
    const { ZernioTransientError } = await import("../zernio-client.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "rate" }), { status: 429 }))
    );
    await expect(publishViaZernio(input)).rejects.toBeInstanceOf(
      ZernioTransientError
    );
  });

  it("timeout/rede caída → ZernioTransientError", async () => {
    const { ZernioTransientError } = await import("../zernio-client.js");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("The operation timed out");
      })
    );
    await expect(publishViaZernio(input)).rejects.toBeInstanceOf(
      ZernioTransientError
    );
  });

  it("rede FALHOU no resultado síncrono → lança com o detalhe", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            post: {
              _id: "zp1",
              platforms: [
                { platform: "tiktok", status: "failed", error: "spam_risk" },
              ],
            },
          }),
          { status: 201 }
        )
      )
    );
    await expect(publishViaZernio(input)).rejects.toThrow(/spam_risk/);
  });

  it("erro da API (envelope estilo Stripe) → lança com code + mensagem", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: "Invalid account",
            type: "permission_error",
            code: "ACCOUNT_DISCONNECTED",
          }),
          { status: 403 }
        )
      )
    );
    await expect(publishViaZernio(input)).rejects.toThrow(
      /ACCOUNT_DISCONNECTED/
    );
  });

  it("sem ZERNIO_API_KEY → lança antes de tocar a rede", async () => {
    vi.stubEnv("ZERNIO_API_KEY", "");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(publishViaZernio(input)).rejects.toThrow(/ZERNIO_API_KEY/);
    expect(spy).not.toHaveBeenCalled();
  });
});

// M-156 — PHOTO POST do TikTok (imagem/carrossel via Photo Mode).
import { tiktokPhotoTitle } from "../zernio-client.js";

describe("TikTok photo post (M-156)", () => {
  it("imagem única vira photo post: media_type, description, música", () => {
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "acc1",
      caption: "Legenda completa do post.\n\n#ia #tech",
      media: [{ type: "image", url: "https://r2/card.png" }],
      publicationId: "pub-1",
    }) as Record<string, any>;
    expect(p.tiktokSettings.media_type).toBe("photo");
    expect(p.tiktokSettings.description).toContain("Legenda completa");
    expect(p.tiktokSettings.auto_add_music).toBe(true);
    expect(p.tiktokSettings.photo_cover_index).toBe(0);
    // content vira TÍTULO curto sem hashtags
    expect(p.content).toBe("Legenda completa do post.");
    // flags de vídeo não vão em photo post
    expect(p.tiktokSettings.allow_duet).toBeUndefined();
  });

  it("carrossel de imagens também é photo post", () => {
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "acc1",
      caption: "Um carrossel.",
      media: [
        { type: "image", url: "https://r2/1.png" },
        { type: "image", url: "https://r2/2.png" },
      ],
      publicationId: "pub-2",
    }) as Record<string, any>;
    expect(p.tiktokSettings.media_type).toBe("photo");
  });

  it("vídeo segue com o contrato antigo (duet/stitch, sem media_type)", () => {
    const p = buildZernioPostPayload({
      platform: "tiktok",
      accountId: "acc1",
      caption: "Um reel.",
      media: [{ type: "video", url: "https://r2/reel.mp4" }],
      publicationId: "pub-3",
    }) as Record<string, any>;
    expect(p.tiktokSettings.media_type).toBeUndefined();
    expect(p.tiktokSettings.allow_duet).toBe(true);
    expect(p.content).toBe("Um reel.");
  });

  it("tiktokPhotoTitle: 90 chars, sem hashtags, corte por palavra", () => {
    expect(tiktokPhotoTitle("Curto. #ia")).toBe("Curto.");
    const longo = "Palavra ".repeat(30);
    expect(tiktokPhotoTitle(longo).length).toBeLessThanOrEqual(90);
    expect(tiktokPhotoTitle(longo).endsWith("…")).toBe(true);
  });
});
