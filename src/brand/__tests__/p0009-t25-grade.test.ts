// P-0009/T-25 — a fase imediata da grade v1.3 (Playbook §3.0.4 e §8.10 v1.3):
// vagas_semana em lista, fase_grade, recuo de formato, trava de pauta por
// rede, domínios novos, a agenda da semana e a simulação de 15 a 21/12.
import { describe, it, expect, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { lerParametrosMarca, PARAMETROS_MARCA_INICIAIS, type ParametrosMarca } from "../parametros-marca.js";
import { planoDoDia, vagasDoDia } from "../vagas.js";
import { escolherPauta, motivoDaTrava, PAUTAS_ETAPA_1, type Pauta, type TravaDaVaga } from "../pautas.js";
import { historicoDaRede, porTrasLivre, redeDoPost } from "../trava-pauta.js";
import { escolherPautaPorTras, PAUTAS_POR_TRAS_ROBO } from "../produtor-por-tras.js";
import {
  AGENDA_15_A_21,
  ajustarPautas,
  aplicarGradeV13,
  simularSemana,
  tabelaDaSimulacao,
} from "../grade-v13.js";
import { DOMINIOS_PAGINA_OFICIAL } from "../../publish/strip-system-appends.js";

const aqui = dirname(fileURLToPath(import.meta.url));
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** O parametros_marca de produção hoje (deploys 1 e 2): Threads e carrossel Demo em publica. */
function producaoHoje(): Record<string, any> {
  const p = clone(PARAMETROS_MARCA_INICIAIS) as Record<string, any>;
  p.produtor.threads_texto.demo = "publica";
  p.produtor.carrossel.demo = "publica";
  return p;
}
function v13(): ParametrosMarca {
  const r = lerParametrosMarca(aplicarGradeV13(producaoHoje()));
  if (!r.params) throw new Error(r.motivo ?? "?");
  return r.params;
}

/** As pautas do banco depois da carga: as do deploy 1/2 + as 16 da P-0011, com os ajustes. */
function pautasDepois(): Pauta[] {
  const dados = JSON.parse(readFileSync(join(aqui, "..", "..", "..", "scripts", "dados", "pautas-2026-12-07.json"), "utf8"));
  const deploy2 = PAUTAS_ETAPA_1.map((p) =>
    ["BP-03", "BP-04", "BP-05", "BP-07"].includes(p.id) && !p.formatos.includes("carrossel")
      ? { ...p, formatos: [...p.formatos, "carrossel"] }
      : p
  );
  const novas: Pauta[] = dados.brand_pautas.map((r: any) => ({ ...r, usadaEm: null }));
  return ajustarPautas([...deploy2, ...novas]);
}

describe("leitor: vagas_semana em lista e fase_grade", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("o bloco v1.3 passa no leitor, com os 3 domínios em fontes_oficiais", () => {
    const r = lerParametrosMarca(aplicarGradeV13(producaoHoje()));
    expect(r.motivo).toBeNull();
    for (const d of ["higgsfield.ai", "claude.com", "blog.google"]) expect(r.params!.fontes_oficiais).toContain(d);
  });

  it("a lista do strip é a mesma de fontes_oficiais (com os 3 domínios)", () => {
    expect([...DOMINIOS_PAGINA_OFICIAL].sort()).toEqual([...PARAMETROS_MARCA_INICIAIS.fontes_oficiais].sort());
  });

  it("transicao com o Demo em 100% passa; alvo com o Demo em 100% é recusado (R9)", () => {
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.grade.threads = { demo: 14, noticia: 0, do_zero: 0, por_tras: 0, por_tras_robo: 0 };
    p.vagas_semana.threads = Object.fromEntries(
      ["seg", "ter", "qua", "qui", "sex", "sab", "dom"].map((d) => [d, ["demo@08:00", "demo@10:30"]])
    );
    expect(lerParametrosMarca(p).motivo).toBeNull();
    p.fase_grade = "alvo";
    expect(lerParametrosMarca(p).motivo).toMatch(/grade\.threads\.demo passa de 50%/);
  });

  it("alvo: o total de vagas da rede tem de bater com frequencia.por_semana; transicao: só aviso", () => {
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.frequencia.threads.por_semana = 13;
    const t = lerParametrosMarca(p);
    expect(t.motivo).toBeNull();
    expect(t.avisos.join(" ")).toMatch(/threads tem 14 vagas/);
    p.fase_grade = "alvo";
    expect(lerParametrosMarca(p).motivo).toMatch(/threads tem 14 vagas/);
  });

  it("vaga repetida no dia é recusada; vaga da lista sem hora é recusada", () => {
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.vagas_semana.threads.ter = ["demo@08:00", "demo@08:00"];
    p.grade.threads.demo = 7;
    p.grade.threads.por_tras_robo = 3;
    expect(lerParametrosMarca(p).motivo).toMatch(/aparece 2 vezes/);
    const q = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    q.horarios.threads = ["08:00"]; // a 2ª vaga sem @ e sem hora
    q.vagas_semana.threads.ter = ["demo@08:00", "por_tras_robo"];
    expect(lerParametrosMarca(q).motivo).toMatch(/sem hora/);
  });

  it("o formato antigo (uma vaga por dia, hora em horarios por dia) continua igual", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const params = lerParametrosMarca(producaoHoje()).params!;
    expect(vagasDoDia(params, "2026-12-08")).toEqual([
      { rede: "threads", formato: "threads_texto", linha: "demo", vaga: "demo", hora: "08:00", modo: "publica" },
    ]);
    // quarta: carrossel_demo às 12h no formato antigo
    expect(vagasDoDia(params, "2026-12-09").map((v) => [v.rede, v.vaga, v.hora])).toEqual([["instagram", "carrossel_demo", "12:00"]]);
  });
});

describe("plano do dia na fase imediata (preenchimento e recuo de formato)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("todo dia: 2 Threads Demo (8h e 10h30), 1 carrossel Demo às 12h30, Short vazio com motivo, nenhum Story", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const params = v13();
    for (const data of ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"]) {
      const { vagas, vazias } = planoDoDia(params, data);
      const th = vagas.filter((v) => v.rede === "threads");
      expect(th.map((v) => [v.formato, v.linha, v.hora, v.modo])).toEqual([
        ["threads_texto", "demo", "08:00", "publica"],
        ["threads_texto", "demo", "10:30", "publica"],
      ]);
      expect(new Set(th.map((v) => v.vaga)).size).toBe(2); // chaves únicas em produtor_vagas
      const ig = vagas.filter((v) => v.rede === "instagram");
      expect(ig.map((v) => [v.formato, v.linha, v.hora])).toEqual([["carrossel", "demo", "12:30"]]);
      expect(vagas.some((v) => v.rede === "shorts")).toBe(false);
      expect(vazias.map((v) => v.rede)).toEqual(["shorts"]);
      expect(vazias[0].motivo).toMatch(/Short sem vídeo/);
      expect(vagas).toHaveLength(3);
    }
  });

  it("o Reel recua para carrossel só quando nenhum Reel está no ar; com o Reel Demo ligado, a vaga é Reel", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.produtor.reel_short.demo = "publica";
    const params = lerParametrosMarca(p).params!;
    const ter = planoDoDia(params, "2026-12-15").vagas.find((v) => v.rede === "instagram")!;
    expect([ter.formato, ter.linha, ter.formatoDaGrade]).toEqual(["reel_short", "demo", undefined]);
    // a vaga de Reel de Por trás do robô (sexta) vai ao Reel Demo, pela ordem de linhas
    const sex = planoDoDia(params, "2026-12-18").vagas.find((v) => v.rede === "instagram")!;
    expect([sex.formato, sex.linha, sex.linhaDaGrade]).toEqual(["reel_short", "demo", "por_tras_robo"]);
  });

  it("a linha Por trás do robô no ar toma as vagas dela no Threads", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.produtor.threads_texto.por_tras_robo = "publica";
    const params = lerParametrosMarca(p).params!;
    const ter = planoDoDia(params, "2026-12-15").vagas.filter((v) => v.rede === "threads");
    expect(ter.map((v) => [v.hora, v.linha])).toEqual([
      ["08:00", "demo"],
      ["10:30", "por_tras_robo"],
    ]);
    // a vaga Do zero de segunda (8h) é preenchida por Por trás do robô (1º da ordem)
    const seg = planoDoDia(params, "2026-12-21").vagas.filter((v) => v.rede === "threads");
    expect(seg.map((v) => [v.hora, v.linha])).toEqual([
      ["08:00", "por_tras_robo"],
      ["10:30", "demo"],
    ]);
  });

  it("fora da transição, a vaga de linha off não aparece (como antes)", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.fase_grade = "alvo";
    const params = lerParametrosMarca(p).params!;
    const ter = planoDoDia(params, "2026-12-15");
    expect(ter.vagas.map((v) => `${v.rede}:${v.vaga}`)).toEqual(["threads:demo@08:00"]);
    expect(ter.vazias).toEqual([]);
  });
});

describe("trava de pauta por rede (§3.0.4)", () => {
  const pauta = (id: string, ferramenta: string): Pauta => ({
    id, linha: "demo", formatos: ["threads_texto", "carrossel"], molde: null, gancho: id, sementeTipo: null,
    sementeUrl: null, fontes: [], ferramenta, textoThreads: null, fecho: null, status: "ativa", usadaEm: null,
  });
  const t = (historico: TravaDaVaga["historico"], instante: string): TravaDaVaga => ({
    historico, instante: new Date(instante), mesmaPautaDias: 7, maxFerramenta: 2, intervaloMinH: 48,
  });

  it("recusa a 3ª vez da mesma ferramenta na rede em 7 dias", () => {
    const h = [
      { pautaId: "A", ferramenta: "Runway", quando: new Date("2026-12-15T11:00:00Z") },
      { pautaId: "B", ferramenta: "Runway", quando: new Date("2026-12-18T11:00:00Z") },
    ];
    expect(motivoDaTrava(pauta("C", "Runway"), t(h, "2026-12-21T11:00:00Z"))).toMatch(/2 vez/);
    expect(motivoDaTrava(pauta("C", "Runway"), t(h, "2026-12-22T11:30:00Z"))).toBeNull(); // a 1ª saiu da janela
  });

  it("recusa a 2ª vez com menos de 48 h e aceita com 48 h", () => {
    const h = [{ pautaId: "A", ferramenta: "Runway", quando: new Date("2026-12-15T11:00:00Z") }];
    expect(motivoDaTrava(pauta("B", "Runway"), t(h, "2026-12-16T13:30:00Z"))).toMatch(/48 h/);
    expect(motivoDaTrava(pauta("B", "Runway"), t(h, "2026-12-17T11:00:00Z"))).toBeNull();
  });

  it("a mesma pauta não volta à mesma rede em 7 dias; em outra rede, pode", () => {
    const linhas = [
      { pautaId: "A", ferramenta: "Runway", scheduledFor: new Date("2026-12-15T11:00:00Z"), createdAt: null, targetPlatforms: '["threads"]', format: "text", status: "pending", revisao: "aguardando" },
    ];
    const naRede = historicoDaRede(linhas, "threads", { mesma_pauta_mesma_rede_dias: 7, mesma_ferramenta_max_por_rede_7d: 2, mesma_ferramenta_intervalo_min_h: 48, escopo: "rede" }, new Date("2026-12-20T11:00:00Z"));
    expect(motivoDaTrava(pauta("A", "Runway"), naRede)).toMatch(/há menos de 7 dias/);
    const noIg = historicoDaRede(linhas, "instagram", { mesma_pauta_mesma_rede_dias: 7, mesma_ferramenta_max_por_rede_7d: 2, mesma_ferramenta_intervalo_min_h: 48, escopo: "rede" }, new Date("2026-12-15T15:30:00Z"));
    expect(motivoDaTrava(pauta("A", "Runway"), noIg)).toBeNull();
  });

  it("post devolvido, expirado ou que falhou não conta; a rede sai de target_platforms ou do formato", () => {
    const base = { pautaId: "A", ferramenta: "Runway", scheduledFor: new Date("2026-12-15T11:00:00Z"), createdAt: null, targetPlatforms: null, format: "text" };
    const regra = { mesma_pauta_mesma_rede_dias: 7, mesma_ferramenta_max_por_rede_7d: 2, mesma_ferramenta_intervalo_min_h: 48, escopo: "rede" as const };
    for (const x of [{ status: "pending", revisao: "devolvido" }, { status: "pending", revisao: "expirado" }, { status: "failed", revisao: "aprovado" }]) {
      expect(historicoDaRede([{ ...base, ...x }], "threads", regra, new Date()).historico).toHaveLength(0);
    }
    expect(historicoDaRede([{ ...base, status: "published", revisao: "aprovado" }], "threads", regra, new Date()).historico).toHaveLength(1);
    expect(redeDoPost({ targetPlatforms: '["instagram"]', format: "carousel" })).toBe("instagram");
    expect(redeDoPost({ targetPlatforms: null, format: "carousel" })).toBe("instagram");
  });

  it("sem trava (parametros sem trava_pauta), a regra de antes vale: ferramenta recente fora", () => {
    const ps = [pauta("A", "Runway"), pauta("B", "Flow")];
    expect(escolherPauta(ps, { linha: "demo", formato: "threads_texto", ferramentasRecentes: ["runway"] })?.id).toBe("B");
  });

  it("a pauta da agenda vai primeiro se passar; se não passar, a escolha de sempre", () => {
    const ps = [pauta("A", "Runway"), pauta("B", "Flow")];
    expect(escolherPauta(ps, { linha: "demo", formato: "threads_texto", trava: t([], "2026-12-15T11:00:00Z"), preferida: "B" })?.id).toBe("B");
    const h = [{ pautaId: "B", ferramenta: "Flow", quando: new Date("2026-12-14T11:00:00Z") }];
    expect(escolherPauta(ps, { linha: "demo", formato: "threads_texto", trava: t(h, "2026-12-15T11:00:00Z"), preferida: "B" })?.id).toBe("A");
  });
});

describe("simulação da semana 15–21/12", () => {
  afterEach(() => vi.unstubAllEnvs());
  // o que se sabe que já foi à rede antes da semana: o BP-03 no Instagram em 09/12
  const historico = {
    instagram: [{ pautaId: "BP-03", ferramenta: "Submagic", quando: new Date("2026-12-09T12:00:00-03:00") }],
  };
  const DATAS = ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"];

  it("as 21 vagas saem com pauta, dentro da trava (agenda do Playbook + escolha de sempre)", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const linhas = simularSemana({ params: v13(), pautas: pautasDepois(), historico, datas: DATAS });
    const vagas = linhas.filter((l) => l.formato);
    console.log(`\n${tabelaDaSimulacao(linhas)}\n`);
    expect(vagas).toHaveLength(21);
    expect(vagas.filter((l) => !l.pauta)).toEqual([]);
    expect(linhas.filter((l) => !l.formato).map((l) => l.rede)).toEqual(Array(7).fill("shorts"));
    // nenhuma pauta repete na mesma rede; nenhuma ferramenta passa de 2 por rede
    for (const rede of ["threads", "instagram"]) {
      const r = vagas.filter((l) => l.rede === rede);
      expect(new Set(r.map((l) => l.pauta)).size).toBe(r.length);
      const porF: Record<string, number> = {};
      for (const l of r) porF[l.ferramenta!] = (porF[l.ferramenta!] ?? 0) + 1;
      expect(Math.max(...Object.values(porF))).toBeLessThanOrEqual(2);
    }
    // a agenda do Playbook é seguida onde a trava deixa
    const agenda = Object.values(AGENDA_15_A_21).flatMap((d) => Object.values(d).flatMap((r) => Object.values(r))).length;
    expect(vagas.filter((l) => l.daAgenda).length).toBeGreaterThanOrEqual(agenda - 2);
  });

  it("sem a agenda (só a escolha de sempre) as 21 vagas também saem com pauta", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const linhas = simularSemana({ params: v13(), pautas: pautasDepois(), historico, datas: DATAS, usarAgenda: false });
    console.log(`\n${tabelaDaSimulacao(linhas)}\n`);
    expect(linhas.filter((l) => l.formato && !l.pauta)).toEqual([]);
  });

  it("se a captura do BP-04 falhar: Instagram de sexta vai ao BP-33 e Threads de sábado ao BP-39 (§3.0.4); o estoque acaba e 1 vaga fica vazia com o motivo", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const linhas = simularSemana({ params: v13(), pautas: pautasDepois(), historico, datas: DATAS, capturaFalha: ["BP-04"] });
    console.log(`
${tabelaDaSimulacao(linhas)}
`);
    const achar = (data: string, rede: string, hora: string) => linhas.find((l) => l.data === data && l.rede === rede && l.hora === hora)!;
    expect(achar("2026-12-18", "instagram", "12:30").pauta).toBe("BP-33");
    expect(achar("2026-12-19", "threads", "08:00").pauta).toBe("BP-39");
    expect(linhas.some((l) => l.pauta === "BP-04")).toBe(false);
    const vazias = linhas.filter((l) => l.formato && !l.pauta);
    expect(vazias).toHaveLength(1); // sem o BP-37 (espera o ajuste do Revisor), não há a 15ª pauta do Threads
    expect(vazias[0].motivo).toMatch(/sem pauta livre/);
  });
});

describe("carga das 16 pautas com os domínios liberados (script p0009-t25-grade)", () => {
  it("12 Demo e 4 Do zero: nenhuma espera domínio; BP-37 e BP-38 entram pausadas; BP-43 e BP-44 pausadas como no Banco", async () => {
    // @ts-ignore — módulo .mjs sem tipos
    const { classificarCarga } = await import("../../../scripts/lib/carga-pautas.mjs");
    const dados = JSON.parse(readFileSync(join(aqui, "..", "..", "..", "scripts", "dados", "pautas-2026-12-07.json"), "utf8"));
    const doArquivo = ajustarPautas(dados.brand_pautas as Array<{ id: string; formatos: string[]; status: string }>);
    const fontes = lerParametrosMarca(aplicarGradeV13(producaoHoje())).params!.fontes_oficiais;
    const banco = PAUTAS_ETAPA_1.map((p) => ({ ...p }));
    const r = classificarCarga(doArquivo, banco, fontes);
    expect(r.resumo.novas).toBe(16);
    expect(r.resumo.aguarda_dominio).toBe(0);
    const st = Object.fromEntries(r.linhas.map((l: any) => [l.id, l.statusAoGravar]));
    expect(st["BP-37"]).toBe("pausada");
    expect(st["BP-38"]).toBe("pausada");
    expect(st["BP-43"]).toBe("pausada");
    expect(st["BP-34"]).toBe("ativa");
    expect(st["BP-39"]).toBe("ativa");
    const bp29 = doArquivo.find((p) => p.id === "BP-29")!;
    expect(bp29.formatos).toEqual(["reel_short", "threads_texto", "carrossel"]);
  });
});

describe("gancho do carrossel na grade v1.3", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("reserva o carrossel das 12h30 e grava o Short do dia como vazio com o motivo", async () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const { ganchoProdutorCarrossel } = await import("../gancho-carrossel.js");
    const reservas: string[] = [];
    const vazias: Array<{ rede: string; vaga: string; motivo: string }> = [];
    const disparos: string[] = [];
    const conta = { id: "c1", userId: "dono", parametrosMarca: aplicarGradeV13(producaoHoje()) };
    const r = await ganchoProdutorCarrossel({
      agora: new Date("2026-12-15T09:00:00Z"), // 6h BRT
      conta,
      env: { VIRAL_RADAR_USER_ID: "dono", OWNER_REGIME: "playbook", PRODUTOR_ENSAIO: "0" },
      async reservar(v) { reservas.push(v.vaga); return true; },
      async disparar(p) { disparos.push(p.idempotencyKey); },
      async marcarVazia(v) { vazias.push(v); },
      log: () => {},
    });
    expect(r.disparos).toBe(1);
    expect(reservas).toEqual(["reel_demo@12:30"]);
    expect(disparos[0]).toContain(":instagram:2026-12-15:reel_demo@12:30");
    expect(vazias.map((v) => [v.rede, v.vaga])).toEqual([["shorts", "demo@12:30"]]);
    expect(vazias[0].motivo).toMatch(/Short sem vídeo/);
  });
});

describe("gancho do Threads na grade v1.3", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("de madrugada dispara as 2 vagas do dia (8h e 10h30), cada uma com a sua chave", async () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const { ganchoProdutorThreads } = await import("../gancho-threads.js");
    const chaves: string[] = [];
    const r = await ganchoProdutorThreads({
      agora: new Date("2026-12-15T04:05:00Z"), // 01:05 BRT
      env: { VIRAL_RADAR_USER_ID: "dono", OWNER_REGIME: "playbook" },
      async listarContas() { return [{ id: "c1", userId: "dono", parametrosMarca: aplicarGradeV13(producaoHoje()) }]; },
      async vagaExiste() { return false; },
      async disparar(p) { chaves.push(p.idempotencyKey); },
      log: () => {},
    });
    expect(r.disparos).toBe(2);
    expect(chaves).toEqual(["produtor:c1:threads:2026-12-15:demo@08:00", "produtor:c1:threads:2026-12-15:por_tras_robo@10:30"]);
  });
});

describe("Por trás do robô na grade v1.3 (junção com a T-21)", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("ligada, a linha toma ter 10h30, qui 10h30, sex 8h e dom 8h, e preenche as vagas Do zero; o resto é Demo", async () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "0");
    const p = aplicarGradeV13(producaoHoje()) as Record<string, any>;
    p.produtor.threads_texto.por_tras_robo = "publica";
    const params = lerParametrosMarca(p).params!;
    const porDia = (d: string) => planoDoDia(params, d).vagas.filter((v) => v.rede === "threads").map((v) => `${v.hora} ${v.linha}`);
    expect(porDia("2026-12-15")).toEqual(["08:00 demo", "10:30 por_tras_robo"]); // ter
    expect(porDia("2026-12-17")).toEqual(["08:00 demo", "10:30 por_tras_robo"]); // qui
    expect(porDia("2026-12-18")).toEqual(["08:00 por_tras_robo", "10:30 demo"]); // sex
    expect(porDia("2026-12-20")).toEqual(["08:00 por_tras_robo", "10:30 por_tras_robo"]); // dom (10h30 é Do zero preenchida)
  });

  it("pauta livre: BP-18 na terça, BP-20 na quinta, BP-19 na sexta; domingo e as vagas Do zero vão ao Demo", async () => {
    const hist: any[] = [];
    const usar = (id: string, quando: string) =>
      hist.push({ pautaId: id, ferramenta: null, scheduledFor: new Date(quando), createdAt: null, targetPlatforms: '["threads"]', format: "text", status: "pending", revisao: "aguardando" });
    const vaga = (dia: any, quando: string) => porTrasLivre(PAUTAS_POR_TRAS_ROBO, hist, new Date(quando), dia, escolherPautaPorTras).pauta?.id ?? null;
    const ter = vaga("ter", "2026-12-15T10:30:00-03:00"); expect(ter).toBe("BP-18"); usar(ter!, "2026-12-15T10:30:00-03:00");
    expect(vaga("qua", "2026-12-16T10:30:00-03:00")).toBeNull(); // quarta 10h30 (Do zero preenchida) fica com o Demo
    const qui = vaga("qui", "2026-12-17T10:30:00-03:00"); expect(qui).toBe("BP-20"); usar(qui!, "2026-12-17T10:30:00-03:00");
    const sex = vaga("sex", "2026-12-18T08:00:00-03:00"); expect(sex).toBe("BP-19"); usar(sex!, "2026-12-18T08:00:00-03:00");
    expect(vaga("sab", "2026-12-19T08:00:00-03:00")).toBeNull();
    expect(vaga("dom", "2026-12-20T08:00:00-03:00")).toBeNull();
    expect(vaga("seg", "2026-12-21T08:00:00-03:00")).toBeNull();
    expect(vaga("ter", "2026-12-22T10:30:00-03:00")).toBe("BP-18"); // 7 dias depois, volta
  });
});
