import { describe, it, expect } from "vitest";
import {
  buildSubtitleFilters,
  buildRedHookFilters,
  toRedHook,
  wrapRedHookLines,
  sfxTimeline,
  sfxTimelineFromEdl,
  buildSfxLayers,
  buildKaraokeCaptionFilters,
  buildContinuousTalkingHeadGraph,
  planTalkingHeadEdl,
  kenBurnsVideoClause,
  hookFraseFromWords,
  type TranscribedWord,
} from "../video-builder.js";
import type { NarrationSegment } from "../tts-generator.js";

/** Extrai os pares [start,end] de cada `enable='between(t,a,b)'` do filtergraph. */
function captionWindows(filters: string): Array<[number, number]> {
  return [...filters.matchAll(/between\(t\\,([\d.]+)\\,([\d.]+)\)/g)].map(
    (m) => [parseFloat(m[1]), parseFloat(m[2])] as [number, number]
  );
}

function word(w: string, start: number, end: number): TranscribedWord {
  return { word: w, start, end };
}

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

// ============================================================
// PASSO 1 — Legenda karaokê: janelas MUTUAMENTE EXCLUSIVAS (anti-sobreposição)
// ============================================================

describe("buildKaraokeCaptionFilters — clamp anti-sobreposição (PASSO 1)", () => {
  it("nenhuma janela between() se intersecta, mesmo com timestamps SOBREPOSTOS", () => {
    // Words com timestamps que o Gemini às vezes entrega cruzados: o end de uma
    // palavra ultrapassa o start da próxima. Sem clamp, dois chunks ficariam na
    // tela ao mesmo tempo. 9 palavras → 3 chunks de 3.
    const words: TranscribedWord[] = [
      word("um", 0.0, 1.2), // end 1.2 > start do próximo (1.0)
      word("dois", 1.0, 2.1),
      word("três", 2.0, 3.5), // end do chunk 1 = 3.5
      word("quatro", 3.0, 4.0), // start do chunk 2 = 3.0 < 3.5 (cruzamento!)
      word("cinco", 3.8, 5.0),
      word("seis", 4.5, 6.2), // end do chunk 2 = 6.2
      word("sete", 5.5, 7.0), // start do chunk 3 = 5.5 < 6.2 (cruzamento!)
      word("oito", 6.5, 8.0),
      word("nove", 7.5, 9.0),
    ];
    const wins = captionWindows(buildKaraokeCaptionFilters(words));
    // M-80: "quatro" (≥6 letras) vira chunk de KEYWORD próprio → 4 janelas (3 de
    // palavra + 1 de keyword). O que este teste garante é a EXCLUSÃO MÚTUA abaixo.
    expect(wins.length).toBe(4);
    // Cada janela é válida (end > start).
    for (const [s, e] of wins) expect(e).toBeGreaterThan(s);
    // Ordenadas por start e SEM interseção: end[i] <= start[i+1].
    const sorted = [...wins].sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const endI = sorted[i][1];
      const startNext = sorted[i + 1][0];
      expect(endI).toBeLessThanOrEqual(startNext + 1e-6);
    }
  });

  it("clampa o end exatamente ao start do próximo chunk", () => {
    // chunk1 = [um dois três] start 0, raw end 5 (exagerado) → clamp a 3 (start
    // do chunk2). chunk2 = [quatro] start 3.
    const words: TranscribedWord[] = [
      word("um", 0.0, 1.0),
      word("dois", 1.0, 2.0),
      word("três", 2.0, 5.0), // raw end 5 > 3 (start do próximo chunk)
      word("quatro.", 3.0, 4.0),
    ];
    const wins = captionWindows(buildKaraokeCaptionFilters(words));
    expect(wins.length).toBe(2);
    // 1ª janela termina em 3.0 (start do chunk 2), não 5.0.
    expect(wins[0][1]).toBeCloseTo(3.0, 3);
  });

  it("guarda contra janela vazia/invertida (rawEnd <= start) sem invadir o próximo", () => {
    // chunk1 termina em 2 mas o start do chunk1 é 2 (zero-width) → usa um mínimo
    // sem ultrapassar o start do próximo chunk.
    const words: TranscribedWord[] = [
      word("um", 2.0, 2.0),
      word("dois", 2.0, 2.0),
      word("três", 2.0, 2.0), // chunk1: start=end=2 (degenerado)
      word("quatro", 2.1, 3.0), // chunk2 começa em 2.1
    ];
    const wins = captionWindows(buildKaraokeCaptionFilters(words));
    expect(wins[0][1]).toBeGreaterThan(wins[0][0]); // não-vazia
    expect(wins[0][1]).toBeLessThanOrEqual(2.1 + 1e-6); // não invade o próximo
  });
});

// ============================================================
// PASSO 2 — Filtergraph de TIMELINE CONTÍNUA (base + overlays)
// ============================================================

describe("buildContinuousTalkingHeadGraph — base + overlays (PASSO 2)", () => {
  const segs = [
    { mode: "face" as const, t0: 0, t1: 3 },
    { mode: "split" as const, t0: 3, t1: 6, brollIndex: 0 },
    { mode: "full" as const, t0: 6, t1: 9, brollIndex: 1 },
    { mode: "pip" as const, t0: 9, t1: 12, brollIndex: 2 },
    { mode: "face" as const, t0: 12, t1: 15 },
  ];
  const words: TranscribedWord[] = [
    word("rosto", 0, 1),
    word("falando.", 1, 2.5),
  ];

  it("cria uma BASE contínua do rosto SEM trim/concat", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words);
    const joined = g.join(";");
    expect(joined).toContain("[base]");
    // Não pode haver trim de segmento nem concat de vídeo (origem do drift).
    expect(joined).not.toContain("concat=");
    expect(joined).not.toMatch(/trim=/);
  });

  it("faz split do rosto = 1 base + 1 por split + 1 por pip", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words);
    // 1 split + 1 pip = 2 cópias + base = 3 streams.
    expect(g[0]).toContain("[0:v]split=3");
  });

  it("segmentos face NÃO geram overlay (a base já cobre)", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words).join(";");
    // overlays existem só para split/full/pip → comp1, comp2, comp3 (não comp0/comp4).
    expect(g).toContain("[comp1]");
    expect(g).toContain("[comp2]");
    expect(g).toContain("[comp3]");
    expect(g).not.toContain("[comp0]");
    expect(g).not.toContain("[comp4]");
  });

  it("cada overlay de b-roll é gateado por enable=between(t,t0,t1) no relógio da base", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words).join(";");
    // split em 3-6, full em 6-9, pip em 9-12.
    expect(g).toMatch(/overlay=0:0:enable='between\(t\\,3.000\\,6.000\)'/);
    expect(g).toMatch(/overlay=0:0:enable='between\(t\\,6.000\\,9.000\)'/);
    expect(g).toMatch(/overlay=0:0:enable='between\(t\\,9.000\\,12.000\)'/);
  });

  it("desloca o PTS do b-roll para t0 (still posicionado na janela)", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words).join(";");
    expect(g).toContain("setpts=PTS-STARTPTS+3.000/TB"); // split top
    expect(g).toContain("setpts=PTS-STARTPTS+6.000/TB"); // full
    expect(g).toContain("setpts=PTS-STARTPTS+9.000/TB"); // pip bg
  });

  it("split: b-roll em cima (overlay 0:0) + rosto embaixo (overlay 0:960) + divisória", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words).join(";");
    expect(g).toContain("overlay=0:960"); // rosto na metade de baixo
    expect(g).toContain("drawbox=x=0:y=958:w=1080:h=4:color=white@0.85");
  });

  it("pip: avatar pequeno do rosto com borda no canto (overlay 48:1090)", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words).join(";");
    expect(g).toContain("pad=440:774:5:5:white");
    expect(g).toContain("overlay=48:1090");
  });

  it("termina em [vout] com a legenda aplicada sobre a composição", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words);
    expect(g[g.length - 1]).toContain("[vout]");
    expect(g[g.length - 1]).toContain("drawtext");
  });

  it("EDL só com face: base sem overlays, vout direto da base", () => {
    const faceOnly = [
      { mode: "face" as const, t0: 0, t1: 5 },
      { mode: "face" as const, t0: 5, t1: 10 },
    ];
    const g = buildContinuousTalkingHeadGraph(faceOnly, words);
    const joined = g.join(";");
    expect(g[0]).toContain("[0:v]null[face0]"); // 1 stream só (base)
    expect(joined).not.toContain("[comp");
  });

  it("integra com planTalkingHeadEdl real (sem b-roll → tudo face)", () => {
    const realWords: TranscribedWord[] = Array.from({ length: 20 }, (_, i) =>
      word(`palavra${i}.`, i * 1.5, i * 1.5 + 1.2)
    );
    const edl = planTalkingHeadEdl(realWords, 30, 0);
    const g = buildContinuousTalkingHeadGraph(edl, realWords);
    expect(g.join(";")).toContain("[base]");
    expect(g[g.length - 1]).toContain("[vout]");
  });
});

// ============================================================
// F1.B — KEN BURNS sutil no rosto (kenBurnsVideoClause) + sua aplicação na BASE
// ============================================================

describe("kenBurnsVideoClause (F1.B — zoom sutil sobre VÍDEO)", () => {
  it("usa zoompan d=1 (1 frame de saída por frame de entrada → segue o relógio)", () => {
    const clause = kenBurnsVideoClause(1080, 1920);
    expect(clause).toContain("zoompan=");
    expect(clause).toContain("d=1:");
  });

  it("renderiza na resolução-alvo (s=1080x1920)", () => {
    expect(kenBurnsVideoClause(1080, 1920)).toContain("s=1080x1920");
    expect(kenBurnsVideoClause(1080, 960)).toContain("s=1080x960");
  });

  it("upscale 2x ANTES do zoompan (mata o jitter sub-pixel)", () => {
    // 1080*2=2160, 1920*2=3840
    expect(kenBurnsVideoClause(1080, 1920)).toContain("scale=2160:3840");
  });

  it("amplitude SUTIL (≤1.08): delta de zoom = 0.08 por padrão", () => {
    const clause = kenBurnsVideoClause(1080, 1920);
    // z='1+0.0800*(...)' → no pico do cosseno (osc=1) zoom = 1.08.
    expect(clause).toContain("1+0.0800*");
  });

  it("oscila por cosseno começando em 1.0 (sem snap ao reiniciar o ciclo)", () => {
    // 0.5-0.5*cos(...) vale 0 em t=0 → zoom=1.0 no início de cada ciclo.
    expect(kenBurnsVideoClause(1080, 1920)).toContain("0.5-0.5*cos(");
  });

  it("NÃO mexe em PTS (zero setpts → não reintroduz drift)", () => {
    expect(kenBurnsVideoClause(1080, 1920)).not.toContain("setpts");
  });

  it("amplitude/ciclo parametrizáveis", () => {
    const clause = kenBurnsVideoClause(1080, 1920, 1.05, 6, 30);
    expect(clause).toContain("1+0.0500*");
    expect(clause).toContain(")/6)"); // cycleSec=6 no denominador do cosseno
  });
});

describe("buildContinuousTalkingHeadGraph — BASE com Ken Burns (F1.B)", () => {
  const words: TranscribedWord[] = [word("rosto", 0, 1), word("falando.", 1, 2.5)];

  it("a BASE do rosto recebe o zoompan Ken Burns a 1080x1920", () => {
    const g = buildContinuousTalkingHeadGraph(
      [{ mode: "face" as const, t0: 0, t1: 5 }],
      words
    );
    const base = g.find((c) => c.includes("[base]"))!;
    expect(base).toContain("zoompan=");
    expect(base).toContain("d=1:");
    expect(base).toContain("s=1080x1920");
  });

  it("Ken Burns na base NÃO usa setpts (drift continua morto)", () => {
    const g = buildContinuousTalkingHeadGraph(
      [{ mode: "face" as const, t0: 0, t1: 5 }],
      words
    );
    const base = g.find((c) => c.includes("[base]"))!;
    expect(base).not.toContain("setpts");
  });
});

// ============================================================
// F1.B — HOOK VERMELHO no FIM da cadeia do talking-head
// ============================================================

describe("buildContinuousTalkingHeadGraph — HOOK VERMELHO (F1.B)", () => {
  const segs = [
    { mode: "face" as const, t0: 0, t1: 3 },
    { mode: "split" as const, t0: 3, t1: 6, brollIndex: 0 },
    { mode: "face" as const, t0: 6, t1: 9 },
  ];
  const words: TranscribedWord[] = [word("anota", 0, 0.5), word("isso.", 0.5, 1)];

  it("injeta a tarja vermelha (boxcolor=red@0.9) no fim quando há hookFrase", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words, "anota estas 7 ias");
    const vout = g[g.length - 1];
    expect(vout).toContain("[vout]");
    expect(vout).toContain("boxcolor=red@0.9");
    // visível entre 0.2 e 3.0s
    expect(vout).toMatch(/between\(t\\,0.2\\,3\)/);
  });

  it("hook no terço superior (y≈20%) e legenda separada (y≈80%) — sem colisão", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words, "anota estas 7 ias");
    const vout = g[g.length - 1];
    expect(vout).toContain("y=h*0.20"); // tarja do hook
    expect(vout).toContain("y=h*0.80"); // legenda (modo face)
  });

  it("hookFrase vazia/ausente → SEM tarja vermelha (fallback gracioso)", () => {
    const semHook = buildContinuousTalkingHeadGraph(segs, words);
    expect(semHook[semHook.length - 1]).not.toContain("boxcolor=red");
    const vazio = buildContinuousTalkingHeadGraph(segs, words, "");
    expect(vazio[vazio.length - 1]).not.toContain("boxcolor=red");
  });

  it("a legenda karaokê continua presente junto do hook", () => {
    const g = buildContinuousTalkingHeadGraph(segs, words, "anota estas 7 ias");
    const vout = g[g.length - 1];
    // M-80 — a legenda do talking-head agora é BRANCA (régua diegoalmeida.ia),
    // não mais amarela. Provamos que a karaokê (sombra própria, shadowx=3)
    // coexiste com a tarja vermelha do hook (boxcolor=red).
    expect(vout).toContain("shadowx=3"); // legenda karaokê presente
    expect(vout).toContain("fontcolor=white"); // legenda branca
    expect(vout).toContain("boxcolor=red"); // tarja do hook presente
  });
});

// ============================================================
// F1.B — derivação da hookFrase das primeiras palavras transcritas
// ============================================================

describe("hookFraseFromWords (F1.B)", () => {
  it("junta as primeiras ~7 palavras da transcrição", () => {
    const words: TranscribedWord[] = [
      word("você", 0, 0.3),
      word("está", 0.3, 0.6),
      word("usando", 0.6, 0.9),
      word("inteligência", 0.9, 1.2),
      word("artificial", 1.2, 1.5),
      word("do", 1.5, 1.7),
      word("jeito", 1.7, 2.0),
      word("errado", 2.0, 2.3), // 8ª palavra → fora do corte de 7
    ];
    expect(hookFraseFromWords(words)).toBe(
      "você está usando inteligência artificial do jeito"
    );
  });

  it("respeita um count customizado", () => {
    const words: TranscribedWord[] = [
      word("anota", 0, 0.3),
      word("estas", 0.3, 0.6),
      word("dicas", 0.6, 0.9),
      word("agora", 0.9, 1.2),
    ];
    expect(hookFraseFromWords(words, 3)).toBe("anota estas dicas");
  });

  it("words vazio/nulo → string vazia (sem hook)", () => {
    expect(hookFraseFromWords([])).toBe("");
    expect(hookFraseFromWords(null)).toBe("");
    expect(hookFraseFromWords(undefined)).toBe("");
  });

  it("o resultado, normalizado por toRedHook, vira hook CAIXA ALTA sem pontuação", () => {
    const frase = hookFraseFromWords([
      word("Você", 0, 0.3),
      word("precisa", 0.3, 0.6),
      word("ver", 0.6, 0.9),
      word("isso!", 0.9, 1.2),
    ]);
    expect(toRedHook(frase)).toBe("VOCÊ PRECISA VER ISSO");
  });
});

// ============================================================
// F1.B — sfxTimelineFromEdl: timeline de SFX a partir da EDL (ThSegment)
// ============================================================

describe("sfxTimelineFromEdl (F1.B)", () => {
  it("cutsSec = t0 dos blocos com i>0; totalSec = t1 do último; ctaStartSec = t0 do último", () => {
    const edl = [
      { mode: "face" as const, t0: 0, t1: 3 },
      { mode: "split" as const, t0: 3, t1: 7, brollIndex: 0 },
      { mode: "full" as const, t0: 7, t1: 11, brollIndex: 1 },
      { mode: "face" as const, t0: 11, t1: 17 },
    ];
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl(edl);
    expect(cutsSec).toEqual([3, 7, 11]);
    expect(totalSec).toBe(17);
    expect(ctaStartSec).toBe(11);
  });

  it("bloco único: cutsSec vazio, ctaStartSec = t0 do único, totalSec = t1", () => {
    const edl = [{ mode: "face" as const, t0: 0, t1: 8 }];
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl(edl);
    expect(cutsSec).toEqual([]);
    expect(totalSec).toBe(8);
    expect(ctaStartSec).toBe(0);
  });

  it("EDL vazia → zeros (applyReelSfx degrada graciosamente)", () => {
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl([]);
    expect(cutsSec).toEqual([]);
    expect(totalSec).toBe(0);
    expect(ctaStartSec).toBe(0);
  });

  it("integra com planTalkingHeadEdl real (cortes batem com as fronteiras dos blocos)", () => {
    const realWords: TranscribedWord[] = Array.from({ length: 20 }, (_, i) =>
      word(`palavra${i}.`, i * 1.5, i * 1.5 + 1.2)
    );
    const edl = planTalkingHeadEdl(realWords, 30, 3);
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl(edl);
    // cada corte = t0 de um bloco i>0; total = t1 do último; cta = t0 do último.
    expect(cutsSec).toEqual(edl.slice(1).map((s) => s.t0));
    expect(totalSec).toBe(edl[edl.length - 1].t1);
    expect(ctaStartSec).toBe(edl[edl.length - 1].t0);
  });

  it("o resultado alimenta buildSfxLayers (impacto + whooshes + riser)", () => {
    const edl = [
      { mode: "face" as const, t0: 0, t1: 3 },
      { mode: "split" as const, t0: 3, t1: 7, brollIndex: 0 },
      { mode: "full" as const, t0: 7, t1: 11, brollIndex: 1 },
      { mode: "face" as const, t0: 11, t1: 17 },
    ];
    const { cutsSec, totalSec, ctaStartSec } = sfxTimelineFromEdl(edl);
    // cutsSec = [3, 7, 11]; total = 17; cta = 11.
    const { mixLabels } = buildSfxLayers(cutsSec, totalSec, ctaStartSec);
    // impacto (sfx0) + 3 whooshes (cortes 3/7/11, todos válidos) + riser = 5
    expect(mixLabels.length).toBe(5);
  });
});
