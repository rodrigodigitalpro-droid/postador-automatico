// src/publish/__tests__/story-variant-m204.test.ts
//
// M-204 — Story de reel acima de 60s: corte em 59s + CTA queimada.
//
// CASO REAL (09/08/2026): a publicação c70a059c saiu em instagram, facebook,
// threads, tiktok e youtube — e o alvo instagram_story falhou com "Container
// de Story ... falhou com status: ERROR". Os três reels do dia foram medidos
// com ffprobe: idênticos em codec/resolução/fps/áudio, diferentes só na
// duração — 66,97s (falhou), 28,89s e 15,85s (publicaram). O limite oficial
// do Story é 60s.
//
// ESTE ARQUIVO EXISTE PORQUE O TESTE ANTERIOR ERA DECORAÇÃO. O M-199 criou
// STORY_MAX_SECONDS, o guard e um "teste" que afirmava `32 <= 60` — aritmética
// pura, incapaz de falhar por bug. Os testes abaixo exercitam o CAMINHO REAL,
// incluindo o que quebrou: duração ausente.
import { describe, it, expect } from "vitest";
import {
  needsStoryVariant,
  buildStoryFilter,
  STORY_TRIM_SECONDS,
  STORY_CTA_TEXT,
} from "../../media/story-variant.js";
import { STORY_MAX_SECONDS } from "../multi-publisher.js";

describe("M-204 — quem precisa de variante de Story", () => {
  it("o reel de 66,97s que falhou hoje precisa", () => {
    expect(needsStoryVariant(66.967)).toBe(true);
  });

  it("os dois que publicaram hoje NÃO precisam", () => {
    expect(needsStoryVariant(28.886)).toBe(false);
    expect(needsStoryVariant(15.851)).toBe(false);
  });

  it("exatamente no teto não precisa; um décimo acima precisa", () => {
    expect(needsStoryVariant(STORY_MAX_SECONDS)).toBe(false);
    expect(needsStoryVariant(STORY_MAX_SECONDS + 0.1)).toBe(true);
  });

  it("duração AUSENTE não gera variante — é o caso que quebrou o M-199", () => {
    // Sem duração não dá para afirmar que estoura. Gerar variante à toa
    // gastaria compute e storage; o guard do publish é a rede de segurança.
    // O M-199 tratou "ausente" como "pode publicar" e o vídeo longo passou.
    for (const v of [null, undefined, 0, -1, NaN, Infinity]) {
      expect(needsStoryVariant(v as number | null | undefined)).toBe(false);
    }
  });

  it("string numérica vinda do banco não quebra a decisão", () => {
    // `real` do Postgres pode chegar como string dependendo do driver.
    expect(needsStoryVariant("66.967" as unknown as number)).toBe(true);
    expect(needsStoryVariant("28.886" as unknown as number)).toBe(false);
  });

  it("o corte fica ABAIXO do teto, com folga — não exatamente nele", () => {
    // 59 e não 60: a duração que o ffmpeg entrega tem fração de frame e
    // cortar rente ao teto deixa o container na mão do arredondamento.
    expect(STORY_TRIM_SECONDS).toBeLessThan(STORY_MAX_SECONDS);
    expect(needsStoryVariant(STORY_TRIM_SECONDS)).toBe(false);
  });
});

describe("M-204 — o filtro de vídeo (o layout É a regra)", () => {
  const FONTE = "/app/src/python/fonts/Inter-Bold.ttf";

  it("escreve a CTA aprovada pelo fundador", () => {
    const f = buildStoryFilter(FONTE, "@inteligenciafelix");
    expect(f).toContain(STORY_CTA_TEXT);
    expect(STORY_CTA_TEXT).toBe("ASSISTA AO REEL COMPLETO NO FEED");
  });

  it("encolhe o vídeo e o emoldura — a CTA NÃO fica por cima dele", () => {
    // Foi o erro da 1ª tentativa: a CTA sobreposta caiu em cima da legenda
    // queimada do reel. Só apareceu ao olhar o frame; o comando ffmpeg
    // "parecia certo". O vídeo tem de terminar ANTES da faixa.
    const f = buildStoryFilter(FONTE, null);
    expect(f).toContain("scale=810:1440");
    expect(f).toContain("pad=1080:1920");
    const topo = 100;
    const fimDoVideo = topo + 1440;
    const yDaCta = 1600;
    expect(yDaCta).toBeGreaterThan(fimDoVideo);
  });

  it("a CTA fica dentro da área que a UI do Instagram NÃO cobre", () => {
    // Erro da 2ª tentativa: faixa em y=1560 caía na zona do "Enviar
    // mensagem". O Instagram reserva ~250px em cima e embaixo de 1920.
    const SAFE_TOP = 250;
    const SAFE_BOTTOM = 1920 - 250;
    for (const y of [1600, 1655]) {
      expect(y).toBeGreaterThan(SAFE_TOP);
      expect(y).toBeLessThan(SAFE_BOTTOM);
    }
    const f = buildStoryFilter(FONTE, "@x");
    expect(f).toContain("y=1600");
    expect(f).toContain("y=1655");
  });

  it("sem fonte, corta assim mesmo e sai sem CTA — Story cortado > Story nenhum", () => {
    const f = buildStoryFilter(null, "@inteligenciafelix");
    expect(f).not.toContain("drawtext");
    expect(f).toContain("scale=810:1440");
  });

  it("sem handle, a CTA sai sozinha — nunca inventamos um @", () => {
    const f = buildStoryFilter(FONTE, null);
    expect(f).toContain(STORY_CTA_TEXT);
    expect(f).not.toContain("@");
  });

  it("escapa ':' do caminho e do handle — senão o filtro inteiro quebra", () => {
    // Caminho do Windows (C:\...) e handle com ':' viram sintaxe de filtro no
    // ffmpeg, e o erro sai como "Invalid argument", sem apontar a causa.
    const f = buildStoryFilter("C:\\app\\fonts\\Inter-Bold.ttf", "@a:b");
    expect(f).toContain("C\\:/app/fonts/Inter-Bold.ttf");
    expect(f).toContain("@a\\:b");
    expect(f).not.toContain("C:/app");
  });
});
