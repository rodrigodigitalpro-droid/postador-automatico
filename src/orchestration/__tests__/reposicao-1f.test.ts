// src/orchestration/__tests__/reposicao-1f.test.ts
//
// Fase 14 (item 1f) — REPOSIÇÃO NO MESMO DIA: o planejamento
// (trigger/enqueue-for-active-accounts.ts) aceita { somenteUserId } e, para a
// conta do dono no regime X_TRENDS_ONLY, repõe hoje o que falta.
//
// O que este arquivo prova:
//   (a) sem payload o planejamento é o de sempre: todas as contas, as mesmas
//       consultas, o mesmo resultado (a suíte antiga, enqueue-for-active-
//       accounts.test.ts, segue sendo a regressão do caminho sem payload);
//   (b) com { somenteUserId } NENHUMA outra conta é lida nem alterada, e um
//       usuário que não é o dono (ou o dono fora do regime) não ganha nada;
//   (c) duas reposições seguidas (a da varredura e a do fechamento da guarda)
//       não montam a mesma janela duas vezes nem passam de postsPerDay —
//       inclusive com a montagem da primeira ainda em andamento;
//   (d) a reposição não despeja posts: cada post reposto vai para a próxima
//       janela de pico que ainda não passou (≥ 45 min à frente), longe 30 min
//       ou mais de qualquer outro post do dia;
//   (e) sem candidato nada é montado e o motivo fica gravado, agora com o que
//       as regras do 1e tiraram da fila.
// Mais as regras puras (daily-guard-core.ts) e os efeitos que a especificação
// manda tratar: telemetria sem unicidade por janela, montagem como reserva e
// RADAR_MAX_REELS_PER_RUN por execução. Da revisão do 1f: a medida do dia
// conta as montagens antes dos posts (a montagem que termina no meio nunca
// some das duas contas) e a reposição espera a telemetria em toda saída.
//
// SEM BANCO DE DADOS: o client é o driver "pg-proxy" do Drizzle — a consulta
// é montada pelo Drizzle de verdade e chega aqui como SQL + parâmetros, e um
// "mundo" de mentira responde. Consulta fora do roteiro reprova o teste (é
// assim que (b) prova que nenhuma outra conta é lida).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { socialAccounts, type SocialAccount } from "../../db/schema.js";
import type { SlotRecord } from "../enqueue-telemetry.js";
import { makeAccount } from "./fixtures.js";
import {
  slotsParaRepor,
  janelasReservadasPorMontagem,
  ultimoRegistroDaJanela,
  JANELA_TOLERANCIA_MS,
  type RegistroDeSlot,
} from "../daily-guard-core.js";

const {
  executar,
  mockLogger,
  mockAssembleTrigger,
  mockAssemblePrint,
  mockEnqueueContent,
  mockFetchCandidate,
  mockFetchPrint,
  mockFetchCarousel,
  mockResolvePhrase,
  mockClaim,
  mockRelease,
  mockSupply,
  mockCaptions,
  mockJanelas,
  mockTelemetria,
} = vi.hoisted(() => ({
  executar: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  mockAssembleTrigger: vi.fn(),
  mockAssemblePrint: vi.fn(),
  mockEnqueueContent: vi.fn(),
  mockFetchCandidate: vi.fn(),
  mockFetchPrint: vi.fn(),
  mockFetchCarousel: vi.fn(),
  mockResolvePhrase: vi.fn(),
  mockClaim: vi.fn(),
  mockRelease: vi.fn(),
  mockSupply: vi.fn(),
  mockCaptions: vi.fn(),
  mockJanelas: vi.fn(),
  mockTelemetria: vi.fn(),
}));

vi.mock("@trigger.dev/sdk", () => ({
  task: (config: Record<string, unknown>) => ({ ...config, triggerAndWait: vi.fn() }),
  schedules: { task: (config: Record<string, unknown>) => ({ ...config }) },
  logger: mockLogger,
}));
vi.mock("../../db/client.js", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  return {
    db: drizzle(async (sql: string, params: unknown[], method: string) =>
      executar(sql, params, method)
    ),
  };
});
vi.mock("../../../trigger/enqueue-content.js", () => ({
  enqueueContentTask: { trigger: mockEnqueueContent },
}));
vi.mock("../../../trigger/assemble-tweet-reel.js", () => ({
  assembleTweetReel: { trigger: mockAssembleTrigger },
}));
vi.mock("../../../trigger/assemble-tweet-print.js", () => ({
  assembleTweetPrint: { trigger: mockAssemblePrint },
}));
// As funções com I/O do piloto automático são de mentira; as puras (a linha
// do que ficou fora da fila, as regras do dono) seguem as de verdade.
vi.mock("../../intelligence/radar-autopilot.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../intelligence/radar-autopilot.js")>();
  return {
    ...actual,
    fetchAutoRadarCandidate: mockFetchCandidate,
    fetchAutoRadarPrintCandidate: mockFetchPrint,
    fetchAutoRadarCarouselCandidate: mockFetchCarousel,
    resolveRadarPhrase: mockResolvePhrase,
    claimRadarCandidate: mockClaim,
    releaseRadarCandidate: mockRelease,
    loadRadarSupply: mockSupply,
    loadRecentCaptionsForAccount: mockCaptions,
  };
});
vi.mock("../../scheduling/adaptive-windows.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../scheduling/adaptive-windows.js")>()),
  loadLearnedWindows: mockJanelas,
}));
vi.mock("../enqueue-telemetry.js", () => ({ recordEnqueueRun: mockTelemetria }));

import {
  enqueueForActiveAccountsRunTask,
  enqueueForActiveAccountsTask,
  motivoDoSlotVazioDoDono,
} from "../../../trigger/enqueue-for-active-accounts.js";
import {
  regrasDaFilaDoDono,
  type ForaDaFilaDoDono,
} from "../../intelligence/radar-autopilot.js";

// ─────────────────────────────────────────────────────────────────────────
// O mundo de mentira
// ─────────────────────────────────────────────────────────────────────────

const DONO = "user-dono";
const CLIENTE = "cliente-1";
const CONTA_DONO = "acc-dono";
const CONTA_CLIENTE = "acc-cliente";
const MIN = 60_000;
const HORA = 60 * MIN;

/** 02/12/2026 às `h` horas de Brasília (UTC−3), em UTC. */
const brt = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 2, h + 3, m, 0));
/** As janelas do nicho de IA (TECH: 15h, 18h e 21h de Brasília), sem jitter. */
const J15 = brt(15);
const J18 = brt(18);
const J21 = brt(21);

interface Post {
  socialAccountId: string;
  scheduledFor: Date;
  status: string;
  format: string;
}
interface Candidato {
  id: string;
  userId: string;
  status: string;
}
interface LinhaDeTelemetria extends RegistroDeSlot {
  socialAccountId: string;
}

const mundo = {
  contas: [] as SocialAccount[],
  posts: [] as Post[],
  candidatos: [] as Candidato[],
  telemetria: [] as LinhaDeTelemetria[],
  /** O que as regras do 1e tiraram da fila do dono (o suprimento conta). */
  foraDaFila: { idade: 0, legenda: 0, duracao: 0 } as ForaDaFilaDoDono,
  /** A telemetria chega ao banco? (false = a gravação se perdeu) */
  gravaTelemetria: true,
  falhaNaMedicao: false,
  falhaNaTelemetria: false,
  /** Muda a cada teste: gravação atrasada de um teste não cai no seguinte. */
  geracao: 0,
  /**
   * Revisão do 1f — o que acontece no banco logo depois da PRIMEIRA das duas
   * contagens do dia (posts de hoje e candidatos em montagem). Roda uma vez.
   */
  entreAsContagens: null as (() => void) | null,
  /** Revisão do 1f — os cabeçalhos de execução que CHEGARAM ao banco (com o motivo da saída). */
  cabecalhos: [] as Array<{ socialAccountId: string; skipReason: string | null }>,
};

/** Revisão do 1f — a primeira contagem do dia já respondeu: o banco muda (uma vez). */
function depoisDaContagem<T>(resposta: T): T {
  const mudanca = mundo.entreAsContagens;
  mundo.entreAsContagens = null;
  mudanca?.();
  return resposta;
}
/** Consultas que nenhum roteiro esperava (o teste reprova se houver). */
let inesperadas: string[] = [];
/** O que o planejamento mandou montar, na ordem. */
let montagens: Array<{ candidateId: string; userId: string; socialAccountId: string; scheduledFor: string }> = [];
/** O índice de slot que cada chamada do picker recebeu. */
let indicesDoPicker: number[] = [];

const COLUNAS_DA_CONTA = Object.keys(getTableColumns(socialAccounts));
const STATUS_DO_DIA = ["pending", "approved", "publishing", "published"];

function responder(sql: string, params: unknown[]): { rows: unknown[][] } {
  if (sql.includes(' from "social_accounts" ')) {
    const usuario = /"social_accounts"\."user_id" = \$(\d+)/.exec(sql);
    const so = usuario ? params[Number(usuario[1]) - 1] : undefined;
    return {
      rows: mundo.contas
        .filter((c) => c.isActive === params[0] && c.platform === params[1])
        .filter((c) => so === undefined || c.userId === so)
        .map((c) => COLUNAS_DA_CONTA.map((k) => (c as unknown as Record<string, unknown>)[k])),
    };
  }
  if (sql.includes(' from "subscriptions" ')) {
    return {
      rows: [...new Set(params as string[])].map((userId) => [userId, "active", null, "agency"]),
    };
  }
  if (sql.startsWith('select "social_account_id", "format" from "publications" ')) {
    return { rows: [] };
  }
  // Janelas ocupadas (review M-138): pending/approved daqui para a frente.
  if (sql.startsWith('select "scheduled_for" from "publications" ')) {
    const [conta, s1, s2, desde] = params as string[];
    return {
      rows: mundo.posts
        .filter((p) => p.socialAccountId === conta && [s1, s2].includes(p.status))
        .filter((p) => p.scheduledFor.getTime() >= new Date(desde).getTime())
        .map((p) => [p.scheduledFor]),
    };
  }
  // Fase 14 (1f) — posts de hoje (padrão M-138, sem texto do Threads).
  if (sql.startsWith('select count(*)::int from "publications" ')) {
    if (mundo.falhaNaMedicao) throw new Error("connect ECONNREFUSED");
    const conta = params[0];
    const status = params.slice(1, 5);
    const [formatoFora, inicio, fim] = params.slice(5) as string[];
    const n = mundo.posts.filter(
      (p) =>
        p.socialAccountId === conta &&
        status.includes(p.status) &&
        p.format !== formatoFora &&
        p.scheduledFor.getTime() >= new Date(inicio).getTime() &&
        p.scheduledFor.getTime() < new Date(fim).getTime()
    ).length;
    return depoisDaContagem({ rows: [[n]] });
  }
  // Fase 14 (1f) — candidatos do usuário em montagem.
  if (sql.startsWith('select count(*)::int from "viral_candidates" ')) {
    const [usuario, status] = params;
    return depoisDaContagem({
      rows: [[mundo.candidatos.filter((c) => c.userId === usuario && c.status === status).length]],
    });
  }
  // Fase 14 (1f) — a telemetria do dia da conta.
  if (sql.includes(' from "enqueue_run_slots" inner join "enqueue_runs" ')) {
    if (mundo.falhaNaTelemetria) throw new Error("relation enqueue_run_slots: timeout");
    const [conta, inicio, fim] = params as string[];
    return {
      rows: mundo.telemetria
        .filter((t) => t.socialAccountId === conta)
        .filter(
          (t) =>
            t.scheduledFor.getTime() >= new Date(inicio).getTime() &&
            t.scheduledFor.getTime() < new Date(fim).getTime()
        )
        .map((t) => [t.scheduledFor, t.laneUsed, t.emptyReason ?? null, t.createdAt]),
    };
  }
  inesperadas.push(sql);
  throw new Error(`consulta inesperada: ${sql}`);
}

/** Tudo o que chegou ao banco de dados, na ordem. */
const consultas = () =>
  executar.mock.calls.map(([sql, params]) => ({ sql: String(sql), params: params as unknown[] }));

/** A conta do dono como está em produção (02/12/2026): IA, 3 por dia, modo auto. */
const contaDoDono = (o: Partial<SocialAccount> = {}) =>
  makeAccount({
    id: CONTA_DONO,
    userId: DONO,
    platformAccountId: "ig-dono",
    nicho: "Inteligência Artificial",
    postsPerDay: 3,
    autoPublishMode: "auto",
    ...o,
  });
const contaDoCliente = (o: Partial<SocialAccount> = {}) =>
  makeAccount({
    id: CONTA_CLIENTE,
    userId: CLIENTE,
    platformAccountId: "ig-cliente",
    nicho: "fitness",
    postsPerDay: 3,
    ...o,
  });

const post = (scheduledFor: Date, o: Partial<Post> = {}): Post => ({
  socialAccountId: CONTA_DONO,
  scheduledFor,
  status: "approved",
  format: "reel",
  ...o,
});
const candidatos = (...ids: string[]) =>
  ids.map((id) => ({ id, userId: DONO, status: "new" }));

/** A montagem que o planejamento disparou terminou: o post entra na fila. */
function concluirMontagem(candidateId: string) {
  const m = montagens.find((x) => x.candidateId === candidateId)!;
  mundo.posts.push(post(new Date(m.scheduledFor), { socialAccountId: m.socialAccountId }));
  mundo.candidatos.find((c) => c.id === candidateId)!.status = "used";
}
/** A montagem falhou (download, ffmpeg…): o candidato vira 'failed' e não há post. */
function falharMontagem(candidateId: string) {
  mundo.candidatos.find((c) => c.id === candidateId)!.status = "failed";
}

type Resultado = Record<string, unknown>;
const planejar = (payload?: unknown): Promise<Resultado> =>
  (enqueueForActiveAccountsRunTask as unknown as { run: (p?: unknown) => Promise<Resultado> }).run(
    payload
  );
const repor = () => planejar({ somenteUserId: DONO });

/** As janelas que o planejamento mandou montar (horário de Brasília, "HH:MM"). */
const horarios = () =>
  montagens.map((m) => {
    const d = new Date(new Date(m.scheduledFor).getTime() - 3 * HORA);
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  });
/** Os slots gravados na telemetria de cada execução, na ordem. */
const telemetrias = () =>
  mockTelemetria.mock.calls.map(
    ([r]) => r as { socialAccountId: string; userId: string; slots: SlotRecord[]; skipReason?: string }
  );

/** Envs que o planejamento lê: o teste parte dos defaults do código. */
const ENVS = [
  "VIRAL_RADAR_USER_ID",
  "X_TRENDS_ONLY",
  "RADAR_AUTOPILOT",
  "RADAR_MAX_REELS_PER_RUN",
  "REEL_AUTOPILOT",
  "MATERIAL_FIRST",
  "FORMAT_ROTATION",
  "PREGEN_PRODUCIBLE_CHECK",
  "TWEET_PRINT_LANE",
  "CAROUSEL_GENERATED",
  "IMAGE_GENERATED",
  "ADAPTIVE_WINDOWS_V2",
  "RADAR_REAL_AGE",
  "RADAR_MAX_TWEET_AGE_HOURS",
  "RADAR_RANK_V2",
];

beforeEach(() => {
  vi.clearAllMocks();
  for (const nome of ENVS) vi.stubEnv(nome, "");
  vi.stubEnv("VIRAL_RADAR_USER_ID", DONO);
  // 13:30 de Brasília: a varredura das 16:30 UTC acabou de rodar.
  vi.useFakeTimers({ toFake: ["Date"], now: brt(13, 30) });
  // Sem jitter: as janelas caem nos picos exatos (o jitter tem teste próprio
  // em schedule-plan; aqui ele só embaralharia os horários das asserções).
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.spyOn(console, "log").mockImplementation(() => {});
  mundo.contas = [contaDoDono()];
  mundo.posts = [];
  mundo.candidatos = [];
  mundo.telemetria = [];
  mundo.foraDaFila = { idade: 0, legenda: 0, duracao: 0 };
  mundo.gravaTelemetria = true;
  mundo.falhaNaMedicao = false;
  mundo.falhaNaTelemetria = false;
  mundo.entreAsContagens = null;
  mundo.cabecalhos = [];
  mundo.geracao++;
  inesperadas = [];
  montagens = [];
  indicesDoPicker = [];

  executar.mockImplementation(async (sql: string, params: unknown[]) => responder(sql, params));
  mockJanelas.mockResolvedValue(null);
  mockCaptions.mockResolvedValue([]);
  mockSupply.mockImplementation(
    async (
      userId: string,
      options?: {
        xTrendsOnly?: boolean;
        aoContarForaDaFila?: (f: ForaDaFilaDoDono, r: ReturnType<typeof regrasDaFilaDoDono>) => void;
      }
    ) => {
      if (options?.xTrendsOnly) options.aoContarForaDaFila?.(mundo.foraDaFila, regrasDaFilaDoDono());
      return {
        comVideo: mundo.candidatos.filter((c) => c.userId === userId && c.status === "new").length,
        xTextComFrase: 0,
      };
    }
  );
  mockFetchCandidate.mockImplementation(
    async (userId: string, _legendas: unknown, slotIndex: number) => {
      indicesDoPicker.push(slotIndex);
      const c = mundo.candidatos.find((x) => x.userId === userId && x.status === "new");
      return c
        ? {
            id: c.id,
            status: "new",
            videoUrl: `https://video.twimg.com/${c.id}.mp4`,
            score: 1000,
            suggestedPhrase: "Esse robô dobra roupa sozinho em segundos",
            sourcePlatform: "x",
            title: `OpenAI demo ${c.id}`,
            author: "@OpenAI",
          }
        : null;
    }
  );
  mockResolvePhrase.mockImplementation(async (c: { suggestedPhrase: string }) => c.suggestedPhrase);
  mockClaim.mockImplementation(async (id: string, userId: string) => {
    const c = mundo.candidatos.find((x) => x.id === id && x.userId === userId && x.status === "new");
    if (!c) return false;
    c.status = "building";
    return true;
  });
  mockRelease.mockResolvedValue(undefined);
  mockAssembleTrigger.mockImplementation(async (p: (typeof montagens)[number]) => {
    montagens.push(p);
    return { id: `run-${p.candidateId}` };
  });
  mockAssemblePrint.mockResolvedValue({ id: "run-print" });
  mockEnqueueContent.mockResolvedValue({ id: "run-geracao" });
  mockFetchPrint.mockResolvedValue(null);
  mockFetchCarousel.mockResolvedValue(null);
  mockTelemetria.mockImplementation(
    async (r: { socialAccountId: string; slots: SlotRecord[]; skipReason?: string }) => {
      // A gravação leva um tempo (é o banco): só chega antes do fim do run o
      // que a task ESPERA — o resto pode se perder quando o run termina.
      const geracao = mundo.geracao;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (!mundo.gravaTelemetria || geracao !== mundo.geracao) return;
      mundo.cabecalhos.push({ socialAccountId: r.socialAccountId, skipReason: r.skipReason ?? null });
      for (const s of r.slots) {
        mundo.telemetria.push({
          socialAccountId: r.socialAccountId,
          scheduledFor: s.scheduledFor,
          laneUsed: s.laneUsed,
          emptyReason: s.emptyReason ?? null,
          createdAt: new Date(),
        });
      }
    }
  );
});

afterEach(() => {
  expect(inesperadas, "consulta fora do roteiro").toEqual([]);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ═════════════════════════════════════════════════════════════════════════
// As regras puras (daily-guard-core.ts)
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — slotsParaRepor: postsPerDay − posts de hoje − candidatos em montagem", () => {
  it.each<[string, Parameters<typeof slotsParaRepor>[0], number]>([
    ["dia vazio", { postsPerDay: 3, postsDeHoje: 0, emMontagem: 0 }, 3],
    ["1 post de hoje", { postsPerDay: 3, postsDeHoje: 1, emMontagem: 0 }, 2],
    ["1 post e 1 em montagem (a montagem conta como post do dia)", { postsPerDay: 3, postsDeHoje: 1, emMontagem: 1 }, 1],
    ["dia completo", { postsPerDay: 3, postsDeHoje: 3, emMontagem: 0 }, 0],
    ["mais posts do que o pedido (post manual): nunca negativo", { postsPerDay: 3, postsDeHoje: 4, emMontagem: 1 }, 0],
    ["postsPerDay acima do teto do produto vale o teto (3, como no planejamento)", { postsPerDay: 7, postsDeHoje: 0, emMontagem: 0 }, 3],
    ["postsPerDay ausente vale 1 (o default do planejamento)", { postsPerDay: null, postsDeHoje: 0, emMontagem: 0 }, 1],
    ["postsPerDay 0 vale 1 (o planejamento também nunca planeja zero)", { postsPerDay: 0, postsDeHoje: 0, emMontagem: 0 }, 1],
    ["contagens negativas (dado torto) não abrem vaga a mais", { postsPerDay: 2, postsDeHoje: -1, emMontagem: -1 }, 2],
  ])("%s", (_caso, entrada, esperado) => {
    expect(slotsParaRepor(entrada)).toBe(esperado);
  });
});

describe("Fase 14 (1f) — telemetria sem unicidade por janela: vale o último estado, com 30 min de tolerância", () => {
  const linha = (scheduledFor: Date, laneUsed: string | null, createdAt: Date): RegistroDeSlot => ({
    scheduledFor,
    laneUsed,
    createdAt,
  });

  it("ultimoRegistroDaJanela: a linha mais recente a menos de 30 min da janela (o jitter muda o horário de uma execução para a outra)", () => {
    const registros = [
      linha(brt(17, 54), "vazio", brt(6, 0)),
      linha(brt(18, 7), "tweet-reel", brt(13, 30)),
      linha(brt(21, 3), "vazio", brt(16, 30)),
    ];
    expect(ultimoRegistroDaJanela(registros, J18)?.laneUsed).toBe("tweet-reel");
    expect(ultimoRegistroDaJanela(registros, J21)?.laneUsed).toBe("vazio");
    expect(ultimoRegistroDaJanela(registros, J15)).toBeNull();
    // A borda: exatamente 30 min não é a mesma janela.
    expect(JANELA_TOLERANCIA_MS).toBe(30 * MIN);
    expect(ultimoRegistroDaJanela([linha(brt(18, 30), "tweet-reel", brt(6))], J18)).toBeNull();
    expect(ultimoRegistroDaJanela([linha(brt(18, 29), "tweet-reel", brt(6))], J18)).not.toBeNull();
  });

  it("no empate de horário de gravação vale a linha que veio depois", () => {
    const registros = [linha(J18, "vazio", brt(6)), linha(J18, "tweet-reel", brt(6))];
    expect(ultimoRegistroDaJanela(registros, J18)?.laneUsed).toBe("tweet-reel");
  });

  it("janelasReservadasPorMontagem: sem montagem em andamento nada fica reservado — janela servida e sem post é montagem que falhou", () => {
    expect(
      janelasReservadasPorMontagem({
        janelasLivres: [J18, J21],
        registros: [linha(J18, "tweet-reel", brt(13))],
        emMontagem: 0,
      })
    ).toEqual([]);
  });

  it("com montagem: a janela cujo ÚLTIMO estado é uma lane que serve fica reservada — a de antes, 'vazio', não", () => {
    const registros = [
      linha(J18, "vazio", brt(6)),
      linha(J18, "tweet-reel", brt(13)),
      linha(J21, "tweet-reel", brt(6)),
      linha(J21, "vazio", brt(13)),
    ];
    expect(janelasReservadasPorMontagem({ janelasLivres: [J18, J21], registros, emMontagem: 1 })).toEqual([J18]);
  });

  it("com montagem e mais janelas servidas do que montagens: reserva todas (não dá para saber qual falhou — na dúvida a janela espera)", () => {
    const registros = [linha(J18, "tweet-reel", brt(13)), linha(J21, "tweet-reel", brt(13))];
    expect(janelasReservadasPorMontagem({ janelasLivres: [J21, J18], registros, emMontagem: 1 })).toEqual([J18, J21]);
  });

  it("montagem sem janela conhecida (painel, ou telemetria que não chegou): reserva as primeiras janelas livres, uma por montagem", () => {
    expect(janelasReservadasPorMontagem({ janelasLivres: [J21, J15, J18], registros: [], emMontagem: 2 })).toEqual([J15, J18]);
    // Junto com a da telemetria: a conhecida + a primeira das outras.
    expect(
      janelasReservadasPorMontagem({
        janelasLivres: [J15, J18, J21],
        registros: [linha(J21, "tweet-reel", brt(13))],
        emMontagem: 2,
      })
    ).toEqual([J15, J21]);
  });

  it("'slot-ocupado' e 'vazio' não reservam; lanes que servem: tweet-reel, tweet-print, carousel-radar e geracao-normal", () => {
    for (const lane of ["slot-ocupado", "vazio", null]) {
      expect(
        janelasReservadasPorMontagem({ janelasLivres: [J18, J21], registros: [linha(J21, lane, brt(13))], emMontagem: 1 })
      ).toEqual([J18]);
    }
    for (const lane of ["tweet-reel", "tweet-print", "carousel-radar", "geracao-normal"]) {
      expect(
        janelasReservadasPorMontagem({ janelasLivres: [J18, J21], registros: [linha(J21, lane, brt(13))], emMontagem: 1 })
      ).toEqual([J21]);
    }
  });
});

// ═════════════════════════════════════════════════════════════════════════
// O planejamento — task de verdade, banco de mentira
// ═════════════════════════════════════════════════════════════════════════

describe("Fase 14 (1f) — (a) sem payload o planejamento é o de sempre", () => {
  beforeEach(() => {
    mundo.contas = [contaDoDono(), contaDoCliente()];
    mundo.candidatos = candidatos("a");
  });

  it("todas as contas, nenhuma consulta nova e o resultado de antes", async () => {
    for (const payload of [undefined, {}]) {
      executar.mockClear();
      mockTelemetria.mockClear();
      const resultado = await planejar(payload);
      expect(resultado).toEqual({ accountsProcessed: 2, enqueued: expect.any(Number), skipped: 0, skippedNoPlan: 0 });
      const feitas = consultas().map((c) => c.sql);
      // A consulta de contas não filtra usuário.
      expect(feitas[0]).toMatch(/^select .* from "social_accounts" where \("social_accounts"\."is_active" = \$1 and "social_accounts"\."platform" = \$2\)$/);
      expect(consultas()[0].params).toEqual([true, "instagram"]);
      // As consultas de sempre: contas, assinaturas, formatos recentes e, por conta, as janelas ocupadas.
      const deSempre = [
        /^select .* from "social_accounts" /,
        /^select "user_id", "status", "trial_ends_at", "plan" from "subscriptions" /,
        /^select "social_account_id", "format" from "publications" /,
        /^select "scheduled_for" from "publications" /,
        /^select "scheduled_for" from "publications" /,
      ];
      expect(feitas).toHaveLength(deSempre.length);
      deSempre.forEach((padrao, i) => expect(feitas[i]).toMatch(padrao));
      expect(feitas.some((s) => /count\(\*\)|enqueue_run_slots/.test(s))).toBe(false);
      // As duas contas planejaram o dia inteiro (15h, 18h e 21h do dono).
      expect(telemetrias().map((t) => t.socialAccountId).sort()).toEqual([CONTA_CLIENTE, CONTA_DONO].sort());
    }
  });

  it("o índice do slot no picker reinicia em 0 (o de sempre) e o teto é o RADAR_MAX_REELS_PER_RUN — mesmo com post de hoje", async () => {
    mundo.contas = [contaDoDono()];
    mundo.candidatos = candidatos("a", "b", "c");
    mundo.posts = [post(brt(10))];
    await planejar();
    expect(indicesDoPicker).toEqual([0, 1, 2]);
    expect(horarios()).toEqual(["15:00", "18:00", "21:00"]);
  });

  it("a casca do cron (09:00 UTC) chama o planejamento sem somenteUserId", async () => {
    const casca = enqueueForActiveAccountsTask as unknown as { cron: string; run: () => Promise<unknown> };
    expect(casca.cron).toBe("0 9 * * *");
    const trabalho = enqueueForActiveAccountsRunTask as unknown as { triggerAndWait: ReturnType<typeof vi.fn> };
    trabalho.triggerAndWait.mockReturnValue({ unwrap: async () => ({ enqueued: 0 }) });
    await casca.run();
    expect(trabalho.triggerAndWait).toHaveBeenCalledWith({});
  });

  it("o planejamento roda UM por vez (fila própria): reposições quase juntas entram em fila", () => {
    expect(enqueueForActiveAccountsRunTask as unknown as Record<string, unknown>).toMatchObject({
      id: "enqueue-for-active-accounts-run",
      queue: { concurrencyLimit: 1 },
    });
  });
});

describe("Fase 14 (1f) — (b) com { somenteUserId } nenhuma outra conta é lida nem alterada", () => {
  beforeEach(() => {
    mundo.contas = [contaDoDono(), contaDoCliente()];
    mundo.candidatos = [...candidatos("a", "b"), { id: "do-cliente", userId: CLIENTE, status: "new" }];
  });

  it("dono: a consulta de contas filtra o usuário, e nada do cliente é lido, montado nem gravado", async () => {
    const resultado = await repor();
    expect(resultado).toMatchObject({ accountsProcessed: 1, enqueued: 2, reposicao: "dono" });
    const [contas] = consultas();
    expect(contas.sql).toMatch(/"social_accounts"\."user_id" = \$3\)$/);
    expect(contas.params).toEqual([true, "instagram", DONO]);
    for (const c of consultas()) {
      expect(c.params).not.toContain(CLIENTE);
      expect(c.params).not.toContain(CONTA_CLIENTE);
    }
    expect(montagens.every((m) => m.userId === DONO && m.socialAccountId === CONTA_DONO)).toBe(true);
    expect(mundo.candidatos.find((c) => c.id === "do-cliente")!.status).toBe("new");
    expect(telemetrias().map((t) => t.socialAccountId)).toEqual([CONTA_DONO]);
    expect(mockEnqueueContent).not.toHaveBeenCalled();
    for (const chamada of [...mockSupply.mock.calls, ...mockFetchCandidate.mock.calls]) {
      expect(chamada[0]).toBe(DONO);
    }
  });

  it.each<[string, () => void, unknown]>([
    ["usuário que não é o dono (conta de cliente)", () => {}, { somenteUserId: CLIENTE }],
    ["dono com X_TRENDS_ONLY=off", () => vi.stubEnv("X_TRENDS_ONLY", "off"), { somenteUserId: DONO }],
    ["sem dono do radar (VIRAL_RADAR_USER_ID vazio)", () => vi.stubEnv("VIRAL_RADAR_USER_ID", ""), { somenteUserId: DONO }],
    ["somenteUserId vazio", () => {}, { somenteUserId: "  " }],
    ["somenteUserId que não é texto", () => {}, { somenteUserId: 42 }],
  ])("%s: nada é lido, montado nem gravado — e não há comportamento novo", async (_caso, preparar, payload) => {
    preparar();
    const resultado = await planejar(payload);
    expect(resultado).toEqual({ accountsProcessed: 0, enqueued: 0, skipped: 0, skippedNoPlan: 0, reposicao: "recusada" });
    expect(executar).not.toHaveBeenCalled();
    expect(mockSupply).not.toHaveBeenCalled();
    expect(mockClaim).not.toHaveBeenCalled();
    expect(mockAssembleTrigger).not.toHaveBeenCalled();
    expect(mockEnqueueContent).not.toHaveBeenCalled();
    expect(mockTelemetria).not.toHaveBeenCalled();
    expect(mundo.candidatos.every((c) => c.status === "new")).toBe(true);
  });

  it("o dono no regime, mas sem conta Instagram ativa: lê só a consulta de contas (com o filtro) e sai", async () => {
    mundo.contas = [contaDoDono({ isActive: false }), contaDoCliente()];
    expect(await repor()).toMatchObject({ accountsProcessed: 0, enqueued: 0 });
    expect(consultas()).toHaveLength(1);
    expect(consultas()[0].params).toEqual([true, "instagram", DONO]);
  });
});

describe("Fase 14 (1f) — reposição: quanto falta, em que janela e com que índice", () => {
  it("põe só o que falta no dia, nas janelas livres, e espera a própria telemetria", async () => {
    mundo.candidatos = candidatos("a", "b", "c");
    mundo.posts = [post(J15)];
    const resultado = await repor();
    expect(resultado).toMatchObject({ enqueued: 2, reposicao: "dono" });
    expect(horarios()).toEqual(["18:00", "21:00"]);
    // A conta mandou 'approved' (modo auto) com o horário da janela.
    expect(mockAssembleTrigger.mock.calls[0][0]).toMatchObject({ requestedStatus: "approved", scheduledFor: J18.toISOString() });
    // O terceiro candidato fica na fila: o dia tem 3 posts.
    expect(mundo.candidatos.map((c) => c.status)).toEqual(["building", "building", "new"]);
    // A telemetria foi gravada (e esperada): 15h ocupada, 18h e 21h servidas.
    const [t] = telemetrias();
    expect(t.slots.map((s) => s.laneUsed)).toEqual(["slot-ocupado", "tweet-reel", "tweet-reel"]);
  });

  it("a reposição só termina depois de a telemetria chegar ao banco (é por ela que a reposição seguinte acha as montagens)", async () => {
    mundo.candidatos = candidatos("a");
    await repor();
    expect(mundo.telemetria.map((t) => t.laneUsed)).toEqual(["tweet-reel", "vazio", "vazio"]);
  });

  it("o índice do slot no picker é posts de hoje + montagens + reels desta execução (o de exploração é só o 1º do dia)", async () => {
    mundo.candidatos = [...candidatos("a", "b"), { id: "x", userId: DONO, status: "building" }];
    mundo.posts = [post(brt(10))];
    await repor();
    // 1 post + 1 em montagem → vaga 1; o índice começa em 2.
    expect(indicesDoPicker).toEqual([2]);
    expect(montagens).toHaveLength(1);
  });

  it("dia completo: não lê o suprimento, não monta nada e grava o porquê", async () => {
    mundo.candidatos = candidatos("a");
    mundo.posts = [post(J15), post(J18, { status: "published" }), post(J21)];
    expect(await repor()).toMatchObject({ enqueued: 0 });
    expect(mockSupply).not.toHaveBeenCalled();
    expect(mockFetchCandidate).not.toHaveBeenCalled();
    expect(telemetrias()).toEqual([
      expect.objectContaining({
        socialAccountId: CONTA_DONO,
        slots: [],
        skipReason: "Fase 14 (1f): reposição sem vaga — o dia já tem 3 post(s) e 0 em montagem (3 por dia)",
      }),
    ]);
  });

  it("'posts de hoje' é o padrão do M-138: pending, approved, publishing e published do dia de Brasília — sem texto do Threads, sem o que falhou e sem amanhã", async () => {
    mundo.candidatos = candidatos("a", "b", "c");
    mundo.posts = [
      post(brt(9), { status: "published" }),
      post(brt(10), { status: "failed" }),
      post(brt(11), { status: "rejected" }),
      post(brt(12), { format: "text", status: "published" }),
      post(new Date(J15.getTime() + 24 * HORA)),
      post(new Date(brt(0).getTime() - MIN), { status: "published" }),
    ];
    await repor();
    // Só o das 9h conta: vagas = 3 − 1.
    expect(montagens).toHaveLength(2);
    const contagem = consultas().find((c) => c.sql.startsWith('select count(*)::int from "publications" '))!;
    expect(contagem.params.slice(0, 6)).toEqual([CONTA_DONO, "pending", "approved", "publishing", "published", "text"]);
    expect(new Date(String(contagem.params[6])).getTime()).toBe(brt(0).getTime());
    expect(new Date(String(contagem.params[7])).getTime()).toBe(brt(0).getTime() + 24 * HORA);
  });

  it("RADAR_MAX_REELS_PER_RUN vale por execução: com teto 1 a reposição põe 1 de cada vez, e o dia ainda fecha em postsPerDay", async () => {
    vi.stubEnv("RADAR_MAX_REELS_PER_RUN", "1");
    mundo.candidatos = candidatos("a", "b", "c", "d");
    await repor();
    expect(horarios()).toEqual(["15:00"]);
    concluirMontagem("a");
    vi.setSystemTime(brt(13, 40));
    await repor();
    concluirMontagem("b");
    vi.setSystemTime(brt(13, 50));
    await repor();
    concluirMontagem("c");
    vi.setSystemTime(brt(14, 0));
    await repor();
    expect(horarios()).toEqual(["15:00", "18:00", "21:00"]);
    expect(mundo.candidatos.find((c) => c.id === "d")!.status).toBe("new");
  });

  it("falha ao medir o dia: a conta é pulada nesta reposição (sem medir não há como garantir o teto) e o motivo fica gravado", async () => {
    mundo.candidatos = candidatos("a");
    mundo.falhaNaMedicao = true;
    expect(await repor()).toMatchObject({ enqueued: 0, skipped: 1 });
    expect(mockClaim).not.toHaveBeenCalled();
    expect(telemetrias()[0].skipReason).toMatch(/^Fase 14 \(1f\): reposição pulada — falha ao medir o dia/);
  });
});

describe("Fase 14 (1f) — (c) duas reposições quase juntas: nunca a mesma janela duas vezes, nunca acima de postsPerDay", () => {
  // As duas reposições do fim do dia: a da varredura das 22:30 UTC e a do
  // fechamento das 23:00 — aqui à tarde, com as três janelas pela frente. O
  // planejamento roda um por vez (fila própria), então a segunda começa
  // depois da primeira, com as montagens dela ainda em andamento.
  const segundaReposicao = async (aos = 1) => {
    vi.setSystemTime(brt(13, 30 + aos));
    return repor();
  };

  it("montagens da primeira ainda em andamento: a segunda conta as montagens e não põe nada além de postsPerDay", async () => {
    mundo.candidatos = candidatos("a", "b", "c", "d");
    mundo.posts = [post(J15)];
    await repor();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    // Chegou material novo, mas o dia já está cheio (1 post + 2 montagens).
    await segundaReposicao();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    expect(mundo.candidatos.filter((c) => c.status === "building")).toHaveLength(2);
    expect(telemetrias()[1].skipReason).toMatch(/o dia já tem 1 post\(s\) e 2 em montagem/);
  });

  it("a janela da montagem em andamento fica reservada pela telemetria: o candidato novo vai para a OUTRA janela", async () => {
    mundo.candidatos = candidatos("a");
    mundo.posts = [post(J15)];
    await repor();
    expect(horarios()).toEqual(["18:00"]);
    // Nova varredura trouxe o candidato "b"; "a" ainda está montando (sem post).
    mundo.candidatos.push(...candidatos("b"));
    await segundaReposicao();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    const segunda = telemetrias()[1];
    expect(segunda.slots.map((s) => [s.laneUsed, s.emptyReason ?? null])).toEqual([
      ["slot-ocupado", "janela já ocupada por post agendado (M-138)"],
      ["slot-ocupado", "Fase 14 (1f): janela reservada por candidato em montagem (a publicação ainda não existe)"],
      ["tweet-reel", null],
    ]);
  });

  it("a janela servida que NÃO é a primeira livre (o 1º slot ficou vazio) também fica reservada — não só a primeira", async () => {
    // Na janela das 15h a frase do candidato não veio (o juiz caiu): o slot
    // fica vazio e o candidato segue 'new'. Nas 18h a frase vem e ele monta;
    // nas 21h monta o outro.
    mundo.candidatos = candidatos("a", "b");
    mockResolvePhrase.mockImplementationOnce(async () => null);
    await repor();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    // As duas montando, 15h livre. Chega "c": a reposição seguinte não pode
    // usar 18h nem 21h — só a 15h. (Reservar "as primeiras janelas livres",
    // sem a telemetria, poria "c" às 21h, junto com "b".)
    mundo.candidatos.push(...candidatos("c"));
    await segundaReposicao();
    expect(horarios()).toEqual(["18:00", "21:00", "15:00"]);
  });

  it("a reserva gravada por uma reposição continua valendo na seguinte, enquanto a montagem não termina", async () => {
    mundo.candidatos = candidatos("a", "b");
    mundo.posts = [post(J15)];
    await repor();
    falharMontagem("a");
    // 2ª: 18h e 21h reservadas (gravadas como reserva, não mais como 'tweet-reel').
    mundo.candidatos.push(...candidatos("c"));
    await segundaReposicao();
    expect(telemetrias()[1].slots.map((s) => s.emptyReason)).toEqual([
      "janela já ocupada por post agendado (M-138)",
      "Fase 14 (1f): janela reservada por candidato em montagem (a publicação ainda não existe)",
      "Fase 14 (1f): janela reservada por candidato em montagem (a publicação ainda não existe)",
    ]);
    // 3ª, com "b" ainda montando: o último estado das duas é a reserva — nada vai para 21h.
    await segundaReposicao(2);
    expect(horarios()).toEqual(["18:00", "21:00"]);
  });

  it("uma montagem falhou rápido e a outra segue: as duas janelas esperam (na dúvida, nunca dois posts na mesma janela)", async () => {
    mundo.candidatos = candidatos("a", "b");
    mundo.posts = [post(J15)];
    await repor();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    falharMontagem("a");
    mundo.candidatos.push(...candidatos("c"));
    await segundaReposicao();
    // 1 post + 1 em montagem → vaga 1, mas 18h e 21h estão servidas na telemetria.
    expect(horarios()).toEqual(["18:00", "21:00"]);
    // Quando "b" termina, a janela de "a" (18h) volta a ser reposta.
    concluirMontagem("b");
    await segundaReposicao(2);
    expect(horarios()).toEqual(["18:00", "21:00", "18:00"]);
    expect(mundo.candidatos.find((c) => c.id === "c")!.status).toBe("building");
  });

  it("sem a telemetria (gravação perdida): a montagem em andamento reserva a primeira janela livre", async () => {
    mundo.gravaTelemetria = false;
    mundo.candidatos = candidatos("a");
    mundo.posts = [post(J15)];
    await repor();
    mundo.candidatos.push(...candidatos("b"));
    await segundaReposicao();
    expect(horarios()).toEqual(["18:00", "21:00"]);
  });

  it("leitura da telemetria falhando: avisa, reserva a primeira janela livre e segue", async () => {
    mundo.candidatos = candidatos("a");
    mundo.posts = [post(J15)];
    await repor();
    mundo.candidatos.push(...candidatos("b"));
    mundo.falhaNaTelemetria = true;
    await segundaReposicao();
    expect(horarios()).toEqual(["18:00", "21:00"]);
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("telemetria do dia indisponível"),
      expect.objectContaining({ socialAccountId: CONTA_DONO })
    );
  });

  it("montagens concluídas entre as duas: a segunda vê os posts e não repete janela", async () => {
    mundo.candidatos = candidatos("a", "b");
    await repor();
    expect(horarios()).toEqual(["15:00", "18:00"]);
    concluirMontagem("a");
    concluirMontagem("b");
    mundo.candidatos.push(...candidatos("c", "d"));
    await segundaReposicao();
    expect(horarios()).toEqual(["15:00", "18:00", "21:00"]);
    expect(mundo.candidatos.find((c) => c.id === "d")!.status).toBe("new");
  });

  it("um dia inteiro de reposições (1 candidato novo por varredura, montagens que terminam, falham ou atrasam): nenhuma janela com dois posts e nunca mais que postsPerDay", async () => {
    const reposicoes = [brt(9, 32), brt(13, 32), brt(13, 33), brt(16, 32), brt(19, 32), brt(20, 1)];
    let n = 0;
    for (const [i, quando] of reposicoes.entries()) {
      vi.setSystemTime(quando);
      mundo.candidatos.push(...candidatos(`novo-${n++}`));
      await repor();
      // Uma montagem termina, outra falha, outra atrasa — em rodízio.
      const emAndamento = mundo.candidatos.filter((c) => c.status === "building");
      if (emAndamento[0] && i % 3 === 0) concluirMontagem(emAndamento[0].id);
      if (emAndamento[0] && i % 3 === 1) falharMontagem(emAndamento[0].id);
    }
    // As montagens que falharam não viraram post (e a janela delas pôde ser
    // reposta): o dia tem os posts concluídos + os em andamento.
    const vivas = montagens.filter(
      (m) => mundo.candidatos.find((c) => c.id === m.candidateId)?.status !== "failed"
    );
    const noDia = mundo.posts.length + mundo.candidatos.filter((c) => c.status === "building").length;
    expect(noDia).toBe(vivas.length);
    expect(noDia).toBeLessThanOrEqual(3);
    const janelas = vivas.map((m) => new Date(m.scheduledFor).getTime());
    for (let i = 0; i < janelas.length; i++) {
      for (let j = i + 1; j < janelas.length; j++) {
        expect(Math.abs(janelas[i] - janelas[j])).toBeGreaterThanOrEqual(30 * MIN);
      }
    }
    // E o dia andou: houve reposição depois da primeira.
    expect(new Set(montagens.map((m) => m.candidateId)).size).toBeGreaterThan(1);
  });
});

describe("Fase 14 (1f) — (d) a reposição não despeja posts: próxima janela de pico, 45 min à frente, 30 min longe de outro post", () => {
  /** Todo post do dia (os que existiam e os repostos), em ms. */
  const todosOsPosts = () => [
    ...mundo.posts.map((p) => p.scheduledFor.getTime()),
    ...montagens.map((m) => new Date(m.scheduledFor).getTime()),
  ];

  it("13:30 com o dia vazio: os três picos do nicho (15h, 18h, 21h), horas de distância entre si", async () => {
    mundo.candidatos = candidatos("a", "b", "c");
    await repor();
    expect(horarios()).toEqual(["15:00", "18:00", "21:00"]);
    for (const m of montagens) {
      expect(new Date(m.scheduledFor).getTime() - Date.now()).toBeGreaterThanOrEqual(45 * MIN);
    }
  });

  it("post do dono já agendado perto de um pico (18h10): aquela janela não recebe outro — os outros vão para 15h e 21h", async () => {
    mundo.candidatos = candidatos("a", "b", "c");
    mundo.posts = [post(brt(18, 10))];
    await repor();
    expect(horarios()).toEqual(["15:00", "21:00"]);
    const ts = todosOsPosts().sort((a, b) => a - b);
    for (let i = 1; i < ts.length; i++) expect(ts[i] - ts[i - 1]).toBeGreaterThanOrEqual(30 * MIN);
  });

  it("19:30 (varredura das 22:30 UTC): só a janela das 21h ainda serve, mesmo com 3 vagas", async () => {
    vi.setSystemTime(brt(19, 30));
    mundo.candidatos = candidatos("a", "b", "c");
    await repor();
    expect(horarios()).toEqual(["21:00"]);
  });

  it("20:00 (fechamento da guarda): a das 21h ainda serve (passa dos 45 min de antecedência)", async () => {
    vi.setSystemTime(brt(20, 0));
    mundo.candidatos = candidatos("a");
    await repor();
    expect(horarios()).toEqual(["21:00"]);
  });

  it("22:30 (varredura das 01:30 UTC): nenhuma janela de hoje sobrou — nada é montado e o motivo é gravado", async () => {
    vi.setSystemTime(brt(22, 30));
    mundo.candidatos = candidatos("a");
    await repor();
    expect(montagens).toEqual([]);
    expect(telemetrias()[0].skipReason).toBe("todas as janelas do dia já passaram ou agenda vazia");
  });

  it("horários fixos colados (18h e 18h15): a reposição põe um e deixa o outro — nunca dois posts a menos de 30 min", async () => {
    mundo.contas = [contaDoDono({ scheduleTimes: JSON.stringify(["18:00", "18:15"]), postsPerDay: 2 })];
    mundo.candidatos = candidatos("a", "b");
    await repor();
    expect(horarios()).toEqual(["18:00"]);
    expect(telemetrias()[0].slots.map((s) => s.laneUsed)).toEqual(["tweet-reel", "slot-ocupado"]);
  });
});

describe("Fase 14 (1f) — (e) sem candidato nada é montado e o motivo fica gravado", () => {
  it("o slot vazio do dono diz o que as regras do 1e tiraram da fila", async () => {
    mundo.foraDaFila = { idade: 2, legenda: 1, duracao: 0 };
    expect(await repor()).toMatchObject({ enqueued: 0 });
    expect(mockClaim).not.toHaveBeenCalled();
    expect(mockAssembleTrigger).not.toHaveBeenCalled();
    expect(mockEnqueueContent).not.toHaveBeenCalled();
    const [t] = telemetrias();
    expect(t.slots).toHaveLength(3);
    for (const s of t.slots) {
      expect(s.laneUsed).toBe("vazio");
      expect(s.emptyReason).toBe(
        "X_TRENDS_ONLY: sem tweet-reel do X de IA (M-239) — Fase 14 (1e) fora da fila automática (suprimento): " +
          "2 acima de 72 h de idade real, 1 com 3 ou mais falhas de legenda, 0 acima de 180 s"
      );
    }
  });

  it("o mesmo motivo no planejamento das 06:00 (sem payload) — e o cliente segue com o motivo de antes", async () => {
    mundo.contas = [contaDoDono(), contaDoCliente()];
    vi.stubEnv("PREGEN_PRODUCIBLE_CHECK", "on");
    await planejar();
    const doDono = telemetrias().find((t) => t.socialAccountId === CONTA_DONO)!;
    expect(doDono.slots[0].emptyReason).toMatch(/^X_TRENDS_ONLY: sem tweet-reel do X de IA \(M-239\) — Fase 14 \(1e\) fora da fila automática/);
    const doCliente = telemetrias().find((t) => t.socialAccountId === CONTA_CLIENTE)!;
    expect(doCliente.slots.every((s) => !/X_TRENDS_ONLY|Fase 14/.test(s.emptyReason ?? ""))).toBe(true);
    // O suprimento do cliente nem recebe o pedido da contagem.
    expect(mockSupply.mock.calls.find((c) => c[0] === CLIENTE)?.[1]).toBeUndefined();
  });

  it("motivoDoSlotVazioDoDono: teto de idade desligado aparece como 'sem teto'", () => {
    expect(
      motivoDoSlotVazioDoDono({ idade: 0, legenda: 0, duracao: 1 }, { idadeReal: true, idadeMaximaH: 0, ordemNova: "on" })
    ).toBe(
      "X_TRENDS_ONLY: sem tweet-reel do X de IA (M-239) — Fase 14 (1e) fora da fila automática (suprimento): " +
        "0 acima do teto de idade (sem teto), 0 com 3 ou mais falhas de legenda, 1 acima de 180 s"
    );
  });
});

describe("Fase 14 (revisão do 1f) — medida do dia sem brecha e telemetria esperada em toda saída", () => {
  it("a montagem que termina ENTRE as duas contagens nunca some das duas: a reposição não passa de postsPerDay", async () => {
    // Um post manual das 10h (conta no dia, mas não ocupa janela de pico) e
    // "a" montando para as 15h. A montagem de "a" grava o post e sai de
    // 'building' bem entre as duas contagens da reposição.
    mundo.candidatos = [{ id: "a", userId: DONO, status: "building" }, ...candidatos("b", "c")];
    mundo.posts = [post(brt(10), { status: "published" })];
    mundo.entreAsContagens = () => {
      mundo.posts.push(post(J15));
      mundo.candidatos.find((c) => c.id === "a")!.status = "used";
    };
    await repor();
    // Contando a montagem antes dos posts, "a" entra nas duas contas (o lado
    // seguro): nenhuma vaga nesta rodada. Na ordem inversa ele sumia das duas
    // e a reposição punha 18h e 21h — 4 posts num dia de 3.
    expect(mundo.posts.length + montagens.length).toBeLessThanOrEqual(3);
    expect(montagens).toEqual([]);
    // A vaga volta na rodada seguinte, já com a conta certa.
    vi.setSystemTime(brt(13, 31));
    await repor();
    expect(horarios()).toEqual(["18:00"]);
    expect(mundo.posts.length + montagens.length).toBe(3);
  });

  it.each<[string, () => void, string]>([
    [
      "22:30 de Brasília (varredura das 01:30 UTC): as janelas de hoje já passaram",
      () => vi.setSystemTime(brt(22, 30)),
      "todas as janelas do dia já passaram ou agenda vazia",
    ],
    [
      "fora dos dias da agenda (só fim de semana; 02/12/2026 é quarta)",
      () => {
        mundo.contas = [contaDoDono({ scheduleDays: JSON.stringify([0, 6]) })];
      },
      "fora dos dias da agenda",
    ],
  ])("saída antecipada da reposição — %s: o registro chega ao banco antes de o run terminar", async (_caso, preparar, motivo) => {
    preparar();
    mundo.candidatos = candidatos("a");
    await repor();
    expect(montagens).toEqual([]);
    expect(mundo.cabecalhos).toEqual([{ socialAccountId: CONTA_DONO, skipReason: motivo }]);
  });

  it("o planejamento de sempre (sem payload) segue sem esperar a gravação — nada muda para ele", async () => {
    vi.setSystemTime(brt(22, 30));
    await planejar();
    expect(telemetrias()[0].skipReason).toBe("todas as janelas do dia já passaram ou agenda vazia");
    // Disparada e não esperada: o run terminou antes de ela chegar ao banco.
    expect(mundo.cabecalhos).toEqual([]);
  });
});
