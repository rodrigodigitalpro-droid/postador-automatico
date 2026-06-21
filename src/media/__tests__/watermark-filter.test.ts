/**
 * Testes unitários — buildCornerLogoFilter (remoção de marca d'água de canto).
 *
 * PURA: não toca em disco, ffmpeg ou env. Apenas verifica que a função
 * calcula coordenadas corretas e formata a string de filtro corretamente
 * para cada method (delogo, blur, box).
 */
import { describe, it, expect } from "vitest";
import {
  buildCornerLogoFilter,
  flowWatermarkEnabled,
  type WatermarkRegion,
  type WatermarkMethod,
} from "../video-builder.js";

// Dimensões canônicas do vídeo 9:16 do Flow.
const W = 1080;
const H = 1920;

// Região calibrada no clipe real do fundador (720×1280) — frações de produção.
const FLOW_REGION: WatermarkRegion = {
  xFrac: 0.769,
  yFrac: 0.861,
  wFrac: 0.133,
  hFrac: 0.081,
};

// Coordenadas esperadas em 1080×1920 com as frações calibradas.
const EX = Math.round(0.769 * W); // 831
const EY = Math.round(0.861 * H); // 1653
const EW = Math.round(0.133 * W); // 144
const EH = Math.round(0.081 * H); // 156

describe("buildCornerLogoFilter — method box", () => {
  it("retorna drawbox com coordenadas em pixel arredondadas", () => {
    const f = buildCornerLogoFilter(W, H, FLOW_REGION, "box");
    expect(f).toBe(`drawbox=x=${EX}:y=${EY}:w=${EW}:h=${EH}:color=black@1:t=fill`);
  });

  it("clamp: região maior que o frame é cortada na borda", () => {
    const region: WatermarkRegion = { xFrac: 0.9, yFrac: 0.9, wFrac: 0.5, hFrac: 0.5 };
    const f = buildCornerLogoFilter(W, H, region, "box");
    // x = round(0.9*1080)=972, w = min(round(0.5*1080)=540, 1080-972=108) = 108
    expect(f).toContain("w=108");
    expect(f).toContain("h=");
  });

  it("largura mínima é 1 mesmo para fração zero", () => {
    const region: WatermarkRegion = { xFrac: 0, yFrac: 0, wFrac: 0, hFrac: 0 };
    const f = buildCornerLogoFilter(W, H, region, "box");
    expect(f).toContain("w=1");
    expect(f).toContain("h=1");
  });
});

describe("buildCornerLogoFilter — method blur", () => {
  it("retorna filter_complex com crop, boxblur, overlay e label [wm_out]", () => {
    const f = buildCornerLogoFilter(W, H, FLOW_REGION, "blur");
    // Deve ter crop com as dimensões da região
    expect(f).toContain(`crop=${EW}:${EH}:${EX}:${EY}`);
    // Deve ter boxblur
    expect(f).toContain("boxblur=12:2");
    // Label intermediário do blur
    expect(f).toContain("[wm_blur]");
    // Overlay com a posição correta
    expect(f).toContain(`overlay=${EX}:${EY}`);
    // Label de saída para o chamador mapear
    expect(f).toContain("[wm_out]");
  });

  it("method blur NÃO é o default — default agora é delogo", () => {
    const f = buildCornerLogoFilter(W, H, FLOW_REGION);
    // Default é delogo; blur NÃO deve aparecer sem especificar
    expect(f).not.toContain("boxblur");
    expect(f).toContain("delogo=");
  });
});

describe("buildCornerLogoFilter — method delogo", () => {
  it("retorna filtro delogo com coordenadas em pixel", () => {
    // Região sem encosto na borda: xFrac=0.50, yFrac=0.50 — longe da borda.
    const region: WatermarkRegion = { xFrac: 0.50, yFrac: 0.50, wFrac: 0.10, hFrac: 0.10 };
    const x = Math.round(0.50 * W);  // 540
    const y = Math.round(0.50 * H);  // 960
    const w = Math.round(0.10 * W);  // 108
    const h = Math.round(0.10 * H);  // 192
    const f = buildCornerLogoFilter(W, H, region, "delogo");
    expect(f).toBe(`delogo=x=${x}:y=${y}:w=${w}:h=${h}`);
  });

  it("é o method default quando não informado", () => {
    const f = buildCornerLogoFilter(W, H, FLOW_REGION);
    expect(f).toContain("delogo=");
  });

  it("recua 2px da borda direita quando x+w >= width", () => {
    // Região que toca a borda direita exata: xFrac=0.80, wFrac=0.20 → x=864, w=216 → 864+216=1080=W
    const region: WatermarkRegion = { xFrac: 0.80, yFrac: 0.50, wFrac: 0.20, hFrac: 0.05 };
    const f = buildCornerLogoFilter(W, H, region, "delogo");
    // Após recuo: x+w deve ser <= W-2 = 1078
    const match = f.match(/x=(\d+):y=\d+:w=(\d+)/);
    expect(match).not.toBeNull();
    const px = parseInt(match![1], 10);
    const pw = parseInt(match![2], 10);
    expect(px + pw).toBeLessThanOrEqual(W - 2);
  });

  it("recua 2px da borda inferior quando y+h >= height", () => {
    // Região que toca a borda inferior: yFrac=0.95, hFrac=0.08 → y=1824, h=154 → 1978 > 1920
    const region: WatermarkRegion = { xFrac: 0.50, yFrac: 0.95, wFrac: 0.10, hFrac: 0.08 };
    const f = buildCornerLogoFilter(W, H, region, "delogo");
    const match = f.match(/y=(\d+):w=\d+:h=(\d+)/);
    expect(match).not.toBeNull();
    const py = parseInt(match![1], 10);
    const ph = parseInt(match![2], 10);
    expect(py + ph).toBeLessThanOrEqual(H - 2);
  });

  it("região calibrada em 1080×1920 NÃO toca borda — sem recuo necessário", () => {
    // 831+144=975 < 1080 (borda dir OK), 1653+156=1809 < 1920 (borda inf OK).
    const f = buildCornerLogoFilter(W, H, FLOW_REGION, "delogo");
    expect(f).toBe(`delogo=x=${EX}:y=${EY}:w=${EW}:h=${EH}`);
  });

  it("região calibrada em 720×1280 produz coordenadas dentro do frame", () => {
    // Clipe real do fundador: caixa 554/1102/96/104.
    const x720 = Math.round(0.769 * 720);  // 554
    const y720 = Math.round(0.861 * 1280); // 1102
    const w720 = Math.round(0.133 * 720);  // 96
    const h720 = Math.round(0.081 * 1280); // 104
    const f = buildCornerLogoFilter(720, 1280, FLOW_REGION, "delogo");
    expect(f).toBe(`delogo=x=${x720}:y=${y720}:w=${w720}:h=${h720}`);
    // Confirmar que está dentro do frame (sem recuo pois 554+96=650<720, 1102+104=1206<1280)
    expect(x720 + w720).toBeLessThan(720);
    expect(y720 + h720).toBeLessThan(1280);
  });
});

describe("buildCornerLogoFilter — arredondamento e clamp geral", () => {
  it("usa Math.round para converter frações em pixels", () => {
    // xFrac=0.333 → round(0.333*1080) = round(359.64) = 360
    const region: WatermarkRegion = { xFrac: 0.333, yFrac: 0.10, wFrac: 0.10, hFrac: 0.05 };
    const f = buildCornerLogoFilter(W, H, region, "box");
    expect(f).toContain("x=360");
  });

  it("x não pode ser negativo (xFrac negativa → clampado para 0)", () => {
    const region: WatermarkRegion = { xFrac: -0.5, yFrac: 0, wFrac: 0.1, hFrac: 0.1 };
    const f = buildCornerLogoFilter(W, H, region, "box");
    expect(f).toContain("x=0");
  });

  it("funciona com dimensões não-padrão (720x1280)", () => {
    const region: WatermarkRegion = { xFrac: 0.769, yFrac: 0.861, wFrac: 0.133, hFrac: 0.081 };
    const f = buildCornerLogoFilter(720, 1280, region, "box");
    expect(f).toContain(`x=${Math.round(0.769 * 720)}`);
    expect(f).toContain(`y=${Math.round(0.861 * 1280)}`);
  });
});

describe("flowWatermarkEnabled", () => {
  it("retorna false por padrão (env não setada)", () => {
    // Não mexemos na env neste teste — default é "off"
    const orig = process.env.FLOW_WATERMARK_REMOVAL;
    delete process.env.FLOW_WATERMARK_REMOVAL;
    expect(flowWatermarkEnabled()).toBe(false);
    if (orig !== undefined) process.env.FLOW_WATERMARK_REMOVAL = orig;
  });

  it("retorna true com FLOW_WATERMARK_REMOVAL=on", () => {
    process.env.FLOW_WATERMARK_REMOVAL = "on";
    expect(flowWatermarkEnabled()).toBe(true);
    delete process.env.FLOW_WATERMARK_REMOVAL;
  });

  it("retorna false com FLOW_WATERMARK_REMOVAL=off", () => {
    process.env.FLOW_WATERMARK_REMOVAL = "off";
    expect(flowWatermarkEnabled()).toBe(false);
    delete process.env.FLOW_WATERMARK_REMOVAL;
  });
});

describe("região default — coordenadas dentro do frame em ambas as resoluções", () => {
  // Garante que as frações calibradas nunca geram coordenadas fora do frame,
  // o que causaria erro no delogo. Válido para qualquer método.

  it("em 720×1280: x+w < 720 e y+h < 1280", () => {
    const f = buildCornerLogoFilter(720, 1280, undefined, "delogo");
    const match = f.match(/x=(\d+):y=(\d+):w=(\d+):h=(\d+)/);
    expect(match).not.toBeNull();
    const [, xs, ys, ws, hs] = match!.map(Number);
    expect(xs + ws).toBeLessThan(720);
    expect(ys + hs).toBeLessThan(1280);
  });

  it("em 1080×1920: x+w < 1080 e y+h < 1920", () => {
    const f = buildCornerLogoFilter(1080, 1920, undefined, "delogo");
    const match = f.match(/x=(\d+):y=(\d+):w=(\d+):h=(\d+)/);
    expect(match).not.toBeNull();
    const [, xs, ys, ws, hs] = match!.map(Number);
    expect(xs + ws).toBeLessThan(1080);
    expect(ys + hs).toBeLessThan(1920);
  });
});
