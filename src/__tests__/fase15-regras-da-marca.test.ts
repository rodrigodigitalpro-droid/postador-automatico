// Fase 15 — regras da marca para o robô (M-271 retratos, M-272 marcas,
// M-273 rótulo de IA). Especificação: .planning/phases/15-regras-da-marca-e-loop.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildSnapshotRows,
  dueCheckpoints,
  isInSnapshotWindow,
} from "../intelligence/metric-snapshots.js";
import { selectInsightsBatchPerAccount } from "../intelligence/insights-selection.js";
import {
  parseAiLabelReadback,
  youtubeAiLabelCheck,
  wantsAiLabel,
} from "../publish/ai-label.js";
import { parseYouTubeStats } from "../publish/youtube-client.js";
import { normalizePostMarks, radarSeedMarks } from "../brand/post-marks.js";
import { MetaApiClient } from "../publish/meta-client.js";
import { ThreadsApiClient } from "../publish/threads-client.js";

const H = 60 * 60 * 1000;
const NOW = new Date("2026-12-04T12:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * H);

describe("M-271 — marcos de 24 h e 7 d", () => {
  it("24 h vence entre 24 h e 48 h; 7 d entre 168 h e 216 h", () => {
    expect(dueCheckpoints(ago(23.9), NOW)).toEqual([]);
    expect(dueCheckpoints(ago(24), NOW)).toEqual(["24h"]);
    expect(dueCheckpoints(ago(30), NOW)).toEqual(["24h"]);
    expect(dueCheckpoints(ago(100), NOW)).toEqual([]);
    expect(dueCheckpoints(ago(168), NOW)).toEqual(["7d"]);
    expect(dueCheckpoints(ago(215.9), NOW)).toEqual(["7d"]);
  });

  it("passou da janela sem retrato: o marco fica perdido (nunca número atrasado)", () => {
    expect(dueCheckpoints(ago(48), NOW)).toEqual([]);
    expect(dueCheckpoints(ago(216), NOW)).toEqual([]);
    expect(dueCheckpoints(ago(400), NOW)).toEqual([]);
  });

  it("marco já gravado não vence de novo; sem data de publicação, nada", () => {
    expect(dueCheckpoints(ago(30), NOW, ["24h"])).toEqual([]);
    expect(dueCheckpoints(ago(170), NOW, new Set(["24h"] as const))).toEqual(["7d"]);
    expect(dueCheckpoints(null, NOW)).toEqual([]);
    expect(dueCheckpoints(new Date(NOW.getTime() + H), NOW)).toEqual([]);
  });

  it("monta a linha do retrato com a idade real e só o que a rede devolveu", () => {
    let n = 0;
    const rows = buildSnapshotRows({
      publicationId: "pub-1",
      platform: "instagram",
      publishedAt: ago(26.04),
      now: NOW,
      metrics: { reach: 500, views: 900, likes: 20, avgWatchMs: 6200 },
      newId: () => `id-${++n}`,
    });
    expect(rows).toEqual([
      {
        id: "id-1",
        publicationId: "pub-1",
        platform: "instagram",
        checkpoint: "24h",
        views: 900,
        reach: 500,
        likes: 20,
        comments: null,
        saves: null,
        shares: null,
        avgWatchMs: 6200,
        hoursAfterPublish: 26,
      },
    ]);
    expect(
      buildSnapshotRows({
        publicationId: "pub-1",
        platform: "threads",
        publishedAt: ago(60),
        now: NOW,
        metrics: {},
        newId: () => "x",
      })
    ).toEqual([]);
  });

  it("janela de marco para a seleção do lote", () => {
    expect(isInSnapshotWindow(ago(30), NOW)).toBe(true);
    expect(isInSnapshotWindow(ago(170), NOW)).toBe(true);
    expect(isInSnapshotWindow(ago(100), NOW)).toBe(false);
    expect(isInSnapshotWindow(null, NOW)).toBe(false);
  });

  it("post de 7 d com marco vencendo entra no lote mesmo fora da cota", () => {
    const items = [
      // 3 posts antigos nunca coletados ocupam a cota (1) antes do post de 7 d.
      { id: "velho-1", groupKey: "a", publishedAt: ago(300), metricsCollectedAt: null },
      { id: "velho-2", groupKey: "a", publishedAt: ago(310), metricsCollectedAt: null },
      { id: "sete-dias", groupKey: "a", publishedAt: ago(170), metricsCollectedAt: ago(1) },
    ];
    const without = selectInsightsBatchPerAccount(items, {
      now: NOW,
      perAccountLimit: 1,
    }).map((i) => i.id);
    expect(without).not.toContain("sete-dias");

    const withRule = selectInsightsBatchPerAccount(items, {
      now: NOW,
      perAccountLimit: 1,
      alwaysInclude: (i) => isInSnapshotWindow(i.publishedAt, NOW),
    }).map((i) => i.id);
    expect(withRule).toContain("sete-dias");
  });
});

describe("M-271/M-261 — números do Short (videos.list statistics)", () => {
  it("converte as strings da API em números", () => {
    expect(
      parseYouTubeStats({
        id: "v1",
        statistics: { viewCount: "1234", likeCount: "56", commentCount: "7" },
      })
    ).toEqual({ views: 1234, likes: 56, comments: 7 });
  });

  it("sem o bloco devolve null; campo ausente ou inválido vira null", () => {
    expect(parseYouTubeStats({ id: "v1" })).toBeNull();
    expect(
      parseYouTubeStats({ id: "v1", statistics: { viewCount: "abc" } })
    ).toEqual({ views: null, likes: null, comments: null });
  });
});

describe("M-273 — leitura de volta do rótulo de IA", () => {
  it("true → ok; false → falso; ausente ou erro → nao_verificavel", () => {
    expect(parseAiLabelReadback({ id: "1", is_ai_generated: true }, "is_ai_generated")).toBe("ok");
    expect(parseAiLabelReadback({ id: "1", is_ai_generated: false }, "is_ai_generated")).toBe("falso");
    expect(parseAiLabelReadback({ id: "1" }, "is_ai_generated")).toBe("nao_verificavel");
    expect(
      parseAiLabelReadback({ error: { code: 100, message: "nonexisting field" } }, "is_made_with_ai")
    ).toBe("nao_verificavel");
    expect(parseAiLabelReadback(null, "is_ai_generated")).toBe("nao_verificavel");
  });

  it("YouTube: containsSyntheticMedia", () => {
    expect(youtubeAiLabelCheck(true)).toBe("ok");
    expect(youtubeAiLabelCheck(false)).toBe("falso");
    expect(youtubeAiLabelCheck(null)).toBe("nao_verificavel");
  });

  describe("flag AI_LABEL_API", () => {
    afterEach(() => {
      delete process.env.AI_LABEL_API;
    });
    it("só pede rótulo com avatar; a flag desliga sem deploy", () => {
      expect(wantsAiLabel({ hasAiAvatar: true })).toBe(true);
      expect(wantsAiLabel({ hasAiAvatar: false })).toBe(false);
      expect(wantsAiLabel({})).toBe(false);
      process.env.AI_LABEL_API = "off";
      expect(wantsAiLabel({ hasAiAvatar: true })).toBe(false);
    });
  });
});

/** fetch falso que grava o corpo de cada POST e responde em sequência. */
function recordingFetch(responses: Array<{ ok: boolean; body: unknown }>) {
  const bodies: URLSearchParams[] = [];
  let i = 0;
  const fn = vi.fn(async (url: string, init?: { body?: unknown }) => {
    if (/fields=status/.test(url)) {
      return { ok: true, status: 200, json: async () => ({ status: "FINISHED", status_code: "FINISHED" }) } as Response;
    }
    bodies.push(init?.body as URLSearchParams);
    const r = responses[i] ?? responses[responses.length - 1];
    i++;
    return { ok: r.ok, status: r.ok ? 200 : 400, json: async () => r.body } as Response;
  });
  return { fn, bodies };
}

describe("M-273 — rótulo de IA no container do Instagram", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("sem avatar: nenhum campo de rótulo (comportamento de antes)", async () => {
    const { fn, bodies } = recordingFetch([
      { ok: true, body: { id: "c1" } },
      { ok: true, body: { id: "m1" } },
    ]);
    vi.stubGlobal("fetch", fn);
    const client = new MetaApiClient("ig", "tok");
    await client.publishImage("https://x/img.jpg", "legenda");
    expect(bodies[0].get("is_ai_generated")).toBeNull();
    expect(client.aiLabelSent).toBeNull();
  });

  it("carrossel com avatar: rótulo SÓ no pai, nunca nos filhos", async () => {
    const { fn, bodies } = recordingFetch([
      { ok: true, body: { id: "f1" } },
      { ok: true, body: { id: "f2" } },
      { ok: true, body: { id: "pai" } },
      { ok: true, body: { id: "m1" } },
    ]);
    vi.stubGlobal("fetch", fn);
    const client = new MetaApiClient("ig", "tok");
    client.setAiLabel(true);
    await client.publishCarousel(["https://x/1.jpg", "https://x/2.jpg"], "legenda");
    expect(bodies[0].get("is_ai_generated")).toBeNull();
    expect(bodies[1].get("is_ai_generated")).toBeNull();
    expect(bodies[2].get("media_type")).toBe("CAROUSEL");
    expect(bodies[2].get("is_ai_generated")).toBe("true");
    expect(client.aiLabelSent).toBe(true);
  });

  it("plano B: a Meta recusa o campo [100] → cria sem ele e o post sai", async () => {
    const { fn, bodies } = recordingFetch([
      { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } },
      { ok: true, body: { id: "c2" } },
      { ok: true, body: { id: "m1" } },
    ]);
    vi.stubGlobal("fetch", fn);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const client = new MetaApiClient("ig", "tok");
    client.setAiLabel(true);
    const id = await client.publishImage("https://x/img.jpg", "legenda");
    expect(id).toBe("m1");
    expect(bodies[0].get("is_ai_generated")).toBe("true");
    expect(bodies[1].get("is_ai_generated")).toBeNull();
    expect(client.aiLabelSent).toBe(false);
  });

  it("outro erro (ex.: 190) NÃO cai no plano B", async () => {
    const { fn } = recordingFetch([
      { ok: false, body: { error: { code: 190, message: "Invalid OAuth token" } } },
    ]);
    vi.stubGlobal("fetch", fn);
    const client = new MetaApiClient("ig", "tok");
    client.setAiLabel(true);
    await expect(client.publishImage("https://x/img.jpg", "l")).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("M-273 — rótulo de IA no container do Threads", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it("carrossel com avatar: is_made_with_ai SÓ no pai", async () => {
    const { fn, bodies } = recordingFetch([
      { ok: true, body: { id: "i1" } },
      { ok: true, body: { id: "i2" } },
      { ok: true, body: { id: "pai" } },
      { ok: true, body: { id: "p1" } },
    ]);
    vi.stubGlobal("fetch", fn);
    const client = new ThreadsApiClient("th", "tok");
    client.setAiLabel(true);
    await client.publishCarousel(["https://x/1.jpg", "https://x/2.jpg"], "texto");
    expect(bodies[0].get("is_made_with_ai")).toBeNull();
    expect(bodies[1].get("is_made_with_ai")).toBeNull();
    expect(bodies[2].get("media_type")).toBe("CAROUSEL");
    expect(bodies[2].get("is_made_with_ai")).toBe("true");
    expect(client.aiLabelSent).toBe(true);
  });

  it("plano B: [100] persistente com o campo → publica sem ele", async () => {
    vi.useFakeTimers();
    try {
      const err = { ok: false, body: { error: { code: 100, message: "Invalid parameter" } } };
      const { fn, bodies } = recordingFetch([
        err,
        err,
        err,
        { ok: true, body: { id: "c-sem" } },
        { ok: true, body: { id: "p1" } },
      ]);
      vi.stubGlobal("fetch", fn);
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const client = new ThreadsApiClient("th", "tok");
      client.setAiLabel(true);
      const p = client.publishText("texto");
      await vi.runAllTimersAsync();
      expect(await p).toBe("p1");
      expect(bodies[3].get("is_made_with_ai")).toBeNull();
      expect(client.aiLabelSent).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("M-272 — marcas por post", () => {
  it("vazio: tudo null, sem avatar, comercial nenhum", () => {
    expect(normalizePostMarks({})).toEqual({
      brandLine: null,
      openingMold: null,
      seedType: null,
      seedUrl: null,
      sourceUrl: null,
      seriesName: null,
      episodeNumber: null,
      hasAiAvatar: false,
      commercial: "nenhum",
      affiliateProgram: null,
    });
  });

  it("o molde define a linha; molde de outra linha cai", () => {
    expect(normalizePostMarks({ openingMold: "P1" }).brandLine).toBe("por_tras");
    const conflito = normalizePostMarks({ brandLine: "demo", openingMold: "Z1" });
    expect(conflito.brandLine).toBe("demo");
    expect(conflito.openingMold).toBeNull();
  });

  it("valor fora da lista vira null (nunca trava o post)", () => {
    const m = normalizePostMarks({ brandLine: "viral", openingMold: "X9", seedType: "boato" });
    expect(m.brandLine).toBeNull();
    expect(m.openingMold).toBeNull();
    expect(m.seedType).toBeNull();
  });

  it("episódio só com série e de 1 a 999", () => {
    expect(normalizePostMarks({ episodeNumber: 3 }).episodeNumber).toBeNull();
    expect(normalizePostMarks({ seriesName: "Semana", episodeNumber: "3" }).episodeNumber).toBe(3);
    expect(normalizePostMarks({ seriesName: "Semana", episodeNumber: 0 }).episodeNumber).toBeNull();
    expect(normalizePostMarks({ seriesName: "Semana", episodeNumber: 2.5 }).episodeNumber).toBeNull();
  });

  it("fonte só http(s); programa só com afiliado", () => {
    expect(normalizePostMarks({ sourceUrl: "javascript:alert(1)" }).sourceUrl).toBeNull();
    expect(normalizePostMarks({ sourceUrl: "https://blog.google/flow" }).sourceUrl).toBe(
      "https://blog.google/flow"
    );
    expect(normalizePostMarks({ commercial: "publi", affiliateProgram: "submagic" }).affiliateProgram).toBeNull();
    expect(normalizePostMarks({ commercial: "afiliado", affiliateProgram: "submagic" }).affiliateProgram).toBe(
      "submagic"
    );
  });

  it("avatar aceita o valor do checkbox", () => {
    expect(normalizePostMarks({ hasAiAvatar: true }).hasAiAvatar).toBe(true);
    expect(normalizePostMarks({ hasAiAvatar: "on" }).hasAiAvatar).toBe(true);
    expect(normalizePostMarks({ hasAiAvatar: "sim" }).hasAiAvatar).toBe(false);
  });

  it("post do radar: semente de terceiro, linha vazia", () => {
    expect(radarSeedMarks("https://x.com/fulano/status/123")).toEqual({
      seedType: "outlier_terceiro",
      seedUrl: "https://x.com/fulano/status/123",
    });
    expect(radarSeedMarks(null)).toEqual({ seedType: "outlier_terceiro", seedUrl: null });
  });
});

// ── M-276 — Playbook v1.1, fase sem avatar ──────────────────────────────
import { youtubeNeedsSyntheticLabel } from "../publish/ai-label.js";
import { buildShortStatus } from "../publish/youtube-client.js";

describe("M-276 — YouTube declara conteúdo sintético só quando a v1.1 pede", () => {
  afterEach(() => {
    delete process.env.YOUTUBE_SYNTHETIC_ALL;
    delete process.env.YOUTUBE_DISABLE_SYNTHETIC_DECLARATION;
  });

  it("com avatar ou vídeo de terceiro do radar: sim (RB55, RB55t)", () => {
    expect(youtubeNeedsSyntheticLabel({ hasAiAvatar: true })).toBe(true);
    expect(youtubeNeedsSyntheticLabel({ seedType: "outlier_terceiro" })).toBe(true);
  });

  it("sem avatar e sem vídeo de terceiro: não (RB55s)", () => {
    expect(youtubeNeedsSyntheticLabel({})).toBe(false);
    expect(youtubeNeedsSyntheticLabel({ hasAiAvatar: false, seedType: "bastidor" })).toBe(false);
  });

  it("YOUTUBE_SYNTHETIC_ALL=on volta a declarar em todo Short sem deploy", () => {
    process.env.YOUTUBE_SYNTHETIC_ALL = "on";
    expect(youtubeNeedsSyntheticLabel({})).toBe(true);
  });

  it("buildShortStatus respeita o pedido do Short e o kill-switch", () => {
    expect(buildShortStatus(false).containsSyntheticMedia).toBe(false);
    expect(buildShortStatus(true).containsSyntheticMedia).toBe(true);
    expect(buildShortStatus().containsSyntheticMedia).toBe(true);
    process.env.YOUTUBE_DISABLE_SYNTHETIC_DECLARATION = "true";
    expect(buildShortStatus(true).containsSyntheticMedia).toBe(false);
  });
});

describe("M-276 — linha Por trás do robô e moldes da fase sem avatar", () => {
  it("aceita a linha por_tras_robo e os moldes PR1/PR2, D2s e Z2s", () => {
    expect(normalizePostMarks({ brandLine: "por_tras_robo" }).brandLine).toBe("por_tras_robo");
    expect(normalizePostMarks({ openingMold: "PR2" }).brandLine).toBe("por_tras_robo");
    expect(normalizePostMarks({ openingMold: "D2s" }).brandLine).toBe("demo");
    expect(normalizePostMarks({ openingMold: "Z2s" }).brandLine).toBe("do_zero");
  });

  it("molde do robô com a linha do avatar (dormente) cai", () => {
    const m = normalizePostMarks({ brandLine: "por_tras", openingMold: "PR1" });
    expect(m.brandLine).toBe("por_tras");
    expect(m.openingMold).toBeNull();
  });
});
