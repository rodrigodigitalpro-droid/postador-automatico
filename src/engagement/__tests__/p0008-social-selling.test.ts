// P-0008/T-05 — social selling, passos 4 a 6 (Playbook de @inteligenciafelix
// §8.16, §8.17 e §11). Todos os textos de comentário aqui são [INVENTADO].
import { describe, it, expect, afterEach } from "vitest";
import {
  lerSocialSelling,
  comRegistroCommentDm,
  ensaioLigado,
} from "../social-selling-config.js";

describe("bloco social_selling por conta", () => {
  afterEach(() => {
    delete process.env.SOCIAL_SELLING_ENSAIO;
  });

  it("sem bloco: null (comportamento de hoje)", () => {
    expect(lerSocialSelling(null)).toBeNull();
    expect(lerSocialSelling(undefined)).toBeNull();
    expect(lerSocialSelling("x")).toBeNull();
    expect(lerSocialSelling([])).toBeNull();
  });

  it("bloco vazio: os padrões da §11.5", () => {
    const c = lerSocialSelling({})!;
    expect(c.respostas).toEqual({
      ligado: true,
      motor: "modelos",
      avisoIa: " · resposta do robô",
      maxPorExecucao: 8,
      janelaPostDias: 7,
      semRepetirUltimas: 20,
    });
    expect(c.commentDm.maxPostsComConviteSemana).toBe(2);
    expect(c.commentDm.janelaDmDias).toBe(7);
    expect(c.commentDm.palavrasProibidas).toEqual(["LINK", "QUERO", "EU", "SIM", "MANDA", "EUQUERO"]);
    expect(c.commentDm.appReviewAprovadaEm).toBeNull();
  });

  it("valor inválido cai no padrão, nunca derruba", () => {
    const c = lerSocialSelling({ respostas: { max_por_execucao: -3, motor: "gpt" }, comment_dm: "x" })!;
    expect(c.respostas.maxPorExecucao).toBe(8);
    expect(c.respostas.motor).toBe("modelos");
  });

  it("registro do robô preserva as outras chaves do bloco", () => {
    const novo = comRegistroCommentDm(
      { respostas: { ligado: false }, comment_dm: { contas_com_papel: ["@dono"] }, chave_futura: 1 },
      { papeis_lidos_em: "2026-12-04T10:00:00Z" }
    );
    expect(novo).toEqual({
      respostas: { ligado: false },
      comment_dm: { contas_com_papel: ["@dono"], papeis_lidos_em: "2026-12-04T10:00:00Z" },
      chave_futura: 1,
    });
    expect(lerSocialSelling(novo)!.commentDm.contasComPapel).toEqual(["dono"]);
  });

  it("ensaio ligado por padrão; só 'off' publica de verdade", () => {
    expect(ensaioLigado()).toBe(true);
    process.env.SOCIAL_SELLING_ENSAIO = "off";
    expect(ensaioLigado()).toBe(false);
  });
});
