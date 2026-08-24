// src/intelligence/__tests__/performance-signal-m208.test.ts
//
// M-208 — o ranking do radar passa a olhar o que funcionou NESTA conta.
//
// ── DE ONDE VÊM OS NÚMEROS ────────────────────────────────────────────────
// Medição real de 85 posts publicados (23/08/2026), a pedido do fundador:
// "verifique as métricas (...) ainda estou achando o engajamento fraco".
//
//   alcance somado 24.068 | 414 curtidas | 7 comentários | 62 shares
//   distribuição: 53% travam em 100-199, 13% em 200-999, 12% acima de 1000
//
// Os 10 que passaram de 1000 compartilham TEMA (utilidade imediata ou IA com
// humor/emoção); os que morreram são anúncio puro ("X lançou Y com Z").
//
// ⚠️ O QUE A REVISÃO ADVERSARIAL DERRUBOU, e por isso NÃO é testado aqui:
// "reel curto performa melhor" era ruído — medianas <20s=126 (a PIOR),
// 20-35s=175, 35-60s=169, >60s=174, Kruskal-Wallis p >> 0,05. A média alta
// da faixa curta vinha de 2 outliers, e 8 dos 10 virais nem têm duração
// registrada. Duração ficou FORA do ranking.
import { describe, it, expect } from "vitest";
import {
  buildPerformanceSignal,
  performanceBoost,
  isSlotDeExploracao,
  PISO_ALCANCE_REFERENCIA,
  MIN_POSTS_POR_TERMO,
  TETO_BONUS,
} from "../performance-signal.js";

/** Legendas reais dos posts que furaram o teto (encurtadas). */
const VENCEDORES = [
  { caption: "Flux 3 e Seedance 2.0 foram colocados à prova! Os modelos de IA criaram cenas de super-heróis cinematográficas a partir do mesmo prompt", reach: 1218 },
  { caption: "A criatividade das IAs te surpreenderá! Kimi K3, Grok 4.5, GPT 4.6 e Claude Opus 5 receberam um ponto de partida e finalizaram um desenho", reach: 1214 },
  { caption: "Conheça o novo funcionário do armazém! Ele desliza sob paletes carregados, os levanta e nunca pede uma pausa. A IA não para em escritórios", reach: 1168 },
];
/** E os que travaram no piso. */
const PERDEDORES = [
  { caption: "Claude Opus 5 chegou com uma proposta INCRÍVEL! O novo modelo é proativo", reach: 103 },
  { caption: "Google liberou um tutorial oficial de como usar o Gemini Omni", reach: 103 },
];

describe("M-208 — o sinal só aprende de quem furou o teto", () => {
  it("post no piso de alcance NÃO entra na amostra", () => {
    const s = buildPerformanceSignal(PERDEDORES);
    expect(s.amostra).toBe(0);
    expect(s.termos.size).toBe(0);
  });

  it("o piso é 200, não 1000 — senão aprende de meia dúzia de exemplos", () => {
    // Com piso 1000 sobrariam 10 posts dos 85. A revisão adversarial apontou
    // que vocabulário formado de 10 exemplos vira superstição.
    expect(PISO_ALCANCE_REFERENCIA).toBe(200);
    expect(buildPerformanceSignal([{ caption: "modelo novo de video", reach: 250 }]).amostra).toBe(1);
    expect(buildPerformanceSignal([{ caption: "modelo novo de video", reach: 199 }]).amostra).toBe(0);
  });

  it("termo de UM post só não vira regra eterna", () => {
    // "skincare" apareceu em um único viral. Sem o mínimo de 2, o motor
    // caçaria skincare para sempre.
    const s = buildPerformanceSignal([
      { caption: "o robo com skincare e olhos de anime", reach: 1638 },
      { caption: "modelos de video comparados no mesmo prompt", reach: 1218 },
    ]);
    expect(MIN_POSTS_POR_TERMO).toBe(2);
    expect(s.termos.has("skincare")).toBe(false);
  });

  it("termo repetido DENTRO do mesmo post conta uma vez só", () => {
    const s = buildPerformanceSignal([
      { caption: "modelo modelo modelo modelo modelo", reach: 900 },
    ]);
    expect(s.termos.has("modelo")).toBe(false); // 1 post ≠ 2 posts
  });

  it("legenda vazia ou nula não quebra nem entra", () => {
    const s = buildPerformanceSignal([
      { caption: null, reach: 5000 },
      { caption: "   ", reach: 5000 },
    ]);
    expect(s.amostra).toBe(0);
  });
});

describe("M-208 — o bônus é bônus, nunca castigo", () => {
  // ⚠️ AMOSTRA REALISTA, e isso importa. A 1ª versão deste bloco usava as 3
  // legendas de VENCEDORES acima — três temas totalmente distintos, cujo
  // vocabulário em comum é VAZIO, então todo boost dava 1.0 e os testes
  // falharam. Não era bug do código: era amostra irreal. Nos dados de
  // produção são 21 posts acima do piso e 60 termos recorrentes.
  // O caso "temas dispersos → sinal vazio" está coberto logo abaixo.
  const sinal = buildPerformanceSignal([
    { caption: "novos modelos de video comparados no mesmo prompt", reach: 1218 },
    { caption: "modelos de video da anthropic e openai no mesmo teste", reach: 1214 },
    { caption: "ferramenta nova gerou video em segundos", reach: 900 },
    { caption: "a ferramenta de video que criou o curta", reach: 850 },
  ]);

  it("candidato sem casamento fica em 1.0 — não é rebaixado", () => {
    // A trava contra câmara de eco: quem traz assunto novo continua
    // competindo pelos três fatores de sempre, sem penalidade.
    expect(performanceBoost("receita de bolo de cenoura", sinal)).toBe(1);
  });

  it("o bônus nunca passa do teto de 1.3", () => {
    const b = performanceBoost(
      "modelos de IA criaram cenas cinematográficas a partir do mesmo prompt",
      sinal
    );
    expect(b).toBeGreaterThan(1);
    expect(b).toBeLessThanOrEqual(TETO_BONUS);
    expect(TETO_BONUS).toBe(1.3);
  });

  it("candidato que lembra os vencedores ganha mais que um sem relação", () => {
    const parecido = performanceBoost("novos modelos de IA comparados no mesmo prompt", sinal);
    const alheio = performanceBoost("bolsa de valores fecha em alta", sinal);
    expect(parecido).toBeGreaterThan(alheio);
  });

  it("sinal vazio devolve 1 — o ranking volta a ser o do M-203", () => {
    const vazio = buildPerformanceSignal([]);
    expect(performanceBoost("qualquer coisa", vazio)).toBe(1);
    expect(performanceBoost(null, sinal)).toBe(1);
  });

  it("amostra com temas dispersos NÃO inventa sinal — degrada para 1.0", () => {
    // Descoberto ao testar: 3 vencedores de assuntos sem nada em comum
    // produzem vocabulário VAZIO (nenhum termo em 2+ posts). O certo é
    // exatamente isto — não achar padrão onde não há. Enquanto a conta não
    // acumular repertório, o M-208 simplesmente não age.
    const disperso = buildPerformanceSignal(VENCEDORES);
    expect(disperso.amostra).toBe(3);
    expect(disperso.termos.size).toBe(0);
    expect(performanceBoost("modelos de IA comparados", disperso)).toBe(1);
  });
});

describe("M-208 — a cota de exploração existe e é determinística", () => {
  it("o primeiro slot do dia ignora o desempenho passado", () => {
    expect(isSlotDeExploracao(0)).toBe(true);
  });

  it("os demais slots usam o sinal", () => {
    expect(isSlotDeExploracao(1)).toBe(false);
    expect(isSlotDeExploracao(2)).toBe(false);
  });

  it("é por ÍNDICE, não por sorteio", () => {
    // Sorteio tornaria o resultado irreprodutível; e um contador que não
    // chega quebra a cota em silêncio — foi o que aconteceu no M-190, onde
    // `slotIndex % 3` chegava sempre 0 e a cota nunca acontecia.
    for (let i = 0; i < 5; i++) {
      expect(isSlotDeExploracao(i)).toBe(isSlotDeExploracao(i));
    }
  });
});

describe("M-208 — o crédito da fonte não envenena o vocabulário", () => {
  it("boilerplate do motor não vira termo recorrente", () => {
    // Todo post do radar leva "🎥 via @autor" + "Fonte original: https://…".
    // Isso está em 100% das legendas: sem stripSystemAppends, "via", "fonte"
    // e "https" seriam os termos mais fortes do sinal. Foi exatamente o bug
    // do M-197b, que derrubou um post legítimo por "duplicata".
    const s = buildPerformanceSignal([
      { caption: "Modelos comparados\n\n🎥 via @autor1 — X\nFonte original: https://x.com/a/status/1", reach: 900 },
      { caption: "Robô no armazém\n\n🎥 via @autor2 — X\nFonte original: https://x.com/b/status/2", reach: 900 },
    ]);
    for (const lixo of ["via", "fonte", "original", "https", "status"]) {
      expect(s.termos.has(lixo)).toBe(false);
    }
  });
});

describe("M-208 — a cota não pode ficar presa em 0 (o bug do M-190)", () => {
  it("o índice do slot varia de verdade — 0, 1, 2 dão respostas diferentes", () => {
    // ⚠️ ESTE TESTE EXISTE POR UM ERRO QUE EU IA COMETER.
    // `fetchAutoRadarCandidate` fixava `slotIndex = 0` internamente. Como 0 é
    // o slot de exploração, o sinal de desempenho seria ignorado SEMPRE — o
    // quarto fator existiria no código e nunca agiria em produção.
    //
    // É o mesmo defeito que o M-190 já tinha documentado no repositório: "o
    // `slotIndex % 3` chegava sempre 0 e a cota nunca acontecia". A doutrina
    // do M-201 fechou a lição: contador que não chega quebra a cota em
    // silêncio. Agora o chamador passa `radarReelsUsed`, que é um número que
    // EXISTE no laço do enqueue.
    const respostas = [0, 1, 2].map(isSlotDeExploracao);
    expect(new Set(respostas).size).toBeGreaterThan(1);
    expect(respostas).toEqual([true, false, false]);
  });

  it("exploração é exatamente 1 slot em 3 — nem zero, nem todos", () => {
    // Zero: câmara de eco (o motor só repete o que deu certo).
    // Todos: o M-208 não faria nada.
    const dia = [0, 1, 2].filter(isSlotDeExploracao).length;
    expect(dia).toBe(1);
  });
});
