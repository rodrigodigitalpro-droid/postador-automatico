// src/intelligence/__tests__/radar-prescore.test.ts
//
// Fase 14 (1a) — pré-nota do radar: a data do post lida do id, a velocidade,
// a projeção, a razão contra a mediana do autor e a nota que ordena a fila.
// Tudo PURO: sem rede, sem banco, sem relógio (o instante entra por parâmetro).
import { describe, it, expect } from "vitest";
import {
  xPostedAtFromId,
  xPostedAtFromUrl,
  idadeEmHoras,
  viewsPorHora,
  projecao,
  razaoAutor,
  preScore,
  calcularSinais,
  PROJECAO_TAU_H,
  PROJECAO_FRACAO_MIN,
  RAZAO_AUTOR_MIN,
  RAZAO_AUTOR_MAX,
  RAZAO_AUTOR_MIN_POSTS,
} from "../radar-prescore.js";

/** Id do X (snowflake) de um instante — o inverso de xPostedAtFromId. */
const snowflake = (ms: number, sequencia = 0n) =>
  (((BigInt(ms) - 1288834974657n) << 22n) + sequencia).toString();

describe("Fase 14 (1a) — data do post pelo id do X", () => {
  it("o exemplo medido: id 2127474840118702200 → 30/11/2026 18:48:23 UTC", () => {
    const d = xPostedAtFromUrl("https://x.com/i/status/2127474840118702200");
    expect(d?.toISOString()).toBe("2026-11-30T18:48:23.112Z");
    expect(xPostedAtFromId("2127474840118702200")?.getTime()).toBe(d?.getTime());
  });

  it("aceita as formas de link que a ponte aceita (x.com, twitter.com, mobile, sufixos)", () => {
    const esperado = "2026-11-25T17:00:00.615Z";
    for (const url of [
      "https://x.com/OpenAI/status/2125635627341561995",
      "https://twitter.com/OpenAI/status/2125635627341561995",
      "https://mobile.twitter.com/OpenAI/status/2125635627341561995?s=20",
      "https://www.x.com/i/web/status/2125635627341561995",
      "https://x.com/OpenAI/status/2125635627341561995/video/1",
      "  https://x.com/OpenAI/statuses/2125635627341561995  ",
    ]) {
      expect(xPostedAtFromUrl(url)?.toISOString(), url).toBe(esperado);
    }
  });

  // O painel (web/lib/x-video.ts, X_HOSTS) aceita os espelhos de embed e grava
  // a URL COLADA como source_url: sem aceitá-los aqui, o candidato manual
  // ficaria sem data na hora de medir a idade real do post.
  it.each(["fxtwitter.com", "vxtwitter.com", "fixupx.com"])(
    "aceita o espelho de embed %s, que o painel grava como foi colado",
    (host) => {
      const esperado = "2026-11-25T17:00:00.615Z";
      for (const url of [
        `https://${host}/OpenAI/status/2125635627341561995`,
        `https://www.${host}/OpenAI/status/2125635627341561995?s=46`,
        `http://${host}/i/status/2125635627341561995/video/1`,
      ]) {
        expect(xPostedAtFromUrl(url)?.toISOString(), url).toBe(esperado);
      }
    }
  );

  it("subdomínio de espelho ou do próprio X também vale (o painel aceita qualquer um)", () => {
    for (const url of [
      "https://d.fxtwitter.com/OpenAI/status/2125635627341561995",
      "https://m.twitter.com/OpenAI/status/2125635627341561995",
    ]) {
      expect(xPostedAtFromUrl(url)?.toISOString(), url).toBe(
        "2026-11-25T17:00:00.615Z"
      );
    }
  });

  it("ida e volta: o id de um instante devolve o mesmo instante (a sequência não mexe na data)", () => {
    const ms = Date.UTC(2026, 10, 30, 12, 0, 0, 345);
    expect(xPostedAtFromId(snowflake(ms))?.getTime()).toBe(ms);
    expect(xPostedAtFromId(snowflake(ms, 4_194_303n))?.getTime()).toBe(ms);
  });

  it("null quando não é link de post do X", () => {
    for (const url of [
      "https://evil.com/OpenAI/status/2125635627341561995",
      "https://x.com/OpenAI",
      "https://www.youtube.com/watch?v=abc123def45",
      "ftp://x.com/OpenAI/status/2125635627341561995",
      // Parecido com espelho não é espelho; espelho sem post também não serve.
      "https://fxtwitter.com.exemplo.net/OpenAI/status/2125635627341561995",
      "https://naofxtwitter.com/OpenAI/status/2125635627341561995",
      "https://fxtwitter.com/OpenAI",
      "ftp://vxtwitter.com/OpenAI/status/2125635627341561995",
      "lixo",
      "",
      null,
      undefined,
    ]) {
      expect(xPostedAtFromUrl(url), String(url)).toBeNull();
    }
  });

  it("null para id que não carrega data: sequencial antigo ou inventado em teste", () => {
    // "/status/123456789" passa no extrator da ponte, mas não é snowflake: a
    // conta daria 04/11/2010 para qualquer um deles — melhor dizer "não sei".
    expect(xPostedAtFromUrl("https://x.com/i/status/123456789")).toBeNull();
    expect(xPostedAtFromId("29700859247")).toBeNull();
    // O limite: 1 dia depois da época do snowflake já vale.
    const umDia = 1288834974657 + 86_400_000;
    expect(xPostedAtFromId(snowflake(umDia - 1))).toBeNull();
    expect(xPostedAtFromId(snowflake(umDia))?.getTime()).toBe(umDia);
  });

  it("null para id impossível ou que não é número", () => {
    expect(xPostedAtFromId("9223372036854775808")).toBeNull(); // 2^63
    expect(xPostedAtFromId("99999999999999999999")).toBeNull(); // 20 dígitos
    expect(xPostedAtFromId("21274748401187022ab")).toBeNull();
    expect(xPostedAtFromId("-2127474840118702200")).toBeNull();
    expect(xPostedAtFromId("")).toBeNull();
    expect(xPostedAtFromId(null)).toBeNull();
    // O maior id possível ainda é uma data válida (ano 2080).
    expect(xPostedAtFromId("9223372036854775807")?.getUTCFullYear()).toBe(2080);
  });
});

describe("Fase 14 (1a) — idade e views por hora", () => {
  it("idade em horas, nunca negativa (post 'do futuro' vira 0)", () => {
    const agora = Date.UTC(2026, 10, 30, 12, 0, 0);
    expect(idadeEmHoras(agora - 3 * 3_600_000, agora)).toBe(3);
    expect(idadeEmHoras(agora - 90 * 60_000, agora)).toBe(1.5);
    expect(idadeEmHoras(agora + 5 * 60_000, agora)).toBe(0);
    expect(idadeEmHoras(Number.NaN, agora)).toBe(0);
  });

  it("data desconhecida NÃO é idade 0: quem não tem a data do post cai na descoberta antes de medir", () => {
    const agora = Date.UTC(2026, 10, 30, 12, 0, 0);
    const descobertoEmMs = agora - 30 * 3_600_000;
    const semData = xPostedAtFromUrl("https://www.youtube.com/watch?v=abc123def45");
    expect(semData).toBeNull();
    // A armadilha que o contrato proíbe: null → NaN → 0 h, o frescor máximo.
    expect(idadeEmHoras(Number(semData?.getTime()), agora)).toBe(0);
    // O certo: a data da descoberta no lugar do null.
    expect(idadeEmHoras(semData?.getTime() ?? descobertoEmMs, agora)).toBe(30);
  });

  it("views ÷ horas de vida, com piso de 1 h (a primeira hora é barulho)", () => {
    expect(viewsPorHora(60_000, 3)).toBe(20_000);
    expect(viewsPorHora(2_000, 10 / 60)).toBe(2_000); // 10 min não vira "12 mil/h"
    expect(viewsPorHora(2_000, 1)).toBe(2_000);
    expect(viewsPorHora(2_000, 0)).toBe(2_000);
  });

  it("entrada inválida vira 0, nunca NaN", () => {
    expect(viewsPorHora(Number.NaN, 3)).toBe(0);
    expect(viewsPorHora(-500, 3)).toBe(0);
    expect(viewsPorHora(1_000, Number.NaN)).toBe(1_000);
    expect(viewsPorHora(1_000, -4)).toBe(1_000);
  });
});

describe("Fase 14 (1a) — projeção: views ÷ max(0,15; 1 − e^(−idadeH/12))", () => {
  it("as constantes são as da especificação", () => {
    expect(PROJECAO_TAU_H).toBe(12);
    expect(PROJECAO_FRACAO_MIN).toBe(0.15);
  });

  it("a curva: 63% com 12 h, 86% com 24 h, 98% com 48 h", () => {
    expect(projecao(63_212, 12)).toBeCloseTo(100_000, -1);
    expect(projecao(86_466, 24)).toBeCloseTo(100_000, -1);
    expect(projecao(98_168, 48)).toBeCloseTo(100_000, -1);
  });

  it("post maduro vale o que tem; post novo é projetado para cima", () => {
    expect(projecao(10_000, 24 * 30)).toBeCloseTo(10_000, 6);
    expect(projecao(10_000, 3)).toBeGreaterThan(40_000); // 10 mil em 3 h → ~45 mil
    expect(projecao(10_000, 3)).toBeLessThan(50_000);
  });

  it("piso de 0,15: post de minutos projeta no máximo 6,7× o que já tem", () => {
    expect(projecao(1_500, 0)).toBeCloseTo(10_000, 6);
    expect(projecao(1_500, 0.2)).toBeCloseTo(10_000, 6);
    expect(projecao(1_500, 1.9)).toBeCloseTo(10_000, 6); // 1,9 h ainda está no piso
    expect(projecao(1_500, 2.5)).toBeLessThan(10_000); // passou do piso: projeta menos
  });

  it("mesmas views: quanto mais novo o post, maior a projeção", () => {
    const idades = [2, 4, 8, 16, 32, 64];
    const projecoes = idades.map((h) => projecao(20_000, h));
    expect([...projecoes].sort((a, b) => b - a)).toEqual(projecoes);
  });

  it("entrada inválida vira 0, nunca NaN nem infinito", () => {
    expect(projecao(Number.NaN, 5)).toBe(0);
    expect(projecao(-10, 5)).toBe(0);
    expect(projecao(1_500, Number.NaN)).toBeCloseTo(10_000, 6);
    expect(Number.isFinite(projecao(1e12, 0))).toBe(true);
  });
});

describe("Fase 14 (1a) — razão do autor: clamp(projeção ÷ mediana dos outros, 0,25, 8)", () => {
  it("as constantes são as da especificação", () => {
    expect([RAZAO_AUTOR_MIN, RAZAO_AUTOR_MAX, RAZAO_AUTOR_MIN_POSTS]).toEqual([
      0.25, 8, 5,
    ]);
  });

  it("com menos de 5 outros posts vale 1 — por maior que seja o post", () => {
    expect(razaoAutor(1_000_000, [])).toBe(1);
    expect(razaoAutor(1_000_000, [10, 20, 30, 40])).toBe(1);
  });

  it("5 ou mais: projeção ÷ mediana (quantidade ímpar e par)", () => {
    expect(razaoAutor(30_000, [5_000, 8_000, 10_000, 12_000, 90_000])).toBe(3);
    // Par: mediana = média dos dois do meio (10 mil e 14 mil → 12 mil).
    expect(
      razaoAutor(30_000, [5_000, 8_000, 10_000, 14_000, 20_000, 90_000])
    ).toBe(2.5);
    // A ordem em que os posts vieram não importa.
    expect(razaoAutor(30_000, [90_000, 5_000, 12_000, 10_000, 8_000])).toBe(3);
  });

  it("mediana, não média: um post fora da curva do autor não desloca a régua", () => {
    expect(
      razaoAutor(20_000, [9_000, 10_000, 10_000, 10_000, 11_000, 5_000_000])
    ).toBe(2);
  });

  it("limites: no máximo 8×, no mínimo 1/4", () => {
    const outros = [10_000, 10_000, 10_000, 10_000, 10_000];
    expect(razaoAutor(5_000_000, outros)).toBe(8);
    expect(razaoAutor(80_000, outros)).toBe(8);
    expect(razaoAutor(79_000, outros)).toBe(7.9);
    expect(razaoAutor(100, outros)).toBe(0.25);
    expect(razaoAutor(0, outros)).toBe(0.25);
  });

  it("projeção zerada ou inválida não entra na amostra", () => {
    // 4 válidas + lixo = ainda menos de 5 → 1.
    expect(
      razaoAutor(50_000, [10_000, 10_000, 10_000, 10_000, 0, -5, Number.NaN])
    ).toBe(1);
    // 5 válidas + lixo: a mediana sai só das válidas.
    expect(
      razaoAutor(30_000, [10_000, 10_000, 10_000, 10_000, 10_000, 0, 0, 0])
    ).toBe(3);
  });

  it("projeção do próprio post inválida → 1", () => {
    const outros = [10_000, 10_000, 10_000, 10_000, 10_000];
    expect(razaoAutor(Number.NaN, outros)).toBe(1);
    expect(razaoAutor(Number.POSITIVE_INFINITY, outros)).toBe(1);
  });
});

describe("Fase 14 (1a) — pré-nota: log10(1 + views/max(1, idadeH)) × raiz(razão)", () => {
  it("a fórmula, com números que dá para conferir de cabeça", () => {
    // 999 mil views em 100 h → 9.990/h → log10(9.991) ≈ 4 (quase exato)
    expect(preScore(9_999 * 100, 100, 1)).toBeCloseTo(4, 9);
    // razão 4 dobra a nota (raiz de 4 = 2)
    expect(preScore(9_999 * 100, 100, 4)).toBeCloseTo(8, 9);
    // razão 0,25 corta pela metade
    expect(preScore(9_999 * 100, 100, 0.25)).toBeCloseTo(2, 9);
    // sem views a nota é 0
    expect(preScore(0, 5, 8)).toBe(0);
  });

  it("post com menos de 1 h usa o piso de 1 h", () => {
    expect(preScore(999, 0.1)).toBeCloseTo(3, 9);
    expect(preScore(999, 1)).toBeCloseTo(3, 9);
  });

  it("razão ausente ou inválida = 1", () => {
    const base = preScore(50_000, 10, 1);
    expect(preScore(50_000, 10)).toBe(base);
    expect(preScore(50_000, 10, Number.NaN)).toBe(base);
    expect(preScore(50_000, 10, 0)).toBe(base);
    expect(preScore(50_000, 10, -3)).toBe(base);
  });

  it("ordena como se espera: mais novo com as mesmas views vence; autor acima do próprio costume vence", () => {
    expect(preScore(40_000, 3)).toBeGreaterThan(preScore(40_000, 30));
    expect(preScore(40_000, 10, 4)).toBeGreaterThan(preScore(40_000, 10, 1));
    // 10× mais views por hora soma ~1 ponto — não multiplica a nota por 10.
    expect(preScore(1_000_000, 10) - preScore(100_000, 10)).toBeCloseTo(1, 3);
  });
});

describe("Fase 14 (1a) — calcularSinais (a leitura crua vira `sinais`)", () => {
  const AGORA = Date.UTC(2026, 10, 30, 12, 0, 0);

  it("monta todos os campos com as mesmas contas das funções soltas", () => {
    const outros = [8_000, 9_000, 10_000, 11_000, 12_000];
    const s = calcularSinais({
      views: 40_000,
      likes: 1_200,
      reposts: 310,
      postadoEmMs: AGORA - 12 * 3_600_000,
      lidoEmMs: AGORA,
      duracaoS: 83.733,
      seguidoresAutor: 5_576_530,
      projecoesDosOutros: outros,
    });
    const proj = projecao(40_000, 12);
    const razao = razaoAutor(proj, outros);
    expect(razao).toBeCloseTo(6.328, 3);
    expect(s).toEqual({
      postadoEmMs: AGORA - 12 * 3_600_000,
      lidoEmMs: AGORA,
      idadeH: 12,
      views: 40_000,
      likes: 1_200,
      reposts: 310,
      duracaoS: 83.733,
      seguidoresAutor: 5_576_530,
      viewsPorHora: viewsPorHora(40_000, 12),
      projecao: proj,
      razaoAutor: razao,
      preScore: preScore(40_000, 12, razao),
    });
  });

  it("o que a fonte não informou fica null; sem amostra do autor a razão é 1", () => {
    const s = calcularSinais({
      views: 6_000,
      likes: 40,
      postadoEmMs: AGORA - 5 * 3_600_000,
      lidoEmMs: AGORA,
    });
    expect(s).toMatchObject({
      reposts: null,
      duracaoS: null,
      seguidoresAutor: null,
      razaoAutor: 1,
      viewsPorHora: 1_200,
    });
    expect(s.preScore).toBeCloseTo(Math.log10(1_201), 9);
  });

  it("relógio adiantado da fonte (post 'do futuro') e números inválidos: tudo finito", () => {
    const s = calcularSinais({
      views: Number.NaN,
      likes: -3,
      postadoEmMs: AGORA + 60_000,
      lidoEmMs: AGORA,
    });
    expect(s).toMatchObject({
      idadeH: 0,
      views: 0,
      likes: 0,
      viewsPorHora: 0,
      projecao: 0,
      razaoAutor: 1,
      preScore: 0,
    });
  });
});
