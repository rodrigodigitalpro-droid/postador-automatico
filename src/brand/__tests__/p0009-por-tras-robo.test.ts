// P-0009/T-21 — Por trás do robô no Threads (BP-18 a BP-20), em ensaio.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PARAMETROS_MARCA_INICIAIS, lerParametrosMarca } from "../parametros-marca.js";
import { vagasDoDia } from "../vagas.js";
import {
  PAUTAS_POR_TRAS_ROBO,
  conferirThreadsPorTras,
  contagemUtil,
  contarAvisadosSeguidos,
  escolherPautaPorTras,
  fatosDaPauta,
  montarLegendaPorTras,
  montarThreadsPorTras,
  PROMESSA_DE_PAUTA,
  promptThreadsPorTras,
} from "../produtor-por-tras.js";
import { PAUTAS_ETAPA_1 } from "../pautas.js";
import { ganchoProdutorThreads } from "../gancho-threads.js";
import { gravarPecaThreads, type LinhaEnsaio, type ProdutorStore } from "../gravar-post.js";
import { stripSystemAppends } from "../../publish/strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const DONO = "user-dono";
const FINAL = "Feito por IA. Avisado. Com fonte.";

const comPorTras = (modo: "off" | "ensaio" | "publica", demo: "off" | "ensaio" | "publica" = "publica") => {
  const p = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: Record<string, Record<string, string>> };
  p.produtor.threads_texto.demo = demo;
  p.produtor.threads_texto.por_tras_robo = modo;
  return { raw: p, params: lerParametrosMarca(p).params! };
};
const resp = (corpo: string, fecho = "dá para avisar o que é IA sem perder a conversa.") => JSON.stringify({ corpo, fecho });

describe("vagas e escolha da pauta", () => {
  it("quarta e sexta têm a vaga de Threads Por trás do robô às 8 h; off ⇒ nenhuma", () => {
    const qua = vagasDoDia(comPorTras("ensaio").params, "2026-12-09");
    expect(qua.filter((v) => v.linha === "por_tras_robo")).toEqual([
      { rede: "threads", formato: "threads_texto", linha: "por_tras_robo", vaga: "por_tras_robo", hora: "08:00", modo: "ensaio" },
    ]);
    expect(vagasDoDia(comPorTras("ensaio").params, "2026-12-11").some((v) => v.linha === "por_tras_robo")).toBe(true);
    expect(vagasDoDia(comPorTras("off").params, "2026-12-09").some((v) => v.linha === "por_tras_robo")).toBe(false);
  });

  it("quarta alterna BP-18 e BP-20 (a menos usada); sexta é o BP-19; Demo nunca entra", () => {
    const todas = [...PAUTAS_ETAPA_1, ...PAUTAS_POR_TRAS_ROBO];
    expect(escolherPautaPorTras(todas, "qua")?.id).toBe("BP-18");
    const usada = todas.map((p) => (p.id === "BP-18" ? { ...p, usadaEm: new Date("2026-12-09") } : p));
    expect(escolherPautaPorTras(usada, "qua")?.id).toBe("BP-20");
    expect(escolherPautaPorTras(todas, "sex")?.id).toBe("BP-19");
    expect(escolherPautaPorTras(todas, "ter")).toBeNull();
  });

  it("a carga (scripts/p0009-por-tras-robo-dados.json) é a mesma de PAUTAS_POR_TRAS_ROBO", () => {
    const dados = JSON.parse(readFileSync(join(__dirname, "../../../scripts/p0009-por-tras-robo-dados.json"), "utf8"));
    expect(dados.brand_pautas).toEqual(PAUTAS_POR_TRAS_ROBO.map(({ usadaEm: _u, ...p }) => p));
    expect(dados.modo_por_tras_robo).toBe("publica");
  });

  it("nenhuma pauta da carga promete post a pedido", () => {
    for (const p of PAUTAS_POR_TRAS_ROBO) {
      expect(PROMESSA_DE_PAUTA.test(`${p.textoThreads}\n${p.fecho}`)).toBe(false);
    }
  });
});

describe("contagem do BP-18 (sem número inventado)", () => {
  it("conta do mais novo para trás até o 1º sem o aviso", () => {
    expect(contarAvisadosSeguidos([`a\n\n${FINAL}`, `b\n\n${FINAL}`, "c sem aviso", `d\n\n${FINAL}`])).toBe(2);
    expect(contarAvisadosSeguidos([null, `a\n\n${FINAL}`])).toBe(0);
  });
  it("abaixo de 2, ou leitura falhou, não há contagem", () => {
    expect(contagemUtil(1)).toBeNull();
    expect(contagemUtil(null)).toBeNull();
    expect(contagemUtil(14)).toBe(14);
  });
  it("sem contagem, os fatos do BP-18 não têm número; com contagem, têm o do dia", () => {
    const bp18 = PAUTAS_POR_TRAS_ROBO[0];
    expect(fatosDaPauta(bp18, null)).not.toMatch(/\d/);
    expect(fatosDaPauta(bp18, 14)).toMatch(/14 posts seguidos/);
    expect(promptThreadsPorTras({ pauta: bp18, fatos: fatosDaPauta(bp18, null), temContagem: false })).toMatch(/NÃO use nenhum número/);
  });
});

describe("conferirThreadsPorTras", () => {
  const conf = (corpo: string, fecho: string, fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null)) => {
    const leg = montarLegendaPorTras({ corpo, fecho });
    return conferirThreadsPorTras({ principal: leg.principal, resposta: leg.resposta, corpo, fatos, respostaPropria: false });
  };

  it("texto certo passa e termina na linha da marca", () => {
    const r = conf("Cada post daqui passa por 4 etapas feitas por um robô. Qual delas você quer ver por dentro: pesquisar, criar, publicar ou medir?", "ver as etapas ajuda a montar a sua rotina.");
    expect(r).toEqual({ bloqueia: [], remonta: [], marca: [] });
    expect(montarLegendaPorTras({ corpo: "x?", fecho: "y" }).principal.endsWith(FINAL)).toBe(true);
  });

  it("número fora dos fatos ⇒ bloqueia (RB47)", () => {
    const r = conf("O robô já fez 300 posts seguidos. Você avisaria?", "avisar ajuda.");
    expect(r.bloqueia.join()).toMatch(/RB47.*300/);
  });

  it("BP-18 com a contagem do dia: o número da contagem passa, outro não", () => {
    const fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[0], 14);
    expect(conf("14 posts seguidos feitos por um robô e avisados como IA. Você avisaria?", "avisar ajuda.", fatos).bloqueia).toEqual([]);
    expect(conf("15 posts seguidos feitos por um robô. Você avisaria?", "avisar ajuda.", fatos).bloqueia.join()).toMatch(/RB47/);
  });

  it("promessa de pauta ⇒ remonta", () => {
    expect(conf("Todo post daqui é feito por um robô. Qual é a sua área?", "a área mais comentada vira pauta na semana que vem.").remonta.join()).toMatch(/promessa/);
    expect(conf("Todo post daqui é feito por um robô. Qual é a sua área?", "eu faço um post sobre ela.").remonta.join()).toMatch(/promessa/);
  });

  it("BP-20 sem as 4 opções na pergunta ⇒ remonta; com elas, passa", () => {
    const fatos = fatosDaPauta(PAUTAS_POR_TRAS_ROBO[2], null);
    const c = (corpo: string) => {
      const leg = montarLegendaPorTras({ corpo, fecho: "ajuda a montar a rotina." });
      return conferirThreadsPorTras({ principal: leg.principal, resposta: null, corpo, fatos, pautaId: "BP-20", respostaPropria: false });
    };
    expect(c("O robô guarda os números de cada post depois de 24 horas e de 7 dias. Qual etapa você quer ver por dentro?").remonta.join()).toMatch(/4 opções/);
    expect(c("O robô guarda os números de cada post depois de 7 dias. Qual etapa você quer ver por dentro: pesquisar, criar, publicar ou medir?").remonta).toEqual([]);
  });

  it("pergunta vaga ou só pergunta ⇒ remonta", () => {
    expect(conf("Todo post daqui é feito por um robô. O que você acha?", "ajuda.").remonta.join()).toMatch(/vaga/);
    expect(conf("Você avisaria que é IA?", "ajuda.").remonta.join()).toMatch(/só uma pergunta/);
  });

  it("link ou ferramenta pelo nome ⇒ remonta; o backstop M-73 não pega o texto certo", () => {
    expect(conf("O robô lê help.instagram.com. Você avisaria?", "ajuda.").remonta.join()).toMatch(/link/);
    expect(conf("O robô usa o Runway. Você avisaria?", "ajuda.").remonta.join()).toMatch(/RB04/);
    const leg = montarLegendaPorTras({ corpo: "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?", fecho: "avisar deixa claro o que é máquina." });
    expect(detectCtaViolationsInText(stripSystemAppends(leg.principal))).toEqual([]);
  });
});

describe("montarThreadsPorTras", () => {
  const base = { params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, respostaPropria: false };

  it("quarta: BP-18 sem contagem, 1 chamada, passa", async () => {
    const peca = await montarThreadsPorTras({ ...base, dia: "qua", contagemAvisados: null, gerar: async () => resp("Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?") });
    expect(peca.pauta?.id).toBe("BP-18");
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(1);
  });

  it("contagem 1 não vira número: o texto com '1 post' é bloqueado", async () => {
    const peca = await montarThreadsPorTras({ ...base, dia: "qua", contagemAvisados: 1, gerar: async () => resp("Já são 1 posts seguidos com aviso. Você avisaria?") });
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toMatch(/RB47/);
  });

  it("promessa na 1ª escrita ⇒ reescreve 1 vez com o motivo", async () => {
    const prompts: string[] = [];
    const saidas = [
      resp("Este perfil fala de IA para quem cria conteúdo. Qual é a sua área?", "a mais comentada vira pauta na semana que vem."),
      resp("Este perfil fala de IA para quem cria conteúdo. Qual é a sua área?", "ver as áreas ajuda a achar gente do seu nicho."),
    ];
    const peca = await montarThreadsPorTras({ ...base, dia: "sex", contagemAvisados: null, gerar: async (p) => { prompts.push(p); return saidas.shift()!; } });
    expect(peca.pauta?.id).toBe("BP-19");
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(2);
    expect(prompts[1]).toMatch(/recusada por: promessa/);
  });

  it("quase-clone de post anterior: reescreve 1 vez; ainda clone ⇒ bloqueia (RB49), o clone nunca sai", async () => {
    const corpo = "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?";
    const prompts: string[] = [];
    const peca = await montarThreadsPorTras({ ...base, dia: "qua", contagemAvisados: null, gerar: async (p) => { prompts.push(p); return resp(corpo); }, anteriores: [corpo], quaseClone: (t, a) => (a.includes(t) ? t : null) });
    expect(peca.bloqueado).toBe(true);
    expect(peca.geminiChamadas).toBe(2);
    expect(peca.motivo).toMatch(/RB49/);
    expect(prompts[0]).toMatch(/já saíram nesta linha/);
    expect(prompts[1]).toMatch(/recusada por: quase-clone/);
  });

  it("quase-clone na 1ª escrita e texto novo na 2ª ⇒ sai o texto novo", async () => {
    const velho = "Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?";
    const novo = "Antes de publicar, o robô confere se o aviso está na última linha. Se um robô postasse por você, avisaria que é IA?";
    const saidas = [resp(velho), resp(novo)];
    const peca = await montarThreadsPorTras({ ...base, dia: "qua", contagemAvisados: null, gerar: async () => saidas.shift()!, anteriores: [velho], quaseClone: (t, a) => (a.includes(t) ? t : null) });
    expect(peca.motivo).toBeNull();
    expect(peca.bloqueado).toBe(false);
    expect(peca.corpo).toBe(novo);
  });
});

describe("gravação e gancho", () => {
  it("ensaio grava a linha por_tras_robo, sem fonte e sem captura; 0 publicações", async () => {
    const linhas: LinhaEnsaio[] = [];
    const store: ProdutorStore = {
      async gravarEnsaio(l) { linhas.push(l); },
      async reservarVaga() { throw new Error("não"); },
      async gravarPublicacao() { throw new Error("não"); },
      async marcarVaga() { throw new Error("não"); },
      async marcarPautaUsada() { throw new Error("não"); },
    };
    const peca = await montarThreadsPorTras({ params: comPorTras("ensaio").params, pautas: PAUTAS_POR_TRAS_ROBO, dia: "qua", contagemAvisados: null, respostaPropria: false, gerar: async () => resp("Todo post daqui é feito por um robô e avisado como IA. Se um robô fizesse os seus posts, você avisaria?") });
    await gravarPecaThreads({ peca, modo: "ensaio", store, conta: { socialAccountId: "ig-1", userId: DONO, autoPublishMode: "auto" }, vaga: { rede: "threads", formato: "threads_texto", linha: "por_tras_robo", vaga: "por_tras_robo", hora: "08:00", modo: "ensaio" }, dataBrt: "2026-12-09", scheduledFor: new Date(), duracaoMs: 1 });
    expect(linhas[0].linha).toBe("por_tras_robo");
    expect(linhas[0].marcas).toMatchObject({ brand_line: "por_tras_robo", seed_type: "bastidor", source_url: null, captura: null });
  });

  const deps = (agora: string, raw: unknown) => {
    const disparos: Array<{ vaga: { linha: string }; idempotencyKey: string }> = [];
    return {
      disparos,
      d: {
        agora: new Date(agora),
        env: { VIRAL_RADAR_USER_ID: DONO, OWNER_REGIME: "playbook" },
        listarContas: async () => [{ id: "ig-1", userId: DONO, parametrosMarca: raw }],
        vagaExiste: async () => false,
        disparar: async (p: never) => { disparos.push(p); },
        log: () => {},
      },
    };
  };

  it("quarta 07:00 BRT com a linha ligada ⇒ 1 disparo da vaga por_tras_robo; desligada ⇒ 0", async () => {
    const on = deps("2026-12-09T10:00:00Z", comPorTras("publica").raw);
    expect(await ganchoProdutorThreads(on.d)).toEqual({ disparos: 1 });
    expect(on.disparos[0].vaga.linha).toBe("por_tras_robo");
    expect(on.disparos[0].idempotencyKey).toBe("produtor:ig-1:threads:2026-12-09:por_tras_robo");
    const off = deps("2026-12-09T10:00:00Z", comPorTras("off").raw);
    expect(await ganchoProdutorThreads(off.d)).toEqual({ disparos: 0 });
  });

  it("terça segue com a Demo, igual ao deploy 1", async () => {
    const t = deps("2026-12-08T10:00:00Z", comPorTras("publica").raw);
    expect(await ganchoProdutorThreads(t.d)).toEqual({ disparos: 1 });
    expect(t.disparos[0].vaga.linha).toBe("demo");
  });
});
