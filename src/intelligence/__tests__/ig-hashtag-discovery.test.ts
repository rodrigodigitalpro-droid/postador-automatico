// src/intelligence/__tests__/ig-hashtag-discovery.test.ts
//
// M-183 — Testes da fonte IG via Hashtag Search.
// Todos PUROS (sem rede): deriveNicheHashtags e mapHashtagMedia são testadas
// com fixtures. fetchIgHashtagPosts é testada apenas quanto à cota e ao dedup
// (sem chamada HTTP real).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  deriveNicheHashtags,
  mapHashtagMedia,
  fetchIgHashtagPosts,
} from "../ig-hashtag-discovery.js";

/** Âncora de tempo fixa: 25/07/2026 12:00 UTC */
const NOW_MS = Date.UTC(2026, 6, 25, 12, 0, 0);
const HOURS = 3_600;
const OPTS = { nowMs: NOW_MS, minLikes: 100, windowHours: 48 };

function hashtagItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "aaa",
    caption: "Inteligência artificial está mudando tudo — como usar hoje.",
    like_count: 500,
    comments_count: 40,
    permalink: "https://www.instagram.com/p/xyz123/",
    timestamp: new Date(NOW_MS - 2 * HOURS * 1000).toISOString(),
    media_type: "IMAGE",
    ...overrides,
  };
}

describe("deriveNicheHashtags (M-183)", () => {
  beforeEach(() => {
    // Garante que a env de override não interfira nos testes de default.
    delete process.env.COMMENT_AGENDA_IG_HASHTAGS;
  });

  afterEach(() => {
    delete process.env.COMMENT_AGENDA_IG_HASHTAGS;
  });

  it("retorna 12 hashtags para o nicho de IA", () => {
    const result = deriveNicheHashtags("inteligência artificial");
    expect(result.length).toBe(12);
  });

  it("é determinístico — mesma entrada, mesma saída", () => {
    const a = deriveNicheHashtags("inteligência artificial");
    const b = deriveNicheHashtags("inteligência artificial");
    expect(a).toEqual(b);
  });

  it("inclui hashtags centrais do nicho de IA", () => {
    const result = deriveNicheHashtags("IA para negócios");
    expect(result).toContain("inteligenciaartificial");
    expect(result).toContain("iagenerativa");
    expect(result).toContain("chatgpt");
  });

  // M-183 (revisão editorial) — hashtag genérica traz post FORA do nicho, que o
  // gerador descarta depois de gastar chamada de IA; e cada hashtag ocupa uma
  // vaga da cota semanal (30 únicas/7d). Estas foram cortadas de propósito:
  // "ia" (2 letras — em PT-BR também é verbo, e globalmente é ruído),
  // "tecnologia"/"inovacao"/"produtividade" (amplas demais). Regressão aqui
  // significa que alguém reintroduziu ruído — releia o comentário do módulo.
  it("NÃO inclui hashtags genéricas (custam cota e trazem post fora do nicho)", () => {
    const result = deriveNicheHashtags("inteligência artificial");
    for (const generica of ["ia", "tecnologia", "inovacao", "produtividade"]) {
      expect(result).not.toContain(generica);
    }
  });

  // Público ADJACENTE é intencional: quem posta em marketing/empreendedorismo
  // digital quer usar IA e ainda não sabe como — é o cliente do produto.
  it("mantém o público adjacente estratégico (marketing/empreendedorismo)", () => {
    const result = deriveNicheHashtags("inteligência artificial");
    expect(result).toContain("marketingdigital");
    expect(result).toContain("empreendedorismodigital");
  });

  it("env COMMENT_AGENDA_IG_HASHTAGS sobrepõe o default", () => {
    process.env.COMMENT_AGENDA_IG_HASHTAGS = "python,machinelearning,dataciencia";
    const result = deriveNicheHashtags("inteligência artificial");
    expect(result).toEqual(["python", "machinelearning", "dataciencia"]);
  });

  it("env CSV com # e espaços é normalizada", () => {
    process.env.COMMENT_AGENDA_IG_HASHTAGS = " #python , #ml ";
    const result = deriveNicheHashtags("qualquer nicho");
    expect(result).toEqual(["python", "ml"]);
  });

  it("nicho sem menção a IA retorna o default de IA (produto atual)", () => {
    const result = deriveNicheHashtags("fitness");
    expect(result.length).toBeGreaterThan(0);
    expect(result).toContain("inteligenciaartificial");
  });
});

describe("mapHashtagMedia (M-183)", () => {
  it("mapeia post válido com todos os campos", () => {
    const result = mapHashtagMedia([hashtagItem()], "inteligenciaartificial", OPTS);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      sourcePlatform: "instagram",
      sourceUrl: "https://www.instagram.com/p/xyz123/",
      author: "#inteligenciaartificial",
      likes: 500,
      comments: 40,
    });
    expect(result[0].title).toContain("Inteligência artificial");
  });

  it("usa # como prefixo do autor (sem username disponível na API)", () => {
    const result = mapHashtagMedia([hashtagItem()], "ia", OPTS);
    expect(result[0].author).toBe("#ia");
  });

  it("filtra posts fora da janela de 48h", () => {
    const old = hashtagItem({
      id: "old",
      timestamp: new Date(NOW_MS - 72 * HOURS * 1000).toISOString(),
    });
    const result = mapHashtagMedia([old], "ia", OPTS);
    expect(result).toHaveLength(0);
  });

  it("filtra posts abaixo do piso de curtidas", () => {
    const low = hashtagItem({ id: "low", like_count: 50 });
    const result = mapHashtagMedia([low], "ia", OPTS);
    expect(result).toHaveLength(0);
  });

  it("pula item sem id, permalink ou timestamp", () => {
    const noId = hashtagItem({ id: undefined });
    const noPermalink = hashtagItem({ id: "1", permalink: undefined });
    const noTs = hashtagItem({ id: "2", permalink: "https://ig.com/p/1", timestamp: undefined });
    expect(mapHashtagMedia([noId, noPermalink, noTs], "ia", OPTS)).toHaveLength(0);
  });

  it("ordena por engajamento total (likes + comments), maior primeiro", () => {
    const high = hashtagItem({
      id: "h",
      like_count: 1_000,
      comments_count: 200,
      permalink: "https://www.instagram.com/p/high/",
      timestamp: new Date(NOW_MS - 1 * HOURS * 1000).toISOString(),
    });
    const low = hashtagItem({
      id: "l",
      like_count: 300,
      comments_count: 10,
      permalink: "https://www.instagram.com/p/low/",
      timestamp: new Date(NOW_MS - 3 * HOURS * 1000).toISOString(),
    });
    const result = mapHashtagMedia([low, high], "ia", OPTS);
    expect(result[0].likes).toBe(1_000);
    expect(result[1].likes).toBe(300);
  });

  it("caption ausente resulta em title null", () => {
    const noCaption = hashtagItem({ id: "nc", caption: undefined });
    const result = mapHashtagMedia([noCaption], "ia", OPTS);
    expect(result[0].title).toBeNull();
  });

  // M-191 — o cap era 400 e decapitava post denso antes de virar prompt do
  // gerador de rascunho (mesma doença do M-189). Agora 2000 (teto do IG: 2200).
  it("post denso chega inteiro ao gerador de rascunho", () => {
    const long = hashtagItem({ id: "long", caption: "A".repeat(1500) });
    const result = mapHashtagMedia([long], "ia", OPTS);
    expect(result[0].title).toHaveLength(1500);
  });

  it("o cap ainda existe como guarda (2000)", () => {
    const long = hashtagItem({ id: "long", caption: "A".repeat(3000) });
    const result = mapHashtagMedia([long], "ia", OPTS);
    expect(result[0].title).toHaveLength(2000);
  });

  it("inclui media_url como thumbnailUrl quando presente (IMAGE)", () => {
    const withMedia = hashtagItem({
      id: "img",
      media_url: "https://cdninstagram.com/img.jpg",
    });
    const result = mapHashtagMedia([withMedia], "ia", OPTS);
    expect(result[0].thumbnailUrl).toBe("https://cdninstagram.com/img.jpg");
  });

  it("lista vazia retorna [] sem crash", () => {
    expect(mapHashtagMedia([], "ia", OPTS)).toEqual([]);
  });

  it("timestamp inválido é pulado sem crash", () => {
    const bad = hashtagItem({ id: "bad", timestamp: "not-a-date" });
    expect(mapHashtagMedia([bad], "ia", OPTS)).toHaveLength(0);
  });
});

// M-191 — A FONTE DE HASHTAGS NASCIA VAZIA E NINGUEM VIA. Medido na API real em
// 30/07/2026: com limit=15, tres de quatro hashtags do nicho responderam erro
// codigo 1 ("Please reduce the amount of data you're asking for"). O erro caia
// num console.warn, a hashtag era pulada, e a pauta de comentarios ficava vazia
// sem sinal nenhum — por isso comment_drafts so tinha itens vindos do X.
describe("fetchIgHashtagPosts — M-191: erro 1 da Meta nao pode matar a hashtag", () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
    vi.restoreAllMocks();
  });

  it("erro 1 no limit alto → repete com limit=3 e aproveita os posts", async () => {
    const recente = new Date(NOW_MS - 3600e3).toISOString();
    const limitesPedidos: string[] = [];

    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes("ig_hashtag_search")) {
        return { json: async () => ({ data: [{ id: "hash1" }] }) } as any;
      }
      const limite = new URL(u).searchParams.get("limit") ?? "?";
      limitesPedidos.push(limite);
      if (limite !== "3") {
        return { json: async () => ({ error: { code: 1, message: "Please reduce the amount of data" } }) } as any;
      }
      return {
        json: async () => ({
          data: [
            {
              id: "p1",
              caption: "post real do nicho",
              like_count: 900,
              comments_count: 12,
              permalink: "https://instagram.com/p/p1",
              timestamp: recente,
              media_type: "IMAGE",
            },
          ],
        }),
      } as any;
    }) as any;

    const alvos = await fetchIgHashtagPosts({
      igUserId: "17841470056022201",
      accessToken: "tok",
      hashtags: ["inteligenciaartificial"],
      nowMs: NOW_MS,
    });

    expect(limitesPedidos).toContain("3");
    expect(alvos).toHaveLength(1);
    expect(alvos[0].sourceUrl).toContain("/p/p1");
  });

  it("piso de curtidas default aceita post mediano do nicho BR (mediana medida = 4)", async () => {
    const recente = new Date(NOW_MS - 3600e3).toISOString();
    globalThis.fetch = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.includes("ig_hashtag_search")) {
        return { json: async () => ({ data: [{ id: "hash1" }] }) } as any;
      }
      return {
        json: async () => ({
          data: [
            { id: "ok", caption: "passa", like_count: 40, comments_count: 2, permalink: "https://instagram.com/p/ok", timestamp: recente, media_type: "IMAGE" },
            { id: "ruido", caption: "ruido", like_count: 2, comments_count: 0, permalink: "https://instagram.com/p/ruido", timestamp: recente, media_type: "IMAGE" },
          ],
        }),
      } as any;
    }) as any;

    const alvos = await fetchIgHashtagPosts({
      igUserId: "1", accessToken: "t", hashtags: ["agentesdeia"], nowMs: NOW_MS,
    });

    // 40 curtidas passaria a existir na pauta (com o piso antigo de 50, nao passava)
    expect(alvos.map((a) => a.sourceUrl)).toContain("https://instagram.com/p/ok");
    // ruido puro continua fora
    expect(alvos.map((a) => a.sourceUrl)).not.toContain("https://instagram.com/p/ruido");
  });
});
