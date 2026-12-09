// src/orchestration/__tests__/guarda-dois-tempos-1f.test.ts
//
// Fase 14 (item 1f) — A GUARDA EM DOIS TEMPOS (trigger/daily-guard.ts).
//
// Medido em produção: a guarda levava 481 s por execução, quase tudo numa
// espera de 8 min com setTimeout (o processo vivo, cobrando) só para re-medir
// e avisar "faltam posts" às 08:00. Agora:
//   • o cron roda às 11:00 e às 23:00 UTC, num schedule só (continuam 9);
//   • a MANHÃ conserta como antes (varredura de resgate, replanejamento de
//     todas as contas) e não espera nem cobra os posts;
//   • o FECHAMENTO (20:00 de Brasília) faz a última reposição do dono, espera
//     as montagens com checkpoint (wait.for — sem cobrança), mede e avisa;
//   • relatório semanal só na manhã; DAILY_GUARD_CLOSING=off devolve à manhã o
//     aviso dos posts (com a espera de checkpoint, nunca o setTimeout);
//   • revisão do 1f: o fechamento espera também as montagens do dono que já
//     estavam em andamento (outra origem: "Vasculhar agora", card do /radar),
//     contadas antes dos posts — sem o falso alarme do M-213.
//
// SEM BANCO DE DADOS: o client é o driver "pg-proxy" do Drizzle e um estado de
// mentira responde às quatro medidas da guarda. As tasks que ela chama
// (planejamento, varredura, relatório) são de mentira.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  faseDaGuardaOf,
  guardaDeveAvisar,
  montaAviso,
  GUARDA_CRON,
  GUARDA_HORA_FECHAMENTO_UTC,
  GUARDA_HORA_MANHA_UTC,
  type DiagnosticoDia,
} from "../daily-guard-core.js";

const {
  executar,
  mockLogger,
  mockWaitFor,
  mockGuardaTAW,
  mockPlanejamento,
  mockVarredura,
  mockRelatorio,
  mockAlerta,
  mockSupply,
} = vi.hoisted(() => ({
  executar: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  mockWaitFor: vi.fn(),
  mockGuardaTAW: vi.fn(),
  mockPlanejamento: vi.fn(),
  mockVarredura: vi.fn(),
  mockRelatorio: vi.fn(),
  mockAlerta: vi.fn(),
  mockSupply: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  task: (config: Record<string, unknown>) => ({ ...config, triggerAndWait: mockGuardaTAW }),
  schedules: { task: (config: Record<string, unknown>) => ({ ...config }) },
  logger: mockLogger,
  wait: { for: mockWaitFor },
}));
vi.mock("../../db/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: drizzle(async (sql: string, params: unknown[], method: string) =>
      executar(sql, params, method)
    ),
  };
});
vi.mock("../../../trigger/enqueue-for-active-accounts.js", () => ({
  enqueueForActiveAccountsRunTask: { triggerAndWait: mockPlanejamento },
}));
vi.mock("../../../trigger/discover-viral-clips.js", () => ({
  discoverViralClipsRunTask: { triggerAndWait: mockVarredura },
}));
vi.mock("../../../trigger/send-weekly-report.js", () => ({
  sendWeeklyReportTask: { trigger: mockRelatorio },
}));
vi.mock("../../../trigger/watchdog.js", () => ({
  resolveAlertEmail: async () => "alertas@exemplo.invalid",
}));
vi.mock("../../notifications/alert-log.js", () => ({ registraAlerta: mockAlerta }));
vi.mock("../../intelligence/radar-autopilot.js", () => ({ loadRadarSupply: mockSupply }));

import { dailyGuardRunTask, dailyGuardTask } from "../../../trigger/daily-guard.js";

// ─────────────────────────────────────────────────────────────────────────
// O estado de mentira
// ─────────────────────────────────────────────────────────────────────────

const DONO = "user-dono";
const MIN = 60_000;
/** 02/12/2026 (quarta-feira) às `h` horas UTC. */
const utc = (h: number, m = 0, dia = 2) => new Date(Date.UTC(2026, 11, dia, h, m, 0));

const estado = {
  /** Posts do dia (todas as contas), como a guarda conta. */
  postsDoDia: 3,
  /** Quantos posts o dia passa a ter depois de cada espera (as montagens terminando). */
  postsDepoisDaEspera: null as number | null,
  /** Estoque de vídeo (pelo suprimento do dono ou pela contagem de antes). */
  estoque: 5,
  /** Candidatos que entraram hoje: [status, fail_reason]. */
  descobertos: [["new", null], ["new", null], ["used", null]] as Array<[string, string | null]>,
  /** Resumo por rede: [plataforma, falhas, publicados, motivo]. */
  redes: [] as Array<[string, number, number, string | null]>,
  /** Revisão do 1f — candidatos do dono em montagem ('building') quando o fechamento começa. */
  emMontagem: 0,
};
let inesperadas: string[] = [];

function responder(sql: string, params: unknown[] = []): { rows: unknown[][] } {
  if (sql.startsWith('select count(*)::int from "publications" ')) return { rows: [[estado.postsDoDia]] };
  if (sql.startsWith('select count(*)::int from "viral_candidates" ')) {
    // Revisão do 1f — as montagens do dono em andamento (o fechamento as espera).
    if (params.includes("building")) return { rows: [[estado.emMontagem]] };
    return { rows: [[estado.estoque]] };
  }
  if (sql.startsWith('select "status", "fail_reason" from "viral_candidates" ')) {
    return { rows: estado.descobertos };
  }
  if (sql.includes(' from "publication_targets" inner join "publications" ')) {
    return { rows: estado.redes };
  }
  inesperadas.push(sql);
  throw new Error(`consulta inesperada: ${sql}`);
}

type Resultado = Record<string, unknown>;
const guarda = (payload?: unknown): Promise<Resultado> =>
  (dailyGuardRunTask as unknown as { run: (p?: unknown) => Promise<Resultado> }).run(payload);
const cron = (timestamp: Date | undefined): Promise<Resultado> =>
  (dailyGuardTask as unknown as { run: (p: unknown) => Promise<Resultado> }).run({ timestamp });

const ENVS = ["VIRAL_RADAR_USER_ID", "X_TRENDS_ONLY", "DAILY_GUARD_CLOSING", "DAILY_GUARD_TARGET"];

beforeEach(() => {
  vi.clearAllMocks();
  for (const nome of ENVS) vi.stubEnv(nome, "");
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  vi.useFakeTimers({ toFake: ["Date"], now: utc(11) });
  estado.postsDoDia = 3;
  estado.postsDepoisDaEspera = null;
  estado.estoque = 5;
  estado.descobertos = [["new", null], ["new", null], ["used", null]];
  estado.redes = [];
  estado.emMontagem = 0;
  inesperadas = [];
  executar.mockImplementation(async (sql: string, params: unknown[]) => responder(sql, params));
  // A espera com checkpoint: o relógio anda o tempo pedido e as montagens terminam.
  mockWaitFor.mockImplementation(async ({ seconds }: { seconds: number }) => {
    vi.setSystemTime(Date.now() + seconds * 1000);
    if (estado.postsDepoisDaEspera !== null) estado.postsDoDia = estado.postsDepoisDaEspera;
  });
  mockPlanejamento.mockReturnValue({ unwrap: async () => ({ enqueued: 0 }) });
  mockVarredura.mockReturnValue({ unwrap: async () => ({ enabled: true }) });
  mockGuardaTAW.mockReturnValue({ unwrap: async () => ({ ok: true }) });
  mockRelatorio.mockResolvedValue({ id: "run_relatorio" });
  mockAlerta.mockResolvedValue({ gravado: true, entregue: true, via: "email", erro: null, id: "alerta-1" });
  mockSupply.mockImplementation(async () => ({ comVideo: estado.estoque, xTextComFrase: 0 }));
  vi.spyOn(globalThis, "setTimeout");
});

afterEach(() => {
  expect(inesperadas, "consulta fora do roteiro").toEqual([]);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** O aviso que a guarda registrou (assunto e corpo). */
const aviso = () => mockAlerta.mock.calls[0]?.[0] as { subject: string; html: string } | undefined;
/** Nenhuma espera cobrada: setTimeout de 1 s ou mais não foi usado. */
const semEsperaCobrada = () =>
  expect(
    vi.mocked(setTimeout).mock.calls.filter(([, ms]) => typeof ms === "number" && ms >= 1000)
  ).toEqual([]);

// ═════════════════════════════════════════════════════════════════════════
// As regras puras
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — as duas fases da guarda (daily-guard-core.ts)", () => {
  it("o cron tem as duas horas: 11:00 (manhã, 08:00 de Brasília) e 23:00 UTC (fechamento, 20:00)", () => {
    expect(GUARDA_HORA_MANHA_UTC).toBe(11);
    expect(GUARDA_HORA_FECHAMENTO_UTC).toBe(23);
    expect(GUARDA_CRON).toBe("0 11,23 * * *");
  });

  it("faseDaGuardaOf: a fase sai do horário AGENDADO; sem horário válido é a manhã (a fase de antes)", () => {
    expect(faseDaGuardaOf(utc(11))).toBe("manha");
    expect(faseDaGuardaOf(utc(23))).toBe("fechamento");
    expect(faseDaGuardaOf(utc(23, 59))).toBe("fechamento");
    expect(faseDaGuardaOf(utc(22, 59))).toBe("manha");
    expect(faseDaGuardaOf(undefined)).toBe("manha");
    expect(faseDaGuardaOf(null)).toBe("manha");
    expect(faseDaGuardaOf(new Date(Number.NaN))).toBe("manha");
  });

  const diag = (o: Partial<DiagnosticoDia> = {}): DiagnosticoDia => ({
    ok: false,
    faltamPosts: 0,
    radarSeco: false,
    redesQuebradas: [],
    ...o,
  });
  const rede = { platform: "tiktok", failed: 3, published: 0, motivo: "at capacity" };

  it.each<[string, Partial<DiagnosticoDia>, boolean, boolean, boolean, boolean]>([
    // caso, diagnóstico, manhã c/ fechamento, manhã s/ fechamento, fechamento
    ["dia ok", { ok: true }, false, false, false, false],
    ["só posts faltando", { faltamPosts: 2 }, false, true, true, true],
    ["só radar seco", { radarSeco: true }, true, true, false, false],
    ["só rede quebrada", { redesQuebradas: [rede] }, true, true, true, true],
    ["posts e radar seco", { faltamPosts: 1, radarSeco: true }, true, true, true, true],
  ])("guardaDeveAvisar — %s", (_caso, o, manhaComFechamento, manhaSemFechamento, fechamento, fechamentoDesligado) => {
    const d = diag(o);
    expect(guardaDeveAvisar(d, { fase: "manha", fechamentoLigado: true })).toBe(manhaComFechamento);
    expect(guardaDeveAvisar(d, { fase: "manha", fechamentoLigado: false })).toBe(manhaSemFechamento);
    expect(guardaDeveAvisar(d, { fase: "fechamento", fechamentoLigado: true })).toBe(fechamento);
    // (o fechamento desligado nem roda — a regra é a mesma do fechamento)
    expect(guardaDeveAvisar(d, { fase: "fechamento", fechamentoLigado: false })).toBe(fechamentoDesligado);
  });

  it("manhã com o fechamento desligado = o `!ok` de antes, em todo diagnóstico", () => {
    for (const faltamPosts of [0, 1]) {
      for (const radarSeco of [false, true]) {
        for (const redesQuebradas of [[], [rede]]) {
          const ok = faltamPosts === 0 && !radarSeco && redesQuebradas.length === 0;
          const d = diag({ ok, faltamPosts, radarSeco, redesQuebradas });
          expect(guardaDeveAvisar(d, { fase: "manha", fechamentoLigado: false })).toBe(!ok);
        }
      }
    }
  });

  it("montaAviso: sem cobrar os posts (manhã com fechamento) não fala do dia; sem cobrar o estoque (fechamento) não fala do estoque", () => {
    const base = { postsDoDia: 1, alvo: 3, estoqueVideo: 0, tentouEnqueue: true, tentouVarredura: true };
    const semPosts = montaAviso({ ...base, cobraPosts: false });
    expect(semPosts.subject).toBe("Postador: estoque de vídeo baixo (0)");
    expect(semPosts.html).not.toContain("1 de 3 posts");
    expect(semPosts.html).toContain("varredura extra");
    const semEstoque = montaAviso({ ...base, cobraEstoque: false });
    expect(semEstoque.subject).toBe("Postador: o dia está com 1 de 3 posts");
    expect(semEstoque.html).not.toContain("candidato(s) de vídeo");
    // Sem as opções: o aviso de antes, com as duas linhas.
    const antes = montaAviso(base);
    expect(antes.html).toContain("1 de 3 posts");
    expect(antes.html).toContain("candidato(s) de vídeo");
  });
});

// ═════════════════════════════════════════════════════════════════════════
// A casca do cron
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — a casca do cron: duas horas num schedule só", () => {
  it("o cron da casca é o do core (0 11,23 * * *)", () => {
    expect((dailyGuardTask as unknown as { cron: string }).cron).toBe(GUARDA_CRON);
  });

  it("11:00 dispara a manhã; 23:00 dispara o fechamento; sem horário, a manhã", async () => {
    await cron(utc(11));
    await cron(utc(23));
    await cron(undefined);
    expect(mockGuardaTAW.mock.calls.map((c) => c[0])).toEqual([
      { fase: "manha" },
      { fase: "fechamento" },
      { fase: "manha" },
    ]);
  });

  it("DAILY_GUARD_CLOSING=off: a das 23:00 retorna sem disparar nada nem ler o banco; a das 11:00 segue", async () => {
    vi.stubEnv("DAILY_GUARD_CLOSING", "off");
    expect(await cron(utc(23))).toEqual({ ok: true, fase: "fechamento", skipped: true });
    expect(mockGuardaTAW).not.toHaveBeenCalled();
    expect(executar).not.toHaveBeenCalled();
    await cron(utc(11));
    expect(mockGuardaTAW).toHaveBeenCalledWith({ fase: "manha" });
  });
});

// ═════════════════════════════════════════════════════════════════════════
// A manhã
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — manhã: conserta como antes, sem espera paga e sem cobrar os posts", () => {
  it("dia incompleto: replaneja TODAS as contas (payload vazio) e termina sem esperar nem avisar", async () => {
    estado.postsDoDia = 1;
    const resultado = await guarda({ fase: "manha" });
    expect(mockPlanejamento).toHaveBeenCalledTimes(1);
    expect(mockPlanejamento).toHaveBeenCalledWith({});
    expect(mockWaitFor).not.toHaveBeenCalled();
    semEsperaCobrada();
    expect(mockAlerta).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({ ok: false, tentouEnqueue: true, avisou: false });
    // Mede duas vezes (antes e depois do conserto), sem laço de espera.
    expect(executar.mock.calls.filter(([s]) => String(s).startsWith('select count(*)::int from "publications" '))).toHaveLength(2);
  });

  it("sem payload é a manhã (a guarda de antes)", async () => {
    estado.postsDoDia = 1;
    await guarda();
    expect(mockPlanejamento).toHaveBeenCalledWith({});
    expect(mockWaitFor).not.toHaveBeenCalled();
  });

  it("radar seco que a varredura de resgate não resolveu: avisa do estoque — e não fala dos posts", async () => {
    estado.postsDoDia = 1;
    estado.estoque = 0;
    estado.descobertos = [];
    const resultado = await guarda({ fase: "manha" });
    expect(mockVarredura).toHaveBeenCalledWith({ seedOffset: 1, trigger: "guard" });
    expect(aviso()?.subject).toBe("Postador: estoque de vídeo baixo (0)");
    expect(aviso()?.html).not.toMatch(/posts<\/b> no dia/);
    expect(resultado).toMatchObject({ ok: false, avisou: true });
    semEsperaCobrada();
  });

  it("dia saudável: nada a fazer, nada a esperar", async () => {
    const resultado = await guarda({ fase: "manha" });
    expect(resultado).toMatchObject({ ok: true, tentouEnqueue: false, avisou: false });
    expect(mockPlanejamento).not.toHaveBeenCalled();
    expect(mockWaitFor).not.toHaveBeenCalled();
  });

  it("segunda-feira: o relatório semanal sai da manhã — e só dela", async () => {
    vi.setSystemTime(utc(11, 0, 7)); // 07/12/2026, segunda
    await guarda({ fase: "manha" });
    expect(mockRelatorio).toHaveBeenCalledTimes(1);
    vi.setSystemTime(utc(23, 0, 7));
    await guarda({ fase: "fechamento" });
    expect(mockRelatorio).toHaveBeenCalledTimes(1);
  });

  it("DAILY_GUARD_CLOSING=off: a manhã volta a cobrar os posts — esperando as montagens com checkpoint (wait.for), nunca setTimeout", async () => {
    vi.stubEnv("DAILY_GUARD_CLOSING", "off");
    estado.postsDoDia = 1;
    estado.postsDepoisDaEspera = 2;
    const resultado = await guarda({ fase: "manha" });
    // A espera é a do M-213 (até o dia fechar ou 8 min, de 30 em 30 s) — suspensa, não cobrada.
    expect(mockWaitFor).toHaveBeenCalled();
    expect(mockWaitFor.mock.calls.every(([o]) => (o as { seconds: number }).seconds === 30)).toBe(true);
    expect(mockWaitFor.mock.calls.length).toBeLessThanOrEqual(16);
    semEsperaCobrada();
    expect(aviso()?.subject).toBe("Postador: o dia está com 2 de 3 posts");
    expect(aviso()?.html).toContain("tentou replanejar");
    expect(resultado).toMatchObject({ ok: false, avisou: true });
  });

  it("DAILY_GUARD_CLOSING=off e o dia fechou durante a espera: consertou sozinho, ninguém é avisado", async () => {
    vi.stubEnv("DAILY_GUARD_CLOSING", "off");
    estado.postsDoDia = 1;
    estado.postsDepoisDaEspera = 3;
    expect(await guarda({ fase: "manha" })).toMatchObject({ ok: true, avisou: false });
    expect(mockWaitFor).toHaveBeenCalledTimes(1);
    expect(mockAlerta).not.toHaveBeenCalled();
  });
});

// ═════════════════════════════════════════════════════════════════════════
// O fechamento
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — fechamento (20:00 de Brasília): última reposição do dono, medida e aviso", () => {
  beforeEach(() => {
    vi.setSystemTime(utc(23));
  });

  it("repõe SÓ o dono, espera as montagens com checkpoint e avisa se o dia não fechou", async () => {
    estado.postsDoDia = 1;
    estado.postsDepoisDaEspera = 2;
    estado.estoque = 0; // o estoque baixo é da manhã: o fechamento não fala dele
    mockPlanejamento.mockReturnValue({ unwrap: async () => ({ enqueued: 1, reposicao: "dono" }) });
    const resultado = await guarda({ fase: "fechamento" });
    expect(mockPlanejamento).toHaveBeenCalledTimes(1);
    expect(mockPlanejamento).toHaveBeenCalledWith({ somenteUserId: DONO });
    // Esperou até o post reposto aparecer (1 espera de 30 s), sem cobrança.
    expect(mockWaitFor).toHaveBeenCalledTimes(1);
    expect(mockWaitFor).toHaveBeenCalledWith({ seconds: 30 });
    semEsperaCobrada();
    expect(aviso()?.subject).toBe("Postador: o dia está com 2 de 3 posts");
    expect(aviso()?.html).toContain("tentou replanejar");
    expect(aviso()?.html).not.toContain("candidato(s) de vídeo");
    expect(resultado).toMatchObject({ ok: false, fase: "fechamento", repostos: 1, avisou: true });
    // O fechamento não varre nem manda relatório.
    expect(mockVarredura).not.toHaveBeenCalled();
    expect(mockRelatorio).not.toHaveBeenCalled();
  });

  it("reposição que fecha o dia: ninguém é avisado", async () => {
    estado.postsDoDia = 2;
    estado.postsDepoisDaEspera = 3;
    mockPlanejamento.mockReturnValue({ unwrap: async () => ({ enqueued: 1 }) });
    expect(await guarda({ fase: "fechamento" })).toMatchObject({ ok: true, avisou: false });
    expect(mockAlerta).not.toHaveBeenCalled();
  });

  it("nada reposto (sem material ou dia completo): não espera nada", async () => {
    estado.postsDoDia = 3;
    await guarda({ fase: "fechamento" });
    expect(mockPlanejamento).toHaveBeenCalledWith({ somenteUserId: DONO });
    expect(mockWaitFor).not.toHaveBeenCalled();
    expect(mockAlerta).not.toHaveBeenCalled();
  });

  it("a montagem não termina: espera no máximo 8 min (de checkpoint) e mede o que existe", async () => {
    estado.postsDoDia = 1;
    mockPlanejamento.mockReturnValue({ unwrap: async () => ({ enqueued: 1 }) });
    await guarda({ fase: "fechamento" });
    expect(mockWaitFor).toHaveBeenCalledTimes(16);
    semEsperaCobrada();
    expect(aviso()?.subject).toBe("Postador: o dia está com 1 de 3 posts");
  });

  it.each<[string, () => void]>([
    ["sem dono do radar (VIRAL_RADAR_USER_ID vazio)", () => vi.stubEnv("VIRAL_RADAR_USER_ID", "")],
    ["dono com X_TRENDS_ONLY=off", () => vi.stubEnv("X_TRENDS_ONLY", "off")],
  ])("%s: não há reposição — o fechamento só mede e avisa", async (_caso, preparar) => {
    preparar();
    estado.postsDoDia = 1;
    await guarda({ fase: "fechamento" });
    expect(mockPlanejamento).not.toHaveBeenCalled();
    expect(mockWaitFor).not.toHaveBeenCalled();
    expect(aviso()?.subject).toBe("Postador: o dia está com 1 de 3 posts");
    expect(aviso()?.html).not.toContain("tentou replanejar");
  });

  it("reposição que falha: loga e segue — mede e avisa do mesmo jeito", async () => {
    estado.postsDoDia = 1;
    mockPlanejamento.mockReturnValue({ unwrap: async () => Promise.reject(new Error("fila cheia")) });
    expect(await guarda({ fase: "fechamento" })).toMatchObject({ ok: false, avisou: true });
    expect(mockLogger.error).toHaveBeenCalledWith(
      "daily-guard: fechamento — reposição do dono falhou",
      { error: "fila cheia" }
    );
  });

  it("rede quebrada no dia: o fechamento avisa (é a hora em que as falhas de hoje aparecem) — sem pausar a rede, que é da manhã", async () => {
    estado.redes = [["tiktok", 2, 0, "at capacity"]];
    await guarda({ fase: "fechamento" });
    expect(aviso()?.subject).toBe("Postador: tiktok não publicou hoje (2 falha(s))");
    // Nenhuma consulta a social_accounts: o fechamento não pausa rede (M-211 segue na manhã).
    expect(executar.mock.calls.some(([s]) => String(s).includes('"social_accounts"'))).toBe(false);
  });

  it("DAILY_GUARD_CLOSING=off: a task do fechamento retorna sem ler o banco", async () => {
    vi.stubEnv("DAILY_GUARD_CLOSING", "off");
    expect(await guarda({ fase: "fechamento" })).toEqual({ ok: true, fase: "fechamento", skipped: true });
    expect(executar).not.toHaveBeenCalled();
    expect(mockPlanejamento).not.toHaveBeenCalled();
  });

  // Revisão do 1f — a montagem de OUTRA origem em andamento às 20:00 (a
  // reposição de um "Vasculhar agora" das 19:57, um card montado à mão no
  // /radar) tira a vaga da reposição do fechamento (nada reposto) e só vira
  // post depois. Sem esperá-la, saía o aviso "2 de 3" com o 3º a caminho.
  it("montagem de outra origem em andamento (nada reposto): espera o post dela antes de medir — sem falso alarme", async () => {
    estado.postsDoDia = 2;
    estado.emMontagem = 1;
    estado.postsDepoisDaEspera = 3;
    const resultado = await guarda({ fase: "fechamento" });
    expect(mockPlanejamento).toHaveBeenCalledWith({ somenteUserId: DONO });
    expect(mockWaitFor).toHaveBeenCalledTimes(1);
    expect(mockWaitFor).toHaveBeenCalledWith({ seconds: 30 });
    semEsperaCobrada();
    expect(mockAlerta).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({ ok: true, repostos: 0, emMontagem: 1, avisou: false });
    // As montagens do dono são contadas ANTES dos posts (a montagem grava o
    // post e só depois sai de 'building': nesta ordem nunca some das duas).
    const feitas = executar.mock.calls.map(([s, p]) => ({ sql: String(s), params: p as unknown[] }));
    const montagens = feitas.findIndex((c) => c.params.includes("building"));
    const posts = feitas.findIndex((c) => c.sql.startsWith('select count(*)::int from "publications" '));
    expect(montagens).toBeGreaterThan(-1);
    expect(montagens).toBeLessThan(posts);
    expect(feitas[montagens].params).toEqual([DONO, "building"]);
  });

  it("montagem de outra origem que não termina: espera no máximo 8 min (de checkpoint) e avisa do que existe", async () => {
    estado.postsDoDia = 2;
    estado.emMontagem = 1;
    expect(await guarda({ fase: "fechamento" })).toMatchObject({ ok: false, emMontagem: 1, avisou: true });
    expect(mockWaitFor).toHaveBeenCalledTimes(16);
    semEsperaCobrada();
    expect(aviso()?.subject).toBe("Postador: o dia está com 2 de 3 posts");
  });

  it("reposição E montagem de fora: espera as duas (até o alvo do dia)", async () => {
    estado.postsDoDia = 1;
    estado.emMontagem = 1;
    mockPlanejamento.mockReturnValue({ unwrap: async () => ({ enqueued: 1 }) });
    // Primeira espera: só um dos dois chegou — ainda não basta.
    let esperas = 0;
    mockWaitFor.mockImplementation(async ({ seconds }: { seconds: number }) => {
      vi.setSystemTime(Date.now() + seconds * 1000);
      estado.postsDoDia = ++esperas === 1 ? 2 : 3;
    });
    expect(await guarda({ fase: "fechamento" })).toMatchObject({ ok: true, repostos: 1, emMontagem: 1, avisou: false });
    expect(mockWaitFor).toHaveBeenCalledTimes(2);
  });

  it("sem dono do radar: nenhuma consulta de montagens (nada é do dono)", async () => {
    vi.stubEnv("VIRAL_RADAR_USER_ID", "");
    estado.postsDoDia = 3;
    await guarda({ fase: "fechamento" });
    expect(executar.mock.calls.some(([, p]) => (p as unknown[]).includes("building"))).toBe(false);
    expect(mockWaitFor).not.toHaveBeenCalled();
  });
});

// ═════════════════════════════════════════════════════════════════════════
// Contrato estático
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — contrato estático da guarda", () => {
  /** O arquivo sem as linhas que são só comentário. */
  const codigo = (rel: string) =>
    readFileSync(join(process.cwd(), rel), "utf8")
      .replace(/\r\n/g, "\n")
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\/\*|\*)/.test(linha))
      .join("\n");

  it("nenhuma espera paga: sem setTimeout, e toda espera das montagens passa a espera com checkpoint", () => {
    const src = codigo("trigger/daily-guard.ts");
    expect(src).not.toMatch(/\bsetTimeout\b/);
    const chamadas = [...src.matchAll(/esperaAteQue\(([\s\S]*?)\);/g)].map((m) => m[1]);
    expect(chamadas.length).toBeGreaterThan(0);
    for (const c of chamadas) expect(c).toContain("sleep: esperaSemCobrar");
    expect(src).toMatch(/async function esperaSemCobrar\(ms: number\): Promise<void> \{\s*await wait\.for\(/);
  });

  it("o relatório semanal só na manhã; a reposição do fechamento só para o dono no regime", () => {
    const src = codigo("trigger/daily-guard.ts");
    expect(src).toContain('if (fase === "manha" && agora.getUTCDay() === 1) {');
    const fechamento = src.slice(src.indexOf('if (fase === "fechamento") {'));
    // P-0009 (09/12/2026) — e só com a ponte do tweet-reel ligada.
    const guarda = fechamento.indexOf("if (dono && xTrendsOnlyFor(dono) && !regra.ponteDesligada) {");
    const reposicao = fechamento.indexOf(".triggerAndWait({ somenteUserId: dono })");
    expect(guarda).toBeGreaterThan(-1);
    expect(reposicao).toBeGreaterThan(guarda);
    // A manhã replaneja como antes: todas as contas.
    expect(src).toContain("await enqueueForActiveAccountsRunTask.triggerAndWait({}).unwrap();");
  });

  it(".env.example documenta as duas flags com o default (só nome e valor)", () => {
    const env = readFileSync(join(process.cwd(), ".env.example"), "utf8");
    expect(env).toMatch(/^# RADAR_REPLAN_ROUNDS=on\s/m);
    expect(env).toMatch(/^# DAILY_GUARD_CLOSING=on\s/m);
  });
});
