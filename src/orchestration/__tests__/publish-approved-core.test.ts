import { describe, it, expect, vi } from "vitest";
import {
  buildFullCaption,
  publishApprovedPublication,
  isStaleClaim,
  STALE_CLAIM_MS,
  type MetaPublisher,
  type PublishablePublication,
} from "../publish-approved-core.js";

function makeClient(): MetaPublisher {
  return {
    publishImage: vi.fn(async () => "media-img"),
    publishCarousel: vi.fn(async () => "media-car"),
    publishReel: vi.fn(async () => "media-reel"),
  };
}

describe("buildFullCaption", () => {
  it("caption + \\n\\n + hashtags (espelha publish-task)", () => {
    expect(buildFullCaption("Olá", "#a #b")).toBe("Olá\n\n#a #b");
  });

  it("sem hashtags → só caption", () => {
    expect(buildFullCaption("Olá", null)).toBe("Olá");
    expect(buildFullCaption("Olá", "  ")).toBe("Olá");
  });

  it("M-233: legenda final com 9 tags + assinatura → exatamente 5, assinatura inclusa", () => {
    const orig = process.env.SIGNATURE_HASHTAG;
    const origMax = process.env.MAX_HASHTAGS;
    process.env.SIGNATURE_HASHTAG = "#iadescomplicada";
    delete process.env.MAX_HASHTAGS;
    try {
      const tags = Array.from({ length: 9 }, (_, i) => `#tag${i + 1}`);
      const full = buildFullCaption("Olá", [...tags, "#iadescomplicada"].join(" "));
      expect(full).toBe("Olá\n\n#tag1 #tag2 #tag3 #tag4 #iadescomplicada");
      process.env.MAX_HASHTAGS = "2";
      expect(buildFullCaption("Olá", tags.join(" "))).toBe("Olá\n\n#tag1 #tag2");
    } finally {
      if (orig === undefined) delete process.env.SIGNATURE_HASHTAG;
      else process.env.SIGNATURE_HASHTAG = orig;
      if (origMax === undefined) delete process.env.MAX_HASHTAGS;
      else process.env.MAX_HASHTAGS = origMax;
    }
  });
});

describe("isStaleClaim (AUD-F2 — recuperação por idade)", () => {
  const now = new Date("2026-07-02T12:00:00Z");

  it("claim recente (dentro da janela) → false (EM VOO, não recuperar)", () => {
    const recente = new Date(now.getTime() - (STALE_CLAIM_MS - 60_000)); // 1min antes do limite
    expect(isStaleClaim(recente, now)).toBe(false);
  });

  it("claim velho (fora da janela) → true (ÓRFÃO, recuperar)", () => {
    const velho = new Date(now.getTime() - (STALE_CLAIM_MS + 60_000)); // 1min além do limite
    expect(isStaleClaim(velho, now)).toBe(true);
  });

  it("claim exatamente no limite → true (>= é órfão)", () => {
    const noLimite = new Date(now.getTime() - STALE_CLAIM_MS);
    expect(isStaleClaim(noLimite, now)).toBe(true);
  });

  it("null (linha antiga sem carimbo) → true (recupera por segurança)", () => {
    expect(isStaleClaim(null, now)).toBe(true);
  });

  it("respeita staleMs custom", () => {
    const claim = new Date(now.getTime() - 5_000); // 5s atrás
    expect(isStaleClaim(claim, now, 10_000)).toBe(false); // janela 10s → em voo
    expect(isStaleClaim(claim, now, 1_000)).toBe(true); // janela 1s → órfão
  });
});

describe("publishApprovedPublication", () => {
  it("image → publishImage com caption final", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "1",
      format: "image",
      caption: "cap",
      hashtags: "#a #b",
      mediaUrl: "https://r2/img.png",
      mediaUrls: null,
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-img");
    expect(client.publishImage).toHaveBeenCalledWith(
      "https://r2/img.png",
      "cap\n\n#a #b"
    );
  });

  it("carousel → parseia mediaUrls JSON e chama publishCarousel", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "2",
      format: "carousel",
      caption: "cap",
      hashtags: "#a",
      mediaUrl: null,
      mediaUrls: JSON.stringify(["https://r2/1.png", "https://r2/2.png"]),
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-car");
    expect(client.publishCarousel).toHaveBeenCalledWith(
      ["https://r2/1.png", "https://r2/2.png"],
      "cap\n\n#a"
    );
  });

  it("reel → publishReel", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "3",
      format: "reel",
      caption: "cap",
      hashtags: null,
      mediaUrl: "https://r2/vid.mp4",
      mediaUrls: null,
    };

    const id = await publishApprovedPublication(pub, client);
    expect(id).toBe("media-reel");
    expect(client.publishReel).toHaveBeenCalledWith("https://r2/vid.mp4", "cap");
  });

  it("image sem mediaUrl → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "4",
      format: "image",
      caption: "cap",
      hashtags: null,
      mediaUrl: null,
      mediaUrls: null,
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /sem mediaUrl/
    );
  });

  it("carousel com menos de 2 urls → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "5",
      format: "carousel",
      caption: "cap",
      hashtags: null,
      mediaUrl: null,
      mediaUrls: JSON.stringify(["https://r2/only.png"]),
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /pelo menos 2/
    );
  });

  it("formato desconhecido → erro", async () => {
    const client = makeClient();
    const pub: PublishablePublication = {
      id: "6",
      format: "story",
      caption: "cap",
      hashtags: null,
      mediaUrl: "https://r2/x.png",
      mediaUrls: null,
    };
    await expect(publishApprovedPublication(pub, client)).rejects.toThrow(
      /formato desconhecido/
    );
  });
});

// ── M-139 — clamp defensivo da legenda do Instagram (teto oficial 2200) ──
import { clampInstagramCaption } from "../publish-approved-core.js";

describe("clampInstagramCaption (M-139)", () => {
  it("legenda dentro do teto passa intacta (byte a byte)", () => {
    const cap = "legenda normal com hashtags\n\n#ia #tech";
    expect(clampInstagramCaption(cap)).toBe(cap);
  });

  it("acima de 2200 chars corta preservando palavras + reticências", () => {
    const long = "palavra ".repeat(300); // 2400 chars
    const out = clampInstagramCaption(long);
    expect(out.length).toBeLessThanOrEqual(2200);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/palavr…$/); // não corta no meio da palavra
  });
});
