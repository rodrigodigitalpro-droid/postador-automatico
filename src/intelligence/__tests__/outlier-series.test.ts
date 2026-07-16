// M-141 — testes da MECÂNICA DE SÉRIE (detecção de outlier ≥3x a mediana +
// diretiva de série numerada). Funções PURAS.
import { describe, it, expect } from "vitest";
import {
  detectOutlierTemplate,
  formatSeriesDirective,
  hasEpisodeMarker,
  type OutlierCandidatePost,
} from "../outlier-series.js";

const post = (
  caption: string,
  reach: number | null,
  format = "reel",
  pillar: string | null = "ferramentas"
): OutlierCandidatePost => ({ caption, format, pillar, reach });

describe("detectOutlierTemplate (M-141)", () => {
  it("post com alcance ≥3x a mediana vira template de série", () => {
    const posts = [
      post("Como você resolveria isso com IA? #1\nresto", 34000),
      post("a", 900),
      post("b", 1000),
      post("c", 1100),
      post("d", 1200),
    ];
    const t = detectOutlierTemplate(posts)!;
    expect(t).not.toBeNull();
    expect(t.hook).toBe("Como você resolveria isso com IA? #1");
    expect(t.format).toBe("reel");
    // 34000 / mediana 1100 ≈ 30,9x
    expect(t.ratio).toBeGreaterThan(3);
  });

  it("sem outlier real (top < 3x a mediana) → null (sinal fraco não vira diretiva)", () => {
    const posts = [
      post("a", 1000),
      post("b", 1100),
      post("c", 1200),
      post("d", 1300),
      post("top", 2500), // ~2,1x a mediana — não é outlier
    ];
    expect(detectOutlierTemplate(posts)).toBeNull();
  });

  it("amostra insuficiente (<5 com alcance) → null", () => {
    const posts = [
      post("a", 100),
      post("b", 5000),
      post("sem-reach", null),
      post("", 9000), // caption vazia não conta
    ];
    expect(detectOutlierTemplate(posts)).toBeNull();
  });

  it("reach null/0 e caption vazia ficam fora da amostra", () => {
    const posts = [
      post("outlier real", 30000),
      post("a", 1000),
      post("b", 1000),
      post("c", 1000),
      post("d", 1000),
      post("zerado", 0),
      post("nulo", null),
    ];
    const t = detectOutlierTemplate(posts)!;
    expect(t.hook).toBe("outlier real");
  });
});

describe("mediana POR FORMATO + pisos absolutos (review M-141)", () => {
  it("reel compara com mediana de REELS, não com a mediana mista", () => {
    // Legado image-heavy com alcance baixo NÃO infla o ratio do reel:
    // reels [1000,1100,1200,1300,2800] → mediana 1200, top 2800 = 2,3x → null.
    const posts = [
      post("r1", 1000), post("r2", 1100), post("r3", 1200),
      post("r4", 1300), post("top reel", 2800),
      // imagens fracas que puxariam a mediana MISTA pra baixo:
      post("i1", 100, "image"), post("i2", 120, "image"), post("i3", 90, "image"),
      post("i4", 110, "image"), post("i5", 95, "image"),
    ];
    expect(detectOutlierTemplate(posts)).toBeNull();
  });

  it("piso absoluto: conta recém-criada (alcances minúsculos) não fabrica série", () => {
    // ratio 4,5x mas top < 300 de alcance → sinal sem valor → null.
    const posts = [
      post("a", 20), post("b", 20), post("c", 20), post("d", 20), post("top", 90),
    ];
    expect(detectOutlierTemplate(posts)).toBeNull();
  });
});

describe("hasEpisodeMarker (review M-141 — cooldown de série)", () => {
  it("detecta os marcadores de episódio", () => {
    expect(hasEpisodeMarker("Como você resolveria isso? #2")).toBe(true);
    expect(hasEpisodeMarker("IAs grátis — parte 3")).toBe(true);
    expect(hasEpisodeMarker("Episódio 4: o teste final")).toBe(true);
  });
  it("gancho comum não dispara", () => {
    expect(hasEpisodeMarker("5 IAs grátis que substituem apps pagos")).toBe(false);
    expect(hasEpisodeMarker("O Gemini 3 chegou")).toBe(false);
  });
});

describe("formatSeriesDirective (M-141)", () => {
  it("PONTE reel→video: outlier de reel fala 'video' pro gerador (review M-141)", () => {
    const d = formatSeriesDirective({
      hook: "IA jogando xadrez sozinha",
      format: "reel",
      pillar: null,
      ratio: 12,
    });
    // O gerador é forçado a emitir "video" — a diretiva usa o MESMO vocabulário
    // (sem a ponte, o modelo lia 'same format reel... else ignore' e ignorava).
    expect(d).toContain('same format "video"');
    expect(d).not.toContain('same format "reel"');
    expect(d).toContain("narrated reel");
  });

  it("manda CONTINUAR a numeração vista no recent_content (nunca reiniciar)", () => {
    const d = formatSeriesDirective({
      hook: "x", format: "carousel", pillar: null, ratio: 5,
    });
    expect(d).toMatch(/CONTINUE the numbering/i);
    expect(d).toMatch(/never restart/i);
  });

  it("monta a diretiva com gancho, formato, ratio e a regra de NUNCA copiar", () => {
    const d = formatSeriesDirective({
      hook: "5 IAs GRÁTIS que substituem apps pagos",
      format: "carousel",
      pillar: "ferramentas",
      ratio: 8.2,
    });
    expect(d).toContain("<series_directive>");
    expect(d).toContain("</series_directive>");
    expect(d).toContain("5 IAs GRÁTIS que substituem apps pagos");
    expect(d).toContain("8.2x");
    expect(d).toContain("NUMBERED SERIES");
    expect(d).toMatch(/NEVER copy the text/i);
    // formato diferente do slot → o gerador deve ignorar a diretiva
    expect(d).toMatch(/different format, ignore/i);
  });
});
