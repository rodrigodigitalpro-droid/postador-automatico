// src/scheduling/__tests__/adaptive-windows.test.ts
//
// M-174 — janelas de pico ADAPTATIVAS por conta: o aprendizado puro
// (bucket por hora BRT, score do cérebro viral, mediana, gap mínimo e
// completação com o nicho). Determinístico e SEM banco.
import { describe, it, expect } from "vitest";
import {
  pickLearnedWindows,
  pickLearnedWindowsV2,
  engagementScore,
  brtHourOf,
  brtDayOfYear,
  type EngagementRow,
  type FormatEngagementRow,
} from "../adaptive-windows.js";

/** Post publicado às `hourBrt` com o engajamento dado. */
function post(
  hourBrt: number,
  eng: Partial<Pick<EngagementRow, "likes" | "comments" | "saves" | "shares">>
): EngagementRow {
  // hourBrt em UTC = hourBrt + 3 (dia fixo, sem DST no BRT desde 2019).
  return {
    publishedAt: new Date(Date.UTC(2026, 6, 10, hourBrt + 3, 0, 0)),
    likes: eng.likes ?? 0,
    comments: eng.comments ?? 0,
    saves: eng.saves ?? 0,
    shares: eng.shares ?? 0,
  };
}

const NICHE = [12.0, 15.5, 19.5];

describe("engagementScore (régua M-141: share/save >> comment > like)", () => {
  it("pesa 1x like, 2x comment, 3x save+share", () => {
    expect(
      engagementScore({ likes: 10, comments: 5, saves: 2, shares: 3 })
    ).toBe(10 + 10 + 15);
    expect(engagementScore({ likes: null, comments: null, saves: null, shares: null })).toBe(0);
  });
});

describe("brtHourOf", () => {
  it("converte instante UTC pra hora BRT", () => {
    expect(brtHourOf(new Date("2026-07-22T15:00:00Z"))).toBe(12); // 12h BRT
    expect(brtHourOf(new Date("2026-07-22T01:00:00Z"))).toBe(22); // 22h BRT do dia anterior
  });
});

describe("pickLearnedWindows (M-174)", () => {
  it("aprende os horários de MAIOR engajamento real da conta", () => {
    const rows = [
      // 9h BRT: engajamento ALTO consistente (fora dos picos do nicho!)
      post(9, { likes: 50, shares: 10 }),
      post(9, { likes: 60, shares: 12 }),
      post(9, { likes: 55, shares: 8 }),
      // 12h: médio
      post(12, { likes: 20 }),
      post(12, { likes: 25 }),
      post(12, { likes: 22 }),
      // 19h: fraco (mediana 3 < piso de sinal 5 → inelegível, M-174b)
      post(19, { likes: 3 }),
      post(19, { likes: 4 }),
      post(19, { likes: 2 }),
      post(19, { likes: 5 }),
      post(19, { likes: 1 }),
      post(19, { likes: 3 }),
    ];
    const windows = pickLearnedWindows(rows, { nicheWindows: NICHE });
    // 9h (campeã) e 12h aprendidas; 19h cai no piso de sinal e o nicho
    // completa com 15.5 (primeira janela que respeita o gap de 2h).
    expect(windows).toEqual([9, 12, 15.5]);
  });

  it("dados insuficientes (< minTotal) → null (caller usa o nicho)", () => {
    const rows = [post(12, { likes: 100 }), post(19, { likes: 5 })];
    expect(pickLearnedWindows(rows, { nicheWindows: NICHE })).toBeNull();
  });

  it("posts sem NENHUMA métrica coletada não contam (recém-publicados)", () => {
    const rows = Array.from({ length: 15 }, () => ({
      publishedAt: new Date(Date.UTC(2026, 6, 10, 15, 0, 0)),
      likes: null,
      comments: null,
      saves: null,
      shares: null,
    }));
    expect(pickLearnedWindows(rows, { nicheWindows: NICHE })).toBeNull();
  });

  it("viés de exposição: conta que só postou em 2 horários completa com o nicho", () => {
    const rows = [
      ...Array.from({ length: 6 }, () => post(12, { likes: 30 })),
      ...Array.from({ length: 6 }, () => post(20, { likes: 40 })),
    ];
    const windows = pickLearnedWindows(rows, { nicheWindows: NICHE });
    // Aprendeu 12 e 20; completa com a janela do nicho que respeita o gap
    // de 2h (15.5 — 12.0 e 19.5 colidem com as aprendidas).
    expect(windows).toEqual([12, 15.5, 20]);
  });

  it("gap mínimo de 2h: horários vizinhos de alto engajamento não colidem", () => {
    const rows = [
      ...Array.from({ length: 4 }, () => post(19, { shares: 20 })),
      ...Array.from({ length: 4 }, () => post(20, { shares: 18 })), // vizinho — descartado
      ...Array.from({ length: 4 }, () => post(12, { shares: 15 })),
    ];
    const windows = pickLearnedWindows(rows, { nicheWindows: [] });
    expect(windows).toEqual([12, 19]);
  });

  it("mediana resiste a outlier único (um post viral não coroa o horário)", () => {
    const rows = [
      // 8h: um ÚNICO viral e o resto fraco → mediana baixa (< piso de sinal)
      post(8, { shares: 1000 }),
      post(8, { likes: 2 }),
      post(8, { likes: 3 }),
      // 14h: consistente e bom → mediana alta
      post(14, { likes: 80, shares: 5 }),
      post(14, { likes: 90, shares: 6 }),
      post(14, { likes: 85, shares: 4 }),
      ...Array.from({ length: 6 }, () => post(21, { likes: 10 })),
    ];
    // 8h cai no piso de sinal (mediana 3 < 5); sobram 14h e 21h.
    expect(pickLearnedWindows(rows, { nicheWindows: [] })).toEqual([14, 21]);
    const ranked = pickLearnedWindows(rows, { nicheWindows: [], targetCount: 1 });
    expect(ranked).toEqual([14]);
  });

  it("M-174b — engajamento raso demais (caso REAL da simulação) → null, nunca aprende ruído", () => {
    // Réplica do caso real de 22/07: 142 posts, medianas 0-2,5 — o "melhor"
    // horário seria 5h da manhã por 2 posts com 2 likes. Sem sinal → nicho.
    const rows = [
      post(5, { likes: 3 }),
      post(5, { likes: 2 }),
      ...Array.from({ length: 10 }, () => post(15, { likes: 1 })),
      ...Array.from({ length: 10 }, () => post(22, { likes: 1 })),
      ...Array.from({ length: 6 }, () => post(12, {})),
    ];
    expect(pickLearnedWindows(rows, { nicheWindows: NICHE })).toBeNull();
  });
});

// ── M-230 — V2: normalizado por formato + exploração determinística ─────

/** Post de `format` às `hourBrt` com alcance e likes dados. */
function fpost(
  format: string,
  hourBrt: number,
  reach: number | null,
  likes = 0
): FormatEngagementRow {
  return { ...post(hourBrt, { likes }), format, reach };
}

const DAY = new Date("2026-01-01T15:00:00Z"); // 12h BRT, dia do ano 1
const noNight = () => false;

describe("pickLearnedWindowsV2 (M-230)", () => {
  it("imagens de alcance 5 NÃO derrubam a hora boa de reel", () => {
    const rows = [
      // 21h: reels fortes + imagens fracas (típicas do formato).
      fpost("reel", 21, 145, 30),
      fpost("reel", 21, 150, 30),
      fpost("reel", 21, 140, 30),
      fpost("image", 21, 5, 1),
      fpost("image", 21, 5, 1),
      fpost("image", 21, 5, 1),
      fpost("image", 21, 5, 1),
      // 12h: reels fracos + imagens típicas.
      fpost("reel", 12, 50, 10),
      fpost("reel", 12, 55, 10),
      fpost("reel", 12, 45, 10),
      fpost("image", 12, 5, 1),
      fpost("image", 12, 6, 1),
      fpost("image", 12, 4, 1),
    ];
    // V1 (engajamento absoluto misturado): a mediana das 21h vira a das
    // imagens (1 like) e cai no piso de sinal — a hora de reel some.
    expect(pickLearnedWindows(rows, { nicheWindows: NICHE })).not.toContain(21);
    // V2: 21h segue no topo; 15.5 entra como exploração (bucket nunca
    // amostrado; 19.5 também não, mas fura o gap com 21).
    const v2 = pickLearnedWindowsV2(rows, {
      nicheWindows: NICHE,
      now: DAY,
      isNightHour: noNight,
    });
    expect(v2).toEqual([12, 15.5, 21]);
    const top = pickLearnedWindowsV2(rows, {
      nicheWindows: NICHE,
      now: DAY,
      targetCount: 1,
      isNightHour: noNight,
    });
    expect(top).toEqual([21]);
  });

  it("exploração determinística: mesmo dia → mesma hora; rodízio pelo dia do ano", () => {
    const rows = [
      ...Array.from({ length: 6 }, () => fpost("reel", 9, 200)),
      ...Array.from({ length: 6 }, () => fpost("reel", 12, 100)),
    ];
    const niche = [15.5, 18, 21]; // nenhum bucket amostrado
    const at = (iso: string) =>
      pickLearnedWindowsV2(rows, {
        nicheWindows: niche,
        now: new Date(iso),
        isNightHour: noNight,
      });
    expect(brtDayOfYear(DAY)).toBe(1);
    expect(at("2026-01-01T15:00:00Z")).toEqual([9, 12, 18]); // 1 % 3 = 1
    expect(at("2026-01-01T23:00:00Z")).toEqual([9, 12, 18]); // mesmo dia BRT
    expect(at("2026-01-02T15:00:00Z")).toEqual([9, 12, 21]); // 2 % 3 = 2
    expect(at("2026-01-03T15:00:00Z")).toEqual([9, 12, 15.5]); // 3 % 3 = 0
    // 02h UTC do dia 2 ainda é dia 1 em BRT.
    expect(at("2026-01-02T02:00:00Z")).toEqual([9, 12, 18]);
  });

  it("respeita o gap mínimo (13h e 14h nunca saem juntas)", () => {
    const rows = [
      ...Array.from({ length: 3 }, () => fpost("reel", 13, 200)),
      ...Array.from({ length: 3 }, () => fpost("reel", 14, 190)),
      ...Array.from({ length: 3 }, () => fpost("reel", 18, 100)),
      ...Array.from({ length: 3 }, () => fpost("reel", 9, 50)),
    ];
    const w = pickLearnedWindowsV2(rows, {
      nicheWindows: NICHE,
      now: DAY,
      isNightHour: noNight,
    });
    // 14h fura o gap com 13h; sem candidata de exploração (12/15.5 já
    // amostrados, 19.5 fura o gap com 18h) → a vaga volta pro aprendizado.
    expect(w).toEqual([9, 13, 18]);
    for (let i = 1; i < w!.length; i++) {
      expect(w![i] - w![i - 1]).toBeGreaterThanOrEqual(2);
    }
  });

  it("piso de madrugada: hora forte às 3h não ocupa vaga", () => {
    const rows = [
      ...Array.from({ length: 4 }, () => fpost("reel", 3, 1000)),
      ...Array.from({ length: 4 }, () => fpost("reel", 12, 200)),
      ...Array.from({ length: 4 }, () => fpost("reel", 18, 100)),
    ];
    const w = pickLearnedWindowsV2(rows, {
      nicheWindows: [],
      now: DAY,
      isNightHour: (h) => h < 8,
    });
    expect(w).toEqual([12, 18]);
  });

  it("dados insuficientes → null (caller usa o nicho)", () => {
    const rows = [fpost("reel", 12, 100), fpost("reel", 19, 300)];
    expect(
      pickLearnedWindowsV2(rows, { nicheWindows: NICHE, isNightHour: noNight })
    ).toBeNull();
  });
});
