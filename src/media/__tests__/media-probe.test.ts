// src/media/__tests__/media-probe.test.ts
//
// Fase 14 (2b) — sonda de mídia: duração, largura, altura, rotação e ÁUDIO EM
// TRÊS ESTADOS (sim | nao | erro). Os JSON abaixo são recortes da saída REAL de
// `ffprobe -print_format json -show_format -show_streams` (ffmpeg 8.0.1) sobre
// um reel publicado da conta e sobre clipes sintéticos — só com os campos que
// a sonda lê. Nenhum teste roda o ffprobe de verdade (o CI não o garante).
import { describe, it, expect, afterEach } from "vitest";
import { displaySize, parseFfprobeJson, probeMedia } from "../media-probe.js";

/** Reel publicado (1080x1920, h264 + aac). */
const REEL = JSON.stringify({
  streams: [
    { index: 0, codec_type: "video", width: 1080, height: 1920, duration: "82.900000", tags: { language: "und" } },
    { index: 1, codec_type: "audio", duration: "82.944000", sample_rate: "96000", channels: 2 },
  ],
  format: { duration: "82.944000", nb_streams: 2 },
});

/** Clipe sem faixa de áudio (ffmpeg -an). */
const MUDO = JSON.stringify({
  streams: [{ index: 0, codec_type: "video", width: 640, height: 360, duration: "8.000000" }],
  format: { duration: "8.000000", nb_streams: 1 },
});

/** Clipe com matriz de exibição: `rotation` vem em graus anti-horários. */
const comRotacao = (rotation: number | string) =>
  JSON.stringify({
    streams: [
      {
        index: 0,
        codec_type: "video",
        width: 640,
        height: 360,
        duration: "20.000000",
        side_data_list: [{ side_data_type: "Display Matrix", displaymatrix: "…", rotation }],
      },
      { index: 1, codec_type: "audio", duration: "20.000000" },
    ],
    format: { duration: "20.000000" },
  });

const ORIGINAL_FFPROBE = process.env.FFPROBE_PATH;
afterEach(() => {
  if (ORIGINAL_FFPROBE === undefined) delete process.env.FFPROBE_PATH;
  else process.env.FFPROBE_PATH = ORIGINAL_FFPROBE;
});

describe("fase 14 (2b) — parseFfprobeJson", () => {
  it("reel com vídeo e áudio", () => {
    expect(parseFfprobeJson(REEL)).toEqual({
      durationSeconds: 82.944,
      width: 1080,
      height: 1920,
      rotation: 0,
      audio: "sim",
    });
  });

  it("clipe sem faixa de áudio → audio 'nao' (o ffprobe leu e não há faixa)", () => {
    expect(parseFfprobeJson(MUDO)).toEqual({
      durationSeconds: 8,
      width: 640,
      height: 360,
      rotation: 0,
      audio: "nao",
    });
  });

  it.each([
    ["saída vazia", ""],
    ["o '{ }' que o ffprobe imprime quando falha", "{\n\n}"],
    ["lixo", "moov atom not found"],
    ["streams não é lista", '{"streams": {"0": {}}, "format": {"duration": "3"}}'],
    ["null", "null"],
  ])("ilegível (%s) → audio 'erro' e nada mais", (_nome, saida) => {
    expect(parseFfprobeJson(saida)).toEqual({
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0,
      audio: "erro",
    });
  });

  it("lista de faixas vazia → 'nao' (leu, e não há áudio), sem dimensões", () => {
    expect(parseFfprobeJson('{"streams": [], "format": {}}')).toEqual({
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0,
      audio: "nao",
    });
  });

  it("só áudio (faixa DASH separada do Reddit): 'sim', sem dimensões", () => {
    const r = parseFfprobeJson(
      JSON.stringify({ streams: [{ codec_type: "audio", duration: "12.5" }], format: { duration: "12.5" } })
    );
    expect(r).toEqual({ durationSeconds: 12.5, width: null, height: null, rotation: 0, audio: "sim" });
  });

  it("capa embutida (attached_pic) não conta como vídeo", () => {
    const r = parseFfprobeJson(
      JSON.stringify({
        streams: [
          { codec_type: "video", width: 500, height: 500, disposition: { attached_pic: 1 } },
          { codec_type: "audio", duration: "30.0" },
        ],
        format: { duration: "30.0" },
      })
    );
    expect(r.width).toBeNull();
    expect(r.height).toBeNull();
    expect(r.audio).toBe("sim");
  });

  it("usa a 1ª faixa de vídeo de verdade quando há mais de uma", () => {
    const r = parseFfprobeJson(
      JSON.stringify({
        streams: [
          { codec_type: "video", width: 500, height: 500, disposition: { attached_pic: 1 } },
          { codec_type: "video", width: 1280, height: 720, disposition: { attached_pic: 0 } },
          { codec_type: "video", width: 320, height: 180 },
        ],
        format: { duration: "5" },
      })
    );
    expect([r.width, r.height]).toEqual([1280, 720]);
  });

  it("duração: a do contêiner; sem ela, a da faixa mais longa; sem nenhuma, null", () => {
    const faixas = [
      { codec_type: "video", width: 2, height: 2, duration: "9.5" },
      { codec_type: "audio", duration: "10.25" },
    ];
    expect(parseFfprobeJson(JSON.stringify({ streams: faixas, format: { duration: "10.3" } })).durationSeconds).toBe(10.3);
    expect(parseFfprobeJson(JSON.stringify({ streams: faixas, format: {} })).durationSeconds).toBe(10.25);
    expect(parseFfprobeJson(JSON.stringify({ streams: faixas })).durationSeconds).toBe(10.25);
    expect(
      parseFfprobeJson(JSON.stringify({ streams: [{ codec_type: "video", width: 2, height: 2 }], format: { duration: "N/A" } }))
        .durationSeconds
    ).toBeNull();
    expect(
      parseFfprobeJson(JSON.stringify({ streams: [{ codec_type: "video", width: 2, height: 2, duration: "0" }], format: { duration: "-1" } }))
        .durationSeconds
    ).toBeNull();
  });

  it("dimensões inválidas (zero, texto) → null", () => {
    const r = parseFfprobeJson(
      JSON.stringify({ streams: [{ codec_type: "video", width: 0, height: "abc" }], format: {} })
    );
    expect([r.width, r.height]).toEqual([null, null]);
  });

  // Conferido com o ffmpeg 8.0.1: um quadro com o canto superior esquerdo
  // marcado e `-display_rotation 90` (side data rotation = 90) é decodificado
  // em 360x640 com a marca no canto INFERIOR esquerdo — giro de 90° anti-horário,
  // ou 270° no sentido horário (a convenção da tag `rotate`).
  it.each<[number | string, number]>([
    [90, 270],
    [-90, 90],
    [180, 180],
    [-180, 180],
    [0, 0],
    [-0, 0],
    [270, 90],
    [-270, 270],
    [450, 270],
    ["-90", 90],
    [-89.6, 90],
  ])("matriz de exibição com rotation=%s → %s° no sentido horário", (lado, esperado) => {
    expect(parseFfprobeJson(comRotacao(lado)).rotation).toBe(esperado);
  });

  it("tag `rotate` (arquivos e ffmpeg antigos) já vem em graus horários", () => {
    const comTag = (rotate: unknown) =>
      JSON.stringify({
        streams: [{ codec_type: "video", width: 1920, height: 1080, tags: { rotate } }],
        format: { duration: "4" },
      });
    expect(parseFfprobeJson(comTag("90")).rotation).toBe(90);
    expect(parseFfprobeJson(comTag("270")).rotation).toBe(270);
    expect(parseFfprobeJson(comTag(180)).rotation).toBe(180);
    expect(parseFfprobeJson(comTag("abc")).rotation).toBe(0);
  });

  it("matriz de exibição tem precedência sobre a tag", () => {
    const r = parseFfprobeJson(
      JSON.stringify({
        streams: [
          {
            codec_type: "video",
            width: 1920,
            height: 1080,
            tags: { rotate: "180" },
            side_data_list: [{ side_data_type: "Outro dado" }, { side_data_type: "Display Matrix", rotation: -90 }],
          },
        ],
        format: {},
      })
    );
    expect(r.rotation).toBe(90);
  });

  it("a rotação da faixa de ÁUDIO ou de uma capa não entra", () => {
    const r = parseFfprobeJson(
      JSON.stringify({
        streams: [
          { codec_type: "audio", tags: { rotate: "90" } },
          { codec_type: "video", width: 10, height: 20 },
        ],
        format: {},
      })
    );
    expect(r.rotation).toBe(0);
  });
});

describe("fase 14 (2b) — displaySize", () => {
  it("sem rotação ou de cabeça para baixo: lados como estão", () => {
    expect(displaySize({ width: 1920, height: 1080, rotation: 0 })).toEqual({ width: 1920, height: 1080 });
    expect(displaySize({ width: 1920, height: 1080, rotation: 180 })).toEqual({ width: 1920, height: 1080 });
  });

  it("90 e 270 graus trocam largura e altura (celular gravando em pé)", () => {
    expect(displaySize({ width: 1920, height: 1080, rotation: 90 })).toEqual({ width: 1080, height: 1920 });
    expect(displaySize({ width: 1920, height: 1080, rotation: 270 })).toEqual({ width: 1080, height: 1920 });
    // o clipe sintético conferido no ffmpeg: 640x360 com rotation=90 → exibido em 360x640
    expect(displaySize(parseFfprobeJson(comRotacao(90)))).toEqual({ width: 360, height: 640 });
  });

  it("sem vídeo → null", () => {
    expect(displaySize({ width: null, height: 1080, rotation: 0 })).toBeNull();
    expect(displaySize({ width: 1920, height: null, rotation: 90 })).toBeNull();
    expect(displaySize(parseFfprobeJson("lixo"))).toBeNull();
  });
});

describe("fase 14 (2b) — probeMedia nunca lança", () => {
  it("ffprobe ausente → sonda de erro (não sabemos se há áudio)", async () => {
    process.env.FFPROBE_PATH = "/caminho/que/nao/existe/ffprobe-2b";
    expect(await probeMedia("/tmp/qualquer.mp4")).toEqual({
      durationSeconds: null,
      width: null,
      height: null,
      rotation: 0,
      audio: "erro",
    });
  });

  it("cada falha devolve um objeto novo (quem recebe pode alterar o seu)", async () => {
    process.env.FFPROBE_PATH = "/caminho/que/nao/existe/ffprobe-2b";
    const a = await probeMedia("/tmp/a.mp4");
    const b = await probeMedia("/tmp/b.mp4");
    expect(a).not.toBe(b);
    expect(parseFfprobeJson("")).not.toBe(parseFfprobeJson(""));
  });
});
