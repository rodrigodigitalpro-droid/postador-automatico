// src/media/__tests__/tweet-reel-end-card.test.ts
//
// M-237 — card final do tweet-reel com pergunta fácil + emenda do replay.
// Cobre: pergunta só quando a CTA da legenda é FECHADA (e é a MESMA), janela
// nos últimos ~2 s com 0,3 s de respiro final, área segura, flag off =
// comando ffmpeg idêntico e duração final sem extensão.
import { describe, it, expect, afterEach } from "vitest";
import {
  buildEndCardDrawtext,
  endCardQuestionFromCaption,
  endCardWindow,
  endCardLineY,
  linhasDoCardV2,
  painelDoCardV2,
  tweetReelEndCardEnabled,
  END_CARD_SECONDS,
  END_CARD_TAIL_SECONDS,
  END_CARD_V2_PAINEL,
} from "../tweet-reel-end-card.js";
import { extractClosedCtaText } from "../../generation/formula-guard.js";
import {
  CARD_BOTTOM,
  SAFE_BOTTOM,
  SAFE_TOP,
  balanceTwoLines,
  wrapSubtitleLines,
} from "../tweet-reel-subtitles.js";
import { larguraDoTexto } from "../tweet-reel-layout.js";
import { buildTweetReelArgs } from "../tweet-reel-builder.js";

const ORIGINAL_FLAG = process.env.TWEET_REEL_END_CARD;
afterEach(() => {
  if (ORIGINAL_FLAG === undefined) delete process.env.TWEET_REEL_END_CARD;
  else process.env.TWEET_REEL_END_CARD = ORIGINAL_FLAG;
});

const CREDITO = "\n\n🎥 Vídeo: @fulano no X\nFonte original: https://x.com/fulano/status/1\n\n#ia #tecnologia";

function legenda(fecho: string): string {
  return `A OpenAI liberou o Sora pra todo mundo.\n\nO vídeo mostra o app gerando cenas em 10 segundos.\n\n${fecho}${CREDITO}`;
}

describe("M-237 — flag TWEET_REEL_END_CARD", () => {
  it("default ON (aprovado pelo dono)", () => {
    delete process.env.TWEET_REEL_END_CARD;
    expect(tweetReelEndCardEnabled()).toBe(true);
  });
  it("desliga com off", () => {
    process.env.TWEET_REEL_END_CARD = "off";
    expect(tweetReelEndCardEnabled()).toBe(false);
  });
});

describe("M-237 — pergunta do card vem da CTA da legenda", () => {
  it.each([
    ["A ou B", "Claude ou ChatGPT pra isso?"],
    ["sim ou não", "Você pagaria por isso: sim ou não?"],
    ["número", "De 0 a 10, quanto isso muda teu trabalho?"],
  ])("CTA fechada (%s) → a MESMA pergunta", (_nome, cta) => {
    expect(endCardQuestionFromCaption(legenda(cta))).toBe(cta);
  });

  it("frase final interrogativa na mesma linha: só a pergunta", () => {
    expect(
      endCardQuestionFromCaption(legenda("O app já está no ar. Você vai testar?"))
    ).toBe("Você vai testar?");
  });

  it("comando fechado sem '?' mantém a linha inteira", () => {
    expect(extractClosedCtaText(legenda('Quer o prompt? Comenta "EU QUERO".'))).toBe(
      'Quer o prompt? Comenta "EU QUERO".'
    );
  });

  it.each([
    ["pergunta aberta", "O que você acha disso?"],
    ["salvar", "Salva esse post pra testar depois."],
    ["seguir", "Me segue pra mais novidades de IA."],
    ["sem CTA (cota M-201)", "O app já está liberado no Brasil."],
  ])("%s → sem card", (_nome, fecho) => {
    expect(endCardQuestionFromCaption(legenda(fecho))).toBeNull();
  });

  it("emoji sai (sem glyph na fonte); pergunta longa demais → sem card", () => {
    expect(endCardQuestionFromCaption(legenda("🤔 Claude ou ChatGPT?"))).toBe(
      "Claude ou ChatGPT?"
    );
    const longa =
      "Você trocaria o editor de vídeo que usa hoje, com todos os atalhos que já decorou, por esse app novo ou ficaria com o de sempre?";
    expect(endCardQuestionFromCaption(legenda(longa))).toBeNull();
  });
});

describe("M-237 — janela e posição", () => {
  it("últimos ~2 s, com 0,3 s finais sem card (emenda do replay)", () => {
    const j = endCardWindow(40)!;
    expect(j.end).toBeCloseTo(40 - END_CARD_TAIL_SECONDS);
    expect(j.end - j.start).toBeCloseTo(END_CARD_SECONDS);
    expect(j.end).toBeLessThan(40);
  });

  it("duração desconhecida ou curta demais → sem card", () => {
    expect(endCardWindow(null)).toBeNull();
    expect(endCardWindow(Number.NaN)).toBeNull();
    expect(endCardWindow(5)).toBeNull();
    expect(buildEndCardDrawtext("Claude ou ChatGPT?", null, "")).toBe("");
  });

  it("bloco de até 3 linhas fica abaixo do card do topo e dentro da área segura", () => {
    for (const n of [1, 2, 3]) {
      const ys = endCardLineY(n);
      expect(ys[0] - 18).toBeGreaterThanOrEqual(Math.max(CARD_BOTTOM, SAFE_TOP));
      expect(ys[n - 1] + 58 + 18).toBeLessThanOrEqual(SAFE_BOTTOM);
    }
  });

  it("drawtext com enable na janela e texto escapado", () => {
    const f = buildEndCardDrawtext("Claude ou ChatGPT, pra isso?", 30, "");
    expect(f).toContain("enable='between(t\\,27.7\\,29.7)'");
    expect(f).toContain("Claude ou ChatGPT\\, pra isso?");
    expect(f).not.toMatch(/tts|voice|narra/i);
  });
});

describe("M-237 — comando ffmpeg", () => {
  const base = {
    videoPath: "/tmp/clip.mp4",
    overlayPath: "/tmp/overlay.png",
    out: "/tmp/out.mp4",
    hasEmbeddedAudio: true,
    maxSeconds: 300,
  };

  it("flag off (sem card) = comando idêntico ao de antes", () => {
    const antes = buildTweetReelArgs(base);
    expect(buildTweetReelArgs({ ...base, endCardFilter: "" })).toEqual(antes);
    expect(buildTweetReelArgs({ ...base, endCardFilter: null })).toEqual(antes);
    expect(buildTweetReelArgs({ ...base, endCardFilter: undefined })).toEqual(antes);
  });

  it("flag on: card entra depois da legenda, e a duração NÃO cresce", () => {
    const sub = "drawtext=text='legenda'";
    const card = buildEndCardDrawtext("Claude ou ChatGPT?", 40, "");
    const antes = buildTweetReelArgs({ ...base, subtitlesFilter: sub });
    const depois = buildTweetReelArgs({ ...base, subtitlesFilter: sub, endCardFilter: card });
    const fc = depois[depois.indexOf("-filter_complex") + 1];
    expect(fc).toContain(`[bg][2:v]overlay=x=0:y=0,${sub},${card}[v]`);
    // Só o filter_complex muda: mesmas entradas, mesmo -t, mesmo -shortest —
    // nenhum tpad/loop/concat estendendo o reel (≤ original + 2 s; aqui +0 s).
    const semFc = (a: string[]) => a.filter((_, i) => a[i - 1] !== "-filter_complex");
    expect(semFc(depois)).toEqual(semFc(antes));
    expect(fc).not.toMatch(/tpad|loop|concat|xfade/);
  });

  it("com legenda sem CTA fechada a tela não pergunta (filtro vazio)", () => {
    const q = endCardQuestionFromCaption(legenda("O que você acha disso?"));
    expect(buildEndCardDrawtext(q, 40, "")).toBe("");
  });
});

// Fase 14 (3d) — nas amostras para o dono, o card v2 caiu em cima da cartela
// de encerramento do próprio vídeo (o logotipo da Embo, o "HORIZON DRIVE" do
// jogo) e as letras dela apareciam no vão entre as caixas de cada linha; e a
// pergunta de 3 linhas deixava o "não?" sozinho. Na v2: um painel só e as
// linhas repartidas por igual. A v1 não muda (tweet-reel-v1-identico.test.ts).
describe("fase 14 (3d) — card final v2: linhas equilibradas e um painel só", () => {
  const CARTAO = { centroY: 928, esquerda: 60, direita: 850 };

  it("1 linha passa como está; 2 linhas = o balanceTwoLines de sempre", () => {
    expect(linhasDoCardV2(["Claude ou ChatGPT?"])).toEqual(["Claude ou ChatGPT?"]);
    const quebra = wrapSubtitleLines("Você testaria essa versão: sim ou não?", 28);
    expect(quebra).toEqual(["Você testaria essa versão:", "sim ou não?"]);
    expect(linhasDoCardV2(quebra)).toEqual(balanceTwoLines(quebra, 28));
    expect(linhasDoCardV2(quebra)).toEqual(["Você testaria essa", "versão: sim ou não?"]);
  });

  it("3 linhas: a mais longa fica a mais curta possível, sem palavra sozinha no fim", () => {
    const q = "Você usaria rascunho em 480p pra renderizar em 4K: sim ou não?";
    const quebra = wrapSubtitleLines(q, 28);
    expect(quebra).toEqual(["Você usaria rascunho em 480p", "pra renderizar em 4K: sim ou", "não?"]);
    const linhas = linhasDoCardV2(quebra);
    expect(linhas).toEqual(["Você usaria rascunho", "em 480p pra renderizar", "em 4K: sim ou não?"]);
    expect(linhas.join(" ")).toBe(q);
    expect(Math.max(...linhas.map((l) => l.length))).toBe(22);
  });

  it("empate na linha mais longa: ficam as linhas mais parecidas", () => {
    // As duas partições têm a linha mais longa com 21 caracteres; a escolhida
    // tem 19/18/21 (a outra, 16/21/21).
    const q = "Você usaria isso no trabalho ou só por diversão: sim ou não?";
    expect(linhasDoCardV2(wrapSubtitleLines(q, 28))).toEqual([
      "Você usaria isso no",
      "trabalho ou só por",
      "diversão: sim ou não?",
    ]);
  });

  it("nunca passa de 28 caracteres, nunca muda o número de linhas nem a ordem das palavras", () => {
    const perguntas = [
      "Você trocaria o editor que usa hoje por esse app novo ou não?",
      "Você confiaria num robô pra cuidar da sua casa: sim ou não?",
      "Qual você escolhe: o modelo aberto da Amazon ou o fechado?",
      "Você pagaria por isso?",
    ];
    for (const q of perguntas) {
      const quebra = wrapSubtitleLines(q, 28);
      const linhas = linhasDoCardV2(quebra);
      expect(linhas).toHaveLength(quebra.length);
      expect(linhas.join(" ")).toBe(q);
      for (const l of linhas) expect(l.length).toBeLessThanOrEqual(28);
    }
    // Palavra maior que a linha: a quebra gulosa já a partiu, e os pedaços
    // são repartidos como palavras (nenhuma linha passa de 28).
    const longa = wrapSubtitleLines("Você usaria o supercalifragilisticexpialidocious hoje: sim ou não?", 28);
    expect(longa).toHaveLength(3);
    for (const l of linhasDoCardV2(longa)) expect(l.length).toBeLessThanOrEqual(28);
  });

  it("o painel: a largura útil inteira e centrado em centroY, cobrindo a tinta de todas as linhas", () => {
    const linhas = ["Você usaria rascunho", "em 480p pra renderizar", "em 4K: sim ou não?"];
    const p = painelDoCardV2(linhas, CARTAO, 46);
    // 3 × (44 + 11) de tinta + 2 × 14 entre as linhas + 2 × 18 de respiro.
    expect(p.altura).toBe(229);
    expect(p.y).toBe(928 - 115);
    expect(p.linhasDeBase).toEqual([813 + 18 + 44, 813 + 18 + 44 + 69, 813 + 18 + 44 + 138]);
    // De x=60 a 850: o logotipo do fim do vídeo, centrado no clipe (x=540),
    // fica atrás do painel mesmo com pergunta curta. O texto, centrado em 455,
    // fica no meio dele.
    expect(p).toMatchObject({ x: 60, largura: 790 });
    expect(p.x + p.largura / 2).toBe(455);
    for (const l of linhas) expect(larguraDoTexto(l, 46) + 36).toBeLessThanOrEqual(p.largura);
    // A última linha: descendente + respiro terminam na base do painel.
    expect(p.linhasDeBase[2] + 11 + 18).toBe(p.y + p.altura);
  });

  it("uma linha: o painel tem a altura de uma linha e a mesma largura", () => {
    const p = painelDoCardV2(["Claude ou ChatGPT?"], CARTAO, 46);
    expect(p).toMatchObject({ x: 60, largura: 790, altura: 91, y: 928 - 46 });
    expect(p.linhasDeBase).toEqual([882 + 18 + 44]);
  });

  it("o filtro v2: o painel primeiro, os textos sem caixa e na linha de base", () => {
    const f = buildEndCardDrawtext("Você testaria essa versão: sim ou não?", 40, "", CARTAO);
    const partes = f.split(/,(?=draw)/);
    expect(partes).toHaveLength(3);
    expect(partes[0]).toMatch(/^drawbox=x=\d+:y=\d+:w=\d+:h=\d+:color=black@1\.0:t=fill:/);
    expect(partes[0].endsWith("enable='between(t\\,37.7\\,39.7)'")).toBe(true);
    for (const p of partes.slice(1)) {
      expect(p).toMatch(/^drawtext=/);
      expect(p).toMatch(/:y=\d+-ascent:/);
      expect(p).not.toContain("box=");
    }
    // Sem a geometria: o card de sempre (caixa por linha a 78%).
    const v1 = buildEndCardDrawtext("Você testaria essa versão: sim ou não?", 40, "");
    expect(v1).not.toContain("drawbox");
    expect(v1).toContain("boxcolor=black@0.78");
  });

  // Revisão do 3d — a 85%, a cartela branca do fim do vídeo ficava em ~44/255
  // atrás da pergunta e continuava legível entre as linhas (o "R I V E" do jogo
  // no 1159a6c5, o logotipo da Embo no 9f87b6f4, sobre fundo ~3/255); a 95%,
  // o logotipo ainda era um fantasma de 13–15/255 sobre o preto.
  it("o painel opaco: o branco da cartela do vídeo não aparece atrás da pergunta", () => {
    const opacidade = Number(/^black@(\d(?:\.\d+)?)$/.exec(END_CARD_V2_PAINEL)?.[1]);
    expect(opacidade).toBe(1);
    expect(Math.round(255 * (1 - opacidade))).toBe(0);
    // E é ele que vai no filtro (o v1 segue com a caixa por linha a 78%).
    const f = buildEndCardDrawtext("Você teria um robô em casa: sim ou não?", 82.9, "", CARTAO);
    expect(f).toContain(`color=${END_CARD_V2_PAINEL}:t=fill`);
  });
});
