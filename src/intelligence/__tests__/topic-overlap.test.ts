// src/intelligence/__tests__/topic-overlap.test.ts
//
// M-185 — Testes da anti-repetição de assunto no radar.
//
// CASO REAL que motivou o M-185 (queixa do fundador 26/07/2026):
//   Post A (25/07 PUBLICADO, carousel):
//     "NVIDIA e Jensen Huang fazem um apelo crucial pela IA aberta!
//      A empresa assinou u..."
//   Post B (26/07 APROVADO, carousel):
//     "A primeira postagem de Jensen Huang no X é um marco pela IA
//      aberta! NVIDIA, Meta..."
// Mesmo evento (coalizão de IA aberta), URLs distintas → dedup por URL
// não ajudou. A sobreposição de entidades ("jensen huang", "nvidia",
// "ia aberta") detecta o mesmo assunto.

import { describe, it, expect } from "vitest";
import {
  extractStrongTokens,
  jaccardSimilarity,
  detectTopicOverlap,
  groupByTopic,
  TOPIC_OVERLAP_THRESHOLD,
  TOPIC_OVERLAP_WINDOW_DAYS,
} from "../topic-overlap.js";

// ─── Textos do caso real ─────────────────────────────────────────
const POST_A =
  "NVIDIA e Jensen Huang fazem um apelo crucial pela IA aberta! A empresa assinou u...";
const POST_B =
  "A primeira postagem de Jensen Huang no X é um marco pela IA aberta! NVIDIA, Meta...";

// ─── Textos claramente diferentes ────────────────────────────────
const TESLA_POST =
  "Tesla Optimus limpa quarto de hotel sozinho sem nenhuma instrução humana";
const OPENCUT_POST =
  "OpenCut é a alternativa gratuita ao CapCut que você não sabia que precisava";

describe("constantes de configuração (M-185)", () => {
  it("janela de 5 dias documentada", () => {
    expect(TOPIC_OVERLAP_WINDOW_DAYS).toBe(5);
  });
  it("limiar de Jaccard 0.25 documentado", () => {
    expect(TOPIC_OVERLAP_THRESHOLD).toBe(0.25);
  });
});

describe("extractStrongTokens", () => {
  it("caso real — extrai entidades de POST_A", () => {
    const tokens = extractStrongTokens(POST_A);
    expect(tokens).toContain("nvidia");
    expect(tokens).toContain("jensen");
    expect(tokens).toContain("huang");
    expect(tokens).toContain("aberta");
    // Stopwords comuns não entram
    expect(tokens).not.toContain("e");
    expect(tokens).not.toContain("pela");
    expect(tokens).not.toContain("um");
  });

  it("caso real — extrai entidades de POST_B", () => {
    const tokens = extractStrongTokens(POST_B);
    expect(tokens).toContain("nvidia");
    expect(tokens).toContain("jensen");
    expect(tokens).toContain("huang");
    expect(tokens).toContain("aberta");
    // "Meta" vira token (nome próprio relevante)
    expect(tokens).toContain("meta");
  });

  it("normaliza acentos (PT-BR)", () => {
    // "inteligencia" e "artificial" são stopwords de nicho (aparecem em todo
    // post de IA, não diferenciam assunto) — o que verifica a normalização é
    // "chegou" (verbo simples não é stopword) e "brasil" (nome próprio).
    const tokens = extractStrongTokens("Inteligência Artificial chegou ao Brasil");
    expect(tokens).toContain("chegou");
    expect(tokens).toContain("brasil");
    // "inteligencia" é stopword de nicho (não serve como discriminador)
    expect(tokens).not.toContain("inteligencia");
    // Verificação extra: testa acento em token que NÃO é stopword
    const tokens2 = extractStrongTokens("OpenAI lançou o Sora com visão histórica");
    expect(tokens2).toContain("lancou"); // "lançou" normalizado
    expect(tokens2).toContain("historica"); // "histórica" normalizado
  });

  it("descarta tokens muito curtos (≤ 2 chars)", () => {
    const tokens = extractStrongTokens("IA do X vai ao ar");
    expect(tokens.every((t) => t.length > 2)).toBe(true);
  });

  it("texto vazio / só stopwords → lista vazia", () => {
    expect(extractStrongTokens("")).toHaveLength(0);
    expect(extractStrongTokens("a e o de do da")).toHaveLength(0);
    expect(extractStrongTokens("the and or but")).toHaveLength(0);
  });

  it("desduplicação: cada token aparece só uma vez", () => {
    const tokens = extractStrongTokens("nvidia nvidia nvidia openai openai");
    expect(tokens.filter((t) => t === "nvidia")).toHaveLength(1);
    expect(tokens.filter((t) => t === "openai")).toHaveLength(1);
  });
});

describe("jaccardSimilarity", () => {
  it("listas idênticas → 1.0", () => {
    const tokens = ["nvidia", "jensen", "huang"];
    expect(jaccardSimilarity(tokens, tokens)).toBeCloseTo(1.0);
  });

  it("listas sem interseção → 0.0", () => {
    expect(jaccardSimilarity(["tesla", "optimus"], ["opencut", "capcut"])).toBe(
      0
    );
  });

  it("ambas vazias → 0 (conservador: não bloqueia o que não conseguimos avaliar)", () => {
    expect(jaccardSimilarity([], [])).toBe(0);
  });

  it("uma vazia → 0", () => {
    expect(jaccardSimilarity(["nvidia"], [])).toBe(0);
  });

  it("interseção parcial calcula corretamente", () => {
    // A = {nvidia, jensen, huang}, B = {nvidia, jensen, openai}
    // interseção = 2, união = 4 → Jaccard = 0.5
    const a = ["nvidia", "jensen", "huang"];
    const b = ["nvidia", "jensen", "openai"];
    expect(jaccardSimilarity(a, b)).toBeCloseTo(0.5);
  });
});

describe("detectTopicOverlap — caso real M-185", () => {
  it("(a) os 2 posts reais do banco são detectados como MESMO assunto", () => {
    // POST_A já publicado; POST_B chegando como candidato do radar.
    const result = detectTopicOverlap(POST_B, [POST_A]);
    expect(result.collides).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(TOPIC_OVERLAP_THRESHOLD);
    expect(result.collidingCaption).toBe(POST_A);
  });

  it("(b) assuntos claramente diferentes NÃO colidem", () => {
    // Tesla Optimus vs OpenCut — nenhuma entidade em comum.
    expect(detectTopicOverlap(TESLA_POST, [OPENCUT_POST]).collides).toBe(
      false
    );
    expect(detectTopicOverlap(OPENCUT_POST, [TESLA_POST]).collides).toBe(
      false
    );
  });

  it("(b2) Jensen Huang / IA aberta não colide com Tesla Optimus", () => {
    expect(detectTopicOverlap(POST_A, [TESLA_POST]).collides).toBe(false);
    expect(detectTopicOverlap(POST_B, [OPENCUT_POST]).collides).toBe(false);
  });

  it("post recente sem texto legível não bloqueia (conservador)", () => {
    const result = detectTopicOverlap(POST_A, [""]);
    expect(result.collides).toBe(false);
  });

  it("candidato sem tokens fortes não bloqueia (conservador)", () => {
    // Texto de candidato que é só stopwords — sem entidades identificáveis.
    const result = detectTopicOverlap("a e o de do da", [POST_A]);
    expect(result.collides).toBe(false);
  });

  it("sem histórico recente → não bloqueia", () => {
    expect(detectTopicOverlap(POST_A, []).collides).toBe(false);
  });

  it("detecta colisão com qualquer post da lista (não só o primeiro)", () => {
    const recentPosts = [TESLA_POST, OPENCUT_POST, POST_A];
    const result = detectTopicOverlap(POST_B, recentPosts);
    expect(result.collides).toBe(true);
    expect(result.collidingCaption).toBe(POST_A); // colide com o 3º item
  });
});

describe("groupByTopic — diversidade dentro da varredura (M-185 item 2)", () => {
  function makeCandidate(
    title: string,
    score: number,
    url = `https://x.com/user/status/${score}`
  ) {
    return { title, score, sourceUrl: url };
  }

  it("(d) agrupamento mantém o candidato de MAIOR score quando há assunto duplicado", () => {
    const candidates = [
      makeCandidate(POST_A, 100, "https://x.com/u/s/100"),
      makeCandidate(POST_B, 500, "https://x.com/u/s/500"), // mesmo assunto, score maior
      makeCandidate(TESLA_POST, 200, "https://x.com/u/s/200"),
    ];

    const { winners, dismissed } = groupByTopic(candidates);

    // Só 2 winners (Jensen Huang + Tesla): POST_B ganhou o grupo IA aberta
    expect(winners).toHaveLength(2);
    const winnerUrls = winners.map((w) => w.sourceUrl);
    expect(winnerUrls).toContain("https://x.com/u/s/500"); // POST_B (maior score)
    expect(winnerUrls).toContain("https://x.com/u/s/200"); // Tesla (assunto diferente)
    expect(winnerUrls).not.toContain("https://x.com/u/s/100"); // POST_A descartado

    // POST_A vai para dismissed
    expect(dismissed).toHaveLength(1);
    expect(dismissed[0].candidate.sourceUrl).toBe("https://x.com/u/s/100");
    expect(dismissed[0].reason).toMatch(/assunto duplicado/);
  });

  it("candidatos de assuntos diferentes ficam todos como winners", () => {
    const candidates = [
      makeCandidate(POST_A, 100, "https://x.com/u/s/1"),
      makeCandidate(TESLA_POST, 200, "https://x.com/u/s/2"),
      makeCandidate(OPENCUT_POST, 300, "https://x.com/u/s/3"),
    ];

    const { winners, dismissed } = groupByTopic(candidates);

    expect(winners).toHaveLength(3);
    expect(dismissed).toHaveLength(0);
  });

  it("lista vazia → winners vazio, dismissed vazio", () => {
    const { winners, dismissed } = groupByTopic([]);
    expect(winners).toHaveLength(0);
    expect(dismissed).toHaveLength(0);
  });

  it("candidato sem title (null) entra sempre (conservador)", () => {
    const candidates = [
      { title: null, score: 100, sourceUrl: "https://x.com/u/s/1" },
      { title: null, score: 200, sourceUrl: "https://x.com/u/s/2" },
    ];
    const { winners } = groupByTopic(candidates);
    expect(winners).toHaveLength(2);
  });

  it("razão de dismissal é legível (exige motivo + url do winner)", () => {
    const candidates = [
      makeCandidate(POST_A, 100, "https://x.com/u/s/low"),
      makeCandidate(POST_B, 500, "https://x.com/u/s/high"),
    ];
    const { dismissed } = groupByTopic(candidates);
    expect(dismissed[0].reason).toMatch(/assunto duplicado/);
    expect(dismissed[0].winnerUrl).toBeDefined();
  });
});

describe("(e) as 3 lanes respeitam a trava — integração via detectTopicOverlap", () => {
  // Este teste verifica que o contrato de detectTopicOverlap é usável pelas
  // 3 lanes (reel, print, carousel) que o M-185 instrui a respeitar.
  // As lanes recebem `recentCaptions` e chamam detectTopicOverlap antes de
  // escolher o candidato. Se `collides`, pulam o candidato.

  const recentHistory = [POST_A]; // já publicado

  it("lane de reel: candidato sobre mesmo assunto é bloqueado", () => {
    const reelCandidate = {
      title: POST_B, // mesmo assunto que POST_A
      suggestedPhrase: "Jensen Huang falou sobre IA aberta no X!",
    };
    const check = detectTopicOverlap(
      reelCandidate.title ?? reelCandidate.suggestedPhrase,
      recentHistory
    );
    expect(check.collides).toBe(true);
  });

  it("lane de print (imagem): candidato sobre assunto diferente passa", () => {
    const printCandidate = { title: TESLA_POST };
    const check = detectTopicOverlap(printCandidate.title, recentHistory);
    expect(check.collides).toBe(false);
  });

  it("lane de carousel: candidato sobre mesmo assunto é bloqueado", () => {
    const carouselCandidate = {
      title:
        "Jensen Huang e NVIDIA lideram coalizão pela IA aberta com 50 empresas",
    };
    const check = detectTopicOverlap(carouselCandidate.title, recentHistory);
    expect(check.collides).toBe(true);
  });
});

describe("(c) todos os candidatos colidem → sem winner (o slot cai na geração normal)", () => {
  it("todos com mesmo assunto: groupByTopic mantém só 1 (o melhor); cabe ao caller checar overlap com histórico", () => {
    // Quando todos os candidatos deduplicados pelo groupByTopic ainda colidem
    // com o histórico recente, a lane retorna false e cai na geração normal.
    const candidates = [
      makeCandidate(POST_A, 100, "https://x.com/u/s/1"),
      makeCandidate(POST_B, 200, "https://x.com/u/s/2"),
    ];
    const { winners } = groupByTopic(candidates);
    // Só 1 winner após groupBy
    expect(winners).toHaveLength(1);
    // E esse winner ainda colide com o histórico
    const check = detectTopicOverlap(winners[0].title ?? "", [POST_A]);
    expect(check.collides).toBe(true);
    // → o caller deve tratar `collides: true` como "sem candidato" → geração normal.
  });
});

// ─── Helper para os testes do groupByTopic acima ────────────────
function makeCandidate(
  title: string,
  score: number,
  url = `https://x.com/user/status/${score}`
) {
  return { title, score, sourceUrl: url };
}
