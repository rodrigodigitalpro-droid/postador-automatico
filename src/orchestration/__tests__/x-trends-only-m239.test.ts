// src/orchestration/__tests__/x-trends-only-m239.test.ts
//
// M-239 — conta do dono publica SÓ tweet-reel do X de tendência de IA
// (X_TRENDS_ONLY, default ON). Cobre:
//   • o helper puro (flag, dono, predicado de candidato, fila segurada);
//   • o picker do autopilot e a contagem de suprimento (MESMA régua);
//   • contrato estático dos cortes nos triggers (o guard existe ANTES das
//     lanes não-X e ANTES de qualquer chamada de IA; post-custom/enqueue-
//     content NÃO são tocados; schedules.task segue ≤ 9).
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// radar-autopilot importa o client Drizzle (lança sem DATABASE_URL).
vi.mock("../../db/client.js", () => ({ db: {} }));
vi.mock("../../intelligence/radar-phrase.js", () => ({
  judgeAndPhraseBatch: vi.fn(),
}));

import {
  xTrendsOnlyEnabled,
  isOwnerAccount,
  xTrendsOnlyFor,
  isXTrendCandidate,
  isTrustedXAuthor,
  xTrendsHoldSince,
  shouldHoldForXTrendsOnly,
  xTrendsSkipLine,
  hasStrongAiSignal,
  X_TRENDS_ONLY_SINCE_DEFAULT,
} from "../x-trends-only.js";
import {
  pickAutoRadarCandidate,
  summarizeRadarSupply,
} from "../../intelligence/radar-autopilot.js";
import {
  DEFAULT_X_WATCHLIST,
  X_WATCHLIST_BANCO,
} from "../../intelligence/x-watchlist.js";

const OWNER = "user-dono";
const ENV_DONO = { VIRAL_RADAR_USER_ID: ` ${OWNER} ` };

afterEach(() => {
  vi.unstubAllEnvs();
});

function cand(o: Record<string, unknown> = {}) {
  return {
    id: "c1",
    status: "new",
    videoUrl: "https://video.twimg.com/a.mp4",
    score: 100,
    suggestedPhrase: "frase de recontextualização com corpo suficiente aqui",
    sourcePlatform: "x",
    title: "OpenAI just dropped a new model and it is wild",
    author: "@someone",
    judgeNote: null,
    audienceMagnet: undefined as boolean | undefined,
    discoveredAt: undefined as Date | undefined,
    ...o,
  };
}

describe("M-239 — flag e identificação do dono", () => {
  it("default ON quando a env está ausente", () => {
    vi.stubEnv("X_TRENDS_ONLY", "");
    expect(xTrendsOnlyEnabled()).toBe(true);
  });

  it("X_TRENDS_ONLY=off desliga", () => {
    vi.stubEnv("X_TRENDS_ONLY", "off");
    expect(xTrendsOnlyEnabled()).toBe(false);
    expect(xTrendsOnlyFor(OWNER, ENV_DONO)).toBe(false);
  });

  it("dono = VIRAL_RADAR_USER_ID aparado; cliente nunca é dono", () => {
    expect(isOwnerAccount(OWNER, ENV_DONO)).toBe(true);
    expect(isOwnerAccount("cliente-1", ENV_DONO)).toBe(false);
    expect(isOwnerAccount(null, ENV_DONO)).toBe(false);
  });

  it("sem VIRAL_RADAR_USER_ID a flag não vale para ninguém", () => {
    vi.stubEnv("X_TRENDS_ONLY", "on");
    expect(xTrendsOnlyFor(OWNER, {})).toBe(false);
    expect(xTrendsOnlyFor(OWNER, { VIRAL_RADAR_USER_ID: "  " })).toBe(false);
  });

  it("flag ligada vale só para o dono", () => {
    vi.stubEnv("X_TRENDS_ONLY", "on");
    expect(xTrendsOnlyFor(OWNER, ENV_DONO)).toBe(true);
    expect(xTrendsOnlyFor("cliente-1", ENV_DONO)).toBe(false);
  });

  it("linha de log padronizada", () => {
    expect(xTrendsSkipLine("threads-texto")).toBe(
      "[x-trends-only] pulado: threads-texto"
    );
  });
});

describe("M-239 — isXTrendCandidate (X + vídeo + tema IA)", () => {
  it("aceita vídeo do X com sinal técnico de IA", () => {
    expect(isXTrendCandidate(cand())).toBe(true);
  });

  it("aceita autor da watchlist de IA mesmo sem termo no texto", () => {
    expect(
      isXTrendCandidate(cand({ title: "🤯 https://t.co/x", author: "@OpenAI" }))
    ).toBe(true);
  });

  it("recusa fontes não-X com vídeo (YouTube/Reddit/Bluesky/Mastodon)", () => {
    for (const sp of ["youtube", "reddit", "bluesky", "mastodon"]) {
      expect(isXTrendCandidate(cand({ sourcePlatform: sp }))).toBe(false);
    }
  });

  it("recusa 'x-text' e 'x' sem vídeo", () => {
    expect(isXTrendCandidate(cand({ sourcePlatform: "x-text" }))).toBe(false);
    expect(isXTrendCandidate(cand({ videoUrl: null }))).toBe(false);
  });

  it("revisão M-239: substring genérica não vira IA fora da watchlist", () => {
    for (const title of [
      "Tragedy at the stadium tonight",
      "Rapid flood hits the capital",
      "Heavyweight boxing knockout",
      "Breaking report from the garage fire",
      "Dragon festival parade",
      "Weight loss secret nobody tells you",
      "Fashion week runway moments",
    ]) {
      expect(isXTrendCandidate(cand({ title, author: "@randomuser" }))).toBe(false);
    }
  });

  it("revisão M-239: nome próprio / termo de IA por palavra inteira passa", () => {
    for (const title of [
      "OpenAI just dropped a new model",
      "Claude 4 writes a whole app",
      "Qwen3.8-Max beats everyone",
      "New AI video model is insane",
      "Sora 2 demo",
      "These chatbots are getting scary",
      "Inteligência artificial recria filme",
      "Fine-tuning on a laptop",
    ]) {
      expect(hasStrongAiSignal(title)).toBe(true);
    }
    expect(hasStrongAiSignal("he said it again in the rain")).toBe(false);
    expect(hasStrongAiSignal("")).toBe(false);
  });

  it("recusa vídeo do X sem tema de IA", () => {
    expect(
      isXTrendCandidate(
        cand({ title: "Golaço no último minuto da final", author: "@futebolbr" })
      )
    ).toBe(false);
  });
});

// Fase 14 (1b) — a watchlist ganhou um BANCO de contas (X_WATCHLIST_BANCO).
// Ele amplia o que a varredura LÊ, não em quem a régua CONFIA: só as sementes
// (DEFAULT_X_WATCHLIST) dispensam a prova de tema de IA.
describe("Fase 14 (1b) — conta do banco NÃO é autor confiável", () => {
  /** Post que só passa se o AUTOR for confiável: nenhum termo de IA no texto. */
  const SO_LINK = "🤯 https://t.co/x";
  const ROBO = "This robot just did a backflip on stage";

  it("semente passa só pelo autor; conta do banco, com o MESMO post, não passa", () => {
    for (const h of DEFAULT_X_WATCHLIST) {
      expect(isTrustedXAuthor(`@${h}`), h).toBe(true);
      expect(isXTrendCandidate(cand({ title: SO_LINK, author: `@${h}` })), h).toBe(true);
    }
    for (const h of X_WATCHLIST_BANCO) {
      expect(isTrustedXAuthor(`@${h}`), h).toBe(false);
      expect(isTrustedXAuthor(h.toUpperCase()), h).toBe(false);
      // O handle também não vale como sinal de IA (nem LumaLabsAI, nem aisearchio).
      expect(isXTrendCandidate(cand({ title: SO_LINK, author: `@${h}` })), h).toBe(false);
      expect(isXTrendCandidate(cand({ title: ROBO, author: `@${h}` })), h).toBe(false);
    }
  });

  it("o banco é outra lista: nenhuma conta dele está entre as sementes", () => {
    const sementes = new Set(DEFAULT_X_WATCHLIST.map((h) => h.toLowerCase()));
    expect(X_WATCHLIST_BANCO.filter((h) => sementes.has(h.toLowerCase()))).toEqual([]);
    expect(X_WATCHLIST_BANCO.length).toBeGreaterThan(0);
  });

  it("post de conta do banco passa quando o TEXTO traz sinal forte de IA", () => {
    for (const h of X_WATCHLIST_BANCO) {
      expect(
        isXTrendCandidate(
          cand({ title: "New AI video model turns one photo into a clip", author: `@${h}` })
        ),
        h
      ).toBe(true);
    }
  });

  it("isTrustedXAuthor: com ou sem @, sem diferenciar maiúsculas; vazio e nulo não são confiáveis", () => {
    expect(isTrustedXAuthor("@openai")).toBe(true);
    expect(isTrustedXAuthor("  GeminiApp ")).toBe(true);
    expect(isTrustedXAuthor("@OpenAI_fake")).toBe(false);
    expect(isTrustedXAuthor("")).toBe(false);
    expect(isTrustedXAuthor("@")).toBe(false);
    expect(isTrustedXAuthor(null)).toBe(false);
    expect(isTrustedXAuthor(undefined)).toBe(false);
  });

  const doBanco = cand({ id: "banco", author: "@TheHumanoidHub", title: ROBO, score: 90_000 });

  it("a premissa do caso: o post do banco não tem termo de IA", () => {
    expect(hasStrongAiSignal(`${doBanco.title} ${doBanco.author}`)).toBe(false);
  });

  it("conta de CLIENTE não muda: sem xTrendsOnly, o vídeo da conta do banco é um candidato como outro qualquer", () => {
    const r = pickAutoRadarCandidate([doBanco], [], 0, new Date());
    expect(r.candidate?.id).toBe("banco");
    expect(summarizeRadarSupply([doBanco])).toEqual({ comVideo: 1, xTextComFrase: 0 });
  });

  it("conta do DONO (xTrendsOnly): o mesmo vídeo não é elegível nem conta no estoque", () => {
    const r = pickAutoRadarCandidate([doBanco], [], 0, new Date(), [], null, {
      xTrendsOnly: true,
    });
    expect(r.candidate).toBeNull();
    expect(summarizeRadarSupply([doBanco], { xTrendsOnly: true })).toEqual({
      comVideo: 0,
      xTextComFrase: 0,
    });
    // Com tema de IA no texto, a mesma conta do banco entra na fila do dono.
    const comIa = { ...doBanco, id: "banco-ia", title: "OpenAI robot demo is wild" };
    expect(
      pickAutoRadarCandidate([doBanco, comIa], [], 0, new Date(), [], null, {
        xTrendsOnly: true,
      }).candidate?.id
    ).toBe("banco-ia");
  });
});

describe("M-239 — picker do autopilot sob X_TRENDS_ONLY", () => {
  const yt = cand({
    id: "yt",
    sourcePlatform: "youtube",
    videoUrl: null,
    score: 999_999,
    title: "ChatGPT insane AI demo",
  });
  const massaX = cand({
    id: "massa-x",
    score: 50_000,
    title: "Messi golaço na final",
    author: "@futebolbr",
    audienceMagnet: true,
  });
  const xIa = cand({ id: "x-ia", score: 100 });

  it("sem a opção: ranking antigo (YouTube de massa pode vencer)", () => {
    const r = pickAutoRadarCandidate([yt, xIa], [], 0, new Date());
    expect(r.candidate?.id).toBe("yt");
  });

  it("com xTrendsOnly: só vídeo do X de IA é elegível", () => {
    const r = pickAutoRadarCandidate(
      [yt, massaX, xIa],
      [],
      0,
      new Date(),
      [],
      null,
      { xTrendsOnly: true }
    );
    expect(r.candidate?.id).toBe("x-ia");
    // cota de massa M-190 desligada sob a flag
    expect(r.massTrack).toBe("desligado");
  });

  it("com xTrendsOnly e nenhum X de IA → null (slot fica vazio)", () => {
    const r = pickAutoRadarCandidate([yt, massaX], [], 0, new Date(), [], null, {
      xTrendsOnly: true,
    });
    expect(r.candidate).toBeNull();
  });
});

describe("M-239 — suprimento usa a MESMA régua do picker", () => {
  const vivos = [
    { sourcePlatform: "youtube", videoUrl: null, suggestedPhrase: null, title: "AI", author: null },
    { sourcePlatform: "reddit", videoUrl: "https://v.redd.it/a", suggestedPhrase: null, title: "AI", author: null },
    { sourcePlatform: "x", videoUrl: "https://video.twimg.com/a.mp4", suggestedPhrase: null, title: "new LLM benchmark", author: null },
    { sourcePlatform: "x", videoUrl: "https://video.twimg.com/b.mp4", suggestedPhrase: null, title: "Golaço", author: "@futebolbr" },
    { sourcePlatform: "x-text", videoUrl: null, suggestedPhrase: "frase", title: "GPT-5", author: null },
  ];

  it("sem a opção: contagem antiga", () => {
    expect(summarizeRadarSupply(vivos)).toEqual({ comVideo: 4, xTextComFrase: 1 });
  });

  it("com xTrendsOnly: só X+vídeo+IA, print zerado", () => {
    expect(summarizeRadarSupply(vivos, { xTrendsOnly: true })).toEqual({
      comVideo: 1,
      xTextComFrase: 0,
    });
  });
});

describe("M-239 — fila já aprovada do dono (segurar sem apagar)", () => {
  const since = new Date("2026-11-24T03:00:00Z");

  it("sem X_TRENDS_ONLY_SINCE → usa o instante padrão (segura sem passo extra)", () => {
    const hold = xTrendsHoldSince(ENV_DONO);
    expect(hold).toEqual({ ownerId: OWNER, since: new Date(X_TRENDS_ONLY_SINCE_DEFAULT) });
    expect(Number.isNaN(new Date(X_TRENDS_ONLY_SINCE_DEFAULT).getTime())).toBe(false);
    expect(xTrendsHoldSince({ ...ENV_DONO, X_TRENDS_ONLY_SINCE: "  " })).toEqual(hold);
  });

  it("sem dono definido → nada é segurado mesmo com o padrão", () => {
    expect(xTrendsHoldSince({})).toBeNull();
  });

  it("SINCE inválido → nada é segurado", () => {
    expect(
      xTrendsHoldSince({ ...ENV_DONO, X_TRENDS_ONLY_SINCE: "ontem" })
    ).toBeNull();
  });

  it("flag off → nada é segurado", () => {
    vi.stubEnv("X_TRENDS_ONLY", "off");
    expect(
      xTrendsHoldSince({ ...ENV_DONO, X_TRENDS_ONLY_SINCE: since.toISOString() })
    ).toBeNull();
  });

  it("segura só não-X do dono criado antes do SINCE", () => {
    const hold = xTrendsHoldSince({
      ...ENV_DONO,
      X_TRENDS_ONLY_SINCE: since.toISOString(),
    });
    expect(hold).toEqual({ ownerId: OWNER, since });
    const antes = new Date(since.getTime() - 1);
    const depois = new Date(since.getTime() + 1);
    // sobra de lane automática → segura
    expect(
      shouldHoldForXTrendsOnly({ userId: OWNER, createdAt: antes, linkedToXCandidate: false }, hold)
    ).toBe(true);
    // tweet-reel do X → publica
    expect(
      shouldHoldForXTrendsOnly({ userId: OWNER, createdAt: antes, linkedToXCandidate: true }, hold)
    ).toBe(false);
    // criado depois da virada (só pode ser manual) → publica
    expect(
      shouldHoldForXTrendsOnly({ userId: OWNER, createdAt: depois, linkedToXCandidate: false }, hold)
    ).toBe(false);
    // cliente → publica
    expect(
      shouldHoldForXTrendsOnly({ userId: "cliente-1", createdAt: antes, linkedToXCandidate: false }, hold)
    ).toBe(false);
  });
});

// ── Contrato estático dos cortes (lê o código de verdade) ────────────────────
const RAIZ = process.cwd();
const ler = (rel: string) => readFileSync(join(RAIZ, rel), "utf8");

describe("M-239 — contrato estático dos cortes", () => {
  it("enqueue-for-active-accounts: guard xOnly depois do tweet-reel e ANTES de print/carrossel/geração", () => {
    const src = ler("trigger/enqueue-for-active-accounts.ts");
    expect(src).toContain("const xOnly = xTrendsOnlyFor(account.userId)");
    expect(src).toContain("xTrendsOnly: xOnly,");
    expect(src).toContain("tweetPrintLane: tweetPrintLaneEnabled() && !xOnly");
    const guard = src.indexOf("if (xOnly) {");
    const reel = src.indexOf("const usedRadar = await tryRadarAutopilotSlot(");
    const print = src.indexOf("const usedPrint = await tryRadarPrintSlot(");
    const carrossel = src.indexOf("const usedCarousel = await tryRadarCarouselSlot(");
    const geracao = src.indexOf("await enqueueContentTask.trigger(");
    expect(guard).toBeGreaterThan(reel);
    expect(guard).toBeLessThan(print);
    expect(guard).toBeLessThan(carrossel);
    expect(guard).toBeLessThan(geracao);
  });

  it("enqueue-threads-text: dono pulado ANTES da geração do texto", () => {
    const src = ler("trigger/enqueue-threads-text.ts");
    const guard = src.indexOf("if (xTrendsOnlyFor(account.userId))");
    const ia = src.indexOf("await generateThreadsTextPost(");
    expect(guard).toBeGreaterThan(0);
    expect(ia).toBeGreaterThan(guard);
  });

  it("discover-viral-clips: fontes não-X puladas e found filtrado sob xOnly", () => {
    const src = ler("trigger/discover-viral-clips.ts");
    expect(src).toContain("const xOnly = xTrendsOnlyFor(userId)");
    expect(src).toContain("allFound.filter((c) => isXTrendCandidate(c))");
    const juiz = src.indexOf("judgeAndPhraseBatch(", src.indexOf("const found"));
    expect(juiz).toBeGreaterThan(src.indexOf("const found"));
  });

  it("publish-approved: exclusão da fila segurada na reserva e na checagem do cron", () => {
    const src = ler("trigger/publish-approved.ts");
    expect(src).toContain("function xTrendsHoldExclusion()");
    // reserva (Passo 1) e checagem leve do cron (M-224) usam a exclusão
    expect(src).toMatch(/lte\(publications\.scheduledFor, now\)\s*\),\s*xTrendsHold\s*\)/);
    expect(src).toMatch(/xTrendsHoldExclusion\(\)\s*\)\s*\)\s*\)\s*\.limit\(1\)/);
  });

  it("caminhos manuais intactos: post-custom e enqueue-content não conhecem a flag", () => {
    expect(ler("trigger/post-custom.ts")).not.toMatch(/x-trends-only|X_TRENDS_ONLY/);
    expect(ler("trigger/enqueue-content.ts")).not.toMatch(/x-trends-only|X_TRENDS_ONLY/);
    expect(ler("trigger/regenerate-for-account.ts")).not.toMatch(/x-trends-only|X_TRENDS_ONLY/);
  });

  it("schedules.task continua ≤ 9", () => {
    const dir = join(RAIZ, "trigger");
    let n = 0;
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      n += (readFileSync(join(dir, f), "utf8").match(/schedules\.task\(/g) ?? []).length;
    }
    expect(n).toBeLessThanOrEqual(9);
  });

  it("daily-guard: estoque do dono sob a flag usa a régua do picker", () => {
    const src = ler("trigger/daily-guard.ts");
    expect(src).toContain("if (dono && xTrendsOnlyFor(dono))");
    expect(src).toContain("loadRadarSupply(dono, { xTrendsOnly: true })");
  });

  it(".env.example documenta só os nomes", () => {
    const env = ler(".env.example");
    expect(env).toMatch(/^# X_TRENDS_ONLY=on/m);
    expect(env).toMatch(/^# X_TRENDS_ONLY_SINCE=\s/m);
  });
});
