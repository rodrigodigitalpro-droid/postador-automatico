// src/intelligence/__tests__/radar-autopilot.test.ts
//
// M-119c — radar no piloto automático: picker puro do candidato utilizável,
// mapeamento status↔autoPublishMode e resolução da frase (sugerida da varredura
// OU gerada na hora; sem frase → null, o autopilot cai no reel animado).
// Determinístico e SEM rede: db e juiz Gemini são mockados.
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockJudge } = vi.hoisted(() => ({ mockJudge: vi.fn() }));

// O módulo importa o client Drizzle (que LANÇA no import sem DATABASE_URL) —
// mock inerte: os testes daqui só exercitam as funções puras + resolveRadarPhrase.
vi.mock("../../db/client.js", () => ({ db: {} }));
vi.mock("../radar-phrase.js", () => ({ judgeAndPhraseBatch: mockJudge }));

import {
  pickAutoRadarCandidate,
  radarStatusForMode,
  resolveRadarPhrase,
} from "../radar-autopilot.js";

/** Candidato mínimo pro picker (shape usado pelo fetch do autopilot). */
function cand(
  overrides: Partial<{
    id: string;
    status: string;
    videoUrl: string | null;
    score: number | null;
    suggestedPhrase: string | null;
    sourcePlatform: string;
    title: string | null;
    author: string | null;
  }> = {}
) {
  return {
    id: "cand-1",
    status: "new",
    videoUrl: "https://v.redd.it/xyz/DASH_720.mp4",
    score: 100,
    suggestedPhrase: null,
    sourcePlatform: "reddit",
    title: "This AI video is insane",
    author: "u/someuser",
    ...overrides,
  };
}

describe("pickAutoRadarCandidate", () => {
  it("escolhe o candidato de MAIOR score entre os que têm videoUrl", () => {
    const low = cand({ id: "low", score: 50 });
    const high = cand({ id: "high", score: 900 });
    const mid = cand({ id: "mid", score: 300 });
    expect(pickAutoRadarCandidate([low, high, mid])?.id).toBe("high");
  });

  it("ignora candidato SEM videoUrl (YouTube/manual não baixável), mesmo com score maior", () => {
    const unusable = cand({ id: "yt", videoUrl: null, score: 999_999 });
    const usable = cand({ id: "reddit", score: 10 });
    expect(pickAutoRadarCandidate([unusable, usable])?.id).toBe("reddit");
  });

  it("ignora status != 'new' (building/used/dismissed/failed nunca entram)", () => {
    const rows = [
      cand({ id: "b", status: "building", score: 500 }),
      cand({ id: "u", status: "used", score: 400 }),
      cand({ id: "d", status: "dismissed", score: 300 }),
      cand({ id: "f", status: "failed", score: 200 }),
      cand({ id: "ok", status: "new", score: 1 }),
    ];
    expect(pickAutoRadarCandidate(rows)?.id).toBe("ok");
  });

  it("retorna null quando a lista está vazia ou nada é utilizável", () => {
    expect(pickAutoRadarCandidate([])).toBeNull();
    expect(
      pickAutoRadarCandidate([
        cand({ videoUrl: null }),
        cand({ status: "used" }),
      ])
    ).toBeNull();
  });

  it("score null conta como 0 (não quebra o desempate)", () => {
    const nullScore = cand({ id: "n", score: null });
    const one = cand({ id: "one", score: 1 });
    expect(pickAutoRadarCandidate([nullScore, one])?.id).toBe("one");
  });
});

describe("radarStatusForMode", () => {
  it("auto → 'approved' (piloto total: publica sem revisão)", () => {
    expect(radarStatusForMode("auto")).toBe("approved");
  });

  it("manual → 'pending' (revisão humana, default do produto)", () => {
    expect(radarStatusForMode("manual")).toBe("pending");
  });

  it("gate → 'pending' (o quality-gate não pontua clipe de terceiro — caminho seguro)", () => {
    expect(radarStatusForMode("gate")).toBe("pending");
  });
});

describe("resolveRadarPhrase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("usa a suggested_phrase da varredura sem chamar o juiz", async () => {
    const phrase = await resolveRadarPhrase(
      cand({ suggestedPhrase: "  A IA recriou a cena inteira sozinha.  " })
    );
    expect(phrase).toBe("A IA recriou a cena inteira sozinha.");
    expect(mockJudge).not.toHaveBeenCalled();
  });

  it("sem frase sugerida, gera UMA na hora via o MESMO juiz da varredura", async () => {
    mockJudge.mockResolvedValueOnce([
      { relevant: true, phrase: "Olha o que o Sora 2 fez com um prompt só." },
    ]);
    const c = cand({ suggestedPhrase: null });
    const phrase = await resolveRadarPhrase(c);
    expect(phrase).toBe("Olha o que o Sora 2 fez com um prompt só.");
    // Lote de 1 com o próprio candidato (título+autor+plataforma).
    expect(mockJudge).toHaveBeenCalledWith([c]);
  });

  it("juiz reprova a relevância → null (candidato não é usado)", async () => {
    mockJudge.mockResolvedValueOnce([{ relevant: false, phrase: null }]);
    expect(await resolveRadarPhrase(cand())).toBeNull();
  });

  it("juiz aprova mas não devolve frase → null (nunca publica sem frase)", async () => {
    mockJudge.mockResolvedValueOnce([{ relevant: true, phrase: null }]);
    expect(await resolveRadarPhrase(cand())).toBeNull();
  });

  it("juiz falha (429/sem chave) → null, sem lançar", async () => {
    mockJudge.mockRejectedValueOnce(new Error("429 RESOURCE_EXHAUSTED"));
    expect(await resolveRadarPhrase(cand())).toBeNull();
  });
});
