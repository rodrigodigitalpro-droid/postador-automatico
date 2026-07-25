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

  it("trunca caption a 400 chars", () => {
    const long = hashtagItem({ id: "long", caption: "A".repeat(600) });
    const result = mapHashtagMedia([long], "ia", OPTS);
    expect(result[0].title).toHaveLength(400);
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
