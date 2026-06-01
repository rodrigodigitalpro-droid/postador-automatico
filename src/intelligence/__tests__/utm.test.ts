import { describe, it, expect } from "vitest";
import {
  shortCodeFromId,
  slugify,
  buildUtmUrl,
  buildTrackedLink,
} from "../utm.js";

describe("shortCodeFromId", () => {
  it("é determinístico para o mesmo id", () => {
    const id = "550e8400-e29b-41d4-a716-446655440000";
    expect(shortCodeFromId(id)).toBe(shortCodeFromId(id));
  });

  it("produz códigos diferentes para ids diferentes", () => {
    const a = shortCodeFromId("550e8400-e29b-41d4-a716-446655440000");
    const b = shortCodeFromId("999e8400-e29b-41d4-a716-446655440000");
    expect(a).not.toBe(b);
  });

  it("retorna apenas caracteres base62", () => {
    const code = shortCodeFromId("550e8400-e29b-41d4-a716-446655440000");
    expect(code).toMatch(/^[0-9a-zA-Z]+$/);
    expect(code.length).toBeGreaterThan(0);
    expect(code.length).toBeLessThanOrEqual(10);
  });

  it("usa fallback FNV para ids não-hex", () => {
    const code = shortCodeFromId("zzz-not-hex-zzz");
    expect(code).toMatch(/^[0-9a-zA-Z]+$/);
  });
});

describe("slugify", () => {
  it("minúsculas + hífens e remove acentos", () => {
    expect(slugify("Estratégia de Conteúdo")).toBe("estrategia-de-conteudo");
  });

  it("remove hífens das pontas", () => {
    expect(slugify("  Oferta!  ")).toBe("oferta");
  });

  it("limita a 40 caracteres", () => {
    expect(slugify("a".repeat(100)).length).toBeLessThanOrEqual(40);
  });
});

describe("buildUtmUrl", () => {
  it("adiciona parâmetros UTM", () => {
    const url = buildUtmUrl("https://exemplo.com/oferta", {
      source: "instagram",
      medium: "social",
      campaign: "fundo-oferta",
      content: "abc123",
    });
    expect(url).toContain("utm_source=instagram");
    expect(url).toContain("utm_medium=social");
    expect(url).toContain("utm_campaign=fundo-oferta");
    expect(url).toContain("utm_content=abc123");
  });

  it("preserva query existente", () => {
    const url = buildUtmUrl("https://exemplo.com/p?ref=bio", {
      source: "instagram",
      medium: "social",
      campaign: "x",
    });
    expect(url).toContain("ref=bio");
    expect(url).toContain("utm_source=instagram");
  });

  it("retorna null para URL inválida", () => {
    expect(
      buildUtmUrl("não é url", {
        source: "instagram",
        medium: "social",
        campaign: "x",
      })
    ).toBeNull();
  });

  it("omite content/term quando ausentes", () => {
    const url = buildUtmUrl("https://exemplo.com", {
      source: "instagram",
      medium: "social",
      campaign: "x",
    });
    expect(url).not.toContain("utm_content");
    expect(url).not.toContain("utm_term");
  });
});

describe("buildTrackedLink", () => {
  const base = {
    destinationUrl: "https://loja.com/mentoria",
    publicationId: "550e8400-e29b-41d4-a716-446655440000",
    appUrl: "https://app.exemplo.com",
  };

  it("constrói shortCode, redirectUrl e trackedUrl", () => {
    const link = buildTrackedLink({ ...base, pillar: "Oferta", stage: "fundo" });
    expect(link).not.toBeNull();
    expect(link!.shortCode).toBe(shortCodeFromId(base.publicationId));
    expect(link!.redirectUrl).toBe(
      `https://app.exemplo.com/r/${link!.shortCode}`
    );
    expect(link!.trackedUrl).toContain("https://loja.com/mentoria");
    expect(link!.trackedUrl).toContain("utm_campaign=fundo-oferta");
    expect(link!.trackedUrl).toContain(`utm_content=${link!.shortCode}`);
  });

  it("usa 'organic' como campaign quando não há pilar/etapa", () => {
    const link = buildTrackedLink(base);
    expect(link!.trackedUrl).toContain("utm_campaign=organic");
  });

  it("remove barra final do appUrl", () => {
    const link = buildTrackedLink({ ...base, appUrl: "https://app.exemplo.com/" });
    expect(link!.redirectUrl).toBe(
      `https://app.exemplo.com/r/${link!.shortCode}`
    );
  });

  it("retorna null para destino inválido", () => {
    expect(
      buildTrackedLink({ ...base, destinationUrl: "não-url" })
    ).toBeNull();
  });
});
