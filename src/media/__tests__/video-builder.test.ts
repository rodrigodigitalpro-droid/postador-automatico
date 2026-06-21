import { describe, it, expect } from "vitest";
import {
  buildSubtitleFilters,
  buildRedHookFilters,
  toRedHook,
  wrapRedHookLines,
  sfxTimeline,
  buildSfxLayers,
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

// ============================================================
// SFX SINTÉTICOS (M-54) — testes determinísticos e puros (sem ffmpeg)
// ============================================================

describe("SFX sintéticos (M-54)", () => {
  describe("sfxTimeline", () => {
    it("deriva cutsSec, totalSec e ctaStartSec a partir de 4 segmentos", () => {
      const segments: NarrationSegment[] = [
        seg("hook", 3000),
        seg("ponto 1", 4000),
        seg("ponto 2", 4000),
        seg("cta", 6000),
      ];
      const { cutsSec, totalSec, ctaStartSec } = sfxTimeline(segments);
      expect(cutsSec).toEqual([3, 7, 11]);
      expect(totalSec).toBe(17);
      expect(ctaStartSec).toBe(11);
    });

    it("segmento único: cutsSec vazio e ctaStartSec = 0", () => {
      const segments: NarrationSegment[] = [seg("único", 5000)];
      const { cutsSec, totalSec, ctaStartSec } = sfxTimeline(segments);
      expect(cutsSec).toEqual([]);
      expect(totalSec).toBe(5);
      expect(ctaStartSec).toBe(0);
    });
  });

  describe("buildSfxLayers", () => {
    const cuts = [3, 7, 11];
    const total = 17;
    const cta = 11;

    it("retorna impacto (sfx0) + 1 whoosh por corte válido + 1 riser", () => {
      const { mixLabels } = buildSfxLayers(cuts, total, cta);
      // sfx0 = impacto; sfx1, sfx2, sfx3 = whooshes (3 cortes válidos); sfx4 = riser
      expect(mixLabels.length).toBe(5);
    });

    it("cada source contém adelay= (posicionamento no tempo)", () => {
      const { sources } = buildSfxLayers(cuts, total, cta);
      for (const src of sources) {
        expect(src).toContain("adelay=");
      }
    });

    it("impacto (sfx0) contém senoide 90Hz e adelay=200|200", () => {
      const { sources } = buildSfxLayers(cuts, total, cta);
      const impact = sources[0];
      expect(impact).toContain("sin(2*PI*90*t)");
      expect(impact).toContain("adelay=200|200");
    });

    it("riser contém adelay com delay ≈ (ctaStartSec - 0.6) * 1000 = 10400ms", () => {
      const { sources, mixLabels } = buildSfxLayers(cuts, total, cta);
      // Último label = riser
      const riserLabel = mixLabels[mixLabels.length - 1];
      const riserSrc = sources.find((s) => s.includes(`[${riserLabel}]`));
      expect(riserSrc).toBeDefined();
      // riserStart = max(0.2, 11 - 0.6) = 10.4  →  delayMs = 10400
      expect(riserSrc).toContain("adelay=10400|10400");
    });

    it("descarta cortes fora da janela (≤0.3 ou ≥ total-0.2)", () => {
      // corte 0.1 (≤0.3) e 16.9 (≥ 17-0.2=16.8) devem ser ignorados
      const { mixLabels } = buildSfxLayers([0.1, 5, 16.9], 17, 11);
      // impacto + 1 whoosh válido (cut=5) + riser = 3
      expect(mixLabels.length).toBe(3);
    });
  });
});
