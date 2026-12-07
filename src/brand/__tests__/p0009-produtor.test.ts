// P-0009/T-02 — o produtor do Playbook de @inteligenciafelix (§8.18), etapa 1.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  lerParametrosMarca,
  PARAMETROS_MARCA_INICIAIS,
  linhaDaVaga,
  formatoDaVaga,
} from "../parametros-marca.js";
import {
  ownerRegime,
  playbookRegimeFor,
  produtorEnsaioLigado,
  modoEfetivo,
} from "../../orchestration/owner-regime.js";
import { xTrendsOnlyFor, xTrendsHoldSince } from "../../orchestration/x-trends-only.js";

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o));
const DONO = "user-dono";
const ENV = { VIRAL_RADAR_USER_ID: DONO };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("§8.18.3 — parametros_marca", () => {
  it("os blocos da §8.10 (v0.1 + v1.1) e do produtor convertidos passam", () => {
    const r = lerParametrosMarca(clone(PARAMETROS_MARCA_INICIAIS));
    expect(r.motivo).toBeNull();
    expect(r.params!.grade.instagram).toEqual({ demo: 2, noticia: 0, do_zero: 2, por_tras: 0, por_tras_robo: 1 });
    expect(r.params!.fase_video).toBe("sem_avatar");
    expect(r.params!.moldes_ativos.por_tras_robo).toEqual({ PR1: 1, PR2: 1 });
  });

  it("nulo = o robô como hoje", () => {
    expect(lerParametrosMarca(null).params).toBeNull();
    expect(lerParametrosMarca(undefined).params).toBeNull();
    expect(lerParametrosMarca("x").params).toBeNull();
  });

  it("chave desconhecida é ignorada com aviso", () => {
    const r = lerParametrosMarca({ ...clone(PARAMETROS_MARCA_INICIAIS), chave_nova: 1 });
    expect(r.params).not.toBeNull();
    expect(r.avisos.join(" ")).toContain("chave_nova");
  });

  it("v1_1 só sobrepõe as chaves listadas na §8.10", () => {
    const p = clone(PARAMETROS_MARCA_INICIAIS) as Record<string, unknown> & { v1_1: Record<string, unknown> };
    p.v1_1.noticia_ligada = true;
    const r = lerParametrosMarca(p);
    expect(r.params!.noticia_ligada).toBe(false);
    expect(r.avisos.join(" ")).toContain("noticia_ligada");
  });

  it("grade com uma linha acima de 50% numa rede é recusada (R9)", () => {
    const p = clone(PARAMETROS_MARCA_INICIAIS) as { v1_1: { grade: { threads: Record<string, number> } } };
    p.v1_1.grade.threads = { demo: 4, noticia: 0, do_zero: 1, por_tras: 0, por_tras_robo: 0 };
    const r = lerParametrosMarca(p);
    expect(r.params).toBeNull();
    expect(r.motivo).toMatch(/50%/);
  });

  it("vagas_semana que não bate com a grade é recusada", () => {
    const p = clone(PARAMETROS_MARCA_INICIAIS) as { vagas_semana: { threads: Record<string, string> } };
    p.vagas_semana.threads.sex = "demo";
    const r = lerParametrosMarca(p);
    expect(r.params).toBeNull();
    expect(r.motivo).toMatch(/não bate/);
  });

  it("parâmetro inválido nunca liga nada", () => {
    const p = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: { threads_texto: Record<string, string> } };
    p.produtor.threads_texto.demo = "ligado";
    expect(lerParametrosMarca(p).params).toBeNull();
  });

  it("a linha e o formato de cada vaga", () => {
    expect(linhaDaVaga("reel_por_tras_robo")).toBe("por_tras_robo");
    expect(linhaDaVaga("carrossel_do_zero")).toBe("do_zero");
    expect(linhaDaVaga("demo")).toBe("demo");
    expect(formatoDaVaga("instagram", "carrossel_demo")).toBe("carrossel");
    expect(formatoDaVaga("instagram", "reel_demo")).toBe("reel_short");
    expect(formatoDaVaga("threads", "demo")).toBe("threads_texto");
  });
});

describe("§8.18.2 — OWNER_REGIME (OR1, OR2)", () => {
  it("OR1: padrão x_trends; valor fora da lista vira x_trends", () => {
    expect(ownerRegime({})).toBe("x_trends");
    expect(ownerRegime({ OWNER_REGIME: "playbook" })).toBe("playbook");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(ownerRegime({ OWNER_REGIME: "outro" })).toBe("x_trends");
  });

  it("OR1: cliente ⇒ false; dono sem o bloco ⇒ false; dono com o bloco e playbook ⇒ true", () => {
    const env = { ...ENV, OWNER_REGIME: "playbook" };
    const bloco = clone(PARAMETROS_MARCA_INICIAIS);
    expect(playbookRegimeFor("cliente-1", bloco, env)).toBeNull();
    expect(playbookRegimeFor(DONO, null, env)).toBeNull();
    expect(playbookRegimeFor(DONO, bloco, ENV)).toBeNull();
    expect(playbookRegimeFor(DONO, bloco, env)).not.toBeNull();
  });

  it("OR2: OWNER_REGIME=playbook com X_TRENDS_ONLY=off mantém os cortes do dono; cliente igual", () => {
    vi.stubEnv("X_TRENDS_ONLY", "off");
    expect(xTrendsOnlyFor(DONO, ENV)).toBe(false);
    expect(xTrendsOnlyFor(DONO, { ...ENV, OWNER_REGIME: "playbook" })).toBe(true);
    expect(xTrendsOnlyFor("cliente-1", { ...ENV, OWNER_REGIME: "playbook" })).toBe(false);
    expect(xTrendsHoldSince({ ...ENV, OWNER_REGIME: "playbook" })).not.toBeNull();
    expect(xTrendsHoldSince(ENV)).toBeNull();
  });
});

describe("§8.18.5 — PRODUTOR_ENSAIO e as duas travas", () => {
  const params = () => {
    const p = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: Record<string, Record<string, string>> };
    p.produtor.threads_texto.demo = "publica";
    p.produtor.carrossel.demo = "ensaio";
    return lerParametrosMarca(p).params!;
  };

  it("padrão ligado: nunca publica, qualquer que seja o produtor.*", () => {
    expect(produtorEnsaioLigado()).toBe(true);
    expect(modoEfetivo(params(), "threads_texto", "demo")).toBe("ensaio");
  });

  it("publica só com PRODUTOR_ENSAIO=off E o formato em publica", () => {
    vi.stubEnv("PRODUTOR_ENSAIO", "off");
    expect(modoEfetivo(params(), "threads_texto", "demo")).toBe("publica");
    // ligar uma etapa não liga a seguinte
    expect(modoEfetivo(params(), "carrossel", "demo")).toBe("ensaio");
    expect(modoEfetivo(params(), "reel_short", "demo")).toBe("off");
    expect(modoEfetivo(params(), "threads_texto", "por_tras_robo")).toBe("off");
  });
});

// ── §8.18.6 — o núcleo comum ──────────────────────────────────────────────
import { vagasDoDia, diaDaSemana, agoraBrt } from "../vagas.js";
import { escolherPauta, PAUTAS_ETAPA_1, fonteDaFerramenta, fontesDaPauta, type Pauta } from "../pautas.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { numeroNaFonte, numerosDoTexto } from "../conferir-fonte.js";
import { montarLegendaThreads, HONESTIDADE_DEMO } from "../legenda.js";
import { conferirThreadsDemo, semTravessao } from "../conferencia.js";
import { dominioOficial, motivoPaginaInutil, capturarPagina } from "../../media/page-capture.js";
import { lerRedacao, promptThreadsDemo } from "../redacao.js";
import { redeDaPonte } from "../ponte.js";

const comThreads = (modo: "off" | "ensaio" | "publica") => {
  const p = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: Record<string, Record<string, string>> };
  p.produtor.threads_texto.demo = modo;
  return lerParametrosMarca(p).params!;
};

describe("vagasDoDia (RB10, RB11)", () => {
  it("terça e quinta têm a vaga de Threads Demo às 8 h; segunda é Do zero (fora da etapa)", () => {
    expect(diaDaSemana("2026-12-08")).toBe("ter");
    const ter = vagasDoDia(comThreads("ensaio"), "2026-12-08");
    expect(ter).toEqual([{ rede: "threads", formato: "threads_texto", linha: "demo", vaga: "demo", hora: "08:00", modo: "ensaio" }]);
    expect(vagasDoDia(comThreads("ensaio"), "2026-12-10").map((v) => v.rede)).toEqual(["threads"]);
    expect(vagasDoDia(comThreads("ensaio"), "2026-12-07")).toEqual([]);
  });

  it("formato off ⇒ 0 vagas; Notícia com noticia_ligada = false ⇒ 0 vagas", () => {
    expect(vagasDoDia(comThreads("off"), "2026-12-08")).toEqual([]);
    const p = clone(PARAMETROS_MARCA_INICIAIS) as Record<string, any>;
    p.produtor.threads_texto = { demo: "ensaio", noticia: "ensaio" };
    p.vagas_semana.threads.ter = "noticia";
    p.v1_1.grade.threads = { demo: 1, noticia: 1, do_zero: 1, por_tras: 0, por_tras_robo: 2 };
    const params = lerParametrosMarca(p).params!;
    expect(vagasDoDia(params, "2026-12-08")).toEqual([]);
  });

  it("agoraBrt converte para Brasília", () => {
    expect(agoraBrt(new Date("2026-12-08T10:00:00Z"))).toEqual({ data: "2026-12-08", hora: "07:00" });
  });
});

describe("escolherPauta (RB01, RB09)", () => {
  const p = (o: Partial<Pauta>): Pauta => ({ ...PAUTAS_ETAPA_1[0], ...o });
  it("a menos usada, da linha e do formato; pausada e aguarda_grade_b nunca entram", () => {
    const lista = [
      p({ id: "A", usadaEm: new Date("2026-12-01") }),
      p({ id: "B", usadaEm: null, status: "pausada" }),
      p({ id: "C", usadaEm: null, status: "aguarda_grade_b" }),
      p({ id: "D", usadaEm: new Date("2026-11-20") }),
    ];
    expect(escolherPauta(lista, { linha: "demo", formato: "threads_texto" })?.id).toBe("D");
  });

  it("a mesma ferramenta não volta em 7 dias; excluir troca de pauta", () => {
    const lista = [p({ id: "A", ferramenta: "Google Flow" }), p({ id: "B", ferramenta: "Runway" })];
    expect(escolherPauta(lista, { linha: "demo", formato: "threads_texto", ferramentasRecentes: ["google flow"] })?.id).toBe("B");
    expect(escolherPauta(lista, { linha: "demo", formato: "threads_texto", excluir: ["A", "B"] })).toBeNull();
  });

  it("a carga do deploy 1 tem BP-01, BP-03 a BP-07 e BP-21 (BP-02 e BP-08 fora), todas Demo, com fontes oficiais só da própria ferramenta", () => {
    expect(PAUTAS_ETAPA_1.map((x) => x.id)).toEqual(["BP-01", "BP-03", "BP-04", "BP-05", "BP-06", "BP-07", "BP-21"]);
    for (const x of PAUTAS_ETAPA_1) {
      expect(x.linha).toBe("demo");
      expect(x.formatos).toContain("threads_texto");
      for (const f of x.fontes) {
        expect(dominioOficial(f, PARAMETROS_MARCA_INICIAIS.fontes_oficiais)).toBe(true);
        expect(fonteDaFerramenta(f, x.ferramenta)).toBe(true);
      }
    }
    // pelo menos 3 páginas oficiais diferentes (pedido da volta 1, item 6)
    expect(new Set(PAUTAS_ETAPA_1.map((x) => new URL(x.fontes[0]).host)).size).toBeGreaterThanOrEqual(3);
  });

  it("a carga do deploy 1 (scripts/p0009-deploy1-dados.json) é a mesma de PAUTAS_ETAPA_1", () => {
    const dados = JSON.parse(readFileSync(join(__dirname, "../../../scripts/p0009-deploy1-dados.json"), "utf8"));
    expect(dados.brand_pautas).toEqual(JSON.parse(JSON.stringify(PAUTAS_ETAPA_1)));
  });
});

describe("numeroNaFonte (RB04, RB47)", () => {
  it("'50 créditos' presente na página ⇒ passa; ausente ⇒ bloqueia", () => {
    expect(numeroNaFonte("O Flow dá 50 créditos por dia?", "You get 50 credits daily").ok).toBe(true);
    expect(numeroNaFonte("O Flow dá 50 créditos por dia?", "You get 100 credits")).toEqual({ ok: false, faltando: [50] });
  });

  it("'50' não casa '150'; '10 mil' casa '10,000'; número dentro da URL não conta", () => {
    expect(numeroNaFonte("são 50", "plan with 150 credits").ok).toBe(false);
    expect(numeroNaFonte("10 mil créditos", "10,000 credits per month").ok).toBe(true);
    expect(numerosDoTexto("veja https://x.com/a/16526234 hoje")).toEqual([]);
  });
});

describe("montarLegendaThreads (§5, RB45, LG08)", () => {
  const base = { corpo: "O Google dá 50 créditos por dia no Flow, segundo a página. Você já usou os seus?", urlFonte: "https://support.google.com/flow/answer/16526234", fecho: "dá para gerar o B-roll do dia sem pagar." };

  it("sem relação comercial: corpo, URL, honestidade, fecho e a última linha da marca por último", () => {
    const { principal, resposta } = montarLegendaThreads(base);
    expect(principal.split("\n\n")).toEqual([
      base.corpo,
      `Página oficial: ${base.urlFonte}`,
      HONESTIDADE_DEMO,
      "O que isso muda para o seu conteúdo: dá para gerar o B-roll do dia sem pagar.",
      "Feito por IA. Avisado. Com fonte.",
    ]);
    expect(resposta).toBeNull();
  });

  it("com afiliado ativo: a 1ª linha #publi (§5.1)", () => {
    expect(montarLegendaThreads({ ...base, afiliadoAtivo: true }).principal.startsWith("#publi · Ganho comissão")).toBe(true);
  });

  it("resposta própria ligada: o fecho sai do texto e vai na resposta (RB45)", () => {
    const r = montarLegendaThreads({ ...base, respostaPropria: true });
    expect(r.principal).not.toContain("O que isso muda");
    expect(r.resposta).toBe("O que muda para o seu conteúdo: dá para gerar o B-roll do dia sem pagar.");
    expect(r.principal.endsWith("Feito por IA. Avisado. Com fonte.")).toBe(true);
  });
});

describe("conferência (§8.18.10)", () => {
  const PAGINA = "Flow gives you 50 credits daily, with or without a subscription. ".repeat(5);
  const conf = (corpo: string, extra: Partial<Parameters<typeof conferirThreadsDemo>[0]> = {}) => {
    const leg = montarLegendaThreads({ corpo, urlFonte: "https://support.google.com/flow/answer/16526234", fecho: "dá para gerar o B-roll." });
    return conferirThreadsDemo({
      principal: leg.principal,
      resposta: leg.resposta,
      corpo,
      urlFonte: "https://support.google.com/flow/answer/16526234",
      textoDaPagina: PAGINA,
      linha: "demo",
      noticiaLigada: false,
      commercial: "nenhum",
      respostaPropria: false,
      ...extra,
    });
  };

  it("o texto certo passa", () => {
    expect(conf("O Flow dá 50 créditos por dia, segundo a página. Você usa os seus?")).toEqual({ bloqueia: [], remonta: [], marca: [] });
  });

  it("a) Notícia desligada e post comercial sem #publi bloqueiam", () => {
    expect(conf("O Flow dá 50 créditos?", { linha: "noticia" }).bloqueia.join()).toMatch(/RB11/);
    expect(conf("O Flow dá 50 créditos?", { commercial: "afiliado" }).bloqueia.join()).toMatch(/RB32/);
  });

  it("RB47 número fora da página bloqueia; RB48 sensacionalismo remonta; RB49 quase-clone bloqueia", () => {
    expect(conf("O Flow dá 80 créditos?").bloqueia.join()).toMatch(/RB47/);
    expect(conf("O segredo que ninguém conta: 50 créditos?").remonta.join()).toMatch(/RB48/);
    expect(conf("O Flow dá 50 créditos?", { anteriores: ["x"], quaseClone: () => "x" }).bloqueia.join()).toMatch(/RB49/);
  });

  it("RB52: o travessão é trocado por vírgula; corpo sem pergunta ou longo remonta", () => {
    expect(semTravessao("Flow — 50 créditos")).toBe("Flow, 50 créditos");
    expect(conf("O Flow dá 50 créditos por dia.").remonta.join()).toMatch(/pergunta/);
    expect(conf(`${"a".repeat(210)}?`).remonta.join()).toMatch(/200/);
  });

  it("LG08: acima de 500 caracteres remonta; com a trava fechada, 'comenta FLOW' remonta", () => {
    expect(conf(`O Flow dá 50 créditos? ${"b ".repeat(150)}?`).remonta.join()).toMatch(/LG08|200/);
    expect(conf("Comenta FLOW: o Flow dá 50 créditos?").remonta.join()).toMatch(/trava fechada/);
  });
});

describe("captura e redação", () => {
  it("domínio fora de fontes_oficiais ⇒ recusa; sem destino ⇒ recusa", async () => {
    expect(dominioOficial("https://support.google.com/flow/answer/1", ["support.google.com"])).toBe(true);
    expect(dominioOficial("https://evil.com/support.google.com", ["support.google.com"])).toBe(false);
    expect(dominioOficial("http://support.google.com/x", ["support.google.com"])).toBe(false);
    expect(await capturarPagina("https://evil.com/x", { fontesOficiais: ["support.google.com"], destino: { tipo: "pasta", caminho: "." } })).toEqual({
      ok: false,
      motivo: "domínio fora de fontes_oficiais: https://evil.com/x",
    });
    expect((await capturarPagina("https://support.google.com/x", { fontesOficiais: ["support.google.com"] })).ok).toBe(false);
  });

  it("página com erro ou sem texto ⇒ null com o motivo, nunca parcial", () => {
    expect(motivoPaginaInutil("x".repeat(500), 404)).toMatch(/404/);
    expect(motivoPaginaInutil("Sign in", 200)).toMatch(/texto suficiente/);
    expect(motivoPaginaInutil("conteúdo ".repeat(40), 200)).toBeNull();
  });

  it("o prompt carrega a página do dia e as regras; a resposta é lida do JSON", () => {
    const pr = promptThreadsDemo({ pauta: PAUTAS_ETAPA_1[0], textoDaPagina: "50 credits daily", urlFonte: "https://support.google.com/flow/answer/16526234", motivoReescrita: "RB48" });
    expect(pr).toContain("50 credits daily");
    expect(pr).toContain("nunca travessão");
    expect(pr).toContain("RB48");
    expect(lerRedacao('```json\n{"corpo":"A?","fecho":"B"}\n```')).toEqual({ corpo: "A?", fecho: "B" });
    expect(lerRedacao("não é json")).toBeNull();
  });

  it("a ponte: o Story segue a rede do feed", () => {
    expect(redeDaPonte("instagram_story")).toBe("instagram");
    expect(redeDaPonte("threads")).toBe("threads");
  });
});

// ── §8.18.7 — etapa 1: o fluxo, a gravação, o gancho e a publicação ─────
import { montarThreadsDemo } from "../produtor-threads.js";
import { gravarPecaThreads, type ProdutorStore, type LinhaEnsaio, type PublicacaoProdutor } from "../gravar-post.js";
import { ganchoProdutorThreads } from "../gancho-threads.js";

const PAGINA_FLOW = "Manage your Google Flow credits. You get 50 credits daily, with or without a subscription. ".repeat(4);
const capOk = async (url: string) => ({
  ok: true as const,
  captura: { url, urlFinal: url, capturaEm: "2026-12-08T10:00:00Z", texto: PAGINA_FLOW, arquivo: "C:/ensaio/x.png" },
});
const resposta = (corpo: string, fecho = "dá para gerar o B-roll do dia sem pagar.") => JSON.stringify({ corpo, fecho });

describe("montarThreadsDemo", () => {
  const base = () => ({ params: comThreads("ensaio"), pautas: PAUTAS_ETAPA_1, respostaPropria: false, capturar: capOk });

  it("texto certo: 1 chamada, passa na conferência e termina na linha da marca", async () => {
    const peca = await montarThreadsDemo({ ...base(), gerar: async () => resposta("O Flow dá 50 créditos por dia, segundo a página. Você já usou os seus?") });
    expect(peca.bloqueado).toBe(false);
    expect(peca.geminiChamadas).toBe(1);
    expect(peca.pauta?.id).toBe("BP-01");
    expect(peca.principal!.endsWith("Feito por IA. Avisado. Com fonte.")).toBe(true);
  });

  it("texto de 520 ⇒ remonta 1 vez; ainda longo ⇒ bloqueia (nunca sai cortado)", async () => {
    let n = 0;
    const peca = await montarThreadsDemo({
      ...base(),
      gerar: async () => {
        n++;
        return resposta(`O Flow dá 50 créditos? ${"palavra ".repeat(50)}?`);
      },
    });
    expect(n).toBe(2);
    expect(peca.bloqueado).toBe(true);
  });

  it("sem página lida ⇒ troca de pauta 1 vez; sem outra ⇒ vazio com o motivo", async () => {
    const peca = await montarThreadsDemo({
      ...base(),
      capturar: async () => ({ ok: false as const, motivo: "página respondeu 404" }),
      gerar: async () => resposta("x?"),
    });
    expect(peca.tentativas).toEqual(["BP-01", "BP-03"]);
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toMatch(/404/);
    expect(peca.geminiChamadas).toBe(0);
  });

  it("página falsa sem o número ⇒ RB47, troca de pauta e 0 posts", async () => {
    const peca = await montarThreadsDemo({
      ...base(),
      capturar: async (url) => ({ ok: true as const, captura: { url, urlFinal: url, capturaEm: "x", texto: "nada de números aqui ".repeat(20), arquivo: null } }),
      gerar: async () => resposta("O Flow dá 50 créditos por dia?"),
    });
    expect(peca.bloqueado).toBe(true);
    expect(peca.motivo).toMatch(/RB47/);
    expect(peca.tentativas.length).toBe(2);
  });
});

/** store de mentira: vagas com único, contagem de inserções. */
function storeFalso() {
  const ensaio: LinhaEnsaio[] = [];
  const pubs: PublicacaoProdutor[] = [];
  const vagas = new Map<string, { status: string; motivo?: string | null }>();
  const store: ProdutorStore = {
    async gravarEnsaio(l) { ensaio.push(l); },
    async reservarVaga(v) {
      const k = `${v.socialAccountId}|${v.rede}|${v.dataBrt}|${v.vaga}`;
      if (vagas.has(k)) return null;
      vagas.set(k, { status: "montando" });
      return k;
    },
    async gravarPublicacao(p) { pubs.push(p); return `pub-${pubs.length}`; },
    async marcarVaga(id, c) { vagas.set(id, { status: c.status, motivo: c.motivo }); },
    async marcarPautaUsada() {},
  };
  return { store, ensaio, pubs, vagas };
}

describe("gravarPecaThreads (§8.18.5 e §8.18.6)", () => {
  const vaga = { rede: "threads" as const, formato: "threads_texto" as const, linha: "demo" as const, vaga: "demo", hora: "08:00", modo: "ensaio" as const };
  const conta = { socialAccountId: "ig-1", userId: DONO, autoPublishMode: "auto" };
  const pecaOk = () => montarThreadsDemo({ params: comThreads("ensaio"), pautas: PAUTAS_ETAPA_1, respostaPropria: false, capturar: capOk, gerar: async () => resposta("O Flow dá 50 créditos por dia, segundo a página. Você já usou os seus?") });

  it("ensaio: 1 linha em ensaio_produtor, 0 publicações e 0 vagas", async () => {
    const f = storeFalso();
    await gravarPecaThreads({ peca: await pecaOk(), modo: "ensaio", store: f.store, conta, vaga, dataBrt: "2026-12-08", scheduledFor: new Date(), duracaoMs: 1 });
    expect(f.ensaio.length).toBe(1);
    expect(f.pubs.length).toBe(0);
    expect(f.vagas.size).toBe(0);
    expect(f.ensaio[0].marcas).toMatchObject({ brand_line: "demo", seed_type: "lancamento", source_url: "https://support.google.com/flow/answer/16526234", fase_video: "sem_avatar" });
  });

  it("publica: 1 vaga = 1 post; a 2ª chamada da mesma vaga não cria nada", async () => {
    const f = storeFalso();
    const a = await gravarPecaThreads({ peca: await pecaOk(), modo: "publica", store: f.store, conta, vaga, dataBrt: "2026-12-08", scheduledFor: new Date(), duracaoMs: 1 });
    const b = await gravarPecaThreads({ peca: await pecaOk(), modo: "publica", store: f.store, conta, vaga, dataBrt: "2026-12-08", scheduledFor: new Date(), duracaoMs: 1 });
    expect(a.gravado).toBe("publicacao");
    expect(b.gravado).toBe("vaga_tomada");
    expect(f.pubs.length).toBe(1);
    // portão do Revisor (06/12/2026): nasce em espera, mesmo com a conta em auto
    expect(f.pubs[0].status).toBe("pending");
    expect(f.pubs[0].revisao).toBe("aguardando");
    expect(f.pubs[0].marcas).toMatchObject({ origem: "produtor" });
  });

  it("bloqueado: a vaga fica falhou com o motivo e 0 publicação", async () => {
    const f = storeFalso();
    const peca = await pecaOk();
    peca.bloqueado = true;
    peca.motivo = "RB47: número fora da página oficial (80)";
    const r = await gravarPecaThreads({ peca, modo: "publica", store: f.store, conta, vaga, dataBrt: "2026-12-08", scheduledFor: new Date(), duracaoMs: 1 });
    expect(r.gravado).toBe("falhou");
    expect(f.pubs.length).toBe(0);
    expect([...f.vagas.values()][0]).toEqual({ status: "falhou", motivo: "RB47: número fora da página oficial (80)" });
  });
});

describe("o gancho no enqueue-threads-text (§8.18.7)", () => {
  const params = clone(PARAMETROS_MARCA_INICIAIS) as { produtor: Record<string, Record<string, string>> };
  params.produtor.threads_texto.demo = "ensaio";
  const env = { VIRAL_RADAR_USER_ID: DONO, OWNER_REGIME: "playbook" };
  const deps = (agora: string, extra: Partial<Parameters<typeof ganchoProdutorThreads>[0]> = {}) => {
    const disparos: unknown[] = [];
    const logs: string[] = [];
    return {
      disparos,
      logs,
      d: {
        agora: new Date(agora),
        env,
        listarContas: async () => [{ id: "ig-1", userId: DONO, parametrosMarca: params }],
        vagaExiste: async () => false,
        disparar: async (p: unknown) => { disparos.push(p); },
        log: (l: string) => logs.push(l),
        ...extra,
      },
    };
  };

  it("terça às 07:00 BRT ⇒ 1 disparo, com a chave de idempotência da vaga", async () => {
    const t = deps("2026-12-08T10:00:00Z");
    expect(await ganchoProdutorThreads(t.d)).toEqual({ disparos: 1 });
    expect(t.disparos[0]).toMatchObject({ socialAccountId: "ig-1", dataBrt: "2026-12-08", idempotencyKey: "produtor:ig-1:threads:2026-12-08:demo" });
  });

  it("segunda ⇒ 0 (vaga Do zero, fora desta etapa); terça às 05:00 ⇒ 1 (portão do Revisor: gera na madrugada); 00:30 ⇒ 0; vaga já gravada ⇒ 0", async () => {
    expect((await ganchoProdutorThreads(deps("2026-12-07T10:00:00Z").d)).disparos).toBe(0);
    expect((await ganchoProdutorThreads(deps("2026-12-08T08:00:00Z").d)).disparos).toBe(1);
    expect((await ganchoProdutorThreads(deps("2026-12-08T03:30:00Z").d)).disparos).toBe(0);
    expect((await ganchoProdutorThreads(deps("2026-12-08T10:00:00Z", { vagaExiste: async () => true }).d)).disparos).toBe(0);
  });

  it("cliente ou regime x_trends ⇒ 0 disparos", async () => {
    expect((await ganchoProdutorThreads(deps("2026-12-08T10:00:00Z", { listarContas: async () => [{ id: "c", userId: "cliente", parametrosMarca: params }] }).d)).disparos).toBe(0);
    expect((await ganchoProdutorThreads(deps("2026-12-08T10:00:00Z", { env: { VIRAL_RADAR_USER_ID: DONO } }).d)).disparos).toBe(0);
  });

  it("falha do gancho (consulta, trigger) ⇒ 1 linha [produtor] no log, 0 disparos, nunca lança", async () => {
    const t = deps("2026-12-08T10:00:00Z", { listarContas: async () => { throw new Error("banco fora"); } });
    expect(await ganchoProdutorThreads(t.d)).toEqual({ disparos: 0 });
    expect(t.logs).toEqual(["[produtor] gancho do Threads falhou, o run segue: banco fora"]);
    const u = deps("2026-12-08T10:00:00Z", { disparar: async () => { throw new Error("trigger falhou"); } });
    expect((await ganchoProdutorThreads(u.d)).disparos).toBe(0);
    expect(u.logs[0]).toMatch(/^\[produtor\]/);
  });

  it("parametros_marca recusado pelo Zod ⇒ 0 disparos, sem lançar", async () => {
    const t = deps("2026-12-08T10:00:00Z", { listarContas: async () => [{ id: "ig-1", userId: DONO, parametrosMarca: { produtor: "x" } }] });
    expect((await ganchoProdutorThreads(t.d)).disparos).toBe(0);
  });
});

describe("ajustes do ensaio", () => {
  it("a 1ª fonte que não abre: tenta a próxima fonte oficial da MESMA ferramenta", async () => {
    const urls: string[] = [];
    const PAGINA_RUNWAY = "Free plan details. The Free plan includes 125 one-time credits. ".repeat(4);
    const peca = await montarThreadsDemo({
      params: comThreads("ensaio"),
      pautas: [PAUTAS_ETAPA_1.find((x) => x.id === "BP-06")!],
      respostaPropria: false,
      capturar: async (url) => {
        urls.push(url);
        return url.includes("runway.com/pricing")
          ? { ok: false as const, motivo: "página respondeu 403" }
          : { ok: true as const, captura: { url, urlFinal: url, capturaEm: "2026-12-08T10:00:00Z", texto: PAGINA_RUNWAY, arquivo: null } };
      },
      gerar: async () => resposta("Segundo a página, a Runway dá 125 créditos uma vez só. Qual limite já te travou?"),
    });
    expect(urls).toEqual([
      "https://runway.com/pricing",
      "https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details",
    ]);
    expect(peca.bloqueado).toBe(false);
    expect(peca.urlFonte).toBe("https://help.runwayml.com/hc/en-us/articles/50404627334547-Free-plan-details");
  });

  it("item 5: a Runway fora do ar nunca cai na página do Flow; a vaga troca de pauta", async () => {
    const urls: string[] = [];
    const peca = await montarThreadsDemo({
      params: comThreads("ensaio"),
      pautas: [PAUTAS_ETAPA_1.find((x) => x.id === "BP-06")!],
      respostaPropria: false,
      capturar: async (url) => {
        urls.push(url);
        return url.includes("runway") ? { ok: false as const, motivo: "página respondeu 403" } : capOk(url);
      },
      gerar: async () => resposta("Segundo a página, o Flow dá 50 créditos por dia. Qual limite já te travou?"),
    });
    expect(urls.some((u) => u.includes("support.google.com"))).toBe(false);
    expect(peca.bloqueado).toBe(true);
    expect(peca.geminiChamadas).toBe(0);
  });

  it("o fecho começa em minúscula depois dos dois pontos (sigla fica)", () => {
    const a = montarLegendaThreads({ corpo: "x?", urlFonte: "https://a.b", fecho: "Isso ajuda." }).principal;
    expect(a).toContain("conteúdo: isso ajuda.");
    const b = montarLegendaThreads({ corpo: "x?", urlFonte: "https://a.b", fecho: "IA ajuda." }).principal;
    expect(b).toContain("conteúdo: IA ajuda.");
  });
});

// ── Volta 1 do Revisor (T-02): as 6 correções ─────────────────────────────
import { stripSystemAppends, DOMINIOS_PAGINA_OFICIAL } from "../../publish/strip-system-appends.js";
import { detectCtaViolationsInText } from "../../generation/quality-gate.js";
import { HONESTIDADE_FLOW, honestidadeDemo } from "../legenda.js";
import { planosForaDaPagina, outrasFerramentas } from "../conferencia.js";

describe("volta 1 do Revisor", () => {
  const URL_FLOW = "https://support.google.com/flow/answer/16526234";
  const PAG_FLOW = "Manage your Google Flow credits. You get 50 credits daily, with or without a subscription. ".repeat(4);
  const confFlow = (corpo: string, fecho = "dá para gerar o B-roll do dia.", ferramenta: string | null = "Google Flow", url = URL_FLOW, pagina = PAG_FLOW) => {
    const leg = montarLegendaThreads({ corpo, urlFonte: url, fecho, ferramenta });
    return conferirThreadsDemo({
      principal: leg.principal, resposta: leg.resposta, corpo, urlFonte: url, textoDaPagina: pagina,
      linha: "demo", ferramenta, noticiaLigada: false, commercial: "nenhum", respostaPropria: false,
    });
  };

  it("item 1: o post inteiro do produtor passa no backstop M-73 (a linha 'Página oficial' do motor sai antes)", () => {
    for (const p of PAUTAS_ETAPA_1) {
      const leg = montarLegendaThreads({ corpo: "Segundo a página, há um limite no uso grátis. Você já chegou nele?", urlFonte: fontesDaPauta(p)[0], fecho: "dá para planejar o teste.", ferramenta: p.ferramenta });
      expect(detectCtaViolationsInText(leg.principal)).toContain("url-inventada"); // sem o strip, barrava
      expect(detectCtaViolationsInText(stripSystemAppends(leg.principal))).toEqual([]);
    }
  });

  it("item 1: a trava não afrouxa (domínio fora da lista, http, URL no meio do texto, linha com sobra)", () => {
    const casos = [
      "Página oficial: https://golpe.xyz/oferta",
      "Página oficial: http://support.google.com/flow/answer/1",
      "Veja em https://support.google.com/flow/answer/1 hoje",
      "Página oficial: https://support.google.com/flow/answer/1 e baixe o guia em iadescomplicada.com.br",
      "Página oficial: https://support.google.com.golpe.xyz/x",
      "Pagina oficial: https://support.google.com/flow/answer/1",
    ];
    for (const c of casos) expect(detectCtaViolationsInText(stripSystemAppends(c))).toContain("url-inventada");
  });

  it("item 1: a lista do strip é a mesma de fontes_oficiais", () => {
    expect([...DOMINIOS_PAGINA_OFICIAL].sort()).toEqual([...PARAMETROS_MARCA_INICIAIS.fontes_oficiais].sort());
  });

  it("item 2: nome de plano tem de estar na página", () => {
    expect(planosForaDaPagina("o plano grátis dá 50 créditos", PAG_FLOW)).toEqual(["plano grátis"]);
    expect(planosForaDaPagina("o uso grátis dá 50 créditos", PAG_FLOW)).toEqual([]);
    expect(planosForaDaPagina("o plano grátis dá 125", "The Free plan includes 125 one-time credits")).toEqual([]);
    expect(planosForaDaPagina("o plano Starter custa", "Plans: Free $0, Starter $5")).toEqual([]);
    expect(planosForaDaPagina("o plano Creator custa", "Plans: Free $0, Starter $5")).toEqual(["plano Creator"]);
    expect(planosForaDaPagina("precisa de plano pago", "nada")).toEqual([]);
    const c = confFlow("O plano grátis do Flow dá 50 créditos por dia, segundo a página. Você já usou?");
    expect(c.remonta.some((m) => m.includes("nome de plano"))).toBe(true);
  });

  it("volta 3: 'Plano' com P maiúsculo também é conferido", () => {
    expect(planosForaDaPagina("Plano grátis tem limite.", PAG_FLOW)).toEqual(["plano grátis"]);
    expect(planosForaDaPagina("Plano gratuito do Flow dá 50 créditos.", PAG_FLOW)).toEqual(["plano gratuito"]);
    expect(planosForaDaPagina("Plano Grátis tem limite.", PAG_FLOW)).toEqual(["plano Grátis"]);
    expect(planosForaDaPagina("Plano grátis tem limite.", "The Free plan includes 125 one-time credits")).toEqual([]);
    expect(planosForaDaPagina("Plano de fundo azul.", PAG_FLOW)).toEqual([]);
    const c = confFlow("Plano grátis tem limite: 50 créditos por dia no Flow, segundo a página. Você já usou?");
    expect(c.remonta.some((m) => m.includes("nome de plano"))).toBe(true);
  });

  it("item 3: fecho com 'garante' ou 'assegura' remonta", () => {
    expect(confFlow("O Flow dá 50 créditos por dia, segundo a página. Você já usou?", "isso garante seus vídeos todo dia.").remonta).toContain("RB48: promessa");
    expect(confFlow("O Flow dá 50 créditos por dia, segundo a página. Você já usou?", "assegura o B-roll do dia.").remonta).toContain("RB48: promessa");
    expect(confFlow("O Flow dá 50 créditos por dia, segundo a página. Você já usou?", "dá para gerar o B-roll do dia.").remonta).toEqual([]);
  });

  it("item 4: no Google Flow, só 'O que a página oficial mostra.'; nas outras, com 'não testei à mão'", () => {
    expect(honestidadeDemo("Google Flow")).toBe(HONESTIDADE_FLOW);
    expect(honestidadeDemo("Runway")).toBe(HONESTIDADE_DEMO);
    const leg = montarLegendaThreads({ corpo: "x?", urlFonte: URL_FLOW, fecho: "y.", ferramenta: "Google Flow" });
    expect(leg.principal).toContain(`\n\n${HONESTIDADE_FLOW}\n\n`);
    expect(leg.principal).not.toContain("não testei");
    expect(confFlow("O Flow dá 50 créditos por dia, segundo a página. Você já usou?").bloqueia).toEqual([]);
    expect(confFlow("Não testei, mas o Flow dá 50 créditos por dia. Você já usou?").remonta.some((m) => m.startsWith("decisão 6"))).toBe(true);
    // texto montado com a frase errada para a ferramenta: bloqueia
    const errado = montarLegendaThreads({ corpo: "O Flow dá 50 créditos por dia? ", urlFonte: URL_FLOW, fecho: "y.", ferramenta: "Runway" });
    const c = conferirThreadsDemo({ principal: errado.principal, resposta: null, corpo: "O Flow dá 50 créditos por dia?", urlFonte: URL_FLOW, textoDaPagina: PAG_FLOW, linha: "demo", ferramenta: "Google Flow", noticiaLigada: false, respostaPropria: false });
    expect(c.bloqueia.some((m) => m.startsWith("LG03"))).toBe(true);
  });

  it("item 5: a fonte é da ferramenta do post; citar outra ferramenta remonta", () => {
    expect(fonteDaFerramenta(URL_FLOW, "Google Flow")).toBe(true);
    expect(fonteDaFerramenta(URL_FLOW, "Runway")).toBe(false);
    expect(fonteDaFerramenta("https://support.google.com/gemini/answer/16275805", "Google Flow")).toBe(false);
    expect(fonteDaFerramenta("https://runway.com.golpe.xyz/x", "Runway")).toBe(false);
    expect(fontesDaPauta(PAUTAS_ETAPA_1.find((x) => x.id === "BP-06")!).every((u) => u.includes("runway"))).toBe(true);
    const c = confFlow("A Runway dá 50 créditos por dia, segundo a página. Você já usou?", "dá para testar.", "Runway");
    expect(c.bloqueia.some((m) => m.includes("não é da ferramenta"))).toBe(true);
    expect(outrasFerramentas("No Flow são 50; na Runway, 125. Qual te travou?", "Runway")).toEqual(["google flow"]);
    expect(outrasFerramentas("um workflow de edição", "Runway")).toEqual([]);
  });
});

// ── T-03: ajustes aprovados pelo dono em 06/12 ────────────────────────────
import { milharForaDaRegra, perguntaSemFato } from "../conferencia.js";

describe("T-03: milhar e pergunta com fato", () => {
  const URL_EL = "https://elevenlabs.io/pricing";
  const PAG_EL = "Free $0 /mo. 10k credits per month. Commercial use not included. ".repeat(4);
  const confEl = (corpo: string) => {
    const leg = montarLegendaThreads({ corpo, urlFonte: URL_EL, fecho: "ajuda a testar vozes antes de pagar.", ferramenta: "ElevenLabs" });
    return conferirThreadsDemo({
      principal: leg.principal, resposta: leg.resposta, corpo, urlFonte: URL_EL, textoDaPagina: PAG_EL,
      linha: "demo", ferramenta: "ElevenLabs", noticiaLigada: false, commercial: "nenhum", respostaPropria: false,
    });
  };

  it("milhar: '10 mil' passa; '10k', '10K', '10.000', '10,000' e '10000' remontam", () => {
    expect(milharForaDaRegra("são 10 mil créditos por mês")).toEqual([]);
    expect(milharForaDaRegra("são 10k créditos")).toEqual(["10k"]);
    expect(milharForaDaRegra("são 10 K créditos")).toEqual(["10 K"]);
    expect(milharForaDaRegra("são 10.000 créditos")).toEqual(["10.000"]);
    expect(milharForaDaRegra("são 10,000 créditos")).toEqual(["10,000"]);
    expect(milharForaDaRegra("são 10000 créditos")).toEqual(["10000"]);
    expect(milharForaDaRegra("em 2025, 125 créditos")).toEqual([]);
    expect(milharForaDaRegra("veja https://x.com/a/10000k")).toEqual([]);
    expect(confEl("Pela página, o uso grátis dá 10 mil créditos por mês na ElevenLabs. O que você cria com isso?").remonta).toEqual([]);
    expect(confEl("Pela página, o uso grátis dá 10k créditos por mês na ElevenLabs. O que você cria com isso?").remonta.some((m) => m.includes("milhar"))).toBe(true);
  });

  it("o prompt manda escrever '10 mil' e pede fato antes da pergunta", () => {
    const pr = promptThreadsDemo({ pauta: PAUTAS_ETAPA_1[0], textoDaPagina: "x", urlFonte: "https://support.google.com/flow/answer/16526234" });
    expect(pr).toContain("'10 mil'");
    expect(pr).toContain("nunca '10k'");
    expect(pr).toContain("fato concreto da página");
  });

  it("pergunta: o caso fraco do BP-07 remonta; com o fato antes, passa", () => {
    const fraco = "Nano Banana Pro é liberado para quem tem assinatura na página oficial?";
    expect(perguntaSemFato(fraco)).toBe(true);
    expect(perguntaSemFato("Segundo a página, o limite de imagens muda e reinicia por dia. Você já bateu nele?")).toBe(false);
    expect(perguntaSemFato("O Flow dá 50 créditos por dia, segundo a página. Você já usou?")).toBe(false);
    expect(perguntaSemFato("Você já usou os 50 créditos do Flow hoje?")).toBe(false);
    expect(perguntaSemFato("Ok. Já usou?")).toBe(true);
    const c = confEl("A ElevenLabs libera voz no uso grátis?");
    expect(c.remonta.some((m) => m.includes("só uma pergunta"))).toBe(true);
  });
});
