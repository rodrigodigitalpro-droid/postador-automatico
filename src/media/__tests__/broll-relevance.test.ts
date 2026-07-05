// M-79 — testes puros da denylist + relevância do b-roll (broll-fetcher).
// Sem rede: validam só a lógica que decide QUAL clipe entra.
import { describe, it, expect } from "vitest";
import {
  hasDeniedTag,
  rankByRelevance,
  type PixabayVideoHit,
} from "../broll-fetcher.js";

describe("hasDeniedTag (M-79 — mata animal/natureza)", () => {
  it("rejeita tags de animal", () => {
    expect(hasDeniedTag("bird, nature, wildlife")).toBe(true);
    expect(hasDeniedTag("cute dog, pet")).toBe(true);
    expect(hasDeniedTag("butterfly, flower")).toBe(true);
  });

  it("rejeita tags de natureza/paisagem", () => {
    expect(hasDeniedTag("river, mountains, landscape")).toBe(true);
    expect(hasDeniedTag("camping, forest")).toBe(true);
    expect(hasDeniedTag("sunset, beach, ocean")).toBe(true);
  });

  it("aceita tags de tecnologia/trabalho (tema do reel)", () => {
    expect(hasDeniedTag("laptop, coding, software")).toBe(false);
    expect(hasDeniedTag("person, office, computer")).toBe(false);
    expect(hasDeniedTag("artificial intelligence, data, server")).toBe(false);
  });

  it("M-106: rejeita clichês visuais de IA (robô/matrix/binário/cérebro)", () => {
    // Mudança DELIBERADA de política: 'robot' era aceito (teste antigo), mas o
    // fundador rejeitou o visual de robô/matrix como cara-de-IA; o prompt do
    // Gemini já proibia — agora o stock/b-roll também barra.
    expect(hasDeniedTag("artificial intelligence, robot, data")).toBe(true);
    expect(hasDeniedTag("matrix, code")).toBe(true);
    expect(hasDeniedTag("binary, numbers")).toBe(true);
    expect(hasDeniedTag("human brain, neurons")).toBe(true);
  });

  it("casa palavra inteira (não casa substring acidental)", () => {
    // 'treestand' não deveria casar 'tree'? casa por \\b — 'tree' isolado sim,
    // mas 'treehouse' não tem 'tree' como palavra. Garantimos o caso isolado:
    expect(hasDeniedTag("tree")).toBe(true);
    expect(hasDeniedTag("streetwear")).toBe(false); // 'tree' dentro de palavra ≠ match
  });

  it("tags ausentes/vazias não bloqueiam", () => {
    expect(hasDeniedTag(undefined)).toBe(false);
    expect(hasDeniedTag("")).toBe(false);
  });
});

describe("rankByRelevance (M-79 — clipe casado ao tema da cena)", () => {
  const mk = (id: number, tags: string): PixabayVideoHit => ({ id, tags });

  it("põe no topo o clipe com mais palavras casadas à query", () => {
    const pool = [
      mk(1, "office, meeting, people"),
      mk(2, "laptop, coding, programming, software"),
      mk(3, "city, street, traffic"),
    ];
    const ranked = rankByRelevance(pool, "person coding laptop software");
    expect(ranked[0].id).toBe(2); // casa coding+laptop+software
  });

  it("sem query, mantém a ordem original (popular do Pixabay)", () => {
    const pool = [mk(1, "a"), mk(2, "b"), mk(3, "c")];
    expect(rankByRelevance(pool, undefined).map((h) => h.id)).toEqual([1, 2, 3]);
    expect(rankByRelevance(pool, "  ").map((h) => h.id)).toEqual([1, 2, 3]);
  });

  it("empate de score preserva a ordem original (estável)", () => {
    const pool = [mk(1, "data ai"), mk(2, "ai data"), mk(3, "unrelated")];
    const ranked = rankByRelevance(pool, "data ai");
    expect(ranked.map((h) => h.id)).toEqual([1, 2, 3]);
  });
});
