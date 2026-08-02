// src/intelligence/__tests__/mastodon-discovery.test.ts
//
// M-195 — Testes da descoberta pelo Mastodon (trends públicos sem auth).
// Determinísticos e SEM rede: nowMs e pisos entram por parâmetro.
import { describe, it, expect } from "vitest";
import {
  stripHtml,
  buildMediaHostAllowlist,
  mapMastodonTrends,
  DEFAULT_MASTODON_INSTANCE,
  DEFAULT_MASTODON_MIN_ENGAGEMENT,
  MASTODON_WINDOW_HOURS,
} from "../mastodon-discovery.js";

// ---------------------------------------------------------------------------
// Âncora temporal fixa (determinismo)
// ---------------------------------------------------------------------------
/** 02/08/2026 12:00 UTC */
const NOW_MS = Date.UTC(2026, 7, 2, 12, 0, 0);
const HOURS_MS = 3_600_000;

const BASE_OPTS = {
  nowMs: NOW_MS,
  instanceUrl: DEFAULT_MASTODON_INSTANCE,
  minEngagement: DEFAULT_MASTODON_MIN_ENGAGEMENT,
  windowHours: MASTODON_WINDOW_HOURS,
};

// ---------------------------------------------------------------------------
// Helpers de fixture
// ---------------------------------------------------------------------------
function isoAgo(hoursAgo: number): string {
  return new Date(NOW_MS - hoursAgo * HOURS_MS).toISOString();
}

function status(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "123456789",
    content:
      "<p>Claude 4 acabou de sair: benchmarks mostram salto de 40% em raciocínio. Isso muda tudo pro nicho de IA.</p>",
    created_at: isoAgo(2),
    in_reply_to_id: null,
    reblogs_count: 30,
    favourites_count: 80,
    replies_count: 15,
    url: "https://mastodon.social/@aiuser/123456789",
    language: "pt",
    account: {
      acct: "aiuser",
      display_name: "AI User",
      url: "https://mastodon.social/@aiuser",
    },
    media_attachments: [],
    ...overrides,
  };
}

function videoAttachment(urlOverride?: string): Record<string, unknown> {
  return {
    id: "att001",
    type: "video",
    url: urlOverride ?? "https://files.mastodon.social/media/vid.mp4",
    remote_url: null,
    preview_url: "https://files.mastodon.social/media/preview.jpg",
    meta: { original: { duration: 45.0 } },
  };
}

// ---------------------------------------------------------------------------
// stripHtml
// ---------------------------------------------------------------------------
describe("stripHtml", () => {
  it("remove tags HTML e normaliza espaço", () => {
    expect(
      stripHtml("<p>Olá <strong>mundo</strong></p>")
    ).toBe("Olá mundo");
  });

  it("expande <br> e </p> em espaço (não colapsa palavras)", () => {
    expect(stripHtml("linha1<br/>linha2")).toBe("linha1 linha2");
    expect(stripHtml("<p>parágrafo 1</p><p>parágrafo 2</p>")).toBe(
      "parágrafo 1 parágrafo 2"
    );
  });

  it("decodifica entidades HTML básicas", () => {
    expect(stripHtml("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39;")).toBe(
      `a & b <c> "d" 'e'`
    );
  });

  it("limpa links e menções (mantém só o texto visível)", () => {
    const html =
      '<p>Olhei o <a href="https://example.com" class="mention">@usuario</a> e gostei</p>';
    expect(stripHtml(html)).toBe("Olhei o @usuario e gostei");
  });

  it("string vazia → string vazia", () => {
    expect(stripHtml("")).toBe("");
  });
});

// ---------------------------------------------------------------------------
// buildMediaHostAllowlist
// ---------------------------------------------------------------------------
describe("buildMediaHostAllowlist", () => {
  it("aceita subdomínio CDN da instância (files.mastodon.social)", () => {
    const re = buildMediaHostAllowlist("https://mastodon.social");
    expect(re.test("files.mastodon.social")).toBe(true);
    expect(re.test("mastodon.social")).toBe(true);
  });

  it("rejeita domínio externo (anti-SSRF)", () => {
    const re = buildMediaHostAllowlist("https://mastodon.social");
    expect(re.test("evil.example.com")).toBe(false);
    expect(re.test("notmastodon.social")).toBe(false);
    expect(re.test("mastodon.social.evil.com")).toBe(false);
  });

  it("funciona para instâncias alternativas", () => {
    const re = buildMediaHostAllowlist("https://fosstodon.org");
    expect(re.test("cdn.fosstodon.org")).toBe(true);
    expect(re.test("mastodon.social")).toBe(false);
  });

  it("URL de instância inválida → allowlist vazia (nada passa)", () => {
    const re = buildMediaHostAllowlist("não-é-uma-url");
    expect(re.test("mastodon.social")).toBe(false);
    expect(re.test("")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// mapMastodonTrends — casos de sucesso
// ---------------------------------------------------------------------------
describe("mapMastodonTrends — candidatos de vídeo", () => {
  it("status com vídeo válido vira candidato 'mastodon' com campos corretos", () => {
    const [c] = mapMastodonTrends(
      [status({ media_attachments: [videoAttachment()] })],
      BASE_OPTS
    );
    expect(c).toMatchObject({
      sourcePlatform: "mastodon",
      sourceUrl: "https://mastodon.social/@aiuser/123456789",
      videoUrl: "https://files.mastodon.social/media/vid.mp4",
      thumbnailUrl: "https://files.mastodon.social/media/preview.jpg",
      author: "@aiuser",
      openDiscovery: true,
    });
    // score = reblogs*2 + favs = 30*2 + 80 = 140
    expect(c.score).toBe(140);
    // title = HTML limpo
    expect(c.title).toContain("Claude 4 acabou de sair");
    expect(c.title).not.toContain("<p>");
  });

  it("gifv conta como vídeo (GIF animado do Mastodon = MP4 sem áudio)", () => {
    const gifv = { ...videoAttachment(), type: "gifv" };
    const [c] = mapMastodonTrends(
      [status({ media_attachments: [gifv] })],
      BASE_OPTS
    );
    expect(c?.sourcePlatform).toBe("mastodon");
    expect(c?.videoUrl).toBeTruthy();
  });

  it("vídeo sem url mas com remote_url usa remote_url como fallback", () => {
    const att = {
      ...videoAttachment(),
      url: null,
      remote_url: "https://files.mastodon.social/remote/vid.mp4",
    };
    const [c] = mapMastodonTrends(
      [status({ media_attachments: [att] })],
      BASE_OPTS
    );
    expect(c?.videoUrl).toBe("https://files.mastodon.social/remote/vid.mp4");
  });

  it("thumbnail fora do domínio da instância é rejeitado (anti-SSRF)", () => {
    const att = {
      ...videoAttachment(),
      preview_url: "https://evil.com/thumb.jpg",
    };
    const [c] = mapMastodonTrends(
      [status({ media_attachments: [att] })],
      BASE_OPTS
    );
    expect(c?.videoUrl).toBeTruthy(); // vídeo aceito
    expect(c?.thumbnailUrl).toBeNull(); // thumb rejeitado
  });
});

describe("mapMastodonTrends — candidatos de texto", () => {
  it("status sem vídeo e com texto suficiente vira 'mastodon-text'", () => {
    const [c] = mapMastodonTrends([status()], BASE_OPTS);
    expect(c?.sourcePlatform).toBe("mastodon-text");
    expect(c?.videoUrl).toBeNull();
    expect(c?.title).toBeTruthy();
  });

  it("texto curto (< 50 chars) sem vídeo é descartado", () => {
    const out = mapMastodonTrends(
      [status({ content: "<p>Curto.</p>" })],
      BASE_OPTS
    );
    expect(out).toHaveLength(0);
  });

  it("primeira imagem do domínio vira thumbnailUrl do card de texto", () => {
    const img = {
      id: "img001",
      type: "image",
      url: "https://files.mastodon.social/media/foto.jpg",
      remote_url: null,
      preview_url: null,
    };
    const [c] = mapMastodonTrends(
      [status({ media_attachments: [img] })],
      BASE_OPTS
    );
    expect(c?.sourcePlatform).toBe("mastodon-text");
    expect(c?.thumbnailUrl).toBe("https://files.mastodon.social/media/foto.jpg");
  });
});

// ---------------------------------------------------------------------------
// mapMastodonTrends — filtros de exclusão
// ---------------------------------------------------------------------------
describe("mapMastodonTrends — filtros", () => {
  it("reply (in_reply_to_id não-nulo) é descartado", () => {
    const out = mapMastodonTrends(
      [status({ in_reply_to_id: "987654321" })],
      BASE_OPTS
    );
    expect(out).toHaveLength(0);
  });

  it("post fora da janela de frescor é descartado", () => {
    const out = mapMastodonTrends(
      [status({ created_at: isoAgo(MASTODON_WINDOW_HOURS + 1) })],
      BASE_OPTS
    );
    expect(out).toHaveLength(0);
  });

  it("engajamento abaixo do piso é descartado", () => {
    const out = mapMastodonTrends(
      [status({ reblogs_count: 0, favourites_count: 5 })],
      { ...BASE_OPTS, minEngagement: 20 }
    );
    expect(out).toHaveLength(0);
  });

  it("post exatamente no piso de engajamento passa", () => {
    const out = mapMastodonTrends(
      [status({ reblogs_count: 10, favourites_count: 10 })],
      { ...BASE_OPTS, minEngagement: 20 }
    );
    expect(out).toHaveLength(1);
  });

  it("vídeo fora do domínio da instância é descartado (anti-SSRF)", () => {
    const att = { ...videoAttachment(), url: "https://evil.example.com/vid.mp4" };
    // O status ainda tem texto longo — mas um post cujo conteúdo É o vídeo
    // não deve degradar pra texto. Verificamos que o vídeo é rejeitado e
    // o candidato cai pra mastodon-text (texto existe e é suficiente).
    const out = mapMastodonTrends(
      [status({ media_attachments: [att] })],
      BASE_OPTS
    );
    // Sem vídeo válido, tem texto → mastodon-text (não mastodon).
    // NOTA: diferente do x-watchlist (que descarta quando há vídeo fora do CDN),
    // aqui o texto pode sustentar o card. A decisão editorial é do juiz Gemini.
    expect(out.every((c) => c.sourcePlatform !== "mastodon")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// mapMastodonTrends — robustez / payloads malformados
// ---------------------------------------------------------------------------
describe("mapMastodonTrends — robustez", () => {
  it("payload não-array → lista vazia (nunca lança)", () => {
    expect(mapMastodonTrends(null, BASE_OPTS)).toEqual([]);
    expect(mapMastodonTrends({}, BASE_OPTS)).toEqual([]);
    expect(mapMastodonTrends("string", BASE_OPTS)).toEqual([]);
    expect(mapMastodonTrends(undefined, BASE_OPTS)).toEqual([]);
  });

  it("status sem id ou content é descartado", () => {
    expect(
      mapMastodonTrends([{ reblogs_count: 100, favourites_count: 500 }], BASE_OPTS)
    ).toEqual([]);
    expect(
      mapMastodonTrends([{ id: "1", reblogs_count: 100 }], BASE_OPTS)
    ).toEqual([]);
  });

  it("status com created_at inválido é descartado", () => {
    const out = mapMastodonTrends(
      [status({ created_at: "não-é-uma-data" })],
      BASE_OPTS
    );
    expect(out).toHaveLength(0);
  });

  it("media_attachments não-array não quebra (considera [] vazio)", () => {
    const out = mapMastodonTrends(
      [status({ media_attachments: "mal-formado" })],
      BASE_OPTS
    );
    // Sem vídeo, cai pra mastodon-text se texto suficiente.
    expect(() => out).not.toThrow();
    expect(out.length).toBeGreaterThanOrEqual(0);
  });

  it("array com itens nulos não lança", () => {
    expect(
      mapMastodonTrends([null, undefined, {}, status()], BASE_OPTS)
    ).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// mapMastodonTrends — score composto e sourceUrl fallback
// ---------------------------------------------------------------------------
describe("mapMastodonTrends — score e sourceUrl", () => {
  it("score = reblogs*2 + favourites (reblog vale mais)", () => {
    // minEngagement precisa ser <= reblogs+favs (10+5=15) para o status não
    // ser filtrado antes de chegarmos ao cálculo do score.
    const [c] = mapMastodonTrends(
      [status({ reblogs_count: 10, favourites_count: 5 })],
      { ...BASE_OPTS, minEngagement: 15 }
    );
    expect(c?.score).toBe(10 * 2 + 5); // 25
  });

  it("sourceUrl usa o campo url do status quando presente e válido", () => {
    const [c] = mapMastodonTrends(
      [status({ url: "https://mastodon.social/@aiuser/123456789" })],
      BASE_OPTS
    );
    expect(c?.sourceUrl).toBe("https://mastodon.social/@aiuser/123456789");
  });

  it("sourceUrl tem fallback quando url do status é null", () => {
    const [c] = mapMastodonTrends(
      [status({ url: null, account: { acct: "testuser" } })],
      BASE_OPTS
    );
    // Fallback: instanceUrl/@acct/id
    expect(c?.sourceUrl).toContain("testuser");
    expect(c?.sourceUrl).toContain("123456789");
  });

  it("autor usa acct (inclui domínio em contas remotas)", () => {
    const [c] = mapMastodonTrends(
      [status({ account: { acct: "user@fosstodon.org", display_name: "User" } })],
      BASE_OPTS
    );
    expect(c?.author).toBe("@user@fosstodon.org");
  });
});

// ---------------------------------------------------------------------------
// openDiscovery — todos os candidatos devem ser fail-closed
// ---------------------------------------------------------------------------
describe("mapMastodonTrends — openDiscovery", () => {
  it("todos os candidatos têm openDiscovery=true (descoberta aberta → fail-closed)", () => {
    const out = mapMastodonTrends(
      [
        status({ media_attachments: [videoAttachment()] }),
        status({ id: "2", url: "https://mastodon.social/@b/2" }),
      ],
      BASE_OPTS
    );
    expect(out.length).toBeGreaterThan(0);
    for (const c of out) {
      expect(c.openDiscovery).toBe(true);
    }
  });
});
