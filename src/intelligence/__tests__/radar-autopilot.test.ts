// src/intelligence/__tests__/radar-autopilot.test.ts
//
// M-119c — radar no piloto automático: picker puro do candidato utilizável,
// mapeamento status↔autoPublishMode e resolução da frase (sugerida da varredura
// OU gerada na hora; sem frase → null, o autopilot cai no reel animado).
// M-127 — escada do fundador no picker: PRIORIDADE DE FONTE antes do score
// ('x' > 'manual' > 'reddit' > 'youtube'); score só desempata na MESMA fonte.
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
  rankAutoRadarCarouselCandidates,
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
    judgeNote: string | null;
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
    // M-181 — default sem nota: o juiz aprovou (ou nem opinou).
    judgeNote: null,
    ...overrides,
  };
}

describe("pickAutoRadarCandidate", () => {
  it("dentro da MESMA fonte, escolhe o candidato de MAIOR score", () => {
    const low = cand({ id: "low", score: 50 });
    const high = cand({ id: "high", score: 900 });
    const mid = cand({ id: "mid", score: 300 });
    expect(pickAutoRadarCandidate([low, high, mid])?.id).toBe("high");
  });

  it("M-127 — candidato do X de score MENOR vence YouTube de score maior (fonte antes do score)", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 3 });
    // Ordem de descoberta não importa: X primeiro na escada nas duas ordens.
    expect(pickAutoRadarCandidate([yt, x])?.id).toBe("x");
    expect(pickAutoRadarCandidate([x, yt])?.id).toBe("x");
  });

  it("M-127 — escada completa de fontes: x > manual > reddit > youtube", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 700 });
    const mn = cand({ id: "mn", sourcePlatform: "manual", score: 500 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 1 });
    expect(pickAutoRadarCandidate([yt, rd, mn, x])?.id).toBe("x");
    expect(pickAutoRadarCandidate([yt, rd, mn])?.id).toBe("mn");
    expect(pickAutoRadarCandidate([yt, rd])?.id).toBe("rd");
    expect(pickAutoRadarCandidate([yt])?.id).toBe("yt");
  });

  it("M-127 — empate de fonte decide por score", () => {
    const xLow = cand({ id: "x-low", sourcePlatform: "x", score: 10 });
    const xHigh = cand({ id: "x-high", sourcePlatform: "x", score: 800 });
    // YouTube de score astronômico não fura a fila do X.
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    expect(pickAutoRadarCandidate([xLow, yt, xHigh])?.id).toBe("x-high");
  });

  it("M-127 — fonte desconhecida fica acima SÓ do youtube (o mandato rebaixa o YouTube por último)", () => {
    const unknown = cand({ id: "un", sourcePlatform: "tiktok", score: 1 });
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 1 });
    expect(pickAutoRadarCandidate([yt, unknown])?.id).toBe("un");
    expect(pickAutoRadarCandidate([unknown, rd])?.id).toBe("rd");
  });

  it("ignora candidato SEM videoUrl (YouTube/manual não baixável), mesmo com score maior", () => {
    const unusable = cand({ id: "yt", videoUrl: null, score: 999_999 });
    const usable = cand({ id: "reddit", score: 10 });
    expect(pickAutoRadarCandidate([unusable, usable])?.id).toBe("reddit");
  });

  it("M-127 — fonte prioritária ('x') SEM videoUrl segue ignorada (prioridade não fura o requisito de baixável)", () => {
    const xNoVideo = cand({
      id: "x-sem-video",
      sourcePlatform: "x",
      videoUrl: null,
      score: 999_999,
    });
    const reddit = cand({ id: "rd", sourcePlatform: "reddit", score: 5 });
    expect(pickAutoRadarCandidate([xNoVideo, reddit])?.id).toBe("rd");
    expect(pickAutoRadarCandidate([xNoVideo])).toBeNull();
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

  // M-181 — TRAVA ANTI AUTO-PUBLICAÇÃO. Desde que o juiz passou a escrever a
  // frase MESMO reprovando (mandato do fundador: "quero que ela faça a frase
  // mesmo com o alerta"), a frase deixou de separar aprovado de reprovado — e
  // sem esta guarda o cron passaria a montar/publicar sozinho, nas 5 redes, o
  // que o juiz recusou por brand-safety. O veto é a judgeNote.
  it("M-181 — candidato REPROVADO pelo juiz (judgeNote) fica FORA da lane automática", () => {
    const reprovado = cand({
      id: "reprovado",
      score: 9000,
      sourcePlatform: "x", // fonte de MAIOR prioridade + score altíssimo…
      suggestedPhrase: "Frase pronta que o humano pode usar se discordar",
      judgeNote: "Foca em hardware de robô, não em IA generativa",
    });
    const aprovado = cand({ id: "ok", score: 1, sourcePlatform: "youtube" });
    // …e mesmo assim perde pro aprovado de score 1 na pior fonte.
    expect(pickAutoRadarCandidate([reprovado, aprovado])?.id).toBe("ok");
    // Sozinho, não é escolhido de jeito nenhum (o slot cai no reel animado).
    expect(pickAutoRadarCandidate([reprovado])).toBeNull();
  });

  it("M-181 — judgeNote ausente/vazia não bloqueia (fixtures antigas seguem válidas)", () => {
    const semCampo = cand({ id: "sem" });
    delete (semCampo as { judgeNote?: unknown }).judgeNote;
    expect(pickAutoRadarCandidate([semCampo])?.id).toBe("sem");
    expect(pickAutoRadarCandidate([cand({ id: "vazia", judgeNote: "" })])?.id).toBe(
      "vazia"
    );
  });
});

describe("rankAutoRadarCarouselCandidates (M-179)", () => {
  /** Candidato x-text mínimo pro rank do slot de carrossel. */
  function xtext(overrides: Record<string, unknown> = {}) {
    return {
      id: "xt-1",
      status: "new",
      score: 100,
      sourcePlatform: "x-text",
      // M-185 — title necessário para a trava de assunto (null = sem tokens
      // identificáveis = candidato não bloqueado, comportamento conservador).
      title: null as string | null,
      ...overrides,
    };
  }

  it("só considera x-text 'new' (ignora reddit/youtube/x de vídeo e status != new)", () => {
    const rows = [
      xtext({ id: "ok", score: 10 }),
      xtext({ id: "reddit", sourcePlatform: "reddit", score: 900 }),
      xtext({ id: "xvid", sourcePlatform: "x", score: 900 }),
      xtext({ id: "used", status: "used", score: 900 }),
      xtext({ id: "building", status: "building", score: 900 }),
    ];
    const ranked = rankAutoRadarCarouselCandidates(rows);
    expect(ranked.map((c) => c.id)).toEqual(["ok"]);
  });

  it("ordena por MAIOR score primeiro (o gate de suprimento testa nessa ordem)", () => {
    const rows = [
      xtext({ id: "mid", score: 300 }),
      xtext({ id: "high", score: 900 }),
      xtext({ id: "low", score: 50 }),
    ];
    expect(rankAutoRadarCarouselCandidates(rows).map((c) => c.id)).toEqual([
      "high",
      "mid",
      "low",
    ]);
  });

  it("score null conta como 0 e não quebra a ordenação", () => {
    const rows = [xtext({ id: "n", score: null }), xtext({ id: "one", score: 1 })];
    expect(rankAutoRadarCarouselCandidates(rows)[0].id).toBe("one");
  });

  // M-181 — a MESMA trava do picker de reel vale pro radar-first do carrossel:
  // frase preenchida em reprovado é conveniência do humano, não licença do cron.
  it("M-181 — x-text REPROVADO pelo juiz (judgeNote) sai do rank automático", () => {
    const rows = [
      xtext({ id: "reprovado", score: 9000, judgeNote: "tema fora do nicho" }),
      xtext({ id: "ok", score: 1 }),
    ];
    expect(rankAutoRadarCarouselCandidates(rows).map((c) => c.id)).toEqual([
      "ok",
    ]);
  });

  it("lista vazia / nada elegível → []", () => {
    expect(rankAutoRadarCarouselCandidates([])).toEqual([]);
    expect(
      rankAutoRadarCarouselCandidates([xtext({ sourcePlatform: "reddit" })])
    ).toEqual([]);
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

  // M-181 — mandato do fundador ("quero que ela faça a frase mesmo com o
  // alerta"): reprovar não pode mais devolver campo VAZIO pro humano. A frase
  // é GRAVADA junto com a nota (card pronto pra 1 clique) e o retorno segue
  // null — gravar ≠ autorizar: o autopilot continua sem montar o recusado.
  it("M-181 — juiz reprova: grava frase + nota no card e AINDA retorna null", async () => {
    mockJudge.mockResolvedValueOnce([
      {
        relevant: false,
        phrase: "O robô da Unitree corre em terreno que humano nenhum alcança.",
        note: "Foca em hardware, não em IA generativa",
      },
    ]);
    const setSpy = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const dbMod = await import("../../db/client.js");
    (dbMod.db as unknown as { update: unknown }).update = vi
      .fn()
      .mockReturnValue({ set: setSpy });

    const phrase = await resolveRadarPhrase(cand({ suggestedPhrase: null }), {
      candidateId: "cand-1",
      userId: "user-1",
    });

    // A lane AUTOMÁTICA não usa o reprovado (trava intacta)…
    expect(phrase).toBeNull();
    // …mas o card do painel recebe nota E frase.
    expect(setSpy).toHaveBeenCalledWith({
      judgeNote: "Foca em hardware, não em IA generativa",
      suggestedPhrase:
        "O robô da Unitree corre em terreno que humano nenhum alcança.",
    });
  });

  it("M-181 — reprovado SEM frase utilizável grava só a nota (nada de frase lixo)", async () => {
    mockJudge.mockResolvedValueOnce([
      { relevant: false, phrase: "curta demais", note: "fora do nicho" },
    ]);
    const setSpy = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const dbMod = await import("../../db/client.js");
    (dbMod.db as unknown as { update: unknown }).update = vi
      .fn()
      .mockReturnValue({ set: setSpy });

    expect(
      await resolveRadarPhrase(cand({ suggestedPhrase: null }), {
        candidateId: "cand-1",
        userId: "user-1",
      })
    ).toBeNull();
    expect(setSpy).toHaveBeenCalledWith({ judgeNote: "fora do nicho" });
  });
});
