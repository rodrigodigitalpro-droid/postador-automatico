// src/media/__tests__/tweet-reel-subtitles.test.ts
//
// M-235 — legenda PT-BR queimada da fala do clipe do X (sem narração).
// Cobre: parse/validação dos segmentos (inválido → sem legenda), quebra ≤ 42,
// área segura 1080x1920, escape do drawtext e flag off = comando idêntico.
import { describe, it, expect, afterEach } from "vitest";
import { parseSubtitleSegments } from "../../generation/tweet-reel-transcript.js";
import {
  wrapSubtitleLines,
  balanceTwoLines,
  segmentsToCues,
  splitSubtitleScreens,
  subtitleLayout,
  escapeSubtitleText,
  buildSubtitleDrawtext,
  tweetReelSubtitlesEnabled,
  SUBTITLE_MAX_LINE_CHARS,
  SAFE_TOP,
  SAFE_BOTTOM,
  SAFE_LEFT,
  SAFE_RIGHT,
  CARD_BOTTOM,
} from "../tweet-reel-subtitles.js";
import { buildTweetReelArgs } from "../tweet-reel-builder.js";

const ORIGINAL_FLAG = process.env.TWEET_REEL_SUBTITLES;
afterEach(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.TWEET_REEL_SUBTITLES;
  else process.env.TWEET_REEL_SUBTITLES = ORIGINAL_FLAG;
});

describe("M-235 — parseSubtitleSegments", () => {
  it("aceita o contrato e ordena/normaliza", () => {
    const raw = JSON.stringify({
      segments: [
        { start: 2.1, end: 4, text: "e funciona  sozinho" },
        { start: 0, end: 2.5, text: "Isso é o novo modelo" },
      ],
    });
    expect(parseSubtitleSegments(raw)).toEqual([
      // sobreposição cortada: o 1º termina onde o 2º começa
      { start: 0, end: 2.1, text: "Isso é o novo modelo" },
      { start: 2.1, end: 4, text: "e funciona sozinho" },
    ]);
  });

  it("aceita resposta embrulhada em ```json", () => {
    const raw = '```json\n{"segments":[{"start":0,"end":1.5,"text":"Olá"}]}\n```';
    expect(parseSubtitleSegments(raw)).toEqual([{ start: 0, end: 1.5, text: "Olá" }]);
  });

  it.each([
    ["JSON quebrado", "{segments: ["],
    ["sem o campo segments", '{"words":[]}'],
    ["start não numérico", '{"segments":[{"start":"0","end":1,"text":"a"}]}'],
    ["start negativo", '{"segments":[{"start":-1,"end":1,"text":"a"}]}'],
    ["texto ausente", '{"segments":[{"start":0,"end":1}]}'],
    ["array solto", '[{"start":0,"end":1,"text":"a"}]'],
    ["vazio", ""],
  ])("inválido (%s) → null (reel sem legenda)", (_nome, raw) => {
    expect(parseSubtitleSegments(raw)).toBeNull();
  });

  it("sem fala (lista vazia) → null", () => {
    expect(parseSubtitleSegments('{"segments":[]}')).toBeNull();
  });

  it("só marcação de som/música ou tempos invertidos → null", () => {
    const raw = JSON.stringify({
      segments: [
        { start: 0, end: 3, text: "[música]" },
        { start: 3, end: 3, text: "zero duração" },
        { start: 5, end: 4, text: "invertido" },
      ],
    });
    expect(parseSubtitleSegments(raw)).toBeNull();
  });
});

describe("M-235 — quebra de linha", () => {
  it("nenhuma linha passa do teto (≤ 42; régua da casa: 34)", () => {
    const texto =
      "Isso aqui é basicamente o modelo mais rápido que a gente já testou, e ele roda no celular sem internet nenhuma";
    const lines = wrapSubtitleLines(texto);
    expect(lines.length).toBeGreaterThan(1);
    expect(SUBTITLE_MAX_LINE_CHARS).toBeLessThanOrEqual(42);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_CHARS);
    expect(lines.join(" ")).toBe(texto);
    // teto explícito também funciona (régua clássica de 42)
    for (const l of wrapSubtitleLines(texto, 42)) expect(l.length).toBeLessThanOrEqual(42);
  });

  it("palavra maior que a linha é partida (nunca estoura)", () => {
    const lines = wrapSubtitleLines("veja https://exemplo.com/" + "x".repeat(60));
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_CHARS);
  });

  it("segmento longo vira telas de no máximo 2 linhas com o tempo repartido", () => {
    const text =
      "Primeira parte da fala que é bem comprida e continua por mais um tempo até virar outra tela inteira de legenda";
    const cues = segmentsToCues([{ start: 1, end: 7, text }]);
    expect(cues.length).toBeGreaterThan(1);
    for (const c of cues) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      expect(c.end).toBeGreaterThan(c.start);
    }
    expect(cues[0].start).toBe(1);
    expect(cues[cues.length - 1].end).toBe(7);
    for (let i = 1; i < cues.length; i++) expect(cues[i].start).toBeCloseTo(cues[i - 1].end);
  });

  it("tela de 2 linhas é equilibrada (sem palavra órfã na 2ª linha)", () => {
    const [a, b] = balanceTwoLines(["Mas você começou a olhar para os", "números."]);
    expect(`${a} ${b}`).toBe("Mas você começou a olhar para os números.");
    expect(Math.abs(a.length - b.length)).toBeLessThan(10);
    const cues = segmentsToCues([
      { start: 0, end: 2, text: "Quando você parou de defender o gol?" },
    ]);
    expect(cues).toHaveLength(1);
    expect(cues[0].lines).toHaveLength(2);
    expect(cues[0].lines[1]).not.toBe("gol?");
  });

  // ── Revisão do 2d — as palavras repartidas por igual entre as telas ────────
  // De 2 em 2 linhas, um número ímpar de linhas deixava a última tela com 1
  // linha (às vezes 1 palavra) e o tempo pela proporção de caracteres a fazia
  // piscar. A reserva da legenda devolve segmentos de até 11 s e acima de 80
  // caracteres; o primário passa de 2 linhas a partir de ~69 caracteres.
  describe("revisão do 2d — telas parecidas (splitSubtitleScreens)", () => {
    const VOCE_MOSTRA = "Você mostra a tarefa uma vez e o robô consegue repetir sem nenhum código.";
    const tamanho = (tela: readonly string[]) => tela.join(" ").length;

    /** A quebra de antes da revisão: linhas gulosas de 2 em 2. */
    const deDoisEmDois = (texto: string): string[][] => {
      const linhas = wrapSubtitleLines(texto);
      const telas: string[][] = [];
      for (let i = 0; i < linhas.length; i += 2) {
        const par = linhas.slice(i, i + 2);
        telas.push(par.length === 2 ? balanceTwoLines(par) : par);
      }
      return telas;
    };

    it.each([
      [8, 4],
      [4, 2],
    ])(
      "73 caracteres em %i s: 2 telas de ~%i s (de 2 em 2, 'código.' ficava sozinho por menos de 1 s)",
      (segundos, metade) => {
        expect(deDoisEmDois(VOCE_MOSTRA).at(-1)).toEqual(["código."]);
        const cues = segmentsToCues([{ start: 0, end: segundos, text: VOCE_MOSTRA }]);
        expect(cues).toHaveLength(2);
        expect(cues.flatMap((c) => c.lines).join(" ")).toBe(VOCE_MOSTRA);
        for (const c of cues) {
          expect(c.lines.length).toBeLessThanOrEqual(2);
          for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_CHARS);
          expect(c.end - c.start).toBeCloseTo(metade, 0);
          expect(c.end - c.start).toBeGreaterThanOrEqual(1);
        }
      }
    );

    it("texto que cabe numa tela sai como antes: 1 linha, ou 2 equilibradas", () => {
      for (const texto of [
        "Olá",
        "Quando você parou de defender o gol?",
        "Mas você começou a olhar para os números.",
        "x".repeat(34),
        "https://exemplo.com/" + "x".repeat(30), // palavra maior que a linha, partida
      ]) {
        expect(wrapSubtitleLines(texto).length).toBeLessThanOrEqual(2);
        expect(splitSubtitleScreens(texto)).toEqual(deDoisEmDois(texto));
      }
      expect(splitSubtitleScreens("")).toEqual([]);
    });

    // Corpus determinístico (gerador congruente linear): frases de 1 a 40
    // palavras, com palavras curtas, longas e uma URL maior que a linha.
    const PALAVRAS = [
      "a", "o", "de", "que", "é", "uma", "vez", "você", "robô", "mãos", "tarefa",
      "mostra", "código.", "fábricas,", "próprias", "demonstração", "inteligência",
      "supercalifragilisticoespialidoso", "https://exemplo.com/" + "x".repeat(40),
    ];
    const corpus = (() => {
      let semente = 2026;
      const proximo = () => (semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648;
      return Array.from({ length: 200 }, () =>
        Array.from(
          { length: 1 + Math.floor(proximo() * 40) },
          () => PALAVRAS[Math.floor(proximo() * PALAVRAS.length)]
        ).join(" ")
      );
    })();

    it("nunca pior que de 2 em 2: o mesmo número de telas, o mesmo texto, e a menor tela nunca menor", () => {
      let melhorou = 0;
      for (const texto of corpus) {
        const antes = deDoisEmDois(texto);
        const agora = splitSubtitleScreens(texto);
        expect(agora).toHaveLength(antes.length);
        expect(agora.flat().join(" ")).toBe(antes.flat().join(" "));
        for (const tela of agora) {
          expect(tela.length).toBeGreaterThanOrEqual(1);
          expect(tela.length).toBeLessThanOrEqual(2);
          for (const l of tela) expect(l.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_CHARS);
        }
        const menorAntes = Math.min(...antes.map(tamanho));
        const menorAgora = Math.min(...agora.map(tamanho));
        expect(menorAgora).toBeGreaterThanOrEqual(menorAntes);
        if (menorAgora > menorAntes) melhorou++;
      }
      // Em metade do corpus a menor tela de antes ficava menor que a de agora.
      expect(melhorou).toBeGreaterThan(50);
    });

    /**
     * Força bruta (até 3 telas): de todas as partições das palavras em telas
     * que cabem em 2 linhas, a de menor tela maior e, empatando, a de maior
     * tela menor.
     */
    const otimo = (texto: string): { min: number; max: number } => {
      const linhas = wrapSubtitleLines(texto);
      const palavras = linhas.join(" ").split(" ").filter(Boolean);
      let melhor = { min: -1, max: Number.POSITIVE_INFINITY };
      const percorrer = (inicio: number, faltam: number, min: number, max: number) => {
        if (faltam === 0) {
          if (inicio < palavras.length) return;
          if (min > melhor.min || (min === melhor.min && max < melhor.max)) melhor = { min, max };
          return;
        }
        for (let fim = inicio + 1; fim <= palavras.length - (faltam - 1); fim++) {
          const tela = palavras.slice(inicio, fim).join(" ");
          if (wrapSubtitleLines(tela).length > 2) break;
          percorrer(fim, faltam - 1, Math.min(min, tela.length), Math.max(max, tela.length));
        }
      };
      percorrer(0, Math.ceil(linhas.length / 2), Number.POSITIVE_INFINITY, 0);
      return melhor;
    };

    it("é o ótimo: a força bruta não acha tela menor maior nem, empatando, tela maior menor (até 3 telas)", () => {
      let conferidos = 0;
      for (const texto of corpus) {
        const telas = splitSubtitleScreens(texto);
        if (telas.length < 2 || telas.length > 3) continue;
        conferidos++;
        expect({
          min: Math.min(...telas.map(tamanho)),
          max: Math.max(...telas.map(tamanho)),
        }).toEqual(otimo(texto));
      }
      // O corpus tem dezenas de casos de 2 e 3 telas (alguns com empate na menor).
      expect(conferidos).toBeGreaterThan(40);
    });

    it("cada tela dura a proporção dos caracteres dela, e as telas cobrem o segmento", () => {
      const text =
        "Hoje ele já dobra roupa, separa peças e arruma uma bancada inteira, e cada demonstração nova deixa o modelo um pouco melhor na próxima tarefa.";
      const cues = segmentsToCues([{ start: 27, end: 41, text }]);
      expect(cues).toHaveLength(splitSubtitleScreens(text).length);
      const total = cues.reduce((n, c) => n + tamanho(c.lines), 0);
      expect(cues[0].start).toBe(27);
      expect(cues[cues.length - 1].end).toBe(41);
      for (let i = 0; i < cues.length; i++) {
        if (i > 0) expect(cues[i].start).toBeCloseTo(cues[i - 1].end, 9);
        expect(cues[i].end - cues[i].start).toBeCloseTo((14 * tamanho(cues[i].lines)) / total, 9);
      }
    });
  });

  it("respeita o teto do reel (corte no maxSeconds)", () => {
    const cues = segmentsToCues(
      [
        { start: 0, end: 2, text: "antes" },
        { start: 9, end: 12, text: "atravessa" },
        { start: 15, end: 16, text: "depois do corte" },
      ],
      10
    );
    expect(cues.map((c) => c.lines[0])).toEqual(["antes", "atravessa"]);
    expect(cues[1].end).toBe(10);
  });
});

describe("M-235 — área segura 1080x1920", () => {
  const casos = [
    ["Olá"],
    ["Uma linha média de legenda aqui"],
    ["x".repeat(42), "y".repeat(42)],
    ["x".repeat(34), "y".repeat(34)],
    ["Isso é exatamente o que nós", "queríamos fazer e ninguém viu"],
  ];
  it.each(casos)("dentro da área segura e abaixo do card (%s)", (...lines) => {
    const l = subtitleLayout(lines);
    for (const y of l.lineY) {
      expect(y).toBeGreaterThanOrEqual(SAFE_TOP);
      expect(y).toBeGreaterThanOrEqual(CARD_BOTTOM);
    }
    expect(l.bottom).toBeLessThanOrEqual(SAFE_BOTTOM);
    expect(l.left).toBeGreaterThanOrEqual(0);
    expect(l.right).toBeLessThanOrEqual(1080 - 230);
    // a linha mais longa (estimada) cabe entre as margens — não invade os botões
    expect(l.estimatedWidth).toBeLessThanOrEqual(SAFE_RIGHT - SAFE_LEFT);
    expect(l.fontSize).toBeGreaterThanOrEqual(28);
  });

  it("o filtro centraliza na faixa livre e nunca começa antes da margem esquerda", () => {
    const f = buildSubtitleDrawtext([{ start: 0, end: 1, lines: ["oi"] }], "");
    expect(f).toContain(`x='max(${SAFE_LEFT + 14}\\,(${SAFE_LEFT + SAFE_RIGHT}-text_w)/2)'`);
  });
});

describe("M-235 — escape no filtro do ffmpeg", () => {
  it("dois-pontos e vírgulas escapados; acentos intactos", () => {
    expect(escapeSubtitleText("Atenção: isso, aquilo e ação")).toBe(
      "Atenção\\: isso\\, aquilo e ação"
    );
  });

  it("aspa simples vira apóstrofo tipográfico (não fecha a citação do filtergraph)", () => {
    const e = escapeSubtitleText("it's d'água");
    expect(e).toBe("it’s d’água");
    expect(e).not.toContain("'");
  });

  it("aspas duplas passam; barra invertida e quebra de linha somem", () => {
    expect(escapeSubtitleText('ele disse "uau"\\\nde novo')).toBe('ele disse "uau" de novo');
  });

  it("o drawtext gerado tem texto entre aspas, expansion=none e enable escapado", () => {
    const f = buildSubtitleDrawtext(
      [{ start: 1.23456, end: 3, lines: ["Atenção: 50% off, hoje", "linha dois"] }],
      "fontfile='C\\:/fonts/Inter-Bold.ttf':"
    );
    const partes = f.split(/,(?=drawtext=)/);
    expect(partes).toHaveLength(2);
    expect(partes[0]).toContain("text='Atenção\\: 50% off\\, hoje'");
    expect(partes[0]).toContain("expansion=none");
    expect(partes[0]).toContain("enable='between(t\\,1.235\\,3)'");
    expect(partes[0]).toContain("box=1:boxcolor=black@0.62");
    expect(partes[0].startsWith("drawtext=fontfile='C\\:/fonts/Inter-Bold.ttf':text=")).toBe(true);
  });

  it("nenhuma tela → filtro vazio", () => {
    expect(buildSubtitleDrawtext([], "")).toBe("");
  });
});

describe("M-235 — flag TWEET_REEL_SUBTITLES", () => {
  it("default ON (aprovado pelo dono); off desliga", () => {
    delete process.env.TWEET_REEL_SUBTITLES;
    expect(tweetReelSubtitlesEnabled()).toBe(true);
    process.env.TWEET_REEL_SUBTITLES = "off";
    expect(tweetReelSubtitlesEnabled()).toBe(false);
  });

  const base = {
    videoPath: "/tmp/clip.mp4",
    overlayPath: "/tmp/overlay.png",
    out: "/tmp/out.mp4",
    maxSeconds: 300,
  };

  // Comando de ANTES do M-235, escrito à mão: legenda desligada tem de ser
  // byte a byte este (o reel publicado não muda até o dono ligar a flag).
  const VFILTER_ANTIGO =
    "[1:v]scale=1080:1152:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[clip];" +
    "[0:v][clip]overlay=x='(1080-w)/2':y='max(768\\,768+(1152-h)/2)':shortest=1[bg];" +
    "[bg][2:v]overlay=x=0:y=0[v]";
  const CAUDA = [
    "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", "30",
    "-movflags", "+faststart", "-t", "300", "-shortest", "/tmp/out.mp4",
  ];
  const ENTRADAS = [
    "-y", "-f", "lavfi", "-i", "color=c=black:s=1080x1920:r=30",
    "-i", "/tmp/clip.mp4", "-i", "/tmp/overlay.png",
  ];

  it("sem legenda = comando idêntico ao atual (áudio embutido)", () => {
    const esperado = [
      ...ENTRADAS,
      "-filter_complex", `${VFILTER_ANTIGO};[1:a]loudnorm=I=-14:TP=-1:LRA=11[aout]`,
      "-map", "[v]", "-map", "[aout]", "-c:a", "aac", "-b:a", "192k",
      ...CAUDA,
    ];
    expect(buildTweetReelArgs({ ...base, hasEmbeddedAudio: true })).toEqual(esperado);
    expect(
      buildTweetReelArgs({ ...base, hasEmbeddedAudio: true, subtitlesFilter: "" })
    ).toEqual(esperado);
    expect(
      buildTweetReelArgs({ ...base, hasEmbeddedAudio: true, subtitlesFilter: null })
    ).toEqual(esperado);
  });

  it("sem legenda = comando idêntico ao atual (mudo e DASH separado)", () => {
    expect(buildTweetReelArgs({ ...base, hasEmbeddedAudio: false })).toEqual([
      ...ENTRADAS,
      "-filter_complex", VFILTER_ANTIGO, "-map", "[v]",
      ...CAUDA,
    ]);
    const dash = buildTweetReelArgs({
      ...base,
      audioPath: "/tmp/a.m4a",
      hasEmbeddedAudio: false,
    });
    expect(dash.slice(0, 11)).toEqual([...ENTRADAS, "-i", "/tmp/a.m4a"]);
    expect(dash).toContain(`${VFILTER_ANTIGO};[3:a]loudnorm=I=-14:TP=-1:LRA=11[aout]`);
  });

  it("com legenda, os drawtext entram depois do overlay do card", () => {
    const sub = buildSubtitleDrawtext([{ start: 0, end: 2, lines: ["oi"] }], "");
    const args = buildTweetReelArgs({ ...base, hasEmbeddedAudio: false, subtitlesFilter: sub });
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain(`[bg][2:v]overlay=x=0:y=0,${sub}[v]`);
  });
});
