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
