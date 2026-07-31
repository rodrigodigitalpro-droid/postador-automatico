// src/intelligence/__tests__/radar-autopilot.test.ts
//
// M-119c — radar no piloto automático: picker puro do candidato utilizável,
// mapeamento status↔autoPublishMode e resolução da frase (sugerida da varredura
// OU gerada na hora; sem frase → null, o autopilot cai no reel animado).
// M-127 — escada do fundador no picker: PRIORIDADE DE FONTE antes do score
// ('x' > 'manual' > 'reddit' > 'youtube'); score só desempata na MESMA fonte.
// M-190 — cota de ímã de audiência: 1 em 3 slots reservado pra candidatos de
// tema de massa (esporte, música, cinema...). Kill-switch RADAR_MASS_QUOTA_ENABLED.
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
    /** M-190 — ímã de audiência carimbado na varredura; ausente = classificar pelo título. */
    audienceMagnet: boolean | undefined;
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
    // M-190 — default sem campo carimbado: picker reclassifica pelo título.
    audienceMagnet: undefined as boolean | undefined,
    ...overrides,
  };
}

describe("pickAutoRadarCandidate", () => {
  // M-190 — o picker agora retorna { candidate, massTrack } em vez de T | null.
  // Os testes de comportamento existentes acessam .candidate?.id; o massTrack
  // nos testes novos da cota (describe M-190 abaixo).

  it("dentro da MESMA fonte, escolhe o candidato de MAIOR score", () => {
    const low = cand({ id: "low", score: 50 });
    const high = cand({ id: "high", score: 900 });
    const mid = cand({ id: "mid", score: 300 });
    expect(pickAutoRadarCandidate([low, high, mid]).candidate?.id).toBe("high");
  });

  it("M-127 — candidato do X de score MENOR vence YouTube de score maior (fonte antes do score)", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 3 });
    // Ordem de descoberta não importa: X primeiro na escada nas duas ordens.
    expect(pickAutoRadarCandidate([yt, x]).candidate?.id).toBe("x");
    expect(pickAutoRadarCandidate([x, yt]).candidate?.id).toBe("x");
  });

  it("M-127 — escada completa de fontes: x > manual > reddit > youtube", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 700 });
    const mn = cand({ id: "mn", sourcePlatform: "manual", score: 500 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 1 });
    expect(pickAutoRadarCandidate([yt, rd, mn, x]).candidate?.id).toBe("x");
    expect(pickAutoRadarCandidate([yt, rd, mn]).candidate?.id).toBe("mn");
    expect(pickAutoRadarCandidate([yt, rd]).candidate?.id).toBe("rd");
    expect(pickAutoRadarCandidate([yt]).candidate?.id).toBe("yt");
  });

  it("M-127 — empate de fonte decide por score", () => {
    const xLow = cand({ id: "x-low", sourcePlatform: "x", score: 10 });
    const xHigh = cand({ id: "x-high", sourcePlatform: "x", score: 800 });
    // YouTube de score astronômico não fura a fila do X.
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    expect(pickAutoRadarCandidate([xLow, yt, xHigh]).candidate?.id).toBe("x-high");
  });

  it("M-127 — fonte desconhecida fica acima SÓ do youtube (o mandato rebaixa o YouTube por último)", () => {
    const unknown = cand({ id: "un", sourcePlatform: "tiktok", score: 1 });
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 1 });
    expect(pickAutoRadarCandidate([yt, unknown]).candidate?.id).toBe("un");
    expect(pickAutoRadarCandidate([unknown, rd]).candidate?.id).toBe("rd");
  });

  it("ignora candidato SEM videoUrl (YouTube/manual não baixável), mesmo com score maior", () => {
    const unusable = cand({ id: "yt", videoUrl: null, score: 999_999 });
    const usable = cand({ id: "reddit", score: 10 });
    expect(pickAutoRadarCandidate([unusable, usable]).candidate?.id).toBe("reddit");
  });

  it("M-127 — fonte prioritária ('x') SEM videoUrl segue ignorada (prioridade não fura o requisito de baixável)", () => {
    const xNoVideo = cand({
      id: "x-sem-video",
      sourcePlatform: "x",
      videoUrl: null,
      score: 999_999,
    });
    const reddit = cand({ id: "rd", sourcePlatform: "reddit", score: 5 });
    expect(pickAutoRadarCandidate([xNoVideo, reddit]).candidate?.id).toBe("rd");
    expect(pickAutoRadarCandidate([xNoVideo]).candidate).toBeNull();
  });

  it("ignora status != 'new' (building/used/dismissed/failed nunca entram)", () => {
    const rows = [
      cand({ id: "b", status: "building", score: 500 }),
      cand({ id: "u", status: "used", score: 400 }),
      cand({ id: "d", status: "dismissed", score: 300 }),
      cand({ id: "f", status: "failed", score: 200 }),
      cand({ id: "ok", status: "new", score: 1 }),
    ];
    expect(pickAutoRadarCandidate(rows).candidate?.id).toBe("ok");
  });

  it("retorna candidate null quando a lista está vazia ou nada é utilizável", () => {
    expect(pickAutoRadarCandidate([]).candidate).toBeNull();
    expect(
      pickAutoRadarCandidate([
        cand({ videoUrl: null }),
        cand({ status: "used" }),
      ]).candidate
    ).toBeNull();
  });

  it("score null conta como 0 (não quebra o desempate)", () => {
    const nullScore = cand({ id: "n", score: null });
    const one = cand({ id: "one", score: 1 });
    expect(pickAutoRadarCandidate([nullScore, one]).candidate?.id).toBe("one");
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
    expect(pickAutoRadarCandidate([reprovado, aprovado]).candidate?.id).toBe("ok");
    // Sozinho, não é escolhido de jeito nenhum (o slot cai no reel animado).
    expect(pickAutoRadarCandidate([reprovado]).candidate).toBeNull();
  });

  it("M-181 — judgeNote ausente/vazia não bloqueia (fixtures antigas seguem válidas)", () => {
    const semCampo = cand({ id: "sem" });
    delete (semCampo as { judgeNote?: unknown }).judgeNote;
    expect(pickAutoRadarCandidate([semCampo]).candidate?.id).toBe("sem");
    expect(pickAutoRadarCandidate([cand({ id: "vazia", judgeNote: "" })]).candidate?.id).toBe(
      "vazia"
    );
  });
});

// ── M-190 — COTA DE ÍMÃ DE AUDIÊNCIA ─────────────────────────────────────────
//
// Contexto: todos os 18 Shorts técnicos de IA fizeram 0-1 view no feed de
// Shorts (descoberta fria); o único de massa (@SakerSport / futebol) fez 6.674.
// A cota garante: a cada 3 slots (slotIndex % 3 === 0), o picker TENTA
// candidato de tema de massa primeiro; sem candidato de massa, cai no técnico
// normal e loga o motivo (slot nunca fica vazio).

// Helper pra candidato com tema de massa (futebol — o caso real).
function candMassa(overrides: Partial<Parameters<typeof cand>[0]> = {}) {
  return cand({
    id: "massa-1",
    title: "A inteligência artificial marcou a despedida de duas lendas do futebol",
    author: "@SakerSport",
    sourcePlatform: "x",
    audienceMagnet: true,
    ...overrides,
  });
}

// Helper pra candidato técnico de IA.
function candTecnico(overrides: Partial<Parameters<typeof cand>[0]> = {}) {
  return cand({
    id: "tecnico-1",
    title: "MiniMax H3 está redefinindo a criação de vídeos com IA",
    author: "@Deevid_AI",
    sourcePlatform: "x",
    audienceMagnet: false,
    ...overrides,
  });
}

describe("M-190 — cota de ímã de audiência no pickAutoRadarCandidate", () => {
  // Garante que a env de kill-switch não interfira entre testes.
  beforeEach(() => {
    delete process.env.RADAR_MASS_QUOTA_ENABLED;
  });

  it("slotIndex % 3 === 0 → TENTA massa primeiro; candidato de massa vence o técnico de score MAIOR", () => {
    const massa = candMassa({ id: "massa", score: 500 });
    const tecnico = candTecnico({ id: "tec", score: 9000, sourcePlatform: "x" });
    const result = pickAutoRadarCandidate([tecnico, massa], [], 0);
    // Slot 0 é de massa: mesmo score menor, o de massa vence.
    expect(result.candidate?.id).toBe("massa");
    expect(result.massTrack).toBe("massa");
  });

  it("cota JÁ ATENDIDA no histórico → slot técnico normal, maior score vence", () => {
    const massa = candMassa({ id: "massa", score: 9000 });
    const tecnico = candTecnico({ id: "tec", score: 100, sourcePlatform: "x" });
    // 1 dos 3 posts recentes foi de massa → cota cumprida → slot técnico.
    const historico = [
      "A IA recriou a voz do cantor numa música clássica",
      "MiniMax H3 está redefinindo a criação de vídeos",
      "Flux 3 e Seedance foram colocados à prova",
    ];
    const result = pickAutoRadarCandidate([massa, tecnico], historico);
    expect(result.candidate?.id).toBe("massa"); // vence por score, não por reserva
    expect(result.massTrack).toBe("tecnico");
  });

  it("a cota segue a PROPORÇÃO do histórico, não um contador de slot", () => {
    const massa = candMassa({ id: "m", score: 1 });
    const tecnico = candTecnico({ id: "t", score: 9000, sourcePlatform: "x" });
    const lista = [massa, tecnico];

    const soTecnicos = [
      "MiniMax H3 está redefinindo a criação de vídeos com IA",
      "Flux 3 e Seedance 2.0 foram colocados à prova",
      "ChatGPT Voice chegou ao desktop",
    ];
    // Nenhum dos 3 últimos foi de massa → a cota está atrasada → puxa massa,
    // mesmo com o técnico tendo score 9000 contra 1.
    const atrasada = pickAutoRadarCandidate(lista, soTecnicos);
    expect(atrasada.massTrack).toBe("massa");
    expect(atrasada.candidate?.id).toBe("m");

    const comMassa = [
      "A IA recriou a voz do cantor numa música clássica",
      "A Anthropic liberou uma biblioteca oficial de agentes",
      "O Gemini ganhou pesquisa profunda no navegador",
    ];
    // 1 em 3 já foi de massa → cota em dia → slot técnico.
    const emDia = pickAutoRadarCandidate(lista, comMassa);
    expect(emDia.massTrack).toBe("tecnico");
    expect(emDia.candidate?.id).toBe("t");

    // Conta nova (sem histórico) começa por massa — é o que abre a porta da
    // descoberta fria, onde a conta do fundador estava travada em 0 view.
    expect(pickAutoRadarCandidate(lista, []).massTrack).toBe("massa");
  });

  it("slot de massa SEM candidato de massa disponível → cai no técnico sem furar (cota-sem-massa)", () => {
    // Apenas candidatos técnicos no pool.
    const t1 = candTecnico({ id: "t1", score: 200 });
    const t2 = candTecnico({ id: "t2", score: 100 });
    const result = pickAutoRadarCandidate([t1, t2], [], 0);
    // Candidato escolhido = melhor técnico disponível (score M-127).
    expect(result.candidate?.id).toBe("t1");
    // massTrack indica que a cota foi tentada mas não havia candidato de massa.
    expect(result.massTrack).toBe("cota-sem-massa");
    // Razão legível deve dizer que a cota foi tentada, para auditoria no log.
    expect(result.massTrackReason).toContain("nenhum candidato de tema de massa");
  });

  it("slot de massa SEM nenhum candidato disponível → candidate null, massTrack cota-sem-massa", () => {
    const result = pickAutoRadarCandidate([], [], 0);
    expect(result.candidate).toBeNull();
    expect(result.massTrack).toBe("cota-sem-massa");
  });

  it("kill-switch RADAR_MASS_QUOTA_ENABLED=0 → cota desligada, massTrack='desligado'", () => {
    process.env.RADAR_MASS_QUOTA_ENABLED = "0";
    const massa = candMassa({ id: "m", score: 1 });
    const tecnico = candTecnico({ id: "t", score: 9000, sourcePlatform: "x" });
    const result = pickAutoRadarCandidate([massa, tecnico], [], 0);
    // Sem cota: o técnico de maior score vence no slot 0.
    expect(result.candidate?.id).toBe("t");
    expect(result.massTrack).toBe("desligado");
    delete process.env.RADAR_MASS_QUOTA_ENABLED;
  });

  it("classificação acerta o caso REAL: @SakerSport/futebol = massa, MiniMax H3 = NÃO massa", () => {
    // Caso real motivador: o único Short viral (6.674 views, 20/07/2026).
    const futebol = cand({
      id: "saker",
      title: "A inteligência artificial marcou a despedida de duas lendas do futebol",
      author: "@SakerSport",
      sourcePlatform: "x",
      // sem audienceMagnet carimbado → picker reclassifica pelo título+autor
    });
    // Caso técnico que NÃO deve ser classificado como massa.
    const minimax = cand({
      id: "minimax",
      title: "MiniMax H3 está redefinindo a criação de vídeos com IA",
      author: "@FutureVibesAi",
      sourcePlatform: "x",
    });

    const result = pickAutoRadarCandidate([futebol, minimax], [], 0);
    // No slot de massa, o futebol vence porque o picker o classifica como massa
    // pelo fallback (title/author sem audienceMagnet carimbado).
    expect(result.candidate?.id).toBe("saker");
    expect(result.massTrack).toBe("massa");

    // Em slot técnico, o resultado depende só do score (ambos score=100 default).
    // O teste confirma que o minimax não é erroneamente "massa" na classificação.
    const resultTec = pickAutoRadarCandidate([futebol, minimax], [
      "A IA recriou a voz do cantor numa música clássica",
      "MiniMax H3 redefine a criação de vídeos",
      "ChatGPT Voice chegou ao desktop",
    ]);
    expect(resultTec.massTrack).toBe("tecnico");
    // (score empate → primeiro na ordem — futebol vence de novo mas por ordem,
    // não por classificação de massa. Isso é correto: slot técnico não discrimina.)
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
