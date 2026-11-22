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
  tweetReelEndCardEnabled,
  END_CARD_SECONDS,
  END_CARD_TAIL_SECONDS,
} from "../tweet-reel-end-card.js";
import { extractClosedCtaText } from "../../generation/formula-guard.js";
import { CARD_BOTTOM, SAFE_BOTTOM, SAFE_TOP } from "../tweet-reel-subtitles.js";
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
