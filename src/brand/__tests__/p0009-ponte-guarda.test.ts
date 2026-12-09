// P-0009 (09/12/2026) — a ponte desligada não monta tweet-reel e a guarda
// cobra o esperado pela grade.
import { describe, it, expect } from "vitest";
import { lerParametrosMarca, PARAMETROS_MARCA_INICIAIS, type ParametrosMarca } from "../parametros-marca.js";
import { ponteDesligada } from "../ponte.js";
import { regraDaGuarda, postsEsperadosDaGrade } from "../guarda-da-grade.js";

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
function params(mudar: (p: Record<string, any>) => void): ParametrosMarca {
  const p = clone(PARAMETROS_MARCA_INICIAIS) as Record<string, any>;
  mudar(p);
  return lerParametrosMarca(p).params!;
}
const desligada = (extra: (p: Record<string, any>) => void = () => {}) =>
  params((p) => {
    p.ponte_tweet_reel = { ligada: false, redes: ["facebook", "tiktok", "youtube"] };
    extra(p);
  });

describe("ponteDesligada", () => {
  it("fora do regime (null) nunca desliga", () => {
    expect(ponteDesligada(null)).toBe(false);
    expect(ponteDesligada(undefined)).toBe(false);
  });
  it("ligada com redes = ponte ligada; ligada:false ou lista vazia = desligada", () => {
    expect(ponteDesligada(params(() => {}))).toBe(false);
    expect(ponteDesligada(desligada())).toBe(true);
    expect(ponteDesligada(params((p) => (p.ponte_tweet_reel = { ligada: true, redes: [] })))).toBe(true);
  });
});

describe("regraDaGuarda", () => {
  const carrosselPublica = (p: Record<string, any>) => {
    p.produtor.carrossel.demo = "publica";
  };

  it("sem conta no regime ou com a ponte ligada: a regra de sempre", () => {
    expect(regraDaGuarda([], "2026-12-09", 3)).toEqual({ alvo: 3, ponteDesligada: false });
    expect(regraDaGuarda([null], "2026-12-09", 3)).toEqual({ alvo: 3, ponteDesligada: false });
    expect(regraDaGuarda([params(carrosselPublica)], "2026-12-09", 3)).toEqual({ alvo: 3, ponteDesligada: false });
  });

  it("uma conta com a ponte ligada mantém a regra de sempre", () => {
    expect(regraDaGuarda([desligada(), params(() => {})], "2026-12-09", 3).ponteDesligada).toBe(false);
  });

  it("ponte desligada: o alvo é o das vagas que publicam, e o estoque de vídeo não é cobrado", () => {
    // a vaga de quarta do Instagram é carrossel_demo; com o carrossel Demo em
    // publica, a quarta 09/12 espera 1 post (PRODUTOR_ENSAIO=off).
    const prev = process.env.PRODUTOR_ENSAIO;
    process.env.PRODUTOR_ENSAIO = "off";
    try {
      const p = desligada(carrosselPublica);
      expect(postsEsperadosDaGrade(p, "2026-12-09")).toBe(1);
      expect(regraDaGuarda([p], "2026-12-09", 3)).toEqual({ alvo: 1, pisoVideo: 0, ponteDesligada: true });
      // sábado: nenhuma vaga → nada a cobrar
      expect(regraDaGuarda([p], "2026-12-12", 3)).toEqual({ alvo: 0, pisoVideo: 0, ponteDesligada: true });
    } finally {
      if (prev === undefined) delete process.env.PRODUTOR_ENSAIO;
      else process.env.PRODUTOR_ENSAIO = prev;
    }
  });

  it("vaga em ensaio não vira post: alvo 0", () => {
    const prev = process.env.PRODUTOR_ENSAIO;
    delete process.env.PRODUTOR_ENSAIO; // padrão ligado: publica cai para ensaio
    try {
      expect(regraDaGuarda([desligada(carrosselPublica)], "2026-12-09", 3).alvo).toBe(0);
    } finally {
      if (prev !== undefined) process.env.PRODUTOR_ENSAIO = prev;
    }
  });
});
