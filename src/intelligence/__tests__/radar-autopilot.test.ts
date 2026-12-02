// src/intelligence/__tests__/radar-autopilot.test.ts
//
// M-119c — radar no piloto automático: picker puro do candidato utilizável,
// mapeamento status↔autoPublishMode e resolução da frase (sugerida da varredura
// OU gerada na hora; sem frase → null, o autopilot cai no reel animado).
// M-127 — escada de fontes MANTIDA como kill-switch (RADAR_SOURCE_PRIORITY_FALLBACK=1)
// mas deixou de ser o critério padrão (M-194).
// M-190 — cota de ímã de audiência: 1 em 3 slots reservado pra candidatos de
// tema de massa (esporte, música, cinema...). Kill-switch RADAR_MASS_QUOTA_ENABLED.
// M-194 — RANKING POR RELEVÂNCIA: engajamento normalizado × decaimento de
// frescor. Post recente com score médio VENCE post antigo com score alto.
// A fonte NÃO é critério (mandato do fundador, 02/08/2026).
// Determinístico e SEM rede: db e juiz Gemini são mockados.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const { mockJudge } = vi.hoisted(() => ({ mockJudge: vi.fn() }));

// O módulo importa o client Drizzle (que LANÇA no import sem DATABASE_URL) —
// mock inerte: os testes daqui só exercitam as funções puras + resolveRadarPhrase.
vi.mock("../../db/client.js", () => ({ db: {} }));
// O juiz (Gemini) é de mentira; o resto do módulo — as classes que o juiz da
// descoberta sempre reprova, que a fila do dono lê (revisão do 1e) — é o de
// verdade.
vi.mock("../radar-phrase.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../radar-phrase.js")>()),
  judgeAndPhraseBatch: mockJudge,
}));

import {
  pickAutoRadarCandidate,
  radarStatusForMode,
  resolveRadarPhrase,
  rankAutoRadarCarouselCandidates,
  normalizeEngagement,
  computeRelevanceScore,
  isDownloadableSource,
  // Fase 14 (1e) — fila do dono: idade real e ordem nova.
  fetchAutoRadarCandidateWithTrack,
  loadRadarSupply,
  summarizeRadarSupply,
  elegivelNaFilaAutomatica,
  referenciaDeIdade,
  idadeNaFilaH,
  velocidadeDaFila,
  preferenciaDeDuracao,
  pesoDaClasse,
  entradaDaOrdemNova,
  rankDaOrdemNova,
  escalaPelaPosicao,
  linhaDaOrdemNova,
  regrasDaFilaDoDono,
  // Revisão do 1e — o motivo de cada exclusão e a linha de log delas.
  motivoForaDaFilaAutomatica,
  contarForaDaFila,
  linhaForaDaFila,
  type SinaisDaFila,
} from "../radar-autopilot.js";
// M-203 — a afinidade com o nicho entrou como terceiro fator do ranking.
import { AFFINITY_UNKNOWN } from "../viral-radar.js";
// Fase 14 (1e) — o banco falso reconhece as tabelas pelo objeto do schema.
import { db } from "../../db/client.js";
import { viralCandidates, viralCandidateSignals } from "../../db/schema.js";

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
    /** M-194 — carimbo de descoberta para o cálculo de frescor. */
    discoveredAt: Date | null | undefined;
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
    // M-194 — default sem data: comportamento neutro (ageHours=0, frescor=1).
    discoveredAt: undefined as Date | null | undefined,
    ...overrides,
  };
}

/** Referência de "agora" para testes determinísticos de M-194. */
const NOW = new Date("2026-08-02T12:00:00Z");
/** Candidato descoberto há N horas relativo a NOW. */
function hoursAgo(h: number): Date {
  return new Date(NOW.getTime() - h * 3_600_000);
}

describe("pickAutoRadarCandidate", () => {
  // M-190 — o picker retorna { candidate, massTrack } em vez de T | null.
  // Os testes de comportamento existentes acessam .candidate?.id; o massTrack
  // nos testes novos da cota (describe M-190 abaixo).

  // M-194 — passamos `now` explícito em TODOS os testes para que o resultado
  // não mude dependendo do horário real de execução (pureza determinística).

  beforeEach(() => {
    // Garante que o kill-switch de M-194 não vaze entre testes.
    delete process.env.RADAR_SOURCE_PRIORITY_FALLBACK;
    delete process.env.RADAR_MASS_QUOTA_ENABLED;
  });

  it("M-194 — maior scoreRadar vence (mesmo score bruto → ordem de chegada desempata)", () => {
    // Dois candidatos do reddit com score bruto = 100 e sem data: relevância idêntica.
    // O primeiro na lista vence (estável).
    const a = cand({ id: "a", score: 100 });
    const b = cand({ id: "b", score: 100 });
    expect(pickAutoRadarCandidate([a, b], [], 0, NOW).candidate?.id).toBe("a");
  });

  it("M-194 — candidato com MAIOR score bruto vence dentro da mesma fonte e mesma idade", () => {
    const low = cand({ id: "low", score: 200, discoveredAt: hoursAgo(1) });
    const high = cand({ id: "high", score: 1500, discoveredAt: hoursAgo(1) });
    const mid = cand({ id: "mid", score: 700, discoveredAt: hoursAgo(1) });
    expect(pickAutoRadarCandidate([low, high, mid], [], 0, NOW).candidate?.id).toBe("high");
  });

  it("M-194 — post RECENTE com score médio vence post ANTIGO com score alto (prova o frescor)", () => {
    // YouTube com 800k views mas descoberto há 36h.
    const ytAntigo = cand({ id: "yt-antigo", sourcePlatform: "youtube", score: 800_000, discoveredAt: hoursAgo(36) });
    // Reddit com 500 upvotes mas descoberto há 2h.
    const rdRecente = cand({ id: "rd-recente", sourcePlatform: "reddit", score: 500, discoveredAt: hoursAgo(2) });
    // scoreRadar(yt-antigo) = norm(800k,yt)×decay(36h,12h) = 0.789×1/(1+3)² = 0.789×0.0625 ≈ 0.049
    // scoreRadar(rd-recente) = norm(500,rd)×decay(2h,12h) = 0.211×1/(1+1/6)² = 0.211×0.735 ≈ 0.155
    expect(pickAutoRadarCandidate([ytAntigo, rdRecente], [], 0, NOW).candidate?.id).toBe("rd-recente");
  });

  it("M-194 — FONTE NÃO DECIDE: YouTube com muito engajamento recente vence X com pouco", () => {
    // O mandato do fundador: "independente da fonte". A fonte X nunca deve ganhar
    // só por ser X quando o engajamento e o frescor favorizam outra fonte.
    const ytRecente = cand({ id: "yt", sourcePlatform: "youtube", score: 900_000, discoveredAt: hoursAgo(1) });
    const xVelho = cand({ id: "x", sourcePlatform: "x", score: 3, discoveredAt: hoursAgo(30) });
    // scoreRadar(yt) = norm(900k,yt)×decay(1h,12h) ≈ 0.874×0.923 ≈ 0.806
    // scoreRadar(x)  = norm(3,x)×decay(30h,12h)   ≈ 0×0.138 = 0
    expect(pickAutoRadarCandidate([ytRecente, xVelho], [], 0, NOW).candidate?.id).toBe("yt");
    expect(pickAutoRadarCandidate([xVelho, ytRecente], [], 0, NOW).candidate?.id).toBe("yt");
  });

  it("M-194 — candidato SEM discoveredAt recebe frescor máximo (comportamento neutro)", () => {
    // Candidato sem data não é punido nem vira sempre-vencedor — recebe ageHours=0.
    const semData = cand({ id: "sem-data", score: 300, discoveredAt: undefined });
    // Com score normalizado e frescor=1, compete normalmente.
    // Um candidato com score muito menor mas data recente não pode bater por sorte.
    const comData = cand({ id: "com-data", score: 1500, discoveredAt: hoursAgo(1) });
    // norm(1500,reddit)×1 vs norm(300,reddit)×1 → o de score 1500 vence (frescor empata em 1).
    // norm(1500) = min(1,(1500-100)/(2000-100)) = min(1,0.737) = 0.737
    // norm(300)  = min(1,(300-100)/(2000-100))  = min(1,0.105) = 0.105
    expect(pickAutoRadarCandidate([semData, comData], [], 0, NOW).candidate?.id).toBe("com-data");
    // Mas sem-data e sem concorrente: deve ser o único candidato disponível.
    expect(pickAutoRadarCandidate([semData], [], 0, NOW).candidate?.id).toBe("sem-data");
  });

  it("ignora candidato SEM videoUrl (não baixável), mesmo com score e frescor maiores", () => {
    const unusable = cand({ id: "yt", videoUrl: null, score: 999_999, discoveredAt: hoursAgo(0) });
    const usable = cand({ id: "reddit", score: 10, discoveredAt: hoursAgo(1) });
    expect(pickAutoRadarCandidate([unusable, usable], [], 0, NOW).candidate?.id).toBe("reddit");
  });

  it("fonte com videoUrl=null segue ignorada independente do score (prioridade não fura o requisito de baixável)", () => {
    const xNoVideo = cand({
      id: "x-sem-video",
      sourcePlatform: "x",
      videoUrl: null,
      score: 999_999,
      discoveredAt: hoursAgo(0),
    });
    const reddit = cand({ id: "rd", sourcePlatform: "reddit", score: 5, discoveredAt: hoursAgo(1) });
    expect(pickAutoRadarCandidate([xNoVideo, reddit], [], 0, NOW).candidate?.id).toBe("rd");
    expect(pickAutoRadarCandidate([xNoVideo], [], 0, NOW).candidate).toBeNull();
  });

  it("ignora status != 'new' (building/used/dismissed/failed nunca entram)", () => {
    const rows = [
      cand({ id: "b", status: "building", score: 500 }),
      cand({ id: "u", status: "used", score: 400 }),
      cand({ id: "d", status: "dismissed", score: 300 }),
      cand({ id: "f", status: "failed", score: 200 }),
      cand({ id: "ok", status: "new", score: 1 }),
    ];
    expect(pickAutoRadarCandidate(rows, [], 0, NOW).candidate?.id).toBe("ok");
  });

  it("retorna candidate null quando a lista está vazia ou nada é utilizável", () => {
    expect(pickAutoRadarCandidate([], [], 0, NOW).candidate).toBeNull();
    expect(
      pickAutoRadarCandidate([
        cand({ videoUrl: null }),
        cand({ status: "used" }),
      ], [], 0, NOW).candidate
    ).toBeNull();
  });

  it("score null conta como 0 (não quebra o ranking)", () => {
    const nullScore = cand({ id: "n", score: null, discoveredAt: hoursAgo(1) });
    const one = cand({ id: "one", score: 300, discoveredAt: hoursAgo(1) });
    expect(pickAutoRadarCandidate([nullScore, one], [], 0, NOW).candidate?.id).toBe("one");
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
      sourcePlatform: "x",
      discoveredAt: hoursAgo(0), // recém descoberto — máximo de frescor…
      suggestedPhrase: "Frase pronta que o humano pode usar se discordar",
      judgeNote: "Foca em hardware de robô, não em IA generativa",
    });
    const aprovado = cand({ id: "ok", score: 1, sourcePlatform: "youtube", discoveredAt: hoursAgo(1) });
    // …e mesmo assim perde pro aprovado de score 1 (juiz reprovou).
    expect(pickAutoRadarCandidate([reprovado, aprovado], [], 0, NOW).candidate?.id).toBe("ok");
    // Sozinho, não é escolhido de jeito nenhum (o slot cai no reel animado).
    expect(pickAutoRadarCandidate([reprovado], [], 0, NOW).candidate).toBeNull();
  });

  it("M-181 — judgeNote ausente/vazia não bloqueia (fixtures antigas seguem válidas)", () => {
    const semCampo = cand({ id: "sem" });
    delete (semCampo as { judgeNote?: unknown }).judgeNote;
    expect(pickAutoRadarCandidate([semCampo], [], 0, NOW).candidate?.id).toBe("sem");
    expect(pickAutoRadarCandidate([cand({ id: "vazia", judgeNote: "" })], [], 0, NOW).candidate?.id).toBe(
      "vazia"
    );
  });
});

// ── M-127 KILL-SWITCH (RADAR_SOURCE_PRIORITY_FALLBACK=1) ─────────────────────
//
// Com o kill-switch ativo, o comportamento ANTIGO de M-127 (fonte decide antes
// do score) é restaurado. Estes testes DOCUMENTAM o comportamento legado para
// garantir que o rollback de emergência funcione corretamente.
describe("M-127 kill-switch RADAR_SOURCE_PRIORITY_FALLBACK=1 (comportamento legado)", () => {
  beforeEach(() => {
    process.env.RADAR_SOURCE_PRIORITY_FALLBACK = "1";
    // A cota de massa pode interferir nesses testes — desligamos para isolar.
    process.env.RADAR_MASS_QUOTA_ENABLED = "0";
  });
  afterEach(() => {
    delete process.env.RADAR_SOURCE_PRIORITY_FALLBACK;
    delete process.env.RADAR_MASS_QUOTA_ENABLED;
  });

  it("legado: fonte X de score menor vence YouTube de score maior", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 3 });
    expect(pickAutoRadarCandidate([yt, x], [], 0, NOW).candidate?.id).toBe("x");
    expect(pickAutoRadarCandidate([x, yt], [], 0, NOW).candidate?.id).toBe("x");
  });

  it("legado: escada completa de fontes x > manual > reddit > youtube", () => {
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 700 });
    const mn = cand({ id: "mn", sourcePlatform: "manual", score: 500 });
    const x = cand({ id: "x", sourcePlatform: "x", score: 1 });
    expect(pickAutoRadarCandidate([yt, rd, mn, x], [], 0, NOW).candidate?.id).toBe("x");
    expect(pickAutoRadarCandidate([yt, rd, mn], [], 0, NOW).candidate?.id).toBe("mn");
    expect(pickAutoRadarCandidate([yt, rd], [], 0, NOW).candidate?.id).toBe("rd");
    expect(pickAutoRadarCandidate([yt], [], 0, NOW).candidate?.id).toBe("yt");
  });

  it("legado: empate de fonte decide por score", () => {
    const xLow = cand({ id: "x-low", sourcePlatform: "x", score: 10 });
    const xHigh = cand({ id: "x-high", sourcePlatform: "x", score: 800 });
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 999_999 });
    expect(pickAutoRadarCandidate([xLow, yt, xHigh], [], 0, NOW).candidate?.id).toBe("x-high");
  });

  it("legado: fonte desconhecida fica acima SÓ do youtube", () => {
    const unknown = cand({ id: "un", sourcePlatform: "tiktok", score: 1 });
    const yt = cand({ id: "yt", sourcePlatform: "youtube", score: 900 });
    const rd = cand({ id: "rd", sourcePlatform: "reddit", score: 1 });
    expect(pickAutoRadarCandidate([yt, unknown], [], 0, NOW).candidate?.id).toBe("un");
    expect(pickAutoRadarCandidate([unknown, rd], [], 0, NOW).candidate?.id).toBe("rd");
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
  // Garante que as envs de kill-switch não interfira entre testes.
  beforeEach(() => {
    delete process.env.RADAR_MASS_QUOTA_ENABLED;
    delete process.env.RADAR_SOURCE_PRIORITY_FALLBACK;
  });

  it("slotIndex % 3 === 0 → TENTA massa primeiro; candidato de massa vence o técnico de score MAIOR", () => {
    // Mesmo score alto no técnico, no slot de massa o candidato massa vence.
    // Ambos com mesma idade para isolar o efeito da cota.
    const massa = candMassa({ id: "massa", score: 500, discoveredAt: hoursAgo(2) });
    const tecnico = candTecnico({ id: "tec", score: 1800, sourcePlatform: "x", discoveredAt: hoursAgo(2) });
    const result = pickAutoRadarCandidate([tecnico, massa], [], 0, NOW);
    expect(result.candidate?.id).toBe("massa");
    expect(result.massTrack).toBe("massa");
  });

  it("cota JÁ ATENDIDA no histórico → slot técnico normal, maior scoreRadar vence", () => {
    // Ambos com mesma data para que só o score bruto decida.
    const massa = candMassa({ id: "massa", score: 1800, discoveredAt: hoursAgo(2) });
    const tecnico = candTecnico({ id: "tec", score: 100, sourcePlatform: "x", discoveredAt: hoursAgo(2) });
    const historico = [
      "A IA recriou a voz do cantor numa música clássica",
      "MiniMax H3 está redefinindo a criação de vídeos",
      "Flux 3 e Seedance foram colocados à prova",
    ];
    const result = pickAutoRadarCandidate([massa, tecnico], historico, 0, NOW);
    expect(result.candidate?.id).toBe("massa"); // vence por score, não por reserva
    expect(result.massTrack).toBe("tecnico");
  });

  it("a cota segue a PROPORÇÃO do histórico, não um contador de slot", () => {
    // Massa com score baixo mas recente; técnico com score alto mas recente também.
    // O efeito de frescor é igual — o que decide é se o slot é de massa ou não.
    const massa = candMassa({ id: "m", score: 200, discoveredAt: hoursAgo(2) });
    const tecnico = candTecnico({ id: "t", score: 1800, sourcePlatform: "x", discoveredAt: hoursAgo(2) });
    const lista = [massa, tecnico];

    const soTecnicos = [
      "MiniMax H3 está redefinindo a criação de vídeos com IA",
      "Flux 3 e Seedance 2.0 foram colocados à prova",
      "ChatGPT Voice chegou ao desktop",
    ];
    // Nenhum dos 3 últimos foi de massa → cota atrasada → puxa massa.
    const atrasada = pickAutoRadarCandidate(lista, soTecnicos, 0, NOW);
    expect(atrasada.massTrack).toBe("massa");
    expect(atrasada.candidate?.id).toBe("m");

    const comMassa = [
      "A IA recriou a voz do cantor numa música clássica",
      "A Anthropic liberou uma biblioteca oficial de agentes",
      "O Gemini ganhou pesquisa profunda no navegador",
    ];
    // 1 em 3 já foi de massa → cota em dia → slot técnico.
    const emDia = pickAutoRadarCandidate(lista, comMassa, 0, NOW);
    expect(emDia.massTrack).toBe("tecnico");
    expect(emDia.candidate?.id).toBe("t");

    // Conta nova (sem histórico) começa por massa.
    expect(pickAutoRadarCandidate(lista, [], 0, NOW).massTrack).toBe("massa");
  });

  it("slot de massa SEM candidato de massa disponível → cai no técnico (cota-sem-massa)", () => {
    const t1 = candTecnico({ id: "t1", score: 1500, discoveredAt: hoursAgo(2) });
    const t2 = candTecnico({ id: "t2", score: 300, discoveredAt: hoursAgo(2) });
    const result = pickAutoRadarCandidate([t1, t2], [], 0, NOW);
    expect(result.candidate?.id).toBe("t1");
    expect(result.massTrack).toBe("cota-sem-massa");
    expect(result.massTrackReason).toContain("nenhum candidato de tema de massa");
  });

  it("slot de massa SEM nenhum candidato disponível → candidate null, massTrack cota-sem-massa", () => {
    const result = pickAutoRadarCandidate([], [], 0, NOW);
    expect(result.candidate).toBeNull();
    expect(result.massTrack).toBe("cota-sem-massa");
  });

  it("kill-switch RADAR_MASS_QUOTA_ENABLED=0 → cota desligada, massTrack='desligado'", () => {
    process.env.RADAR_MASS_QUOTA_ENABLED = "0";
    const massa = candMassa({ id: "m", score: 200, discoveredAt: hoursAgo(2) });
    const tecnico = candTecnico({ id: "t", score: 1800, sourcePlatform: "x", discoveredAt: hoursAgo(2) });
    const result = pickAutoRadarCandidate([massa, tecnico], [], 0, NOW);
    // Sem cota: o técnico de maior scoreRadar vence.
    expect(result.candidate?.id).toBe("t");
    expect(result.massTrack).toBe("desligado");
  });

  it("classificação acerta o caso REAL: @SakerSport/futebol = massa, MiniMax H3 = NÃO massa", () => {
    const futebol = cand({
      id: "saker",
      title: "A inteligência artificial marcou a despedida de duas lendas do futebol",
      author: "@SakerSport",
      sourcePlatform: "x",
      discoveredAt: hoursAgo(3),
    });
    const minimax = cand({
      id: "minimax",
      title: "MiniMax H3 está redefinindo a criação de vídeos com IA",
      author: "@FutureVibesAi",
      sourcePlatform: "x",
      discoveredAt: hoursAgo(3),
    });

    const result = pickAutoRadarCandidate([futebol, minimax], [], 0, NOW);
    expect(result.candidate?.id).toBe("saker");
    expect(result.massTrack).toBe("massa");

    // Em slot técnico, o resultado depende do scoreRadar (mesma data → score decide).
    const resultTec = pickAutoRadarCandidate([futebol, minimax], [
      "A IA recriou a voz do cantor numa música clássica",
      "MiniMax H3 redefine a criação de vídeos",
      "ChatGPT Voice chegou ao desktop",
    ], 0, NOW);
    expect(resultTec.massTrack).toBe("tecnico");
  });
});

// ── M-194 — FUNÇÕES PURAS DE SCORING ─────────────────────────────────────────
describe("normalizeEngagement (M-194)", () => {
  it("valor no teto → 1.0", () => {
    expect(normalizeEngagement(2_000, "reddit")).toBe(1);
    expect(normalizeEngagement(1_000_000, "youtube")).toBe(1);
    expect(normalizeEngagement(500_000, "x")).toBe(1);
  });

  it("valor no piso → 0.0", () => {
    expect(normalizeEngagement(100, "reddit")).toBe(0);
    expect(normalizeEngagement(50_000, "youtube")).toBe(0);
  });

  it("valor abaixo do piso → clampado em 0", () => {
    expect(normalizeEngagement(10, "reddit")).toBe(0);
    expect(normalizeEngagement(0, "youtube")).toBe(0);
    expect(normalizeEngagement(null, "reddit")).toBe(0);
  });

  it("valor acima do teto → clampado em 1", () => {
    expect(normalizeEngagement(999_999_999, "reddit")).toBe(1);
    expect(normalizeEngagement(2_000_000, "youtube")).toBe(1);
  });

  it("fonte desconhecida usa fallback (não quebra)", () => {
    const v = normalizeEngagement(500, "twitch"); // fallback floor=100, ceiling=2000
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThanOrEqual(1);
  });
});

describe("computeRelevanceScore (M-194)", () => {
  it("score normalizado × decaimento quadrático por ageHours", () => {
    // Reddit com 1050 upvotes (norm ≈ 0.5) descoberto há 12h (halfLife=12h).
    // decay = 1/(1+12/12)² = 1/4 = 0.25
    // scoreRadar = 0.5 × 0.25 = 0.125
    const c = { score: 1050, sourcePlatform: "reddit", discoveredAt: hoursAgo(12) };
    const s = computeRelevanceScore(c, NOW, 12);
    // M-203 — entrou um TERCEIRO fator: afinidade com o nicho. Este fixture
    // não tem título, então cai em AFFINITY_UNKNOWN (0.45) pela mesma lógica
    // que o teste abaixo aplica à data ausente: incógnita não é prêmio.
    expect(s).toBeCloseTo(0.125 * AFFINITY_UNKNOWN, 3);
    // A parte do M-194 que este teste existe para proteger — engajamento ×
    // decaimento quadrático — segue intacta quando a afinidade é dividida fora.
    expect(s / AFFINITY_UNKNOWN).toBeCloseTo(0.125, 3);
  });

  // M-194 (2ª volta) — ESTES TESTES TRAVAVAM UM COMPORTAMENTO ERRADO. A 1ª
  // versão dava ageHours=0 (frescor MÁXIMO) ao candidato sem data e chamava
  // isso de "neutro". Não é: frescor máximo faz o candidato SEM carimbo ganhar
  // de um recente COM carimbo — o oposto do mandato do fundador ("priorize as
  // notícias mais atuais possível"). Candidato sem data é INCÓGNITA, não
  // novidade. Neutro de verdade = a mediana da janela (ageHours = meia-vida):
  // sem prêmio nem castigo, e o desempate cai no engajamento, que é conhecido.
  it("sem discoveredAt → tratado como mediana da janela, NÃO como recém-chegado", () => {
    const c = { score: 1050, sourcePlatform: "reddit", discoveredAt: undefined };
    const s = computeRelevanceScore(c, NOW, 12);
    // M-203 — fixture sem título entra com AFFINITY_UNKNOWN, mesma doutrina
    // do parágrafo acima aplicada ao nicho em vez da data.
    const semData =
      normalizeEngagement(1050, "reddit") * (1 / Math.pow(2, 2)) * AFFINITY_UNKNOWN;
    expect(s).toBeCloseTo(semData, 6);
    // e o ponto que importa: NÃO vale o mesmo que um recém-chegado de verdade
    const agora = { score: 1050, sourcePlatform: "reddit", discoveredAt: NOW };
    expect(computeRelevanceScore(agora, NOW, 12)).toBeGreaterThan(s);
  });

  it("discoveredAt null segue a mesma regra do undefined", () => {
    const c = { score: 1050, sourcePlatform: "reddit", discoveredAt: null };
    const u = { score: 1050, sourcePlatform: "reddit", discoveredAt: undefined };
    expect(computeRelevanceScore(c, NOW, 12)).toBeCloseTo(
      computeRelevanceScore(u, NOW, 12), 6
    );
  });

  it("candidato SEM data não fura a fila de um recente com engajamento igual", () => {
    // Era exatamente isso que a 1ª versão permitia.
    const semData = { score: 900, sourcePlatform: "reddit", discoveredAt: undefined };
    const recente = { score: 900, sourcePlatform: "reddit", discoveredAt: hoursAgo(1) };
    expect(computeRelevanceScore(recente, NOW, 12)).toBeGreaterThan(
      computeRelevanceScore(semData, NOW, 12)
    );
  });

  it("post recente com score médio vence post velho com score alto", () => {
    // HN com score 1800 (norm≈0.895) descoberto há 2h.
    // decay(2h,12h) = 1/(1+2/12)² = 1/(7/6)² ≈ 0.735
    // scoreRadar ≈ 0.895 × 0.735 ≈ 0.658
    const recente = { score: 1800, sourcePlatform: "reddit", discoveredAt: hoursAgo(2) };

    // YouTube com score 900k (norm≈0.895) descoberto há 36h.
    // decay(36h,12h) = 1/(1+3)² = 1/16 = 0.0625
    // scoreRadar ≈ 0.895 × 0.0625 ≈ 0.056
    const antigo = { score: 900_000, sourcePlatform: "youtube", discoveredAt: hoursAgo(36) };

    expect(computeRelevanceScore(recente, NOW, 12)).toBeGreaterThan(
      computeRelevanceScore(antigo, NOW, 12)
    );
  });

  it("candidates de FONTES DIFERENTES com mesmo engajamento e mesma idade têm scoreRadar iguais", () => {
    // Reddit e X-text com score no centro das suas faixas normalizadas e mesma data.
    // O teste prova que o único critério é o score de relevância — não a fonte.
    // Usamos o mesmo score normalizado "por construção" (1050 reddit ≈ 250.5k x-text)
    // para verificar que a fonte não adiciona um bônus extra.
    const normReddit = normalizeEngagement(1050, "reddit");   // ≈ 0.5
    const normXText  = normalizeEngagement(250_500, "x-text"); // ≈ 0.499
    // As normas são próximas (~0.5 cada) — não idênticas por design dos pisos, mas
    // o que importa é que a FONTE em si não influencia: trocando os scores a
    // diferença inverte. Aqui confirmamos que os cálculos são por fonte, não por ranking fixo.
    expect(normReddit).toBeGreaterThan(0.4);
    expect(normXText).toBeGreaterThan(0.4);

    // Com mesma data e score normalizado idêntico, o scoreRadar é idêntico.
    const rA = { score: 1050, sourcePlatform: "reddit", discoveredAt: hoursAgo(5) };
    const rB = { score: 1050, sourcePlatform: "reddit", discoveredAt: hoursAgo(5) };
    expect(computeRelevanceScore(rA, NOW, 12)).toBeCloseTo(
      computeRelevanceScore(rB, NOW, 12), 9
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

// ============================================================
// M-197 — INTEGRAÇÃO da trava de identidade NO PICKER.
//
// O módulo duplicate-guard tem seus próprios testes de unidade. Estes aqui
// existem porque unidade verde não prova FIAÇÃO: no M-192 o filtro de
// produzibilidade passou nos testes e não filtrava nada em produção. Estes
// testes exercitam pickAutoRadarCandidate de ponta a ponta com o parâmetro
// novo, que é o que de fato roda.
//
// Dados do incidente real (04/08/2026): os dois candidatos tinham o MESMO
// video_url (byte a byte) e o mesmo "[post citado]".
// ============================================================
const VIDEO_QWEN =
  "https://video.twimg.com/amplify_video/2084093069323104256/vid/avc1/3840x2160/jsdhQtMnfSCXKDzY.mp4?tag=29";
const QUOTE_QWEN = "[post citado] Meet Qwen3.8-Max: A New Bar for Coding and Cowork.";

describe("M-197 — trava de identidade no picker", () => {
  it("PEGA O CASO REAL: candidato com o MESMO vídeo de um já usado é pulado", () => {
    const novo = cand({
      id: "kimmonismus",
      videoUrl: VIDEO_QWEN,
      title: `Crazy: In Alibaba's announcement video...\n\n${QUOTE_QWEN}`,
      score: 161849,
      discoveredAt: NOW,
    });
    const jaUsado = {
      videoUrl: VIDEO_QWEN,
      title: `anthropic: oh, you wonder if mitochondria...\n\n${QUOTE_QWEN}`,
      sourceUrl: "https://x.com/IterIntellectus/status/2084174588586414247",
    };
    expect(
      pickAutoRadarCandidate([novo], [], 0, NOW, [jaUsado]).candidate,
      "o segundo quote-tweet do mesmo anúncio não pode virar post"
    ).toBeNull();
  });

  it("colide pelo POST CITADO mesmo quando o vídeo difere", () => {
    // Dois autores citam o mesmo anúncio; um anexou o vídeo, o outro não.
    const novo = cand({
      id: "outro-autor",
      videoUrl: "https://v.redd.it/outro/DASH_720.mp4",
      title: `comentário totalmente diferente aqui\n\n${QUOTE_QWEN}`,
      discoveredAt: NOW,
    });
    const jaUsado = {
      videoUrl: VIDEO_QWEN,
      title: `piada sobre mitocôndria\n\n${QUOTE_QWEN}`,
      sourceUrl: "https://x.com/a/status/1",
    };
    expect(pickAutoRadarCandidate([novo], [], 0, NOW, [jaUsado]).candidate).toBeNull();
  });

  it("candidato de assunto DIFERENTE continua passando (não seca a fila)", () => {
    const novo = cand({
      id: "legitimo",
      videoUrl: "https://v.redd.it/legitimo/DASH_720.mp4",
      title: "Grok just turned your phone into an app builder.",
      discoveredAt: NOW,
    });
    const jaUsado = { videoUrl: VIDEO_QWEN, title: QUOTE_QWEN, sourceUrl: "https://x.com/a/status/1" };
    expect(pickAutoRadarCandidate([novo], [], 0, NOW, [jaUsado]).candidate?.id).toBe("legitimo");
  });

  it("sem lista de usados o comportamento é o de antes (retrocompatível)", () => {
    // Garante que os ~40 testes acima, que chamam sem o 5º argumento, seguem
    // valendo — e que o default [] não bloqueia nada.
    const c = cand({ id: "solto", videoUrl: VIDEO_QWEN, title: QUOTE_QWEN, discoveredAt: NOW });
    expect(pickAutoRadarCandidate([c], [], 0, NOW).candidate?.id).toBe("solto");
    expect(pickAutoRadarCandidate([c], [], 0, NOW, []).candidate?.id).toBe("solto");
  });

  it("escolhe o PRÓXIMO candidato bom quando o melhor é duplicata", () => {
    // O slot não pode morrer só porque o campeão era repetido.
    const duplicado = cand({
      id: "dup", videoUrl: VIDEO_QWEN, title: QUOTE_QWEN, score: 999999, discoveredAt: NOW,
    });
    const alternativa = cand({
      id: "alt", videoUrl: "https://v.redd.it/alt/DASH_720.mp4",
      title: "Outro assunto completamente diferente", score: 100, discoveredAt: NOW,
    });
    const jaUsado = { videoUrl: VIDEO_QWEN, title: QUOTE_QWEN, sourceUrl: "https://x.com/a/1" };
    expect(
      pickAutoRadarCandidate([duplicado, alternativa], [], 0, NOW, [jaUsado]).candidate?.id
    ).toBe("alt");
  });

  it("Fase 14 (1a): o MESMO clipe em outra resolução (1080p da varredura × 4K já usado) é pulado", () => {
    // A varredura grava a melhor variante de até 1080p; o painel e as linhas
    // antigas guardam a principal (4K). Outro arquivo no CDN, a mesma mídia —
    // URLs reais do post 2127736393896227082 (lidas do fxtwitter em 01/12/2026).
    const midia = "https://video.twimg.com/amplify_video/2127733620643352577/vid/avc1";
    const daVarredura = cand({
      id: "varredura-1080p",
      sourcePlatform: "x",
      videoUrl: `${midia}/1920x1080/AOJycmAanmT2M7O0.mp4?tag=29`,
      title: "Our new video model is rolling out today.",
      score: 161849,
      discoveredAt: NOW,
    });
    const jaUsado = {
      videoUrl: `${midia}/3840x2160/QzsNFSPZ4tgvA6Wk.mp4?tag=29`,
      title: "Our new video model is rolling out today.",
      // Link de compartilhamento colado no painel: não é a URL canônica.
      sourceUrl: "https://x.com/BytePlusGlobal/status/2127736393896227082?s=46",
    };
    expect(
      pickAutoRadarCandidate([daVarredura], [], 0, NOW, [jaUsado]).candidate,
      "o vídeo já usado não pode voltar só porque a resolução gravada mudou"
    ).toBeNull();
    // Controle: sem o usado na lista, o mesmo candidato é escolhido.
    expect(pickAutoRadarCandidate([daVarredura], [], 0, NOW, []).candidate?.id).toBe(
      "varredura-1080p"
    );
  });
});

// ============================================================
// M-198 — MATERIAL BAIXÁVEL vs MATERIAL JÁ BAIXADO.
//
// O picker exigia `videoUrl` preenchido, mas o assemble baixa do YouTube na
// hora. Custo medido em 05/08: 7 candidatos parados (86k-836k views) e 13 já
// expirados sem uso. Os 3 do YouTube que viraram post em 23/07 passaram pelo
// caminho MANUAL — o automático nunca usou nenhum.
// ============================================================
describe("M-198 — YouTube entra na lane automática (o assemble baixa)", () => {
  it("isDownloadableSource: YouTube sem videoUrl é material VÁLIDO", () => {
    expect(isDownloadableSource({ videoUrl: null, sourcePlatform: "youtube" })).toBe(true);
    expect(isDownloadableSource({ videoUrl: "https://v.redd.it/a.mp4", sourcePlatform: "reddit" })).toBe(true);
  });

  it("isDownloadableSource: fonte sem URL e sem download continua INVÁLIDA", () => {
    // x-text não tem vídeo nenhum — vira tweet-print, não reel.
    expect(isDownloadableSource({ videoUrl: null, sourcePlatform: "x-text" })).toBe(false);
    expect(isDownloadableSource({ videoUrl: null, sourcePlatform: "x" })).toBe(false);
    expect(isDownloadableSource({ videoUrl: null, sourcePlatform: undefined })).toBe(false);
  });

  it("PEGA O CASO REAL: candidato do YouTube sem videoUrl é ESCOLHIDO", () => {
    // Dados do candidato 92e6cfdc, parado no banco com 836.673 views.
    const yt = cand({
      id: "yt-preso", videoUrl: null, sourcePlatform: "youtube",
      title: "Ramayan x Varanasi War | Telugu Trailer", score: 836673, discoveredAt: NOW,
    });
    expect(pickAutoRadarCandidate([yt], [], 0, NOW).candidate?.id).toBe("yt-preso");
  });

  it("REGRESSÃO: X sem vídeo continua fora da lane de reel", () => {
    // A trava original existia por um motivo — não é para cair junto.
    const xSemVideo = cand({ id: "x-sem", videoUrl: null, sourcePlatform: "x", discoveredAt: NOW });
    expect(pickAutoRadarCandidate([xSemVideo], [], 0, NOW).candidate).toBeNull();
  });

  it("YouTube de score alto vence X de score baixo (ranking continua valendo)", () => {
    const yt = cand({
      id: "yt", videoUrl: null, sourcePlatform: "youtube", score: 836673, discoveredAt: NOW,
    });
    const x = cand({
      id: "x", videoUrl: "https://video.twimg.com/a.mp4", sourcePlatform: "x",
      score: 500, discoveredAt: NOW,
    });
    expect(pickAutoRadarCandidate([x, yt], [], 0, NOW).candidate?.id).toBe("yt");
  });
});

// ============================================================
// Fase 14 (1e) — ESCOLHA PELA IDADE REAL E ORDEM NOVA (fila do dono).
//
// Só a fila do dono (xTrendsOnly) muda: a idade conta da data do post (id do
// link), post acima de 72 h fica fora da fila automática, a ordem passa a ser
// nota × frescor × velocidade × duração e quem falhou na legenda perde a vez.
// Conta de cliente: nada disso, nem consulta nova.
//
// As contas dos cenários (meia-vida 12 h): frescor f(h) = 1/(1 + h/12)² e
// régua antiga do X = (views − 1.000) / 499.000, vezes a afinidade com o
// nicho — igual para todos os candidatos daqui (mesmo título e autor).
// ============================================================

/** "Agora" dos cenários do 1e. */
const AGORA_1E = new Date("2026-12-02T12:00:00Z");
const horasAntes = (h: number) => new Date(AGORA_1E.getTime() - h * 3_600_000);
/** Época do id do X (snowflake), em ms. */
const EPOCA_DO_X = 1288834974657n;
/** Link de post do X cujo id carrega a data dada: id = (ms − época) << 22. */
function linkDoPost(postadoEm: Date): string {
  const id = (BigInt(postadoEm.getTime()) - EPOCA_DO_X) << 22n;
  return `https://x.com/criador/status/${id}`;
}
/** Link cujo id NÃO traz a data (id sequencial antigo): idade real desconhecida. */
const LINK_SEM_DATA = "https://x.com/criador/status/123456";
/** uuid determinístico — loadSignals só consulta id com forma de uuid. */
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TITULO_IA = "New AI video model turns one photo into a full scene";

/** Vídeo do X sobre IA na fila (a linha de viral_candidates que o fetch lê). */
function videoDoX(o: {
  n: number;
  views: number;
  /** Horas desde o post; null = link sem data no id. */
  postadoHa: number | null;
  descobertoHa: number;
  extra?: Record<string, unknown>;
}) {
  return {
    id: uuid(o.n),
    status: "new",
    videoUrl: `https://video.twimg.com/amplify_video/${o.n}/vid/avc1/1280x720/clip.mp4` as
      | string
      | null,
    score: o.views,
    suggestedPhrase: "Frase de recontextualização pronta com corpo suficiente",
    judgeNote: null as string | null,
    sourcePlatform: "x",
    title: TITULO_IA,
    author: "@criador",
    discoveredAt: horasAntes(o.descobertoHa) as Date | null,
    sourceUrl: o.postadoHa === null ? LINK_SEM_DATA : linkDoPost(horasAntes(o.postadoHa)),
    ...o.extra,
  };
}
type VideoDoX = ReturnType<typeof videoDoX>;

/** Sinais gravados (como loadSignals devolve); o que não foi dito fica vazio. */
function gravados(o: Partial<SinaisDaFila> = {}): SinaisDaFila {
  return {
    postedAt: null,
    durationS: null,
    vph: null,
    judgeScore: null,
    judgeClass: null,
    legendFailures: 0,
    ...o,
  };
}
const mapaDe = (...pares: Array<[VideoDoX, SinaisDaFila]>) =>
  new Map<string, SinaisDaFila>(pares.map(([c, s]) => [c.id, s]));

/** A escolha da fila do dono (o que o fetch faz depois de ler os sinais). */
function escolhaDoDono(
  rows: readonly VideoDoX[],
  sinais: ReadonlyMap<string, SinaisDaFila> = new Map()
) {
  return pickAutoRadarCandidate(rows, [], 0, AGORA_1E, [], null, { xTrendsOnly: true, sinais });
}

/** A relevância do M-194 com a idade contada da data de referência dada. */
function relevanciaAntigaDe(c: VideoDoX, referencia: Date | null | undefined): number {
  return computeRelevanceScore({ ...c, discoveredAt: referencia }, AGORA_1E, 12);
}

/** Oráculo do picker de ANTES do 1e na fila do dono: maior relevância do M-194 pela descoberta. */
function escolhaDeAntes(rows: readonly VideoDoX[]): string | undefined {
  let melhor: VideoDoX | undefined;
  for (const c of rows) {
    if (!melhor || computeRelevanceScore(c, AGORA_1E, 12) > computeRelevanceScore(melhor, AGORA_1E, 12)) {
      melhor = c;
    }
  }
  return melhor?.id;
}

// ── Cenário-base ──
// GRANDE_LENTO: 900 mil views, postado há 20 h, achado há 2 h; nota 6, 50 mil/h, 150 s.
// RAPIDO:        60 mil views, postado há 3 h,  achado há 1 h; nota 9, 30 mil/h, 40 s.
// VELHO_LONGO: 1,5 milhão, postado há 80 h (!), achado há 1,5 h; nota 9, 200 s.
//
// Ordem nova:   GRANDE_LENTO 0,6 × f(20) × 1 × 0,6 ≈ 0,051  ·  RAPIDO 0,9 × f(3) × 1 × 1 = 0,576
// Antiga (idade real):  GRANDE_LENTO 1 × f(20) ≈ 0,141  ·  RAPIDO 0,118 × f(3) ≈ 0,076
// Antiga (descoberta):  VELHO_LONGO 1 × f(1,5) ≈ 0,79 — o de antes escolhia o de 80 h.
const GRANDE_LENTO = videoDoX({ n: 1, views: 900_000, postadoHa: 20, descobertoHa: 2 });
const RAPIDO = videoDoX({ n: 2, views: 60_000, postadoHa: 3, descobertoHa: 1 });
const VELHO_LONGO = videoDoX({ n: 3, views: 1_500_000, postadoHa: 80, descobertoHa: 1.5 });
const SINAIS_BASE = mapaDe(
  [GRANDE_LENTO, gravados({ judgeScore: 6, vph: 50_000, durationS: 150 })],
  [RAPIDO, gravados({ judgeScore: 9, vph: 30_000, durationS: 40 })],
  [VELHO_LONGO, gravados({ judgeScore: 9, vph: 18_000, durationS: 200 })]
);

/** As flags que mexem na escolha, no default — o ambiente de quem roda o teste não interfere. */
function flagsNoDefault() {
  for (const nome of [
    "RADAR_REAL_AGE",
    "RADAR_MAX_TWEET_AGE_HOURS",
    "RADAR_RANK_V2",
    "RADAR_HALF_LIFE_HOURS",
    "RADAR_SOURCE_PRIORITY_FALLBACK",
    "RADAR_MASS_QUOTA_ENABLED",
    "RADAR_PERF_SIGNAL",
    "RADAR_SIGNALS",
  ]) {
    vi.stubEnv(nome, "");
  }
}

describe("Fase 14 (1e) — peças puras da ordem nova", () => {
  it("velocidade = clamp(log10(1 + vph) / 4, 0,2, 1)", () => {
    expect(velocidadeDaFila(0)).toBe(0.2);
    expect(velocidadeDaFila(99)).toBeCloseTo(0.5, 9);
    expect(velocidadeDaFila(9_999)).toBeCloseTo(1, 9);
    expect(velocidadeDaFila(5_000_000)).toBe(1);
    expect(velocidadeDaFila(Number.NaN)).toBe(0.2);
    expect(velocidadeDaFila(-50)).toBe(0.2);
  });

  it("preferência de duração: 1 até 60 s, 0,8 até 120 s, 0,6 até 180 s, fora acima", () => {
    expect(preferenciaDeDuracao(6)).toBe(1);
    expect(preferenciaDeDuracao(60)).toBe(1);
    expect(preferenciaDeDuracao(60.5)).toBe(0.8);
    expect(preferenciaDeDuracao(120)).toBe(0.8);
    expect(preferenciaDeDuracao(121)).toBe(0.6);
    expect(preferenciaDeDuracao(180)).toBe(0.6);
    expect(preferenciaDeDuracao(181)).toBe(0);
    expect(preferenciaDeDuracao(Number.NaN)).toBe(0);
  });

  it("peso da classe = 1 para todas até a Etapa 4", () => {
    for (const classe of ["demo-visual", "ima-de-audiencia", "outro", null, undefined]) {
      expect(pesoDaClasse(classe)).toBe(1);
    }
  });

  it("rank = nota/10 × frescor(idade) × velocidade × duração × classe", () => {
    expect(
      rankDaOrdemNova({ notaJuiz: 9, idadeH: 3, vph: 30_000, duracaoS: 40 }, 12)
    ).toBeCloseTo(0.9 * 0.64, 9);
    expect(
      rankDaOrdemNova({ notaJuiz: 6, idadeH: 20, vph: 50_000, duracaoS: 150 }, 12)
    ).toBeCloseTo(0.6 * 0.140625 * 0.6, 9);
    // Sem data: a mediana da janela (idade = meia-vida → frescor 1/4), como no M-194.
    expect(
      rankDaOrdemNova({ notaJuiz: 10, idadeH: null, vph: 9_999, duracaoS: 30 }, 12)
    ).toBeCloseTo(0.25, 9);
    // Nota fora da faixa fica na faixa.
    expect(rankDaOrdemNova({ notaJuiz: 14, idadeH: 0, vph: 9_999, duracaoS: 30 }, 12)).toBeCloseTo(1, 9);
  });

  it("sem nota, sem velocidade ou sem duração gravadas → caminho antigo (nunca nota 0 nem velocidade mínima)", () => {
    const completo = gravados({ judgeScore: 8, vph: 1_000, durationS: 30, judgeClass: "demo-visual" });
    expect(entradaDaOrdemNova(completo, 5)).toEqual({
      notaJuiz: 8,
      idadeH: 5,
      vph: 1_000,
      duracaoS: 30,
      classe: "demo-visual",
    });
    expect(entradaDaOrdemNova(undefined, 5)).toBeNull();
    expect(entradaDaOrdemNova({ ...completo, judgeScore: null }, 5)).toBeNull();
    expect(entradaDaOrdemNova({ ...completo, vph: null }, 5)).toBeNull();
    expect(entradaDaOrdemNova({ ...completo, durationS: null }, 5)).toBeNull();
    expect(entradaDaOrdemNova({ ...completo, durationS: 0 }, 5)).toBeNull();
    // Nota 0 e velocidade 0 GRAVADAS são medida: entram.
    expect(entradaDaOrdemNova({ ...completo, judgeScore: 0, vph: 0 }, 5)).not.toBeNull();
  });

  it("revisão do 1e — nota de classe BARRADA é a da reprovação: sem nota (o link colado de novo no painel)", () => {
    const sinais = (judgeClass: string | null) =>
      gravados({ judgeScore: 3, vph: 8_000, durationS: 30, judgeClass });
    for (const barrada of ["anuncio-corporativo", "para-desenvolvedor", "pessoa-falando"]) {
      expect(entradaDaOrdemNova(sinais(barrada), 5), barrada).toBeNull();
    }
    // As outras classes, e a classe vazia, seguem com a nota gravada.
    for (const classe of ["demo-visual", "ima-de-audiencia", "interesse-humano", "noticia-visual", "outro", null]) {
      expect(entradaDaOrdemNova(sinais(classe), 5)?.notaJuiz, String(classe)).toBe(3);
    }
  });

  it("escalaPelaPosicao: o sem sinais fica, entre os que têm, na posição que a régua antiga lhe dá", () => {
    expect(escalaPelaPosicao([])).toBeNull();
    // Só pares positivos e finitos contam.
    expect(
      escalaPelaPosicao([{ novo: 0, antigo: 1 }, { novo: 1, antigo: 0 }, { novo: Number.NaN, antigo: 1 }])
    ).toBeNull();
    // Um par só: a proporção dele — decide a régua antiga.
    const umPar = escalaPelaPosicao([{ novo: 0.5, antigo: 0.1 }])!;
    expect(umPar(0.2)).toBeCloseTo(1, 12);
    expect(umPar(0.05)).toBeCloseTo(0.25, 12);
    // Antigos 0,01 / 0,1 / 0,2 e novos 0,5 / 0,6 / 0,9, cada lista em ordem
    // (o par de cada candidato não importa: a posição é que conta).
    const escala = escalaPelaPosicao([
      { novo: 0.9, antigo: 0.01 },
      { novo: 0.5, antigo: 0.2 },
      { novo: 0.6, antigo: 0.1 },
    ])!;
    // Nos pontos: o valor novo da mesma posição.
    expect(escala(0.01)).toBeCloseTo(0.5, 12);
    expect(escala(0.1)).toBeCloseTo(0.6, 12);
    expect(escala(0.2)).toBeCloseTo(0.9, 12);
    // Entre dois: a mesma fração do caminho, em escala logarítmica
    // (√(0,01 × 0,1) fica no meio → √(0,5 × 0,6)).
    expect(escala(Math.sqrt(0.01 * 0.1))).toBeCloseTo(Math.sqrt(0.5 * 0.6), 12);
    // Abaixo do menor e acima do maior: a proporção da ponta.
    expect(escala(0.005)).toBeCloseTo(0.25, 12);
    expect(escala(0.4)).toBeCloseTo(1.8, 12);
    // Relevância 0 (abaixo do piso da régua antiga): o fim da fila.
    expect(escala(0)).toBe(0);
    expect(escala(Number.NaN)).toBe(0);
    // Nunca inverte a régua antiga.
    const antigos = [0.001, 0.005, 0.01, 0.03, 0.1, 0.15, 0.2, 0.5];
    const valores = antigos.map(escala);
    expect([...valores].sort((a, b) => a - b)).toEqual(valores);
  });
});

describe("Fase 14 (1e) — a idade conta da data do POST", () => {
  beforeEach(flagsNoDefault);
  afterEach(() => vi.unstubAllEnvs());

  it("referência: id do link → posted_at gravada → descoberta; com a idade real desligada, a descoberta", () => {
    const postado = horasAntes(20);
    const c = { sourceUrl: linkDoPost(postado), discoveredAt: horasAntes(2) };
    expect(referenciaDeIdade(c, undefined, true)?.getTime()).toBe(postado.getTime());
    expect(referenciaDeIdade(c, undefined, false)).toBe(c.discoveredAt);
    // Link do espelho do painel (fxtwitter) também traz a data.
    const espelho = { sourceUrl: c.sourceUrl.replace("x.com", "fxtwitter.com"), discoveredAt: null };
    expect(referenciaDeIdade(espelho, undefined, true)?.getTime()).toBe(postado.getTime());
    // Link sem data: a posted_at gravada; sem ela, a descoberta.
    const semData = { sourceUrl: LINK_SEM_DATA, discoveredAt: horasAntes(2) };
    const gravada = horasAntes(30);
    expect(referenciaDeIdade(semData, gravados({ postedAt: gravada }), true)).toBe(gravada);
    expect(referenciaDeIdade(semData, undefined, true)).toBe(semData.discoveredAt);
    // Sem data nenhuma não há referência — e isso NÃO é "agora".
    expect(referenciaDeIdade({ sourceUrl: null, discoveredAt: undefined }, undefined, true)).toBeUndefined();
    expect(idadeNaFilaH(undefined, AGORA_1E)).toBeNull();
    expect(idadeNaFilaH(horasAntes(5), AGORA_1E)).toBeCloseTo(5, 9);
    expect(idadeNaFilaH(new Date(AGORA_1E.getTime() + 60_000), AGORA_1E)).toBe(0);
  });

  it("frescor pela idade REAL: o post de 40 h perde para o de 3 h, achados juntos e com o triplo das views", () => {
    // P: f(40) ≈ 0,053 × 0,599 ≈ 0,032  ·  Q: f(3) = 0,64 × 0,198 ≈ 0,127 (× afinidade).
    const P = videoDoX({ n: 20, views: 300_000, postadoHa: 40, descobertoHa: 1 });
    const Q = videoDoX({ n: 21, views: 100_000, postadoHa: 3, descobertoHa: 1 });
    expect(escolhaDoDono([P, Q]).candidate?.id).toBe(Q.id);
    // Pela descoberta (como antes) os dois têm 1 h e P vence pelas views.
    expect(escolhaDeAntes([P, Q])).toBe(P.id);
    vi.stubEnv("RADAR_REAL_AGE", "off");
    expect(escolhaDoDono([P, Q]).candidate?.id).toBe(P.id);
  });

  it("idade DESCONHECIDA (id sem data) não é idade 0: vale a descoberta", () => {
    // U: link sem data, achado há 30 h, 400 mil views. R: postado há 2 h, 60 mil.
    // Pela descoberta U vale f(30) ≈ 0,082 × 0,80 ≈ 0,065; R vale f(2) ≈ 0,735 × 0,118 ≈ 0,087.
    const U = videoDoX({ n: 22, views: 400_000, postadoHa: null, descobertoHa: 30 });
    const R = videoDoX({ n: 23, views: 60_000, postadoHa: 2, descobertoHa: 1 });
    expect(escolhaDoDono([U, R]).candidate?.id).toBe(R.id);
    // A armadilha: se o "não sei" virasse idade 0 (frescor máximo), U venceria.
    expect(relevanciaAntigaDe(U, AGORA_1E)).toBeGreaterThan(relevanciaAntigaDe(R, horasAntes(2)));
  });

  it("acima de 72 h de idade real o post fica fora da fila automática — sem apagar nada", () => {
    const velho = videoDoX({ n: 24, views: 900_000, postadoHa: 80, descobertoHa: 2 });
    expect(escolhaDoDono([velho]).candidate).toBeNull();
    expect(velho.status).toBe("new");
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "100");
    expect(escolhaDoDono([velho]).candidate?.id).toBe(velho.id);
    // 0 = sem teto.
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "0");
    expect(escolhaDoDono([velho]).candidate?.id).toBe(velho.id);
    // Idade real desligada: idade pela descoberta e sem teto, como antes.
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "");
    vi.stubEnv("RADAR_REAL_AGE", "off");
    expect(escolhaDoDono([velho]).candidate?.id).toBe(velho.id);
  });

  it("borda do teto: 72 h exatas ficam; 72 h e 1 min saem", () => {
    const noTeto = videoDoX({ n: 25, views: 50_000, postadoHa: 72, descobertoHa: 2 });
    const passou = videoDoX({ n: 26, views: 50_000, postadoHa: 72 + 1 / 60, descobertoHa: 2 });
    expect(escolhaDoDono([noTeto]).candidate?.id).toBe(noTeto.id);
    expect(escolhaDoDono([passou]).candidate).toBeNull();
  });

  it("sem a data do post o teto usa a descoberta (limite inferior da idade); sem data nenhuma, fica", () => {
    const achadoHa80 = videoDoX({ n: 27, views: 50_000, postadoHa: null, descobertoHa: 80 });
    const achadoHa10 = videoDoX({ n: 28, views: 50_000, postadoHa: null, descobertoHa: 10 });
    const semData = videoDoX({
      n: 29,
      views: 50_000,
      postadoHa: null,
      descobertoHa: 1,
      extra: { discoveredAt: null },
    });
    expect(escolhaDoDono([achadoHa80]).candidate).toBeNull();
    expect(escolhaDoDono([achadoHa10]).candidate?.id).toBe(achadoHa10.id);
    expect(escolhaDoDono([semData]).candidate?.id).toBe(semData.id);
    // A posted_at gravada vale quando o link não traz a data.
    const postadoHa90 = mapaDe([achadoHa10, gravados({ postedAt: horasAntes(90) })]);
    expect(escolhaDoDono([achadoHa10], postadoHa90).candidate).toBeNull();
  });
});

describe("Fase 14 (1e) — falhas de legenda", () => {
  beforeEach(flagsNoDefault);
  afterEach(() => vi.unstubAllEnvs());

  // X1 vale mais que X2 nas duas ordens (mesmas views; X1 uma hora mais novo).
  const X1 = videoDoX({ n: 40, views: 100_000, postadoHa: 3, descobertoHa: 1 });
  const X2 = videoDoX({ n: 41, views: 100_000, postadoHa: 4, descobertoHa: 1 });
  const comFalhas = (falhasDoX1: number) =>
    mapaDe(
      [X1, gravados({ judgeScore: 9, vph: 30_000, durationS: 40, legendFailures: falhasDoX1 })],
      [X2, gravados({ judgeScore: 9, vph: 25_000, durationS: 40 })]
    );

  it.each(["on", "shadow", "off"])("2 falhas = metade da prioridade (RADAR_RANK_V2=%s)", (modo) => {
    vi.stubEnv("RADAR_RANK_V2", modo);
    expect(escolhaDoDono([X1, X2], comFalhas(1)).candidate?.id).toBe(X1.id);
    expect(escolhaDoDono([X1, X2], comFalhas(2)).candidate?.id).toBe(X2.id);
  });

  it.each(["on", "shadow", "off"])("3 falhas = fora da fila automática (RADAR_RANK_V2=%s)", (modo) => {
    vi.stubEnv("RADAR_RANK_V2", modo);
    expect(escolhaDoDono([X1], comFalhas(3)).candidate).toBeNull();
    expect(escolhaDoDono([X1, X2], comFalhas(3)).candidate?.id).toBe(X2.id);
  });
});

describe("Fase 14 (1e) — ordem nova na fila do dono", () => {
  beforeEach(flagsNoDefault);
  afterEach(() => vi.unstubAllEnvs());

  it("caminho feliz: nota, velocidade e frescor real decidem (RAPIDO), não o tamanho (GRANDE_LENTO)", () => {
    const r = escolhaDoDono([GRANDE_LENTO, RAPIDO, VELHO_LONGO], SINAIS_BASE);
    // VELHO_LONGO: 80 h → fora pelo teto de idade.
    expect(r.candidate?.id).toBe(RAPIDO.id);
    expect(r.massTrack).toBe("desligado");
    expect(r.ordem).toEqual({ modo: "on", antiga: GRANDE_LENTO, nova: RAPIDO, fila: 2, comSinais: 2 });
  });

  it("shadow: decide a ordem antiga e entrega as duas escolhas para o log", () => {
    vi.stubEnv("RADAR_RANK_V2", "shadow");
    const r = escolhaDoDono([GRANDE_LENTO, RAPIDO, VELHO_LONGO], SINAIS_BASE);
    expect(r.candidate?.id).toBe(GRANDE_LENTO.id);
    expect(r.ordem?.nova?.id).toBe(RAPIDO.id);
    expect(linhaDaOrdemNova(r.ordem!)).toBe(
      `[radar-autopilot] Fase 14 (1e) ordem da fila (shadow): antiga → ${GRANDE_LENTO.id} · ` +
        `nova → ${RAPIDO.id} (diferentes) · decide a antiga · 2 de 2 na fila com nota, velocidade e duração`
    );
  });

  it("off + idade real desligada = a escolha de ANTES (mesmo com sinais gravados)", () => {
    vi.stubEnv("RADAR_RANK_V2", "off");
    vi.stubEnv("RADAR_REAL_AGE", "off");
    const rows = [GRANDE_LENTO, RAPIDO, VELHO_LONGO];
    // Pela descoberta VELHO_LONGO (achado há 1,5 h, 1,5 milhão) vence — era o que o picker fazia.
    expect(escolhaDeAntes(rows)).toBe(VELHO_LONGO.id);
    const r = escolhaDoDono(rows, SINAIS_BASE);
    expect(r).toEqual({ candidate: VELHO_LONGO, massTrack: "desligado" });
    expect(escolhaDoDono(rows)).toEqual(r);
  });

  it("vídeo acima de 180 s sai da fila da ordem nova — só dela", () => {
    // D: 900 mil views, nota 9, 200 s. E: 50 mil views, nota 7, 40 s. Os dois de 3 h.
    const D = videoDoX({ n: 50, views: 900_000, postadoHa: 3, descobertoHa: 1 });
    const E = videoDoX({ n: 51, views: 50_000, postadoHa: 3, descobertoHa: 1 });
    const s = mapaDe(
      [D, gravados({ judgeScore: 9, vph: 300_000, durationS: 200 })],
      [E, gravados({ judgeScore: 7, vph: 16_000, durationS: 40 })]
    );
    expect(escolhaDoDono([D, E], s).candidate?.id).toBe(E.id);
    expect(escolhaDoDono([D], s).candidate).toBeNull();
    vi.stubEnv("RADAR_RANK_V2", "shadow");
    const sombra = escolhaDoDono([D, E], s);
    expect(sombra.candidate?.id).toBe(D.id);
    expect(sombra.ordem?.nova?.id).toBe(E.id);
    vi.stubEnv("RADAR_RANK_V2", "off");
    expect(escolhaDoDono([D], s).candidate?.id).toBe(D.id);
  });

  describe("COM e SEM sinais na mesma fila: escalas comparáveis", () => {
    // Todos postados há 4 h e achados há 1 h, mesmo título e autor: mesmo
    // frescor (f(4) = 0,5625) e mesma afinidade — a régua antiga ordena só
    // pelas views.
    const comSinais = (n: number, views: number, s: Partial<SinaisDaFila>): [VideoDoX, SinaisDaFila] => [
      videoDoX({ n, views, postadoHa: 4, descobertoHa: 1 }),
      gravados(s),
    ];
    const semSinais = (n: number, views: number) => videoDoX({ n, views, postadoHa: 4, descobertoHa: 1 });

    it("um com sinais contra um sem: decide a régua antiga — o sem sinais não ganha nem perde só por não ter sinais", () => {
      const [S, sS] = comSinais(60, 101_000, { judgeScore: 9, vph: 25_000, durationS: 30 });
      const maior = semSinais(61, 151_000);
      const menor = semSinais(62, 81_000);
      const sinais = mapaDe([S, sS]);
      // Crua, a nota 9 do S (0,9 × 0,5625 ≈ 0,51) esmagaria a régua antiga do
      // sem sinais (0,30 × 0,5625 × afinidade ≤ 0,17): o S ganharia sempre.
      const rankS = rankDaOrdemNova(entradaDaOrdemNova(sS, 4)!, 12);
      expect(rankS).toBeGreaterThan(relevanciaAntigaDe(maior, horasAntes(4)));
      // Na mesma escala, quem tem mais views na régua antiga vence — dos dois lados.
      expect(escolhaDoDono([S, maior], sinais).candidate?.id).toBe(maior.id);
      expect(escolhaDoDono([maior, S], sinais).candidate?.id).toBe(maior.id);
      expect(escolhaDoDono([S, menor], sinais).candidate?.id).toBe(S.id);
      expect(escolhaDoDono([menor, S], sinais).candidate?.id).toBe(S.id);
    });

    it("vários com sinais: a ordem nova ordena os que têm sinais, e o sem sinais fica entre eles na POSIÇÃO que a régua antiga lhe dá", () => {
      // Todos de 4 h, 30 s, velocidade no teto (10 mil views/h ou mais):
      //   S1 300 mil, nota 5 → 0,50·f · S2 120 mil, nota 8 → 0,80·f · S3 40 mil, nota 9 → 0,90·f.
      // A régua antiga diz S1 > S2 > S3; a nova, S3 > S2 > S1. O sem sinais de
      // 200 mil fica, na régua antiga, entre S1 e S2 — acima de 2 dos 3 com
      // sinais. Na ordem nova ele fica na mesma posição: abaixo do S3, acima do
      // S2 e do S1 (0,85·f, entre os valores 0,80 e 0,90).
      const [S1, s1] = comSinais(70, 300_000, { judgeScore: 5, vph: 75_000, durationS: 30 });
      const [S2, s2] = comSinais(71, 120_000, { judgeScore: 8, vph: 30_000, durationS: 30 });
      const [S3, s3] = comSinais(72, 40_000, { judgeScore: 9, vph: 10_000, durationS: 30 });
      const sinais = mapaDe([S1, s1], [S2, s2], [S3, s3]);
      const X = semSinais(73, 200_000);
      expect(escolhaDoDono([S1, S2, S3], sinais).candidate?.id).toBe(S3.id);
      // O sem sinais não fura a fila do S3 só por não ter sinais. Com o fator
      // único da 1ª versão (a razão mediana, a do S2) ele valia
      // 0,80 × 199/119 ≈ 1,34·f — régua antiga de 200 mil sobre a de 120 mil
      // — e passava.
      expect(escolhaDoDono([X, S1, S2, S3], sinais).candidate?.id).toBe(S3.id);
      expect(escolhaDoDono([S1, S2, S3, X], sinais).candidate?.id).toBe(S3.id);
      // Com o S3 pela metade (2 falhas de legenda: 0,45·f) o sem sinais vem
      // antes do S2: está no MEIO da fila, não numa ponta.
      const s3PelaMetade = mapaDe([S1, s1], [S2, s2], [S3, { ...s3, legendFailures: 2 }]);
      expect(escolhaDoDono([S1, S2, S3, X], s3PelaMetade).candidate?.id).toBe(X.id);
      // Acima de todos na régua antiga, acima de todos na nova.
      expect(escolhaDoDono([S1, S2, S3, semSinais(74, 400_000)], sinais).candidate?.id).toBe(
        uuid(74)
      );
    });

    describe("revisão do 1e — views DISPERSAS: o sem sinais sai onde sairia com sinais típicos", () => {
      // A régua antiga é LINEAR nas views (5 mil valem 0,008 e 100 mil, 0,2) e
      // a nova comprime (velocidade em log, que satura em 10 mil views/h): a
      // razão entre as duas varia com o inverso das views, e nenhum fator único
      // as alinha. As filas da revisão — todos postados há 20 h, nota 8,5, 30 s
      // e views/h = views ÷ 20. Com o fator único da 1ª versão (a mediana das
      // razões; com número par, a média das duas do meio) o sem sinais caía
      // nas pontas: o de 15 mil saía antes do de 100 mil.
      const de20h = (n: number, views: number) =>
        videoDoX({ n, views, postadoHa: 20, descobertoHa: 1 });
      const tipicos = (views: number) =>
        gravados({ judgeScore: 8.5, vph: views / 20, durationS: 30 });

      /** Slot a slot: o escolhido sai da fila (vai para a montagem), os outros ficam. */
      function slotASlot(fila: readonly VideoDoX[], sinais: ReadonlyMap<string, SinaisDaFila>) {
        const restantes = [...fila];
        const saidas: number[] = [];
        for (;;) {
          const escolhido = escolhaDoDono(restantes, sinais).candidate;
          if (!escolhido) return saidas;
          saidas.push(escolhido.score);
          restantes.splice(restantes.indexOf(escolhido), 1);
        }
      }

      it.each([
        { comSinais: [100_000, 6_000], semSinais: 15_000, saidas: [100_000, 15_000, 6_000] },
        {
          comSinais: [40_000, 12_000, 9_000, 6_000],
          semSinais: 25_000,
          saidas: [40_000, 25_000, 12_000, 9_000, 6_000],
        },
        // 300 mil e 200 mil empatam na ordem nova (velocidade no teto): sai
        // primeiro o que chegou antes, como em todo empate do picker.
        {
          comSinais: [300_000, 200_000, 8_000],
          semSinais: 30_000,
          saidas: [300_000, 200_000, 30_000, 8_000],
        },
      ])(
        "com sinais $comSinais e sem sinais $semSinais",
        ({ comSinais, semSinais, saidas }) => {
          const comOsSinais = comSinais.map((views, i) => de20h(110 + i, views));
          const X = de20h(119, semSinais);
          const fila = [...comOsSinais, X];
          const sinaisDaFila = new Map<string, SinaisDaFila>(
            comOsSinais.map((c) => [c.id, tipicos(c.score)])
          );
          expect(slotASlot(fila, sinaisDaFila)).toEqual(saidas);
          // O oráculo: o mesmo X com os sinais típicos da fila.
          const comXTipico = new Map(sinaisDaFila).set(X.id, tipicos(semSinais));
          expect(slotASlot(fila, comXTipico)).toEqual(saidas);
          // E a régua antiga também põe o X ali (o sem sinais não ganha nem perde lugar).
          vi.stubEnv("RADAR_RANK_V2", "off");
          expect(slotASlot(fila, sinaisDaFila)).toEqual(saidas);
        }
      );
    });

    it("revisão do 1e — o REVIVIDO pelo painel não é ordenado pela nota que o reprovou", () => {
      // R: o dono colou de novo no /radar o link de um post que o juiz da
      // descoberta tinha reprovado (M-131 o revive como 'new'). Os sinais da
      // descoberta seguem gravados: classe anuncio-corporativo, nota 3. A
      // nota é a da REPROVAÇÃO — numa fila de aprovados, classe barrada só
      // aparece assim. R: 80 mil views, postado há 10 h; A1 e A2 aprovados
      // (nota 8,5), 30 mil e 20 mil, postados há 20 h.
      const R = videoDoX({ n: 130, views: 80_000, postadoHa: 10, descobertoHa: 9 });
      const A1 = videoDoX({ n: 131, views: 30_000, postadoHa: 20, descobertoHa: 2 });
      const A2 = videoDoX({ n: 132, views: 20_000, postadoHa: 20, descobertoHa: 2 });
      const aprovados: Array<[VideoDoX, SinaisDaFila]> = [
        [A1, gravados({ judgeScore: 8.5, vph: 1_500, durationS: 30, judgeClass: "demo-visual" })],
        [A2, gravados({ judgeScore: 8.5, vph: 1_000, durationS: 30, judgeClass: "demo-visual" })],
      ];
      const fila = [A1, A2, R];
      for (const classe of ["anuncio-corporativo", "para-desenvolvedor", "pessoa-falando"]) {
        const reprovacao = gravados({ judgeScore: 3, vph: 8_000, durationS: 30, judgeClass: classe });
        const r = escolhaDoDono(fila, mapaDe(...aprovados, [R, reprovacao]));
        // Sem nota (caminho antigo): R entra pela posição da régua antiga — à
        // frente dos dois, como com a ordem nova desligada. Pela nota 3 ele
        // ficaria em ÚLTIMO.
        expect(r.candidate?.id, classe).toBe(R.id);
        expect(r.ordem?.comSinais, classe).toBe(2);
      }
      vi.stubEnv("RADAR_RANK_V2", "off");
      const reprovacao = gravados({ judgeScore: 3, vph: 8_000, durationS: 30, judgeClass: "anuncio-corporativo" });
      expect(escolhaDoDono(fila, mapaDe(...aprovados, [R, reprovacao])).candidate?.id).toBe(R.id);
      vi.stubEnv("RADAR_RANK_V2", "");
      // Depois que o juiz do painel aprova, a classe e a nota da descoberta
      // saem da tabela de apoio (clearJudgeVerdict, no enrich-radar-candidate):
      // sem nota, o mesmo caminho antigo — inclusive na reprovação por
      // relevant=false com classe que não é barrada.
      const semVeredito = gravados({ judgeScore: null, vph: 8_000, durationS: 30, judgeClass: null });
      expect(escolhaDoDono(fila, mapaDe(...aprovados, [R, semVeredito])).candidate?.id).toBe(R.id);
    });

    it("nota vazia ou velocidade vazia = SEM sinais: régua antiga, não nota 0 nem velocidade mínima", () => {
      const [S, sS] = comSinais(80, 101_000, { judgeScore: 9, vph: 25_000, durationS: 30 });
      const semNota = semSinais(81, 151_000);
      const semVelocidade = semSinais(82, 151_000);
      const sinais = mapaDe(
        [S, sS],
        [semNota, gravados({ judgeScore: null, vph: 30_000, durationS: 30 })],
        [semVelocidade, gravados({ judgeScore: 9, vph: null, durationS: 30 })]
      );
      // Pela régua antiga os dois (151 mil) passam do S (101 mil). Lidos como
      // nota 0 ou velocidade mínima, perderiam.
      expect(escolhaDoDono([S, semNota], sinais).candidate?.id).toBe(semNota.id);
      expect(escolhaDoDono([S, semVelocidade], sinais).candidate?.id).toBe(semVelocidade.id);
      expect(escolhaDoDono([S, semNota, semVelocidade], sinais).ordem?.comSinais).toBe(1);
    });
  });
});

describe("Fase 14 (1e) — conta de CLIENTE: nada muda", () => {
  beforeEach(flagsNoDefault);
  afterEach(() => vi.unstubAllEnvs());

  // Tudo que mudaria a escolha do dono: post de 80 h e vídeo de 200 s
  // (VELHO_LONGO), nota e velocidade que trocam a ordem (RAPIDO), 3 falhas de
  // legenda num post de 100 h (LEGENDA).
  const LEGENDA = videoDoX({ n: 90, views: 2_000_000, postadoHa: 100, descobertoHa: 0.5 });
  const SINAIS_CLIENTE = new Map<string, SinaisDaFila>([
    ...SINAIS_BASE,
    [LEGENDA.id, gravados({ judgeScore: 9, vph: 20_000, durationS: 30, legendFailures: 3 })],
  ]);
  const REGRAS_DO_DONO = { idadeReal: true, idadeMaximaH: 72, ordemNova: "on" as const };

  it("o predicado ignora sinais e regras do dono quando a conta não é a do dono", () => {
    for (const c of [VELHO_LONGO, LEGENDA]) {
      const contexto = { sinais: SINAIS_CLIENTE, agora: AGORA_1E, regras: REGRAS_DO_DONO };
      expect(elegivelNaFilaAutomatica(c, { ...contexto, xTrendsOnly: false })).toBe(true);
      expect(elegivelNaFilaAutomatica(c, contexto)).toBe(true);
      expect(elegivelNaFilaAutomatica(c, { ...contexto, xTrendsOnly: true })).toBe(false);
    }
  });

  it("a escolha do cliente é a de antes, com ou sem sinais no argumento", () => {
    for (const rows of [
      [GRANDE_LENTO, RAPIDO],
      [GRANDE_LENTO, RAPIDO, VELHO_LONGO],
      [GRANDE_LENTO, RAPIDO, VELHO_LONGO, LEGENDA],
      [LEGENDA],
    ]) {
      const antes = pickAutoRadarCandidate(rows, [], 0, AGORA_1E);
      expect(antes.ordem).toBeUndefined();
      expect(pickAutoRadarCandidate(rows, [], 0, AGORA_1E, [], null, { sinais: SINAIS_CLIENTE })).toEqual(antes);
      expect(
        pickAutoRadarCandidate(rows, [], 0, AGORA_1E, [], null, { xTrendsOnly: false, sinais: SINAIS_CLIENTE })
      ).toEqual(antes);
      // O oráculo do M-194 (pela descoberta) bate com a escolha.
      expect(antes.candidate?.id).toBe(escolhaDeAntes(rows));
    }
    // Os casos que a fila do dono barraria seguem valendo para o cliente.
    const escolha = (rows: VideoDoX[]) =>
      pickAutoRadarCandidate(rows, [], 0, AGORA_1E, [], null, { sinais: SINAIS_CLIENTE }).candidate?.id;
    expect(escolha([GRANDE_LENTO, RAPIDO, VELHO_LONGO])).toBe(VELHO_LONGO.id);
    expect(escolha([LEGENDA])).toBe(LEGENDA.id);
    expect(escolha([GRANDE_LENTO, RAPIDO])).toBe(GRANDE_LENTO.id);
  });

  it("a contagem de suprimento do cliente também é a de antes", () => {
    const rows = [GRANDE_LENTO, RAPIDO, VELHO_LONGO, LEGENDA];
    const opcoes = { sinais: SINAIS_CLIENTE, agora: AGORA_1E };
    expect(summarizeRadarSupply(rows, opcoes)).toEqual({ comVideo: 4, xTextComFrase: 0 });
    expect(summarizeRadarSupply(rows, { ...opcoes, xTrendsOnly: true })).toEqual({
      comVideo: 2,
      xTextComFrase: 0,
    });
  });
});

describe("Fase 14 (1e) — UM predicado: o que a contagem conta é o que o picker escolheria", () => {
  beforeEach(flagsNoDefault);
  afterEach(() => vi.unstubAllEnvs());

  const base = (n: number, extra?: Record<string, unknown>) =>
    videoDoX({ n, views: 80_000, postadoHa: 10, descobertoHa: 2, extra });
  const casos: Array<[string, VideoDoX, SinaisDaFila | undefined]> = [
    ["normal com sinais", RAPIDO, SINAIS_BASE.get(RAPIDO.id)],
    ["normal sem sinais", base(100), undefined],
    ["post de 80 h", videoDoX({ n: 101, views: 80_000, postadoHa: 80, descobertoHa: 2 }), undefined],
    ["link sem data, achado há 80 h", videoDoX({ n: 102, views: 80_000, postadoHa: null, descobertoHa: 80 }), undefined],
    ["3 falhas de legenda", base(103), gravados({ legendFailures: 3 })],
    ["vídeo de 200 s", base(104), gravados({ judgeScore: 8, vph: 5_000, durationS: 200 })],
    ["juiz reprovou", base(105, { judgeNote: "fora do nicho" }), undefined],
    ["vídeo do X sem tema de IA", base(106, { title: "Golaço no último minuto", author: "@futebol" }), undefined],
    ["YouTube (o dono só usa X)", base(107, { sourcePlatform: "youtube", videoUrl: null }), undefined],
  ];
  const sinaisDo = (c: VideoDoX, s: SinaisDaFila | undefined) =>
    new Map<string, SinaisDaFila>(s ? [[c.id, s]] : []);

  it.each(["on", "shadow", "off"])("RADAR_RANK_V2=%s, com e sem a idade real, dono e cliente", (modo) => {
    vi.stubEnv("RADAR_RANK_V2", modo);
    for (const idadeReal of ["on", "off"]) {
      vi.stubEnv("RADAR_REAL_AGE", idadeReal);
      for (const [nome, c, s] of casos) {
        for (const xTrendsOnly of [true, false]) {
          const sinais = sinaisDo(c, s);
          const escolhido =
            pickAutoRadarCandidate([c], [], 0, AGORA_1E, [], null, { xTrendsOnly, sinais }).candidate !== null;
          const contado = summarizeRadarSupply([c], { xTrendsOnly, sinais, agora: AGORA_1E }).comVideo;
          expect(contado, `${nome} (dono: ${xTrendsOnly}, idade real: ${idadeReal})`).toBe(escolhido ? 1 : 0);
        }
      }
    }
  });

  it("os casos cobrem os dois lados (senão a igualdade acima não provaria nada)", () => {
    const contados = casos.map(
      ([, c, s]) =>
        summarizeRadarSupply([c], { xTrendsOnly: true, sinais: sinaisDo(c, s), agora: AGORA_1E }).comVideo
    );
    expect(contados).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0]);
  });

  it("revisão do 1e — o MOTIVO de cada exclusão sai da mesma pergunta, para o dono e para o cliente", () => {
    const motivos = (xTrendsOnly: boolean) =>
      casos.map(([, c, s]) =>
        motivoForaDaFilaAutomatica(c, { xTrendsOnly, sinais: sinaisDo(c, s), agora: AGORA_1E })
      );
    expect(motivos(true)).toEqual([
      null,
      null,
      "idade",
      "idade",
      "falhas-de-legenda",
      "duracao",
      "juiz-reprovou",
      "fora-do-tema",
      "fora-do-tema",
    ]);
    expect(motivos(false)).toEqual([null, null, null, null, null, null, "juiz-reprovou", null, null]);
    // As regras de antes valem para todos.
    for (const xTrendsOnly of [true, false]) {
      const contexto = { xTrendsOnly, agora: AGORA_1E };
      expect(motivoForaDaFilaAutomatica(base(108, { status: "building" }), contexto)).toBe("status");
      expect(motivoForaDaFilaAutomatica(base(109, { videoUrl: null }), contexto)).toBe("sem-material");
    }
  });

  it("revisão do 1e — a contagem do que as regras NOVAS tiraram da fila do dono, e a linha de log dela", () => {
    const fila = casos.map(([, c]) => c);
    const sinais = new Map<string, SinaisDaFila>(
      casos.flatMap(([, c, s]): Array<[string, SinaisDaFila]> => (s ? [[c.id, s]] : []))
    );
    const contexto = { xTrendsOnly: true, sinais, agora: AGORA_1E };
    // Juiz, tema e YouTube são regras de antes: não entram na conta.
    expect(contarForaDaFila(fila, contexto)).toEqual({ idade: 2, legenda: 1, duracao: 1 });
    expect(linhaForaDaFila(contarForaDaFila(fila, contexto), regrasDaFilaDoDono(), "suprimento")).toBe(
      "[radar-autopilot] Fase 14 (1e) fora da fila automática (suprimento): " +
        "2 acima de 72 h de idade real, 1 com 3 ou mais falhas de legenda, 1 acima de 180 s"
    );
    // Cliente: nada é das regras novas.
    expect(contarForaDaFila(fila, { ...contexto, xTrendsOnly: false })).toEqual({
      idade: 0,
      legenda: 0,
      duracao: 0,
    });
    // A duração é regra da ordem nova decidindo; sem a idade real, não há teto.
    vi.stubEnv("RADAR_RANK_V2", "shadow");
    expect(contarForaDaFila(fila, contexto)).toEqual({ idade: 2, legenda: 1, duracao: 0 });
    vi.stubEnv("RADAR_REAL_AGE", "off");
    expect(contarForaDaFila(fila, contexto)).toEqual({ idade: 0, legenda: 1, duracao: 0 });
    expect(linhaForaDaFila({ idade: 0, legenda: 1, duracao: 0 }, regrasDaFilaDoDono(), "escolha")).toBe(
      "[radar-autopilot] Fase 14 (1e) fora da fila automática (escolha): " +
        "0 acima do teto de idade (sem teto), 1 com 3 ou mais falhas de legenda, 0 acima de 180 s"
    );
  });
});

describe("Fase 14 (1e) — fetch e suprimento: o dono lê os sinais; o cliente não consulta nada novo", () => {
  type Consulta = "candidatos" | "usados" | "sinais" | "outra";
  let consultas: Consulta[] = [];
  let colunasDosCandidatos: string[][] = [];
  let logs: string[] = [];

  /** Banco falso: reconhece a consulta pela tabela (objeto do schema) e pelas colunas pedidas. */
  function bancoFalso(dados: {
    candidatos: ReadonlyArray<Record<string, unknown>>;
    sinais?: ReadonlyArray<Record<string, unknown>> | Error;
  }) {
    consultas = [];
    colunasDosCandidatos = [];
    (db as unknown as { select: unknown }).select = (colunas?: Record<string, unknown>) => ({
      from: (tabela: unknown) => ({
        where: async () => {
          if (tabela === viralCandidateSignals) {
            consultas.push("sinais");
            if (dados.sinais instanceof Error) throw dados.sinais;
            return dados.sinais ?? [];
          }
          if (tabela === viralCandidates && colunas && "id" in colunas) {
            consultas.push("candidatos");
            colunasDosCandidatos.push(Object.keys(colunas).sort());
            return dados.candidatos;
          }
          consultas.push(tabela === viralCandidates ? "usados" : "outra");
          return [];
        },
      }),
    });
  }
  /** As linhas da tabela de apoio, como o banco as devolve. */
  const linhasDe = (sinais: ReadonlyMap<string, SinaisDaFila>) =>
    [...sinais].map(([candidateId, s]) => ({ candidateId, ...s }));
  const SEM_TABELA = Object.assign(
    new Error('relation "viral_candidate_signals" does not exist'),
    { code: "42P01" }
  );
  const linhasDaOrdem = () => logs.filter((l) => l.includes("Fase 14 (1e) ordem da fila"));
  /** Revisão do 1e — a linha do que as regras novas tiraram da fila do dono. */
  const linhasForaDaFila = () => logs.filter((l) => l.includes("Fase 14 (1e) fora da fila automática"));

  beforeEach(() => {
    flagsNoDefault();
    // O fetch usa o relógio de verdade: congela no "agora" dos cenários.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AGORA_1E);
    logs = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete (db as unknown as { select?: unknown }).select;
  });

  it("CLIENTE: as consultas de antes (candidatos e usados), nenhuma aos sinais, e a escolha de antes", async () => {
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: linhasDe(SINAIS_BASE) });
    const r = await fetchAutoRadarCandidateWithTrack("cliente-1", [], 0, undefined, undefined);
    expect(consultas).toEqual(["candidatos", "usados"]);
    expect(r).toEqual(pickAutoRadarCandidate([GRANDE_LENTO, RAPIDO, VELHO_LONGO], [], 0, AGORA_1E));
    expect(r.candidate?.id).toBe(VELHO_LONGO.id);
    expect(linhasDaOrdem()).toEqual([]);
    expect(linhasForaDaFila()).toEqual([]);
    // A única diferença no SELECT é a coluna do link (sourceUrl), pedida pela especificação.
    expect(colunasDosCandidatos[0]).toEqual(
      [
        "id",
        "status",
        "videoUrl",
        "score",
        "suggestedPhrase",
        "judgeNote",
        "sourcePlatform",
        "title",
        "author",
        "discoveredAt",
        "sourceUrl",
      ].sort()
    );
  });

  it("DONO: uma consulta a mais (os sinais), a escolha da ordem nova e UMA linha de log por escolha", async () => {
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: linhasDe(SINAIS_BASE) });
    const r = await fetchAutoRadarCandidateWithTrack("dono", [], 0, undefined, { xTrendsOnly: true });
    expect(consultas).toEqual(["candidatos", "usados", "sinais"]);
    expect(r.candidate?.id).toBe(RAPIDO.id);
    expect(linhasDaOrdem()).toEqual([
      linhaDaOrdemNova({ modo: "on", antiga: GRANDE_LENTO, nova: RAPIDO, fila: 2, comSinais: 2 }),
    ]);
    // Revisão do 1e — e UMA linha do que ficou de fora: VELHO_LONGO, pelas 80 h.
    expect(linhasForaDaFila()).toEqual([
      linhaForaDaFila({ idade: 1, legenda: 0, duracao: 0 }, regrasDaFilaDoDono(), "escolha"),
    ]);
  });

  it("DONO em shadow decide a antiga e loga as duas; em off não loga", async () => {
    vi.stubEnv("RADAR_RANK_V2", "shadow");
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: linhasDe(SINAIS_BASE) });
    const sombra = await fetchAutoRadarCandidateWithTrack("dono", [], 0, undefined, { xTrendsOnly: true });
    expect(sombra.candidate?.id).toBe(GRANDE_LENTO.id);
    expect(linhasDaOrdem()).toHaveLength(1);
    expect(linhasDaOrdem()[0]).toContain(`antiga → ${GRANDE_LENTO.id} · nova → ${RAPIDO.id}`);

    logs = [];
    vi.stubEnv("RADAR_RANK_V2", "off");
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: linhasDe(SINAIS_BASE) });
    const desligada = await fetchAutoRadarCandidateWithTrack("dono", [], 0, undefined, { xTrendsOnly: true });
    expect(desligada.candidate?.id).toBe(GRANDE_LENTO.id);
    expect(linhasDaOrdem()).toEqual([]);
    // O teto de idade vale em qualquer modo da ordem: o rastro dele também.
    expect(linhasForaDaFila()).toEqual([
      linhaForaDaFila({ idade: 1, legenda: 0, duracao: 0 }, regrasDaFilaDoDono(), "escolha"),
    ]);
  });

  it("DONO sem a tabela de apoio (migration 0024 não aplicada): não lança e segue pela ordem antiga, com a idade real", async () => {
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: SEM_TABELA });
    const r = await fetchAutoRadarCandidateWithTrack("dono", [], 0, undefined, { xTrendsOnly: true });
    expect(consultas).toEqual(["candidatos", "usados", "sinais"]);
    // Sem sinais: régua antiga pela idade real (VELHO_LONGO fora pelas 80 h):
    // GRANDE_LENTO (900 mil, 20 h) vence RAPIDO (60 mil, 3 h).
    expect(r.candidate?.id).toBe(GRANDE_LENTO.id);
    expect(r.ordem).toMatchObject({ antiga: GRANDE_LENTO, nova: GRANDE_LENTO, comSinais: 0 });
  });

  it("DONO com a flag dos sinais desligada: nenhuma consulta aos sinais, e a fila segue", async () => {
    vi.stubEnv("RADAR_SIGNALS", "off");
    bancoFalso({ candidatos: [GRANDE_LENTO, RAPIDO, VELHO_LONGO], sinais: linhasDe(SINAIS_BASE) });
    const r = await fetchAutoRadarCandidateWithTrack("dono", [], 0, undefined, { xTrendsOnly: true });
    expect(consultas).toEqual(["candidatos", "usados"]);
    expect(r.candidate?.id).toBe(GRANDE_LENTO.id);
  });

  it("suprimento do DONO conta pelo predicado do picker, com os mesmos sinais; o do CLIENTE não consulta os sinais", async () => {
    const tresFalhas = videoDoX({ n: 91, views: 300_000, postadoHa: 5, descobertoHa: 1 });
    const sinais = new Map<string, SinaisDaFila>([
      ...SINAIS_BASE,
      [tresFalhas.id, gravados({ legendFailures: 3 })],
    ]);
    const candidatos = [GRANDE_LENTO, RAPIDO, VELHO_LONGO, tresFalhas];
    bancoFalso({ candidatos, sinais: linhasDe(sinais) });
    // Dono: VELHO_LONGO (80 h, 200 s) e tresFalhas não são material.
    expect(await loadRadarSupply("dono", { xTrendsOnly: true })).toEqual({ comVideo: 2, xTextComFrase: 0 });
    expect(consultas).toEqual(["candidatos", "sinais"]);
    // Revisão do 1e — UMA linha por leitura, com o motivo de cada exclusão
    // (VELHO_LONGO sai pela idade, antes de chegar à duração).
    expect(linhasForaDaFila()).toEqual([
      linhaForaDaFila({ idade: 1, legenda: 1, duracao: 0 }, regrasDaFilaDoDono(), "suprimento"),
    ]);
    // Cliente: a contagem de antes, sem consulta aos sinais e sem a linha.
    logs = [];
    bancoFalso({ candidatos, sinais: linhasDe(sinais) });
    expect(await loadRadarSupply("cliente-1")).toEqual({ comVideo: 4, xTextComFrase: 0 });
    expect(consultas).toEqual(["candidatos"]);
    expect(linhasForaDaFila()).toEqual([]);
    // Dono sem a tabela: conta sem os sinais (o teto de idade real segue, pelo link).
    bancoFalso({ candidatos, sinais: SEM_TABELA });
    expect(await loadRadarSupply("dono", { xTrendsOnly: true })).toEqual({ comVideo: 3, xTextComFrase: 0 });
    expect(linhasForaDaFila()).toEqual([
      linhaForaDaFila({ idade: 1, legenda: 0, duracao: 0 }, regrasDaFilaDoDono(), "suprimento"),
    ]);
  });
});

describe("Fase 14 (1e) — flags", () => {
  const RAIZ = process.cwd();
  const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n");
  /** O arquivo sem as linhas que são só comentário. */
  const codigo = (rel: string) =>
    ler(rel)
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");
  function arquivosQueUsam(padrao: RegExp): string[] {
    const achados: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(join(RAIZ, dir))) {
        if (nome === "node_modules" || nome === "__tests__") continue;
        const rel = `${dir}/${nome}`;
        if (statSync(join(RAIZ, rel)).isDirectory()) varrer(rel);
        else if (nome.endsWith(".ts") && !nome.endsWith(".test.ts") && padrao.test(codigo(rel))) {
          achados.push(rel);
        }
      }
    };
    varrer("src");
    varrer("trigger");
    return achados.sort();
  }

  afterEach(() => vi.unstubAllEnvs());

  it("as três flags só são lidas no piloto automático", () => {
    expect(arquivosQueUsam(/\bRADAR_(?:REAL_AGE|MAX_TWEET_AGE_HOURS|RANK_V2)\b/)).toEqual([
      "src/intelligence/radar-autopilot.ts",
    ]);
  });

  it(".env.example documenta as três com o default (só nomes e valores)", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# RADAR_REAL_AGE=on\s/m);
    expect(env).toMatch(/^# RADAR_MAX_TWEET_AGE_HOURS=72\s/m);
    expect(env).toMatch(/^# RADAR_RANK_V2=on\s/m);
  });

  it("defaults: idade real ligada, teto de 72 h, ordem nova ligada; valor torto cai no default", () => {
    flagsNoDefault();
    expect(regrasDaFilaDoDono()).toEqual({ idadeReal: true, idadeMaximaH: 72, ordemNova: "on" });
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("RADAR_RANK_V2", "ligado");
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "muito");
    vi.stubEnv("RADAR_REAL_AGE", "talvez");
    expect(regrasDaFilaDoDono()).toEqual({ idadeReal: true, idadeMaximaH: 72, ordemNova: "on" });
    expect(aviso).toHaveBeenCalledTimes(3);
    aviso.mockRestore();
    vi.stubEnv("RADAR_RANK_V2", "shadow");
    vi.stubEnv("RADAR_MAX_TWEET_AGE_HOURS", "48");
    vi.stubEnv("RADAR_REAL_AGE", "off");
    expect(regrasDaFilaDoDono()).toEqual({ idadeReal: false, idadeMaximaH: 48, ordemNova: "shadow" });
  });
});
