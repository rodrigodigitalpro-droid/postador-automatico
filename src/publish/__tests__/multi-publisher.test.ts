import { describe, it, expect, vi, beforeEach } from "vitest";

// Mocks hoisted: métodos do ThreadsApiClient compartilhados entre instâncias
// para asseverar QUAL método o dispatcher chamou.
const threadsMocks = vi.hoisted(() => ({
  // AUD-F1: assinatura (urls, caption) espelha o client real — sem ela o
  // vi.fn() tipava mock.calls[0] como [] e o tsc rejeitava o acesso à tupla.
  publishCarousel: vi.fn(async (_urls: string[], _caption: string) => "th-carousel"),
  publishImage: vi.fn(async () => "th-image"),
  publishVideo: vi.fn(async () => "th-video"),
  publishText: vi.fn(async () => "th-text"),
  // P-0009/T-02 — o texto do produtor sai inteiro.
  publishTextExato: vi.fn(async (_t: string) => "th-exato"),
  // Fase 15 (M-273) — rótulo de IA (o dispatcher liga/desliga e lê o resultado).
  setAiLabel: vi.fn(),
  aiLabelSent: null as boolean | null,
}));
const coreMocks = vi.hoisted(() => ({
  publishApprovedPublication: vi.fn(async () => "ig-media-id"),
}));
const ytMocks = vi.hoisted(() => ({
  publishShort: vi.fn(async () => "yt-short"),
}));

// Mocka SÓ a classe; mantém buildThreadsCaption/fitThreadsText REAIS (puras).
vi.mock("../threads-client.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    ThreadsApiClient: vi.fn(() => threadsMocks),
  };
});
vi.mock("../youtube-client.js", () => ({
  publishShort: ytMocks.publishShort,
  buildShortStatus: () => ({
    privacyStatus: "public",
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia: true,
  }),
}));
// Mantém buildFullCaption REAL (usado pelo dispatcher) e mocka só o publicador IG.
vi.mock("../../orchestration/publish-approved-core.js", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    publishApprovedPublication: coreMocks.publishApprovedPublication,
  };
});

import { publishToPlatform, PlatformUnavailableError } from "../multi-publisher.js";

const account = {
  platformAccountId: "acc",
  accessToken: "tok",
  refreshToken: null as string | null,
};
const accountYt = { ...account, refreshToken: "refresh-tok" };

function pub(over: Record<string, unknown>) {
  return {
    id: "p1",
    format: "carousel",
    caption: "legenda do post",
    hashtags: "#a #b",
    mediaUrl: null,
    mediaUrls: null,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("publishToPlatform — Threads carrossel", () => {
  it("roteia carrossel (≥2 imgs) para publishCarousel com TODAS as URLs", async () => {
    const id = await publishToPlatform(
      "threads",
      pub({ mediaUrls: JSON.stringify(["a.png", "b.png", "c.png"]) }),
      account
    );
    expect(threadsMocks.publishCarousel).toHaveBeenCalledTimes(1);
    expect(threadsMocks.publishCarousel).toHaveBeenCalledWith(
      ["a.png", "b.png", "c.png"],
      expect.stringContaining("legenda do post")
    );
    expect(threadsMocks.publishImage).not.toHaveBeenCalled();
    expect(id).toBe("th-carousel");
  });

  it("Threads usa legenda ENXUTA — mantém o texto, descarta o bloco de hashtags do IG", async () => {
    await publishToPlatform(
      "threads",
      pub({ mediaUrls: JSON.stringify(["a.png", "b.png"]) }),
      account
    );
    const call = threadsMocks.publishCarousel.mock.calls[0] as [string[], string];
    expect(call[1]).toContain("legenda do post");
    expect(call[1]).not.toContain("#a #b");
  });

  it("degrada para publishImage quando o carrossel tem só 1 imagem", async () => {
    await publishToPlatform(
      "threads",
      pub({ mediaUrls: JSON.stringify(["solo.png"]) }),
      account
    );
    expect(threadsMocks.publishImage).toHaveBeenCalledWith(
      "solo.png",
      expect.any(String)
    );
    expect(threadsMocks.publishCarousel).not.toHaveBeenCalled();
  });

  it("mediaUrls JSON inválido → publishText (degradação graciosa)", async () => {
    await publishToPlatform("threads", pub({ mediaUrls: "não-é-json" }), account);
    expect(threadsMocks.publishCarousel).not.toHaveBeenCalled();
    expect(threadsMocks.publishImage).not.toHaveBeenCalled();
    expect(threadsMocks.publishText).toHaveBeenCalledTimes(1);
  });

  it("carrossel com mediaUrls=null → publishText", async () => {
    await publishToPlatform("threads", pub({ mediaUrls: null }), account);
    expect(threadsMocks.publishText).toHaveBeenCalledTimes(1);
    expect(threadsMocks.publishCarousel).not.toHaveBeenCalled();
  });

  it("mediaUrls com strings vazias → descarta e cai em publishText", async () => {
    await publishToPlatform(
      "threads",
      pub({ mediaUrls: JSON.stringify(["", "   "]) }),
      account
    );
    expect(threadsMocks.publishCarousel).not.toHaveBeenCalled();
    expect(threadsMocks.publishText).toHaveBeenCalledTimes(1);
  });
});

describe("publishToPlatform — Threads outros formatos", () => {
  it("reel → publishVideo com a legenda", async () => {
    const id = await publishToPlatform(
      "threads",
      pub({ format: "reel", mediaUrl: "vid.mp4" }),
      account
    );
    expect(threadsMocks.publishVideo).toHaveBeenCalledWith(
      "vid.mp4",
      expect.stringContaining("legenda do post")
    );
    expect(id).toBe("th-video");
  });

  it("image → publishImage com o mediaUrl", async () => {
    await publishToPlatform(
      "threads",
      pub({ format: "image", mediaUrl: "img.png" }),
      account
    );
    expect(threadsMocks.publishImage).toHaveBeenCalledWith(
      "img.png",
      expect.any(String)
    );
  });

  it("text (post de texto puro) → publishText com a legenda enxuta", async () => {
    await publishToPlatform(
      "threads",
      pub({ format: "text", caption: "A IA não te substitui." }),
      account
    );
    expect(threadsMocks.publishText).toHaveBeenCalledTimes(1);
    expect(threadsMocks.publishText).toHaveBeenCalledWith(
      expect.stringContaining("A IA não te substitui.")
    );
    expect(threadsMocks.publishImage).not.toHaveBeenCalled();
  });
});

describe("publishToPlatform — Instagram (sem regressão)", () => {
  it("delega ao publishApprovedPublication (fluxo Meta) e retorna o mediaId", async () => {
    const p = pub({ format: "carousel", mediaUrls: JSON.stringify(["a.png", "b.png"]) });
    const id = await publishToPlatform("instagram", p, account);
    expect(coreMocks.publishApprovedPublication).toHaveBeenCalledTimes(1);
    // 1º argumento é a própria publicação (o 2º é o MetaApiClient construído)
    expect(coreMocks.publishApprovedPublication).toHaveBeenCalledWith(
      p,
      expect.anything()
    );
    expect(threadsMocks.publishCarousel).not.toHaveBeenCalled();
    expect(id).toBe("ig-media-id");
  });
});

describe("publishToPlatform — YouTube Shorts (sem regressão)", () => {
  it("reel com refreshToken → publishShort", async () => {
    const id = await publishToPlatform(
      "youtube",
      pub({ format: "reel", mediaUrl: "vid.mp4" }),
      accountYt
    );
    expect(ytMocks.publishShort).toHaveBeenCalledWith(
      "vid.mp4",
      expect.any(String),
      "refresh-tok",
      // M-276 — sem avatar e sem semente do radar: Short sem declaração (RB55s).
      { synthetic: false }
    );
    expect(id).toBe("yt-short");
  });

  it("formato não-reel → PlatformUnavailableError (carrossel não vira Short)", async () => {
    await expect(
      publishToPlatform(
        "youtube",
        pub({ format: "carousel", mediaUrls: JSON.stringify(["a.png", "b.png"]) }),
        accountYt
      )
    ).rejects.toBeInstanceOf(PlatformUnavailableError);
    expect(ytMocks.publishShort).not.toHaveBeenCalled();
  });

  it("reel sem refreshToken → PlatformUnavailableError (reconectar)", async () => {
    await expect(
      publishToPlatform("youtube", pub({ format: "reel", mediaUrl: "vid.mp4" }), account)
    ).rejects.toBeInstanceOf(PlatformUnavailableError);
    expect(ytMocks.publishShort).not.toHaveBeenCalled();
  });

  // M-140 — o YouTube recebe a variante SEM trilha quando ela existe.
  it("reel com mediaUrlNoMusic → publishShort usa a variante LIMPA", async () => {
    await publishToPlatform(
      "youtube",
      pub({
        format: "reel",
        mediaUrl: "vid-music.mp4",
        mediaUrlNoMusic: "vid-clean.mp4",
      }),
      accountYt
    );
    expect(ytMocks.publishShort).toHaveBeenCalledWith(
      "vid-clean.mp4",
      expect.any(String),
      "refresh-tok",
      // M-276 — sem avatar e sem semente do radar: Short sem declaração (RB55s).
      { synthetic: false }
    );
  });

  it("reel SEM variante (pré-M-140) → publishShort usa a principal", async () => {
    await publishToPlatform(
      "youtube",
      pub({ format: "reel", mediaUrl: "vid.mp4", mediaUrlNoMusic: null }),
      accountYt
    );
    expect(ytMocks.publishShort).toHaveBeenCalledWith(
      "vid.mp4",
      expect.any(String),
      "refresh-tok",
      // M-276 — sem avatar e sem semente do radar: Short sem declaração (RB55s).
      { synthetic: false }
    );
  });
});

describe("publishToPlatform — plataformas sem automação", () => {
  it("tiktok/linkedin/kwai lançam PlatformUnavailableError", async () => {
    for (const p of ["tiktok", "linkedin", "kwai"] as const) {
      await expect(
        publishToPlatform(p, pub({ format: "reel", mediaUrl: "v.mp4" }), account)
      ).rejects.toBeInstanceOf(PlatformUnavailableError);
    }
  });
});


// ── P-0009/T-02 (Playbook §8.18.7, RB45, LG08) — o Threads do produtor ────
describe("publishToPlatform — Threads do produtor sai inteiro", () => {
  const conta = { platformAccountId: "th-1", accessToken: "tok", refreshToken: null };
  const LINHA = "Feito por IA. Avisado. Com fonte.";
  const texto = `O Flow dá 50 créditos por dia, segundo a página. Você já usou os seus?

Página oficial: https://support.google.com/flow/answer/16526234

O que a página oficial mostra; não testei à mão.

${LINHA}`;
  beforeEach(() => vi.clearAllMocks());

  it("origem produtor + texto: a legenda inteira, sem buildThreadsCaption, com a última linha por último", async () => {
    const id = await publishToPlatform(
      "threads",
      { id: "p1", format: "text", caption: texto, hashtags: null, mediaUrl: null, mediaUrls: null, origem: "produtor" },
      conta
    );
    expect(id).toBe("th-exato");
    expect(threadsMocks.publishTextExato).toHaveBeenCalledWith(texto);
    expect(threadsMocks.publishText).not.toHaveBeenCalled();
    expect((threadsMocks.publishTextExato.mock.calls[0][0] as string).endsWith(LINHA)).toBe(true);
  });

  it("acima de 500: o alvo falha e nada sai", async () => {
    await expect(
      publishToPlatform(
        "threads",
        { id: "p2", format: "text", caption: "a".repeat(510), hashtags: null, mediaUrl: null, mediaUrls: null, origem: "produtor" },
        conta
      )
    ).rejects.toThrow(/500/);
    expect(threadsMocks.publishTextExato).not.toHaveBeenCalled();
  });

  it("post de cliente (sem origem): segue em buildThreadsCaption + publishText", async () => {
    await publishToPlatform(
      "threads",
      { id: "p3", format: "text", caption: "texto do cliente", hashtags: null, mediaUrl: null, mediaUrls: null },
      conta
    );
    expect(threadsMocks.publishText).toHaveBeenCalled();
    expect(threadsMocks.publishTextExato).not.toHaveBeenCalled();
  });
});
