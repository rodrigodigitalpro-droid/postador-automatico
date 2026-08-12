// src/intelligence/__tests__/query-pool-m206.test.ts
//
// M-206 — O TAMANHO DO POOL DE QUERIES É QUE DECIDE SE O RADAR SECA.
//
// CASO REAL, medido nos runs de produção de 06→12/08/2026:
//
//   dia    achou (yt+x)   sobrou após dedup   inseriu
//   06/08      30                0               0
//   07/08      24                0               0
//   08/08      52               15              15
//   09/08      54               13              13
//   10/08      41                0               0
//   11/08      44                0               0
//   12/08      39               15              15
//
// A varredura NUNCA falhou em achar material — trouxe de 24 a 54 candidatos
// todo dia, sempre COMPLETED, sem erro. O que matava era o dedup: com 22
// queries no PROVEN e 19 no SURGING, consumindo 8 por varredura, o pool
// fechava o ciclo em 3 DIAS. No 4º as mesmas queries voltavam, o topo do
// YouTube é estável nessa janela, e o dedup (que compara contra TODO o
// histórico do usuário, qualquer status) descartava 100%.
//
// O CUSTO REAL: 11/08 ficou sem nenhum reel → sem Story → os posts do dia
// saíram de candidatos com ~50h de idade (frescor ~4% do valor original), e
// o fundador perguntou "não vi nada de interessante no que foi postado".
//
// POR QUE ESTE TESTE EXISTE: nenhum teste do projeto olhava para o tamanho
// do pool. O M-146 e o M-153 já tinham ampliado antes ("pool ampliado" nos
// comentários) sem nenhuma trava — e o pool voltou a ser pequeno demais
// para a taxa de consumo. Aqui a regra vira número verificável.
import { describe, it, expect } from "vitest";
import {
  QUERY_POOL_PROVEN,
  QUERY_POOL_SURGING,
  rotateQueries,
  rotationWindowIndex,
} from "../viral-radar.js";

/** Quantas queries cada varredura consome (envInt VIRAL_QUERIES_PER_DAY). */
const POR_VARREDURA = 8;
/**
 * Quantos dias o pool precisa durar antes de repetir busca.
 *
 * Por que 6: o topo do YouTube por `viewCount` gira devagar. Com ciclo de 3
 * dias o dedup zerava o achado (medido). Seis dias dá tempo do ranking mudar
 * o suficiente para a mesma query render vídeo novo. Não é chute fino — é o
 * dobro do intervalo que provadamente falhou.
 */
const CICLO_MINIMO_DIAS = 6;

describe("M-206 — o pool tem de durar mais que o ciclo do dedup", () => {
  for (const [nome, pool] of [
    ["PROVEN", QUERY_POOL_PROVEN],
    ["SURGING", QUERY_POOL_SURGING],
  ] as const) {
    it(`${nome}: leva ao menos ${CICLO_MINIMO_DIAS} dias para repetir busca`, () => {
      const cicloDias = Math.ceil(pool.length / POR_VARREDURA);
      expect(cicloDias).toBeGreaterThanOrEqual(CICLO_MINIMO_DIAS);
    });

    it(`${nome}: não tem query duplicada (duplicata encurta o ciclo de graça)`, () => {
      expect(new Set(pool).size).toBe(pool.length);
    });

    it(`${nome}: nenhuma query vazia ou só espaço`, () => {
      for (const q of pool) expect(q.trim().length).toBeGreaterThan(0);
    });
  }

  it("o pool NÃO cita ferramenta descontinuada", () => {
    // A OpenAI anunciou a descontinuação do Sora (web/app já fora, API ainda
    // em 2026 — pesquisa de 12/08). Query para ferramenta morta ocupa vaga no
    // pool e devolve cada vez menos: é ciclo curto disfarçado de cobertura.
    const todas = [...QUERY_POOL_PROVEN, ...QUERY_POOL_SURGING].join(" | ").toLowerCase();
    expect(todas).not.toContain("sora");
  });

  it("SURGING mantém os termos CURTOS que a janela de 48h exige", () => {
    // M-119b, medido: com order=date numa janela de 48h, query longa devolve
    // ZERO. O pool ampliado do M-206 não pode ter desfeito isso.
    for (const q of QUERY_POOL_SURGING) {
      expect(q.split(/\s+/).length).toBeLessThanOrEqual(3);
    }
  });
});

describe("M-206 — a rotação entrega variedade de verdade", () => {
  // A semente é a janela de 6h (M-156b), que sobe 4 por dia.
  const base = rotationWindowIndex(new Date("2026-08-12T07:00:00Z"));
  const doDia = (d: number) => base + d * 4;

  for (const [nome, pool] of [
    ["PROVEN", QUERY_POOL_PROVEN],
    ["SURGING", QUERY_POOL_SURGING],
  ] as const) {
    it(`${nome}: dias consecutivos não repetem a varredura inteira`, () => {
      for (let d = 0; d < 5; d++) {
        const hoje = rotateQueries(pool, POR_VARREDURA, doDia(d));
        const amanha = new Set(rotateQueries(pool, POR_VARREDURA, doDia(d + 1)));
        const repetidas = hoje.filter((q) => amanha.has(q)).length;
        // Alguma sobreposição é tolerável; varredura idêntica não é.
        expect(repetidas).toBeLessThan(POR_VARREDURA);
      }
    });

    it(`${nome}: em ${CICLO_MINIMO_DIAS} dias alcança a maior parte do pool`, () => {
      const vistas = new Set<string>();
      for (let d = 0; d < CICLO_MINIMO_DIAS; d++) {
        rotateQueries(pool, POR_VARREDURA, doDia(d)).forEach((q) => vistas.add(q));
      }
      // O PISO VEM DA MATEMÁTICA, não de chute. Cada varredura sorteia
      // POR_VARREDURA de pool.length; a chance de uma query escapar de todos
      // os N dias é (1 - k/P)^N, logo a cobertura esperada é 1 - (1 - k/P)^N.
      // Para 8 de 47 em 6 dias: 1 - (0,830)^6 ≈ 0,67.
      //
      // (A 1ª versão deste teste exigia 0,7 fixo e reprovou em 0,68 — o
      // limiar é que estava errado, não o código. Ancorar no valor esperado
      // evita tanto o falso alarme quanto o teste frouxo demais.)
      const esperado = 1 - Math.pow(1 - POR_VARREDURA / pool.length, CICLO_MINIMO_DIAS);
      const piso = esperado * 0.9; // 10% de folga para a variação do sorteio
      const real = vistas.size / pool.length;
      expect(real).toBeGreaterThanOrEqual(piso);
      // E o que de fato importa: bater com folga a janela deslizante antiga,
      // que com pool 48 alcançava só 50% (gcd(32,48)=16 → 3 posições).
      expect(real).toBeGreaterThan(0.55);
    });
  }

  it("mesma semente devolve a mesma lista (a função é pura)", () => {
    const a = rotateQueries(QUERY_POOL_PROVEN, POR_VARREDURA, 12345);
    const b = rotateQueries(QUERY_POOL_PROVEN, POR_VARREDURA, 12345);
    expect(a).toEqual(b);
  });
});
