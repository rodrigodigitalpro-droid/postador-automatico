// src/intelligence/__tests__/escalas-m195.test.ts
//
// M-195 — CALIBRAGEM DAS FONTES ABERTAS NO RANKING DO M-194.
//
// O risco de adicionar fonte nova ao ranking não é ela não aparecer: é ela
// aparecer DEMAIS. Sem escala própria, Bluesky/Mastodon/HN cairiam no fallback
// (piso 100 / teto 2000) e um post do Mastodon com 300 favoritos empataria com
// um vídeo do YouTube de 1M de views — o ranking novo ficaria pior que o antigo.
//
// A diretiva registrada no M-194 é explícita: calibrar piso/teto por env ANTES
// de ligar a fonte. Estes testes travam as ordens de grandeza escolhidas.
import { describe, it, expect, vi } from "vitest";

// O módulo importa o client Drizzle, que LANÇA no import sem DATABASE_URL.
// Mesmo mock do radar-autopilot.test.ts — as funções exercitadas aqui são
// PURAS (só aritmética de score), então um db vazio basta.
vi.mock("../../db/client.js", () => ({ db: {} }));

import { computeRelevanceScore } from "../radar-autopilot.js";

const AGORA = new Date("2026-08-02T12:00:00Z");
const haPouco = (h: number) => new Date(AGORA.getTime() - h * 3_600_000);

describe("M-195 — escalas das fontes abertas", () => {
  it("post mediano do Mastodon NÃO vence vídeo excepcional do YouTube", () => {
    // O caso exato que a calibragem existe pra impedir.
    const mastodon = { score: 300, sourcePlatform: "mastodon", discoveredAt: haPouco(1) };
    const youtube = { score: 900_000, sourcePlatform: "youtube", discoveredAt: haPouco(1) };
    expect(computeRelevanceScore(youtube, AGORA, 12)).toBeGreaterThan(
      computeRelevanceScore(mastodon, AGORA, 12)
    );
  });

  it("mas post EXCEPCIONAL do Mastodon compete com YouTube fraco", () => {
    // A escala não pode enterrar a fonte pequena — se enterrar, ela nunca
    // aparece e voltamos ao problema das fontes fixas que o mandato veta.
    const mastodonTopo = { score: 1_000, sourcePlatform: "mastodon", discoveredAt: haPouco(1) };
    const youtubeFraco = { score: 55_000, sourcePlatform: "youtube", discoveredAt: haPouco(1) };
    expect(computeRelevanceScore(mastodonTopo, AGORA, 12)).toBeGreaterThan(
      computeRelevanceScore(youtubeFraco, AGORA, 12)
    );
  });

  it("fontes novas têm escala PRÓPRIA (não caem no fallback genérico)", () => {
    // No fallback (teto 2000), Bluesky com 5000 e com 2500 saturariam iguais
    // em 1.0 e a escala não discriminaria nada.
    const bskyBom = { score: 2_500, sourcePlatform: "bluesky", discoveredAt: haPouco(1) };
    const bskyTopo = { score: 5_000, sourcePlatform: "bluesky", discoveredAt: haPouco(1) };
    expect(computeRelevanceScore(bskyTopo, AGORA, 12)).toBeGreaterThan(
      computeRelevanceScore(bskyBom, AGORA, 12)
    );
  });

  it("HN forte (800 pontos) vale mais que HN de home baixa (100)", () => {
    const forte = { score: 800, sourcePlatform: "hn", discoveredAt: haPouco(2) };
    const fraco = { score: 100, sourcePlatform: "hn", discoveredAt: haPouco(2) };
    expect(computeRelevanceScore(forte, AGORA, 12)).toBeGreaterThan(
      computeRelevanceScore(fraco, AGORA, 12)
    );
  });

  it("frescor manda ENTRE fontes: Bluesky de 1h vence YouTube de 3 dias", () => {
    // "priorize por notícias mais atuais possível" vale cruzando plataformas.
    const bskyRecente = { score: 3_000, sourcePlatform: "bluesky", discoveredAt: haPouco(1) };
    const ytVelho = { score: 800_000, sourcePlatform: "youtube", discoveredAt: haPouco(72) };
    expect(computeRelevanceScore(bskyRecente, AGORA, 12)).toBeGreaterThan(
      computeRelevanceScore(ytVelho, AGORA, 12)
    );
  });

  it("variantes -text usam a mesma escala da fonte (bluesky = bluesky-text)", () => {
    const a = { score: 2_000, sourcePlatform: "bluesky", discoveredAt: haPouco(1) };
    const b = { score: 2_000, sourcePlatform: "bluesky-text", discoveredAt: haPouco(1) };
    expect(computeRelevanceScore(a, AGORA, 12)).toBeCloseTo(
      computeRelevanceScore(b, AGORA, 12), 6
    );
  });
});
