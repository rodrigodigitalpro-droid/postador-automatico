// M-147 — guarda da PRÓPRIA query de stock (a lição do cogumelo/typewriter):
// query metafórica nunca chega no stock — o piso confirmaria o erro.
import { describe, it, expect } from "vitest";
import { isBadStockQuery, hasDeniedTag } from "../image-relevance.js";

describe("isBadStockQuery (M-147)", () => {
  it("rejeita as metáforas do caso real de 16/07", () => {
    expect(isBadStockQuery("vintage typewriter keys")).toBe(true);
    expect(isBadStockQuery("mushroom growing grass")).toBe(true);
  });

  it("rejeita natureza/animais/objetos anacrônicos", () => {
    expect(isBadStockQuery("forest sunrise ideas")).toBe(true);
    expect(isBadStockQuery("chess strategy board")).toBe(true);
    expect(isBadStockQuery("antique compass direction")).toBe(true);
    expect(isBadStockQuery("maze solution concept")).toBe(true);
  });

  it("aceita as queries CONCRETAS que o prompt pede", () => {
    expect(isBadStockQuery("person coding laptop night")).toBe(false);
    expect(isBadStockQuery("chatgpt app phone screen")).toBe(false);
    expect(isBadStockQuery("messy desk chaotic paperwork laptop")).toBe(false);
    expect(isBadStockQuery("spreadsheet budget laptop")).toBe(false);
    expect(isBadStockQuery("data center servers")).toBe(false);
  });

  it("vazio/undefined → false (a cascata já trata query ausente)", () => {
    expect(isBadStockQuery("")).toBe(false);
    expect(isBadStockQuery(undefined)).toBe(false);
  });
});

describe("hasDeniedTag — termos novos do M-147", () => {
  it("tags de foto anacrônica/metafórica agora caem na denylist", () => {
    expect(hasDeniedTag("typewriter, vintage, retro, writing")).toBe(true);
    expect(hasDeniedTag("mushroom, fungus, macro, nature")).toBe(true);
    expect(hasDeniedTag("hourglass, time, sand")).toBe(true);
  });

  it("tags legítimas de tech seguem passando", () => {
    expect(hasDeniedTag("laptop, keyboard, office, developer")).toBe(false);
    expect(hasDeniedTag("smartphone, app, screen, hands")).toBe(false);
  });
});
