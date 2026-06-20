import { describe, it, expect } from "vitest";
import {
  buildSubtitleFilters,
  buildRedHookFilters,
  toRedHook,
  wrapRedHookLines,
} from "../video-builder.js";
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
    // (legenda agora é CAIXA ALTA — M-54)
    expect(filters).toContain("OLA\\, TUDO");
    // Garante que nao ha virgula nao-escapada dentro do conteudo do texto
    expect(filters).not.toContain("text='OLA, TUDO");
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

  it("usa legenda amarela karaokê CAIXA ALTA sem caixa (M-54)", () => {
    const filters = buildSubtitleFilters([seg("ola mundo", 1000)]);
    // amarelo 0xFFE500 + fonte grande bold + contorno preto + sombra
    expect(filters).toContain("fontsize=56");
    expect(filters).toContain("fontcolor=0xFFE500");
    expect(filters).toContain("borderw=6");
    expect(filters).toContain("shadowcolor=black@0.55");
    // CAIXA ALTA (texto upper) e SEM box de fundo
    expect(filters).toContain("text='OLA MUNDO'");
    expect(filters).not.toContain("box=1");
  });

  it("nao trunca textos longos em 60 chars (chunking resolve)", () => {
    const longText =
      "Esta e uma frase bastante longa que antigamente seria truncada em sessenta caracteres mas agora vira varios chunks";
    const filters = buildSubtitleFilters([seg(longText, 4000)]);
    // Nenhuma reticencia de truncamento
    expect(filters).not.toContain("...");
    // A ultima palavra deve aparecer em algum chunk (legenda agora é CAIXA ALTA — M-54)
    expect(filters).toContain("CHUNKS");
  });
});

describe("buildRedHookFilters (TARJA VERMELHA do hook — M-54)", () => {
  it("renderiza tarja vermelha com texto branco caixa-alta nos 0-3s", () => {
    const f = buildRedHookFilters("anota estas 7 ias gratuitas");
    expect(f).toContain("boxcolor=red@0.9");
    expect(f).toContain("box=1");
    expect(f).toContain("fontcolor=white");
    // CAIXA ALTA
    expect(f).toContain("ANOTA");
    expect(f).not.toContain("anota");
    // visível entre 0.2s e 3.0s
    expect(f).toMatch(/between\(t\\,0.2\\,3\)/);
  });

  it("retorna string vazia para hook vazio/nulo (fallback fica com o chamador)", () => {
    expect(buildRedHookFilters("")).toBe("");
    expect(buildRedHookFilters(null)).toBe("");
    expect(buildRedHookFilters("   ")).toBe("");
  });

  it("toRedHook normaliza: caixa alta, sem pontuação final, espaços colapsados", () => {
    expect(toRedHook("  Você está   usando errado! ")).toBe(
      "VOCÊ ESTÁ USANDO ERRADO"
    );
    expect(toRedHook("")).toBeNull();
    expect(toRedHook(null)).toBeNull();
  });

  it("wrapRedHookLines quebra em no máximo 3 linhas", () => {
    const lines = wrapRedHookLines(
      "ESTA E UMA FRASE BEM LONGA QUE PRECISA QUEBRAR EM VARIAS LINHAS DIFERENTES"
    );
    expect(lines.length).toBeLessThanOrEqual(3);
    expect(lines.length).toBeGreaterThan(0);
  });
});
