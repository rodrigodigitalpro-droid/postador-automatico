// src/media/__tests__/speech-check.test.ts
//
// Fase 14 (2b) — parte PURA do detector de fala local: leitura da saída do
// detect_speech.py, classificação do clipe e a matriz da legenda.
//
// ── O QUE FOI MEDIDO (01/12/2026, silero-vad 6.3, onnxruntime 1.25.1) ──────
// Áudio de dois reels publicados da conta + sintéticos do ffmpeg, pelo harness
// _speech-check.harness.test.ts:
//   reel com fala em inglês (24/11) — 71,264 s de fala em 82,944 s (85,9% das
//     janelas), p_max 1,00, maior sequência 5,824 s → "fala";
//   reel só com música (28/11)      — 0,0 s, p_max 0,0551 → "sem-fala";
//   silêncio / tom de 440 Hz / ruído rosa — 0,0 s, p_max 0,039 / 0,231 / 0,06 a
//     0,21 (o ruído muda a cada geração);
//   vídeo sem faixa de áudio        — a extração não sai e a sonda diz "nao".
// As réguas (3 s; 1,0 s e 0,6) vêm dos 16 reels da especificação da Fase 14.
//
// Nada aqui roda Python nem ffmpeg: o CI só instala Pillow.
import { describe, it, expect } from "vitest";
import {
  classifySpeech,
  decideSubtitleVerdict,
  formatSpeechMeasure,
  parseSpeechDetectorOutput,
  resolveAudioExtraction,
  speechIntervalsForPrompt,
  NO_SPEECH_MAX_P,
  NO_SPEECH_MAX_SECONDS,
  PROMPT_MAX_INTERVALS,
  SPEECH_MIN_SECONDS,
  type AudioExtraction,
  type SpeechClass,
  type SpeechMeasure,
  type SubtitleStep,
  type TranscriptionKind,
} from "../speech-check.js";

/** Saída REAL do detect_speech.py para o reel com fala em inglês (24/11/2026). */
const SAIDA_FALA =
  '{"speech_seconds": 71.264, "ratio": 0.8592, "longest_run": 5.824, "p_max": 1.0, ' +
  '"segments": [[0.13, 3.04], [3.46, 13.5], [13.89, 20.67], [21.22, 38.5], [38.85, 44.9], ' +
  "[45.25, 55.33], [55.65, 58.3], [58.85, 72.45], [72.9, 76.48], [76.99, 78.5], [79.36, 79.97]], " +
  '"duration": 82.944, "ok": true, "elapsed_ms": 767}';
/** Saída REAL para o reel só com música (28/11/2026). */
const SAIDA_MUSICA =
  '{"speech_seconds": 0.0, "ratio": 0.0, "longest_run": 0.0, "p_max": 0.0551, "segments": [], ' +
  '"duration": 59.157, "ok": true, "elapsed_ms": 551}';

const medida = (speechSeconds: number, pMax: number): SpeechMeasure => ({
  speechSeconds,
  ratio: 0,
  longestRun: 0,
  pMax,
  segments: [],
});

describe("fase 14 (2b) — parseSpeechDetectorOutput", () => {
  it("lê a saída real do detector (reel com fala)", () => {
    const r = parseSpeechDetectorOutput(SAIDA_FALA);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.medida.speechSeconds).toBe(71.264);
    expect(r.medida.ratio).toBe(0.8592);
    expect(r.medida.longestRun).toBe(5.824);
    expect(r.medida.pMax).toBe(1);
    expect(r.medida.segments).toHaveLength(11);
    expect(r.medida.segments[0]).toEqual({ start: 0.13, end: 3.04 });
    expect(r.medida.segments[10]).toEqual({ start: 79.36, end: 79.97 });
  });

  it("lê a saída real do detector (reel só com música): zero trechos", () => {
    expect(parseSpeechDetectorOutput(SAIDA_MUSICA)).toEqual({
      ok: true,
      medida: { speechSeconds: 0, ratio: 0, longestRun: 0, pMax: 0.0551, segments: [] },
    });
  });

  it("vale a ÚLTIMA linha não vazia (aviso de biblioteca antes não estraga)", () => {
    const r = parseSpeechDetectorOutput(`aviso qualquer do onnxruntime\r\n${SAIDA_MUSICA}\r\n\r\n`);
    expect(r.ok).toBe(true);
  });

  it("erro do script ({ok:false}) sobe com o motivo", () => {
    expect(
      parseSpeechDetectorOutput('{"ok": false, "error": "onnxruntime/numpy indisponivel: No module"}')
    ).toEqual({ ok: false, erro: "onnxruntime/numpy indisponivel: No module" });
  });

  it.each([
    ["vazio", ""],
    ["só espaços", "  \n \n"],
    ["não é JSON", "Traceback (most recent call last):"],
    ["JSON que não é objeto", "[1, 2]"],
    ["sem o campo ok", '{"speech_seconds": 1, "ratio": 0, "longest_run": 0, "p_max": 0, "segments": []}'],
    ["campo faltando", '{"ok": true, "speech_seconds": 1, "ratio": 0, "p_max": 0, "segments": []}'],
    ["número como texto", '{"ok": true, "speech_seconds": "1", "ratio": 0, "longest_run": 0, "p_max": 0, "segments": []}'],
    ["fala negativa", '{"ok": true, "speech_seconds": -1, "ratio": 0, "longest_run": 0, "p_max": 0, "segments": []}'],
    ["sequência negativa", '{"ok": true, "speech_seconds": 1, "ratio": 0, "longest_run": -1, "p_max": 0, "segments": []}'],
    ["ratio acima de 1", '{"ok": true, "speech_seconds": 1, "ratio": 1.2, "longest_run": 0, "p_max": 0, "segments": []}'],
    ["ratio negativa", '{"ok": true, "speech_seconds": 1, "ratio": -0.1, "longest_run": 0, "p_max": 0, "segments": []}'],
    ["p_max acima de 1", '{"ok": true, "speech_seconds": 1, "ratio": 0, "longest_run": 0, "p_max": 1.5, "segments": []}'],
    ["p_max negativo", '{"ok": true, "speech_seconds": 1, "ratio": 0, "longest_run": 0, "p_max": -0.5, "segments": []}'],
    ["trecho com 3 números", '{"ok": true, "speech_seconds": 1, "ratio": 0, "longest_run": 0, "p_max": 0, "segments": [[0, 1, 2]]}'],
    ["trecho negativo", '{"ok": true, "speech_seconds": 1, "ratio": 0, "longest_run": 0, "p_max": 0, "segments": [[-1, 2]]}'],
    ["NaN (JSON inválido)", '{"ok": true, "speech_seconds": NaN, "ratio": 0, "longest_run": 0, "p_max": 0, "segments": []}'],
  ])("fora do contrato (%s) → ok:false, nunca uma medida", (_nome, saida) => {
    const r = parseSpeechDetectorOutput(saida);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erro.length).toBeGreaterThan(0);
  });

  it("trechos saem em ordem e sem os de duração zero ou invertida", () => {
    const r = parseSpeechDetectorOutput(
      '{"ok": true, "speech_seconds": 5, "ratio": 0.5, "longest_run": 2, "p_max": 0.9, ' +
        '"segments": [[10, 12], [4, 4], [8, 6], [1, 3]]}'
    );
    expect(r.ok && r.medida.segments).toEqual([
      { start: 1, end: 3 },
      { start: 10, end: 12 },
    ]);
  });
});

describe("fase 14 (2b) — classifySpeech (réguas dos 16 reels)", () => {
  it("as réguas são as da especificação", () => {
    expect(SPEECH_MIN_SECONDS).toBe(3);
    expect(NO_SPEECH_MAX_SECONDS).toBe(1);
    expect(NO_SPEECH_MAX_P).toBe(0.6);
  });

  it("amostras medidas: reel com fala → fala; só música e sintéticos → sem-fala", () => {
    const fala = parseSpeechDetectorOutput(SAIDA_FALA);
    const musica = parseSpeechDetectorOutput(SAIDA_MUSICA);
    expect(fala.ok && classifySpeech({ audio: "sim", medida: fala.medida })).toBe("fala");
    expect(musica.ok && classifySpeech({ audio: "sim", medida: musica.medida })).toBe("sem-fala");
    // silêncio, tom de 440 Hz e ruído rosa (p_max medidos; o ruído deu de 0,061 a 0,21)
    for (const pMax of [0.039, 0.2309, 0.061, 0.11, 0.21]) {
      expect(classifySpeech({ audio: "sim", medida: medida(0, pMax) })).toBe("sem-fala");
    }
  });

  it("os 16 reels da especificação caem onde a especificação diz", () => {
    // 5 com fala: 65–88% das janelas e p_max 1,00 (a fala passa muito de 3 s).
    expect(classifySpeech({ audio: "sim", medida: medida(0.65 * 30, 1) })).toBe("fala");
    // 8 só música: p_max ≤ 0,54 (quase nenhuma janela passa de 0,5).
    expect(classifySpeech({ audio: "sim", medida: medida(0.3, 0.54) })).toBe("sem-fala");
    // 1 limítrofe com 1,0 s de fala: nem "sem-fala" (exige MENOS de 1,0 s) nem "fala".
    expect(classifySpeech({ audio: "sim", medida: medida(1.0, 1) })).toBe("duvidoso");
    expect(classifySpeech({ audio: "sim", medida: medida(1.0, 0.55) })).toBe("duvidoso");
    // 2 sem faixa de áudio.
    expect(classifySpeech({ audio: "nao", medida: null })).toBe("sem-audio");
  });

  it.each<[number, number, SpeechClass]>([
    // fala = 3 s ou mais (o p_max não entra)
    [3, 1, "fala"],
    [3, 0.55, "fala"],
    [3.008, 1, "fala"],
    [300, 1, "fala"],
    [2.976, 1, "duvidoso"],
    [2.999, 0.3, "duvidoso"],
    // sem-fala = MENOS de 1,0 s E p_max ABAIXO de 0,6
    [0, 0, "sem-fala"],
    [0.992, 0.59, "sem-fala"],
    [0.992, 0.6, "duvidoso"],
    [0.032, 0.99, "duvidoso"],
    [1.0, 0.59, "duvidoso"],
    [1.024, 0.1, "duvidoso"],
    [2, 0.5, "duvidoso"],
  ])("%s s de fala com p_max %s → %s", (segundos, pMax, esperado) => {
    expect(classifySpeech({ audio: "sim", medida: medida(segundos, pMax) })).toBe(esperado);
  });

  it("sem medida: sem faixa → sem-audio; qualquer outra coisa → indeterminado", () => {
    expect(classifySpeech({ audio: "nao", medida: null })).toBe("sem-audio");
    expect(classifySpeech({ audio: "sim", medida: null })).toBe("indeterminado");
    expect(classifySpeech({ audio: "erro", medida: null })).toBe("indeterminado");
  });

  it("havendo medida, ela vale — o estado da sonda não rebaixa nem promove", () => {
    expect(classifySpeech({ audio: "erro", medida: medida(10, 1) })).toBe("fala");
    expect(classifySpeech({ audio: "nao", medida: medida(10, 1) })).toBe("fala");
    expect(classifySpeech({ audio: "erro", medida: medida(0, 0) })).toBe("sem-fala");
  });

  it("medida com número inválido → indeterminado (nunca 'sem-fala' por engano)", () => {
    expect(classifySpeech({ audio: "sim", medida: medida(NaN, 0.1) })).toBe("indeterminado");
    expect(classifySpeech({ audio: "sim", medida: medida(0, NaN) })).toBe("indeterminado");
    expect(classifySpeech({ audio: "sim", medida: medida(Infinity, 1) })).toBe("indeterminado");
  });
});

describe("fase 14 (2b) — resolveAudioExtraction", () => {
  it.each<[boolean, "sim" | "nao" | "erro" | null, AudioExtraction]>([
    [true, null, "ok"],
    [true, "nao", "ok"],
    [true, "erro", "ok"],
    [false, "sim", "falhou"],
    [false, "nao", "sem-faixa"],
    [false, "erro", "indeterminada"],
    [false, null, "indeterminada"],
  ])("extraiu=%s, faixa=%s → %s", (extraiu, faixa, esperado) => {
    expect(resolveAudioExtraction(extraiu, faixa)).toBe(esperado);
  });
});

// ── A MATRIZ ────────────────────────────────────────────────────────────────

const CLASSES: SpeechClass[] = ["sem-audio", "sem-fala", "fala", "duvidoso", "indeterminado"];
const RESPOSTAS: TranscriptionKind[] = ["legendas", "sem-fala", "falhou"];
const L: TranscriptionKind = "legendas";
const S: TranscriptionKind = "sem-fala";
const F: TranscriptionKind = "falhou";

/** Uma chamada à transcrição, como a matriz a pediu. */
type Chamada = "normal" | "com-trechos" | "pausa+normal" | "pausa+com-trechos";

/**
 * Joga a matriz contra um roteiro de respostas do Gemini (a n-ésima chamada
 * recebe a n-ésima resposta) e devolve as chamadas pedidas e o desfecho.
 */
function jogar(
  classe: SpeechClass,
  roteiro: readonly TranscriptionKind[]
): { chamadas: Chamada[]; fim: Extract<SubtitleStep, { acao: "concluir" }> } {
  const respostas: TranscriptionKind[] = [];
  const chamadas: Chamada[] = [];
  for (let guarda = 0; guarda < 10; guarda++) {
    const passo = decideSubtitleVerdict({ extracao: "ok", classe, respostas });
    if (passo.acao === "concluir") return { chamadas, fim: passo };
    chamadas.push(
      `${passo.aposPausa ? "pausa+" : ""}${passo.comTrechos ? "com-trechos" : "normal"}` as Chamada
    );
    const proxima = roteiro[respostas.length];
    if (proxima === undefined) throw new Error(`roteiro curto: ${classe} ${roteiro.join(",")}`);
    respostas.push(proxima);
  }
  throw new Error(`a matriz não terminou: ${classe} ${roteiro.join(",")}`);
}

/** Todos os roteiros de `n` respostas. */
function roteiros(n: number): TranscriptionKind[][] {
  if (n === 0) return [[]];
  return roteiros(n - 1).flatMap((r) => RESPOSTAS.map((x) => [...r, x]));
}

/**
 * A regra do M-240, escrita de novo de forma independente (era o corpo do
 * prepareTweetReelSubtitles): 1 chamada; se falhou, pausa e mais 1; vale a última.
 */
function m240(roteiro: readonly TranscriptionKind[]): { chamadas: Chamada[]; veredito: TranscriptionKind } {
  if (roteiro[0] !== "falhou") return { chamadas: ["normal"], veredito: roteiro[0] };
  return { chamadas: ["normal", "pausa+normal"], veredito: roteiro[1] };
}

describe("fase 14 (2b) — decideSubtitleVerdict: antes de qualquer transcrição", () => {
  it.each(CLASSES)("faixa de áudio existe e a extração falhou → falhou (classe %s)", (classe) => {
    expect(decideSubtitleVerdict({ extracao: "falhou", classe, respostas: [] })).toEqual({
      acao: "concluir",
      veredito: "falhou",
      causa: "extracao",
    });
  });

  it.each(CLASSES)("clipe sem faixa de áudio → sem fala, sem chamar o Gemini (classe %s)", (classe) => {
    expect(decideSubtitleVerdict({ extracao: "sem-faixa", classe, respostas: [] })).toEqual({
      acao: "concluir",
      veredito: "sem-fala",
      causa: "sem-faixa",
    });
  });

  it.each(CLASSES)("não extraiu e não deu para saber por quê → sem fala, como no M-240 (classe %s)", (classe) => {
    expect(decideSubtitleVerdict({ extracao: "indeterminada", classe, respostas: [] })).toEqual({
      acao: "concluir",
      veredito: "sem-fala",
      causa: "sem-audio-extraivel",
    });
  });

  it.each(CLASSES)(
    "com o áudio extraído, a 1ª transcrição acontece em QUALQUER classe (%s) — é o que deixa o detector rodar em paralelo",
    (classe) => {
      expect(decideSubtitleVerdict({ extracao: "ok", classe, respostas: [] })).toEqual({
        acao: "transcrever",
        comTrechos: false,
        aposPausa: false,
      });
    }
  );
});

describe("fase 14 (2b) — decideSubtitleVerdict: classe 'fala' (legenda obrigatória)", () => {
  it("legendas na 1ª → legendas", () => {
    expect(jogar("fala", [L])).toEqual({
      chamadas: ["normal"],
      fim: { acao: "concluir", veredito: "legendas", causa: "transcricao" },
    });
  });

  it("'sem fala' do Gemini NÃO é aceito: refaz na hora, com os trechos do detector", () => {
    expect(jogar("fala", [S, L])).toEqual({
      chamadas: ["normal", "com-trechos"],
      fim: { acao: "concluir", veredito: "legendas", causa: "transcricao" },
    });
  });

  it("'sem fala' persistindo depois dos trechos → falhou (o reel não vai ao ar em inglês sem legenda)", () => {
    expect(jogar("fala", [S, S])).toEqual({
      chamadas: ["normal", "com-trechos"],
      fim: { acao: "concluir", veredito: "falhou", causa: "fala-sem-legenda" },
    });
  });

  it("falha da API segue o M-240: pausa e nova tentativa; duas falhas → falhou", () => {
    expect(jogar("fala", [F, L]).chamadas).toEqual(["normal", "pausa+normal"]);
    expect(jogar("fala", [F, F])).toEqual({
      chamadas: ["normal", "pausa+normal"],
      fim: { acao: "concluir", veredito: "falhou", causa: "transcricao" },
    });
  });

  it("falha e depois 'sem fala' → ainda contesta com os trechos (3ª e última chamada)", () => {
    expect(jogar("fala", [F, S, L])).toEqual({
      chamadas: ["normal", "pausa+normal", "com-trechos"],
      fim: { acao: "concluir", veredito: "legendas", causa: "transcricao" },
    });
    expect(jogar("fala", [F, S, S]).fim).toEqual({
      acao: "concluir",
      veredito: "falhou",
      causa: "fala-sem-legenda",
    });
    expect(jogar("fala", [F, S, F]).fim).toEqual({
      acao: "concluir",
      veredito: "falhou",
      causa: "transcricao",
    });
  });

  it("a tentativa com trechos falhou na API → pausa e repete COM os trechos", () => {
    expect(jogar("fala", [S, F, L])).toEqual({
      chamadas: ["normal", "com-trechos", "pausa+com-trechos"],
      fim: { acao: "concluir", veredito: "legendas", causa: "transcricao" },
    });
    expect(jogar("fala", [S, F, S]).fim.causa).toBe("fala-sem-legenda");
    expect(jogar("fala", [S, F, F]).fim).toEqual({
      acao: "concluir",
      veredito: "falhou",
      causa: "transcricao",
    });
  });

  it("nunca termina em 'sem fala' e nunca passa de 3 chamadas nem de 1 pausa", () => {
    for (const roteiro of roteiros(4)) {
      const { chamadas, fim } = jogar("fala", roteiro);
      expect(fim.veredito, roteiro.join(",")).not.toBe("sem-fala");
      expect(chamadas.length, roteiro.join(",")).toBeLessThanOrEqual(3);
      expect(chamadas.filter((c) => c.startsWith("pausa")).length).toBeLessThanOrEqual(1);
      // legendas só quando a última resposta usada foi legendas
      if (fim.veredito === "legendas") expect(roteiro[chamadas.length - 1]).toBe("legendas");
    }
  });
});

describe("fase 14 (2b) — decideSubtitleVerdict: classe 'sem-fala' (legenda não obrigatória)", () => {
  it("o Gemini confirma 'sem fala' → sem fala", () => {
    expect(jogar("sem-fala", [S])).toEqual({
      chamadas: ["normal"],
      fim: { acao: "concluir", veredito: "sem-fala", causa: "transcricao" },
    });
  });

  it("o Gemini falhou → segue SEM legenda, sem pausa e sem 2ª tentativa (antes o clipe só com música ficava segurado)", () => {
    expect(jogar("sem-fala", [F])).toEqual({
      chamadas: ["normal"],
      fim: { acao: "concluir", veredito: "sem-fala", causa: "detector-sem-fala" },
    });
  });

  it("o Gemini achou fala que o detector não ouviu → as legendas valem", () => {
    expect(jogar("sem-fala", [L]).fim).toEqual({
      acao: "concluir",
      veredito: "legendas",
      causa: "transcricao",
    });
  });

  it("nunca termina em 'falhou' e faz uma chamada só", () => {
    for (const roteiro of roteiros(3)) {
      const { chamadas, fim } = jogar("sem-fala", roteiro);
      expect(fim.veredito).not.toBe("falhou");
      expect(chamadas).toEqual(["normal"]);
    }
  });
});

describe("fase 14 (2b) — decideSubtitleVerdict: 'duvidoso' e 'indeterminado' = M-240", () => {
  const COMO_NO_M240: SpeechClass[] = ["duvidoso", "indeterminado", "sem-audio"];

  it.each(COMO_NO_M240)("classe %s: mesmas chamadas, mesmas pausas e mesmo veredito do M-240 em todo roteiro", (classe) => {
    for (const roteiro of roteiros(3)) {
      const { chamadas, fim } = jogar(classe, roteiro);
      const esperado = m240(roteiro);
      expect(chamadas, roteiro.join(",")).toEqual(esperado.chamadas);
      expect(fim.veredito, roteiro.join(",")).toBe(esperado.veredito);
      expect(fim.causa).toBe("transcricao");
    }
  });

  it("detector quebrou (indeterminado): 'sem fala' do Gemini continua liberando e falha dupla continua segurando", () => {
    expect(jogar("indeterminado", [S]).fim.veredito).toBe("sem-fala");
    expect(jogar("indeterminado", [F, S]).fim.veredito).toBe("sem-fala");
    expect(jogar("indeterminado", [F, F]).fim.veredito).toBe("falhou");
    expect(jogar("indeterminado", [F, L]).fim.veredito).toBe("legendas");
  });

  it("nunca manda trechos fora da classe 'fala'", () => {
    for (const classe of CLASSES.filter((c) => c !== "fala")) {
      for (const n of [0, 1, 2, 3]) {
        for (const respostas of roteiros(n)) {
          const passo = decideSubtitleVerdict({ extracao: "ok", classe, respostas });
          if (passo.acao === "transcrever") {
            expect(passo.comTrechos, `${classe} ${respostas.join(",")}`).toBe(false);
          }
        }
      }
    }
  });
});

describe("fase 14 (2b) — decideSubtitleVerdict: propriedades", () => {
  it("toda sequência com 2 falhas, ou legendas no fim, encerra — em qualquer classe", () => {
    for (const classe of CLASSES) {
      for (const n of [1, 2, 3, 4]) {
        for (const respostas of roteiros(n)) {
          const passo = decideSubtitleVerdict({ extracao: "ok", classe, respostas });
          const falhas = respostas.filter((r) => r === "falhou").length;
          if (respostas[respostas.length - 1] === "legendas") {
            expect(passo).toEqual({ acao: "concluir", veredito: "legendas", causa: "transcricao" });
          } else if (falhas >= 2 && respostas[respostas.length - 1] === "falhou") {
            expect(passo.acao, `${classe} ${respostas.join(",")}`).toBe("concluir");
          }
        }
      }
    }
  });

  it("a pausa só vem depois de uma falha; os trechos só depois de um 'sem fala'", () => {
    for (const classe of CLASSES) {
      for (const n of [0, 1, 2, 3]) {
        for (const respostas of roteiros(n)) {
          const passo = decideSubtitleVerdict({ extracao: "ok", classe, respostas });
          if (passo.acao !== "transcrever") continue;
          expect(passo.aposPausa).toBe(respostas[respostas.length - 1] === "falhou");
          if (passo.comTrechos) expect(respostas).toContain("sem-fala");
        }
      }
    }
  });
});

describe("fase 14 (2b) — speechIntervalsForPrompt", () => {
  it("os 11 trechos do reel com fala (pausas de respiração) viram um intervalo só", () => {
    const r = parseSpeechDetectorOutput(SAIDA_FALA);
    expect(r.ok && speechIntervalsForPrompt(r.medida.segments)).toEqual([{ start: 0, end: 80 }]);
  });

  it("arredonda para fora (início para baixo, fim para cima)", () => {
    expect(speechIntervalsForPrompt([{ start: 3.9, end: 7.1 }])).toEqual([{ start: 3, end: 8 }]);
  });

  it("une trechos com pausa de até 1 s e mantém separados os mais distantes", () => {
    expect(
      speechIntervalsForPrompt([
        { start: 0, end: 4 },
        { start: 5, end: 9 }, // pausa de 1 s → une
        { start: 11, end: 15 }, // pausa de 2 s → separa
        { start: 12, end: 13 }, // contido → some
      ])
    ).toEqual([
      { start: 0, end: 9 },
      { start: 11, end: 15 },
    ]);
  });

  it("aceita trechos fora de ordem e descarta os inválidos", () => {
    expect(
      speechIntervalsForPrompt([
        { start: 30, end: 40 },
        { start: 5, end: 5 },
        { start: 9, end: 2 },
        { start: NaN, end: 3 },
        { start: -4, end: 3 },
        { start: 10, end: 20 },
      ])
    ).toEqual([
      { start: 10, end: 20 },
      { start: 30, end: 40 },
    ]);
  });

  it("passou do limite: ficam os mais longos, em ordem cronológica", () => {
    // 20 trechos de 2 s separados por 3 s; os de índice par são esticados para 4 s.
    const muitos = Array.from({ length: 20 }, (_, i) => ({
      start: i * 10,
      end: i * 10 + (i % 2 === 0 ? 4 : 2),
    }));
    const r = speechIntervalsForPrompt(muitos);
    expect(r).toHaveLength(PROMPT_MAX_INTERVALS);
    expect(PROMPT_MAX_INTERVALS).toBe(12);
    // os 10 longos entram todos; completam os 2 curtos mais antigos
    expect(r.filter((s) => s.end - s.start === 4)).toHaveLength(10);
    expect(r.filter((s) => s.end - s.start === 2).map((s) => s.start)).toEqual([10, 30]);
    for (let i = 1; i < r.length; i++) expect(r[i].start).toBeGreaterThan(r[i - 1].start);
    expect(speechIntervalsForPrompt(muitos, 3).map((s) => s.start)).toEqual([0, 20, 40]);
  });

  it("nenhum trecho → lista vazia (o prompt fica o de sempre)", () => {
    expect(speechIntervalsForPrompt([])).toEqual([]);
  });
});

describe("fase 14 (2b) — formatSpeechMeasure", () => {
  it("a medida do reel com fala, numa frase", () => {
    const r = parseSpeechDetectorOutput(SAIDA_FALA);
    expect(r.ok && formatSpeechMeasure(r.medida)).toBe(
      "71,3 s de fala (86% das janelas), p_max 1,00, maior sequência 5,8 s"
    );
  });
});
