// src/publish/__tests__/story-m199.test.ts
//
// M-199 — Story do Instagram junto com o feed.
//
// O Story é uma REDE separada (instagram_story), não uma flag do post. Razão:
// publication_targets tem índice único (publicationId, platform), então feed e
// story só coexistem na mesma publicação com chaves distintas — e assim cada
// um falha, retenta e reporta sozinho (doutrina do M-176).
import { describe, it, expect, vi } from "vitest";
import {
  SUPPORTED_PLATFORMS,
  PLATFORM_LABEL,
  PLATFORM_AUTOMATION,
  platformSupportsFormat,
  isPlatform,
} from "../platforms.js";
import { STORY_MAX_SECONDS } from "../multi-publisher.js";

describe("M-199 — registro da rede instagram_story", () => {
  it("está entre as plataformas suportadas e é reconhecida", () => {
    expect(SUPPORTED_PLATFORMS).toContain("instagram_story");
    expect(isPlatform("instagram_story")).toBe(true);
  });

  it("tem rótulo que distingue do feed no painel", () => {
    expect(PLATFORM_LABEL.instagram_story).toBe("Instagram (Story)");
    expect(PLATFORM_LABEL.instagram_story).not.toBe(PLATFORM_LABEL.instagram);
  });

  it("é 'ready' — deriva da conexão do IG, nada novo a conectar", () => {
    expect(PLATFORM_AUTOMATION.instagram_story).toBe("ready");
    expect(PLATFORM_AUTOMATION.instagram_story).toBe(PLATFORM_AUTOMATION.instagram);
  });

  it("aceita SÓ reel — imagem e carrossel ficam de fora por decisão editorial", () => {
    expect(platformSupportsFormat("instagram_story", "reel")).toBe(true);
    // Postar capa de carrossel como Story seria material genérico (M-187).
    expect(platformSupportsFormat("instagram_story", "carousel")).toBe(false);
    expect(platformSupportsFormat("instagram_story", "image")).toBe(false);
    expect(platformSupportsFormat("instagram_story", "text")).toBe(false);
  });

  it("o feed continua aceitando o que aceitava (nada foi tirado dele)", () => {
    for (const f of ["image", "carousel", "reel"]) {
      expect(platformSupportsFormat("instagram", f)).toBe(true);
    }
  });

  it("o teto do Story é 60s — menor que o do reel (300s do Threads)", () => {
    expect(STORY_MAX_SECONDS).toBe(60);
    // ⚠️ M-204 — AQUI HAVIA UM TESTE QUE NÃO TESTAVA NADA:
    //     for (const dur of [32.0, 43.7, 55.3])
    //       expect(dur).toBeLessThanOrEqual(STORY_MAX_SECONDS);
    // Isso afirma que 32 ≤ 60. É aritmética: não chama uma linha do sistema,
    // não pode falhar por bug, e continuaria verde com o guard inteiro
    // deletado. Enquanto ele "protegia" o teto, o guard real NUNCA disparou
    // em produção (dependia de uma coluna que não existia) e um reel de
    // 66,97s foi recusado pela Meta em 09/08/2026. O comentário ainda
    // afirmava "os reels reais medidos ficam entre 32s e 55s" — medindo o
    // histórico de verdade, vão de 10s a 93s e ~1 em 4 passa do teto.
    // O comportamento real está em story-variant-m204.test.ts.
  });
});

describe("M-199 — publishStory monta o container certo", () => {
  it("usa media_type=STORIES e NÃO manda caption", async () => {
    // Story não tem legenda: a API ignora e mandar seria ruído. O texto do
    // post vive no feed; o Story é o empurrão de alcance.
    const criado: Record<string, string>[] = [];
    const { MetaApiClient } = await import("../meta-client.js");
    const client = new MetaApiClient("ig-1", "token-1");
    // @ts-expect-error — acesso a privado só no teste, pra inspecionar o payload
    client.createMediaContainer = vi.fn(async (p: Record<string, string>) => {
      criado.push(p);
      return "container-1";
    });
    // @ts-expect-error — idem
    client.checkContainerStatus = vi.fn(async () => "FINISHED");
    // @ts-expect-error — idem
    client.publishContainerWhenReady = vi.fn(async () => "media-story-1");

    const id = await client.publishStory("https://r2.example/reel.mp4");

    expect(id).toBe("media-story-1");
    expect(criado).toHaveLength(1);
    expect(criado[0].media_type).toBe("STORIES");
    expect(criado[0].video_url).toBe("https://r2.example/reel.mp4");
    expect(criado[0].caption).toBeUndefined();
  });
});
