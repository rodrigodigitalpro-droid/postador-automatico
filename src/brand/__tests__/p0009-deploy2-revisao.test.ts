// P-0009 — o caminho do deploy 2 (gatilho, reserva, task do carrossel) e o
// PORTÃO DO REVISOR (decisão do dono de 06/12/2026). Nada ligado em produção.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aExpirar, aplicarDecisao, podePublicar, GRAVACAO_EM_ESPERA } from "../revisao.js";
import { ganchoProdutorCarrossel, slotDoProdutor, vagasParaRepetir, instanteBrt } from "../gancho-carrossel.js";
import { ganchoProdutorThreads } from "../gancho-threads.js";
import { gravarPecaCarrossel, gravarPecaThreads, type LinhaEnsaio, type ProdutorStore, type PublicacaoProdutor } from "../gravar-post.js";
import { PARAMETROS_MARCA_INICIAIS } from "../parametros-marca.js";
import { PAUTAS_CARROSSEL_ETAPA_2 } from "../pautas.js";
import type { PecaCarrossel } from "../produtor-carrossel.js";
import type { PecaThreads } from "../produtor-threads.js";
import type { VagaDoDia } from "../vagas.js";

const RAIZ = process.cwd();
const DONO = "dono-123";
const ENV = { OWNER_REGIME: "playbook", VIRAL_RADAR_USER_ID: DONO, PRODUTOR_ENSAIO: "off" };

function bloco(carrossel: string, threads = "publica") {
  const b = JSON.parse(JSON.stringify(PARAMETROS_MARCA_INICIAIS));
  b.produtor.carrossel.demo = carrossel;
  b.produtor.threads_texto.demo = threads;
  return b;
}
// quarta-feira, 09/12/2026, 06:00 BRT (09:00 UTC)
const QUARTA_6H = new Date("2026-12-09T09:00:00Z");

describe("portão do Revisor (src/brand/revisao.ts)", () => {
  const post = (over = {}) => ({ origem: "produtor", revisao: "aguardando", status: "pending", scheduledFor: new Date("2026-12-09T15:00:00Z"), ...over });
  it("o produtor grava em espera: pending + aguardando", () => {
    expect(GRAVACAO_EM_ESPERA).toEqual({ status: "pending", revisao: "aguardando" });
  });
  it("só publica o post do produtor aprovado; fora do produtor o portão não vale", () => {
    expect(podePublicar({ origem: "produtor", revisao: "aguardando" })).toBe(false);
    expect(podePublicar({ origem: "produtor", revisao: "devolvido" })).toBe(false);
    expect(podePublicar({ origem: "produtor", revisao: "aprovado" })).toBe(true);
    expect(podePublicar({ origem: null, revisao: null })).toBe(true);
  });
  it("aprovar antes da vaga vira approved, com quem e quando", () => {
    const agora = new Date("2026-12-09T11:00:00Z");
    const r = aplicarDecisao(post(), { acao: "aprovar", por: "Revisor" }, agora);
    expect(r).toEqual({ ok: true, set: { revisao: "aprovado", revisaoPor: "Revisor", revisaoEm: agora, revisaoMotivo: null, status: "approved" } });
  });
  it("aprovar depois da hora da vaga é recusado (expira, não sai atrasado)", () => {
    const r = aplicarDecisao(post(), { acao: "aprovar", por: "Revisor" }, new Date("2026-12-09T16:00:00Z"));
    expect(r.ok).toBe(false);
  });
  it("devolver exige motivo e não publica; post fora do portão ou já decidido é recusado", () => {
    const agora = new Date("2026-12-09T11:00:00Z");
    expect(aplicarDecisao(post(), { acao: "devolver", por: "Revisor", motivo: "" }, agora).ok).toBe(false);
    const d = aplicarDecisao(post(), { acao: "devolver", por: "Revisor", motivo: "gancho inventado" }, agora);
    expect(d.ok && d.set.status).toBeUndefined();
    expect(aplicarDecisao(post({ origem: null }), { acao: "aprovar", por: "R" }, agora).ok).toBe(false);
    expect(aplicarDecisao(post({ revisao: "aprovado", status: "approved" }), { acao: "aprovar", por: "R" }, agora).ok).toBe(false);
    expect(aplicarDecisao(post(), { acao: "aprovar", por: " " }, agora).ok).toBe(false);
  });
  it("expira o que ainda espera (ou foi devolvido) com a vaga passada; o aprovado não", () => {
    const agora = new Date("2026-12-09T15:30:00Z");
    const ids = aExpirar(
      [
        { id: "a", revisao: "aguardando", status: "pending", scheduledFor: new Date("2026-12-09T15:00:00Z") },
        { id: "b", revisao: "devolvido", status: "pending", scheduledFor: new Date("2026-12-09T11:00:00Z") },
        { id: "c", revisao: "aguardando", status: "pending", scheduledFor: new Date("2026-12-10T15:00:00Z") },
        { id: "d", revisao: "aprovado", status: "approved", scheduledFor: new Date("2026-12-09T15:00:00Z") },
      ],
      agora
    );
    expect(ids).toEqual(["a", "b"]);
  });
  it("o publicador tem a 2ª trava e a guarda expira", () => {
    const pub = readFileSync(join(RAIZ, "trigger/publish-approved.ts"), "utf8");
    expect(pub).toMatch(/condicaoDoPortao\(\)/);
    const guarda = readFileSync(join(RAIZ, "trigger/daily-guard.ts"), "utf8");
    expect(guarda).toMatch(/aExpirar\(/);
  });
  it("o script de marcação tem as mesmas travas do aplicarDecisao no WHERE", () => {
    const s = readFileSync(join(RAIZ, "scripts/p0009-revisao-marcar.mjs"), "utf8");
    expect(s).toMatch(/origem = 'produtor' AND status = 'pending'/);
    expect(s).toMatch(/revisao IN \('aguardando', 'devolvido'\)/);
    expect(s).toMatch(/scheduled_for IS NULL OR scheduled_for > now\(\)/);
    expect(s).toMatch(/devolução sem motivo/);
    expect(readFileSync(join(RAIZ, "scripts/p0009-revisao-listar.mjs"), "utf8")).toMatch(/captura_em/);
  });
  it("migração 0030 aditiva e os dois schemas espelhados", () => {
    const m = readFileSync(join(RAIZ, "web/drizzle/0030_p0009_revisao.sql"), "utf8");
    for (const c of ["revisao", "revisao_por", "revisao_em", "revisao_motivo"]) expect(m).toContain(`ADD COLUMN IF NOT EXISTS "${c}"`);
    for (const f of ["src/db/schema.ts", "web/db/schema.ts"]) {
      const s = readFileSync(join(RAIZ, f), "utf8");
      for (const c of ["revisao_por", "revisao_em", "revisao_motivo"]) expect(s).toContain(c);
    }
  });
});

describe("gatilho e reserva do carrossel (gancho-carrossel)", () => {
  // as duas travas da §8.18.5: o modo `publica` precisa de PRODUTOR_ENSAIO=off no processo
  let antes: string | undefined;
  beforeEach(() => {
    antes = process.env.PRODUTOR_ENSAIO;
    process.env.PRODUTOR_ENSAIO = "off";
  });
  afterEach(() => {
    if (antes === undefined) delete process.env.PRODUTOR_ENSAIO;
    else process.env.PRODUTOR_ENSAIO = antes;
  });
  function deps(carrossel: string, agora = QUARTA_6H) {
    const reservas: string[] = [];
    const disparos: string[] = [];
    const logs: string[] = [];
    let existe = false;
    return {
      reservas, disparos, logs,
      setExiste: () => (existe = true),
      d: {
        agora,
        conta: { id: "ig-1", userId: DONO, parametrosMarca: bloco(carrossel) },
        async reservar(v: { vaga: string }) {
          reservas.push(v.vaga);
          return !existe;
        },
        async disparar(p: { idempotencyKey: string }) {
          disparos.push(p.idempotencyKey);
        },
        log: (l: string) => logs.push(l),
        env: ENV,
      },
    };
  }
  it("quarta em publica: 1 reserva e 1 disparo; o horário de 12 h fica do produtor", async () => {
    const t = deps("publica");
    const r = await ganchoProdutorCarrossel(t.d);
    expect(t.reservas).toEqual(["carrossel_demo"]);
    expect(r.disparos).toBe(1);
    expect(r.reservas).toEqual([instanteBrt("2026-12-09", "12:00")]);
    expect(slotDoProdutor(new Date("2026-12-09T15:00:00Z"), r.reservas)).toBe(true);
    expect(slotDoProdutor(new Date("2026-12-09T21:00:00Z"), r.reservas)).toBe(false);
  });
  it("a 2ª execução não dispara de novo, mas o horário continua reservado", async () => {
    const t = deps("publica");
    t.setExiste();
    const r = await ganchoProdutorCarrossel(t.d);
    expect(r.disparos).toBe(0);
    expect(r.reservas.length).toBe(1);
  });
  it("ensaio: só dispara, nunca reserva (a ponte segue com o horário)", async () => {
    const t = deps("ensaio");
    const r = await ganchoProdutorCarrossel(t.d);
    expect(t.reservas).toEqual([]);
    expect(r.disparos).toBe(1);
    expect(r.reservas).toEqual([]);
  });
  it("off, outro dia, depois da hora ou conta de cliente: nada", async () => {
    expect((await ganchoProdutorCarrossel(deps("off").d)).disparos).toBe(0);
    expect((await ganchoProdutorCarrossel(deps("publica", new Date("2026-12-08T09:00:00Z")).d)).disparos).toBe(0); // terça
    expect((await ganchoProdutorCarrossel(deps("publica", new Date("2026-12-09T16:00:00Z")).d)).disparos).toBe(0); // 13 h
    const c = deps("publica");
    c.d.conta.userId = "cliente";
    expect((await ganchoProdutorCarrossel(c.d)).disparos).toBe(0);
  });
  it("falha no banco vira 1 linha [produtor] e nunca lança", async () => {
    const t = deps("publica");
    t.d.reservar = async () => {
      throw new Error("banco fora");
    };
    const r = await ganchoProdutorCarrossel(t.d);
    expect(r.disparos).toBe(0);
    expect(t.logs[0]).toMatch(/^\[produtor\]/);
  });
  it("a guarda das 8 h repete a vaga que falhou, se a hora ainda está à frente", () => {
    const vaga: VagaDoDia = { rede: "instagram", formato: "carrossel", linha: "demo", vaga: "carrossel_demo", hora: "12:00", modo: "publica" };
    const linhas = [{ socialAccountId: "ig-1", rede: "instagram", dataBrt: "2026-12-09", vaga: "carrossel_demo", status: "falhou" }];
    expect(vagasParaRepetir(linhas, [vaga], new Date("2026-12-09T11:00:00Z")).length).toBe(1);
    expect(vagasParaRepetir(linhas, [vaga], new Date("2026-12-09T16:00:00Z")).length).toBe(0);
    expect(vagasParaRepetir([{ ...linhas[0], status: "pronta" }], [vaga], new Date("2026-12-09T11:00:00Z")).length).toBe(0);
  });
  it("o enqueue chama o gancho antes do laço e marca o slot com a lane produtor", () => {
    const s = readFileSync(join(RAIZ, "trigger/enqueue-for-active-accounts.ts"), "utf8");
    const i = s.indexOf("ganchoProdutorCarrossel({");
    const j = s.indexOf("for (const scheduledFor of publishTimes)");
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(j);
    expect(s).toMatch(/laneUsed: "produtor"/);
  });
});

describe("gancho do Threads: na madrugada do dia da vaga (portão do Revisor)", () => {
  async function rodar(agora: Date) {
    const disparos: string[] = [];
    await ganchoProdutorThreads({
      agora,
      listarContas: async () => [{ id: "ig-1", userId: DONO, parametrosMarca: bloco("off") }],
      vagaExiste: async () => false,
      disparar: async (p) => {
        disparos.push(p.idempotencyKey);
      },
      log: () => {},
      env: ENV,
    });
    return disparos.length;
  }
  it("terça: 01 h BRT já dispara a vaga das 8 h; 00 h ainda não; depois das 8 h não", async () => {
    expect(await rodar(new Date("2026-12-08T04:05:00Z"))).toBe(1); // 01:05 BRT
    expect(await rodar(new Date("2026-12-08T03:30:00Z"))).toBe(0); // 00:30 BRT
    expect(await rodar(new Date("2026-12-08T11:30:00Z"))).toBe(0); // 08:30 BRT
  });
});

describe("gravação em espera do Revisor", () => {
  function store() {
    const pubs: PublicacaoProdutor[] = [];
    const ensaios: LinhaEnsaio[] = [];
    const s: ProdutorStore = {
      async gravarEnsaio(l) { ensaios.push(l); },
      async reservarVaga() { return "vaga-1"; },
      async gravarPublicacao(p) { pubs.push(p); return "pub-1"; },
      async marcarVaga() {},
      async marcarPautaUsada() {},
    };
    return { s, pubs, ensaios };
  }
  const vagaC: VagaDoDia = { rede: "instagram", formato: "carrossel", linha: "demo", vaga: "carrossel_demo", hora: "12:00", modo: "publica" };
  const recorte = { trecho: "60 credits per month", url: "https://www.opus.pro/pricing", urlFinal: "https://www.opus.pro/pricing", capturaEm: "2026-12-09T09:01:00Z", arquivo: "https://r2/x.png", larguraPx: 900, alturaPx: 600, densidade: 3, caixas: [[0.1, 0.2, 0.5, 0.3]] as Array<[number, number, number, number]>, menorTextoCssPx: 14, contexto: { linha: null, cabecalho: null, plano: "Free", bloco: "" } };
  const pecaC: PecaCarrossel = {
    pauta: PAUTAS_CARROSSEL_ETAPA_2.find((p) => p.id === "BP-04")!,
    urlFonte: "https://www.opus.pro/pricing",
    captura: { url: "https://www.opus.pro/pricing", urlFinal: "https://www.opus.pro/pricing", capturaEm: "2026-12-09T09:00:00Z", arquivo: null },
    redacao: null,
    slides: [
      { layout: "capa", gancho: ["OpusClip:", "60 créditos"], recorte, credito: "Imagem: página oficial da ferramenta", deslize: true },
      { layout: "L6", titulo: "O que isso muda para o seu conteúdo", texto: "Dá para testar.", cta: "Segue para ver os próximos números" },
    ],
    relatorios: [
      { indice: 1, layout: "capa", arquivo: "https://r2/s1.jpg", elementos: [], fontesCarregadas: [], corForaDoLugar: { claro: 0, ambar: 0 } },
      { indice: 2, layout: "L6", arquivo: "https://r2/s2.jpg", elementos: [], fontesCarregadas: [], corForaDoLugar: { claro: 0, ambar: 0 } },
    ],
    legenda: "OpusClip: 60 créditos.\n\nFeito por IA. Avisado. Com fonte.",
    conferenciaTexto: { bloqueia: [], remonta: [], marca: [] },
    conferenciaImagem: { bloqueia: [], hipotese: [] },
    semCaptura: [], bloqueado: false, marcado: false, motivo: null, geminiChamadas: 1, tentativas: ["BP-04"], trocas: [], respostas: [],
  };
  it("carrossel em publica: carousel, só Instagram, slides do R2, em espera do Revisor", async () => {
    const t = store();
    const r = await gravarPecaCarrossel({
      peca: pecaC, modo: "publica", store: t.s, conta: { socialAccountId: "ig-1", userId: DONO },
      vaga: vagaC, dataBrt: "2026-12-09", scheduledFor: new Date("2026-12-09T15:00:00Z"), duracaoMs: 1, aiLabelRequired: false,
    });
    expect(r.gravado).toBe("publicacao");
    const p = t.pubs[0];
    expect(p.status).toBe("pending");
    expect(p.revisao).toBe("aguardando");
    expect(p.format).toBe("carousel");
    expect(p.targetPlatforms).toEqual(["instagram"]);
    expect(p.mediaUrls).toEqual(["https://r2/s1.jpg", "https://r2/s2.jpg"]);
    expect(JSON.stringify(p.capturas)).toContain("2026-12-09T09:01:00Z");
  });
  it("carrossel em ensaio: 1 linha em ensaio_produtor (etapa 2) e nenhuma publicação", async () => {
    const t = store();
    await gravarPecaCarrossel({
      peca: pecaC, modo: "ensaio", store: t.s, conta: { socialAccountId: "ig-1", userId: DONO },
      vaga: vagaC, dataBrt: "2026-12-09", scheduledFor: new Date(), duracaoMs: 1, aiLabelRequired: true,
    });
    expect(t.pubs).toEqual([]);
    expect(t.ensaios[0].etapa).toBe(2);
    expect(t.ensaios[0].formato).toBe("carrossel");
  });
  it("Threads em publica também vai ao portão, mesmo com a conta em auto", async () => {
    const t = store();
    const peca: PecaThreads = {
      pauta: null, urlFonte: "https://x", captura: null, corpo: "c", principal: "texto", resposta: null,
      conferencia: { bloqueia: [], remonta: [], marca: [] }, bloqueado: false, motivo: null, geminiChamadas: 1, tentativas: [],
    };
    await gravarPecaThreads({
      peca, modo: "publica", store: t.s, conta: { socialAccountId: "ig-1", userId: DONO, autoPublishMode: "auto" },
      vaga: { rede: "threads", formato: "threads_texto", linha: "demo", vaga: "demo", hora: "08:00", modo: "publica" },
      dataBrt: "2026-12-08", scheduledFor: new Date(), duracaoMs: 1,
    });
    expect(t.pubs[0].status).toBe("pending");
    expect(t.pubs[0].revisao).toBe("aguardando");
  });
});

describe("carga do deploy 2 (pronta, sem aplicar)", () => {
  it("as pautas de carrossel do script são as da etapa 2; o carrossel vira publica", () => {
    const d = JSON.parse(readFileSync(join(RAIZ, "scripts/p0009-deploy2-dados.json"), "utf8"));
    expect(d.pautas_carrossel).toEqual(PAUTAS_CARROSSEL_ETAPA_2.map((p) => p.id));
    expect(d.pautas_carrossel).toContain("BP-05");
    expect(d.carrossel_demo).toBe("publica");
    const s = readFileSync(join(RAIZ, "scripts/p0009-deploy2.mjs"), "utf8");
    expect(s).toMatch(/aplique a 0030/);
  });
});
