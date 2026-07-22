// src/scheduling/__tests__/adaptive-windows.test.ts
//
// M-174 — janelas de pico ADAPTATIVAS por conta: o aprendizado puro
// (bucket por hora BRT, score do cérebro viral, mediana, gap mínimo e
// completação com o nicho). Determinístico e SEM banco.
import { describe, it, expect } from "vitest";
import {
  pickLearnedWindows,
  engagementScore,
  brtHourOf,
  type EngagementRow,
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
