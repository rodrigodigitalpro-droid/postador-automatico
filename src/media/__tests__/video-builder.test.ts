import { describe, it, expect } from "vitest";
import { buildSubtitleFilters } from "../video-builder.js";
import type { NarrationSegment } from "../tts-generator.js";

function seg(text: string, durationMs: number): NarrationSegment {
  return { text, audioBuffer: Buffer.alloc(0), durationMs };
}

describe("buildSubtitleFilters (legendas animadas karaoke)", () => {
  it("gera ao menos um drawtext por segmento", () => {
    const filters = buildSubtitleFilters([
      seg("Ola mundo", 2000),
      seg("Segundo slide aqui", 2000),
    ]);
    const count = (filters.match(/drawtext=/g) || []).length;
    // 2 segmentos, cada um com >= 1 chunk
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it("quebra o texto em chunks curtos (palavra-a-palavra)", () => {
    // 6 palavras com chunk de 3 => 2 chunks => 2 drawtext
    const filters = buildSubtitleFilters([
      seg("um dois tres quatro cinco seis", 3000),
    ]);
    const count = (filters.match(/drawtext=/g) || []).length;
    expect(count).toBe(2);
  });

  it("escapa virgulas no texto (CRITICO — senao quebra o -vf inteiro)", () => {
    const filters = buildSubtitleFilters([seg("Ola, tudo bem?", 2000)]);
    // A virgula do texto deve estar escapada como \, e nunca aparecer crua dentro do text='...'
    expect(filters).toContain("Ola\\, tudo");
    // Garante que nao ha virgula nao-escapada dentro do conteudo do texto
    expect(filters).not.toContain("text='Ola, tudo");
  });

  it("escapa aspas simples, dois pontos e barras", () => {
    const filters = buildSubtitleFilters([seg("a'b c:d e\\f", 2000)]);
    expect(filters).toContain("\\'");
    expect(filters).toContain("\\:");
    expect(filters).toContain("\\\\");
  });

  it("escapa as virgulas do between(t,a,b) do enable", () => {
    const filters = buildSubtitleFilters([seg("teste rapido", 2000)]);
    expect(filters).toMatch(/enable='between\(t\\,[\d.]+\\,[\d.]+\)'/);
  });

  it("mantem os chunks dentro da janela de tempo do segmento", () => {
    // Segmento 1: 0-2s, Segmento 2: 2-5s
    const filters = buildSubtitleFilters([
      seg("um dois tres", 2000),
      seg("quatro cinco seis", 3000),
    ]);
    const times = [...filters.matchAll(/between\(t\\,([\d.]+)\\,([\d.]+)\)/g)];
    expect(times.length).toBeGreaterThan(0);
    for (const m of times) {
      const start = parseFloat(m[1]);
      const end = parseFloat(m[2]);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(5.0001);
      expect(end).toBeGreaterThanOrEqual(start);
    }
  });

  it("usa visual premium (fonte grande + caixa de fundo)", () => {
    const filters = buildSubtitleFilters([seg("ola", 1000)]);
    expect(filters).toContain("fontsize=68");
    expect(filters).toContain("box=1");
    expect(filters).toContain("boxcolor=black@0.6");
  });

  it("nao trunca textos longos em 60 chars (chunking resolve)", () => {
    const longText =
      "Esta e uma frase bastante longa que antigamente seria truncada em sessenta caracteres mas agora vira varios chunks";
    const filters = buildSubtitleFilters([seg(longText, 4000)]);
    // Nenhuma reticencia de truncamento
    expect(filters).not.toContain("...");
    // A ultima palavra deve aparecer em algum chunk
    expect(filters).toContain("chunks");
  });
});
