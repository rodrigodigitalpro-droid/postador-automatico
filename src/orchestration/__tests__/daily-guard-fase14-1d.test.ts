// src/orchestration/__tests__/daily-guard-fase14-1d.test.ts
//
// Fase 14 (item 1d) — A GUARDA SÓ CONTA CANDIDATO UTILIZÁVEL.
//
// A varredura passou a gravar o que o juiz REPROVOU (como 'dismissed', com o
// motivo), para o post não voltar ao juiz a cada rodada. A guarda media "o que
// o radar trouxe hoje" contando TODA linha do dia: com o reprovado gravado, um
// radar que leu 12 posts e reprovou os 12 pareceria "trouxe 12" — e a
// varredura de resgate nunca dispararia no dia sem material.
//
// A regra é pura (candidatoUtilizavel, em daily-guard-core.ts) e a task só a
// aplica às linhas do dia; o contrato estático no fim confere a ligação.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  avaliaDia,
  candidatoUtilizavel,
  PISO_ESTOQUE_VIDEO,
} from "../daily-guard-core.js";
import {
  EXPIRED_FAIL_REASON,
  judgeRejectedFailReason,
} from "../../intelligence/viral-radar.js";

const REPROVADO = {
  status: "dismissed",
  failReason: judgeRejectedFailReason("anúncio corporativo, sem demo"),
};

describe("Fase 14 (1d) — candidatoUtilizavel: o que conta como material que o radar trouxe", () => {
  it.each<[string, { status: string; failReason?: string | null }, boolean]>([
    ["na fila", { status: "new", failReason: null }, true],
    ["em montagem", { status: "building" }, true],
    ["já virou post", { status: "used", failReason: null }, true],
    ["a montagem falhou (o material existia)", { status: "failed", failReason: "download falhou" }, true],
    ["saiu pelo teto de 'new' vivos: o juiz aprovou, faltou vez", { status: "dismissed", failReason: EXPIRED_FAIL_REASON }, true],
    ["reprovado pelo juiz na descoberta", REPROVADO, false],
    ["reprovado pelo juiz, sem nota (só a classe)", { status: "dismissed", failReason: judgeRejectedFailReason(null, "pessoa-falando") }, false],
    ["descartado pelo dono no painel (sem motivo)", { status: "dismissed", failReason: null }, false],
    ["descartado, motivo ausente", { status: "dismissed" }, false],
    ["dispensado pela conferência da montagem (itens 1g e 2c)", { status: "dismissed", failReason: "post removido na fonte" }, false],
  ])("%s", (_caso, candidato, esperado) => {
    expect(candidatoUtilizavel(candidato)).toBe(esperado);
  });

  it("o motivo do expirado é comparado inteiro: texto parecido não vale", () => {
    expect(candidatoUtilizavel({ status: "dismissed", failReason: "expirado " })).toBe(false);
    expect(candidatoUtilizavel({ status: "dismissed", failReason: "Expirado" })).toBe(false);
    expect(
      candidatoUtilizavel({ status: "dismissed", failReason: "reprovado pelo juiz: expirado" })
    ).toBe(false);
  });
});

describe("Fase 14 (1d) — a varredura de resgate dispara no dia em que o juiz reprovou tudo", () => {
  const utilizaveis = (linhas: Array<{ status: string; failReason?: string | null }>) =>
    linhas.filter(candidatoUtilizavel).length;

  it("12 lidos e 12 reprovados: descobertos utilizáveis = 0 → radar seco (antes da regra seria 'trouxe 12')", () => {
    const doDia = Array.from({ length: 12 }, () => REPROVADO);
    expect(utilizaveis(doDia)).toBe(0);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: utilizaveis(doDia) })).toMatchObject({
      radarSeco: true,
      ok: false,
    });
    // A contagem crua (o que a guarda fazia) esconderia o dia seco.
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: doDia.length }).radarSeco).toBe(false);
  });

  it("12 reprovados e 2 aprovados (já consumidos pelo planejamento): dia produtivo, não seco", () => {
    const doDia = [
      ...Array.from({ length: 12 }, () => REPROVADO),
      { status: "used", failReason: null },
      { status: "building", failReason: null },
    ];
    expect(utilizaveis(doDia)).toBe(PISO_ESTOQUE_VIDEO);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: utilizaveis(doDia) })).toMatchObject({
      radarSeco: false,
      ok: true,
    });
  });

  it("sem reprovado no dia a contagem é a de antes: toda linha que a varredura gravava conta", () => {
    const doDia = [
      { status: "new", failReason: null },
      { status: "used", failReason: null },
      { status: "failed", failReason: "ffmpeg" },
      { status: "dismissed", failReason: EXPIRED_FAIL_REASON },
    ];
    expect(utilizaveis(doDia)).toBe(doDia.length);
  });
});

describe("Fase 14 (1d) — a task da guarda aplica a regra às linhas do dia", () => {
  /** O arquivo sem as linhas que são só comentário. */
  const codigo = (rel: string) =>
    readFileSync(join(process.cwd(), rel), "utf8")
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");

  it("contarDescobertosHoje lê status e motivo de cada candidato do dia e conta só os utilizáveis", () => {
    const src = codigo("trigger/daily-guard.ts");
    const inicio = src.indexOf("const contarDescobertosHoje = async () => {");
    expect(inicio).toBeGreaterThan(-1);
    const funcao = src.slice(inicio, src.indexOf("};", inicio));
    expect(funcao).toContain("status: viralCandidates.status,");
    expect(funcao).toContain("failReason: viralCandidates.failReason,");
    // A janela é a mesma de antes: o que entrou desde o início do dia de Brasília.
    expect(funcao).toContain(".where(gte(viralCandidates.discoveredAt, de));");
    expect(funcao).toContain("return linhas.filter(candidatoUtilizavel).length;");
    // A contagem crua (count(*) de tudo que entrou) saiu daqui.
    expect(funcao).not.toMatch(/count\(\*\)/);
  });

  it("a regra vem do core (uma definição só) e é a mesma das contas quentes do rodízio", () => {
    expect(codigo("trigger/daily-guard.ts")).toMatch(
      /candidatoUtilizavel,[\s\S]*?\} from "\.\.\/src\/orchestration\/daily-guard-core\.js";/
    );
    // loadHotXAuthors (x-watchlist.ts): não dispensado, OU dispensado só por expirar.
    const leitor = codigo("src/intelligence/x-watchlist.ts");
    expect(leitor).toMatch(
      /or\(\s*ne\(viralCandidates\.status, "dismissed"\),\s*eq\(viralCandidates\.failReason, EXPIRED_FAIL_REASON\)\s*\)/
    );
  });
});
