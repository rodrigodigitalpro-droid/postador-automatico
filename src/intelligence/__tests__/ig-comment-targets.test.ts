// src/intelligence/__tests__/ig-comment-targets.test.ts
//
// M-182 — Testes da fonte IG de pauta de comentários.
// Todos PUROS (sem rede): mapBizDiscoveryMedia é testada com fixtures.
import { describe, it, expect } from "vitest";
import {
  mapBizDiscoveryMedia,
  type IgCommentTarget,
} from "../ig-comment-targets.js";

/** Âncora de tempo fixa: 25/07/2026 12:00 UTC */
const NOW_MS = Date.UTC(2026, 6, 25, 12, 0, 0);
const NOW_S = Math.floor(NOW_MS / 1000);
const HOURS = 3_600;

const OPTS = { nowMs: NOW_MS, minLikes: 200, windowHours: 48 };

/** Cria um item de mídia válido (pode ser sobrescrito). */
function mediaItem(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "111",
    caption: "Novo modelo do Google acabou de sair — como usar agora mesmo.",
    like_count: 500,
    comments_count: 30,
    permalink: "https://www.instagram.com/p/abc123/",
    timestamp: new Date(NOW_MS - 2 * HOURS * 1000).toISOString(),
    media_type: "IMAGE",
    ...overrides,
  };
}

describe("mapBizDiscoveryMedia (M-182 — fonte IG)", () => {
  it("mapeia post válido com todos os campos", () => {
    const result = mapBizDiscoveryMedia([mediaItem()], "rowancheung", OPTS);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject<Partial<IgCommentTarget>>({
      sourcePlatform: "instagram",
      sourceUrl: "https://www.instagram.com/p/abc123/",
      author: "@rowancheung",
      likes: 500,
      comments: 30,
    });
    expect(result[0].title).toContain("Novo modelo do Google");
  });

  it("prefixa '@' se o username não tiver", () => {
    const result = mapBizDiscoveryMedia([mediaItem()], "sem_arroba", OPTS);
    expect(result[0].author).toBe("@sem_arroba");
  });

  it("não duplica '@' se o username já tiver", () => {
    const result = mapBizDiscoveryMedia([mediaItem()], "@ja_tem_arroba", OPTS);
    expect(result[0].author).toBe("@ja_tem_arroba");
  });

  it("filtra posts fora da janela de 48h", () => {
    const old = mediaItem({
      id: "999",
      timestamp: new Date(NOW_MS - 60 * HOURS * 1000).toISOString(),
    });
    const result = mapBizDiscoveryMedia([old], "alguem", OPTS);
    expect(result).toHaveLength(0);
  });

  it("filtra posts abaixo do piso de curtidas", () => {
    const low = mediaItem({ id: "888", like_count: 50 });
    const result = mapBizDiscoveryMedia([low], "alguem", OPTS);
    expect(result).toHaveLength(0);
  });

  it("pula item sem id, permalink ou timestamp", () => {
    const noId = mediaItem({ id: undefined });
    const noPermalink = mediaItem({ id: "1", permalink: undefined });
    const noTimestamp = mediaItem({ id: "2", permalink: "https://x.com/p/1", timestamp: undefined });
    const result = mapBizDiscoveryMedia(
      [noId, noPermalink, noTimestamp],
      "alguem",
      OPTS
    );
    expect(result).toHaveLength(0);
  });

  it("ordena por engajamento total (likes + comments) do maior pro menor", () => {
    const high = mediaItem({
      id: "h",
      like_count: 1000,
      comments_count: 200,
      permalink: "https://www.instagram.com/p/high/",
      timestamp: new Date(NOW_MS - 1 * HOURS * 1000).toISOString(),
    });
    const low = mediaItem({
      id: "l",
      like_count: 300,
      comments_count: 10,
      permalink: "https://www.instagram.com/p/low/",
      timestamp: new Date(NOW_MS - 3 * HOURS * 1000).toISOString(),
    });
    const result = mapBizDiscoveryMedia([low, high], "alguem", OPTS);
    expect(result[0].likes).toBe(1000);
    expect(result[1].likes).toBe(300);
  });

  it("trata post sem caption graciosamente (title = null)", () => {
    const noCaption = mediaItem({ id: "nc", caption: undefined });
    const result = mapBizDiscoveryMedia([noCaption], "alguem", OPTS);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBeNull();
  });

  it("inclui thumbnail_url quando presente (vídeo)", () => {
    const withThumb = mediaItem({
      id: "vt",
      media_type: "VIDEO",
      thumbnail_url: "https://cdninstagram.com/thumb.jpg",
    });
    const result = mapBizDiscoveryMedia([withThumb], "alguem", OPTS);
    expect(result[0].thumbnailUrl).toBe("https://cdninstagram.com/thumb.jpg");
  });

  // M-189b — o cap era 400 e decapitava post denso: o rascunho de comentário
  // saía escrito sobre um quinto do post-alvo. Mesma doença do M-189 (cap que
  // fazia sentido pra ranquear vira bug quando o campo vira matéria-prima).
  // 2000 acomoda o post real do Instagram (limite da rede é 2200).
  it("post denso chega INTEIRO ao gerador de rascunho", () => {
    const item = mediaItem({ id: "densa", caption: "A".repeat(1800) });
    const result = mapBizDiscoveryMedia([item], "alguem", OPTS);
    expect(result[0].title).toHaveLength(1800);
  });

  it("o cap ainda existe como guarda contra caption absurda", () => {
    const item = mediaItem({ id: "long", caption: "A".repeat(3000) });
    const result = mapBizDiscoveryMedia([item], "alguem", OPTS);
    expect(result[0].title).toHaveLength(2000);
  });

  it("conta não-business que não retorna mídia → lista vazia (sem crash)", () => {
    const result = mapBizDiscoveryMedia([], "conta_pessoal", OPTS);
    expect(result).toEqual([]);
  });

  it("timestamp inválido é pulado sem crash", () => {
    const bad = mediaItem({ id: "bad", timestamp: "not-a-date" });
    const result = mapBizDiscoveryMedia([bad], "alguem", OPTS);
    expect(result).toHaveLength(0);
  });
});
