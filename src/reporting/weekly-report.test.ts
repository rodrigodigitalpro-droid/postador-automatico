import { describe, it, expect } from "vitest";
import {
  buildWeeklyReportData,
  buildFormatStats,
  renderWeeklyReportHtml,
  type ReportPublicationRow,
} from "./weekly-report.js";

const pub = (over: Partial<ReportPublicationRow>): ReportPublicationRow => ({
  status: "published",
  format: "carousel",
  pillar: null,
  engagementRate: null,
  reach: null,
  likes: null,
  comments: null,
  saves: null,
  // M-179 — shares adicionado à interface ReportPublicationRow.
  shares: null,
  qualityScore: null,
  ...over,
});

describe("buildWeeklyReportData", () => {
  it("conta publicados, falhas e pendentes", () => {
    const data = buildWeeklyReportData(
      [
        pub({}),
        pub({ status: "failed" }),
        pub({ status: "pending" }),
        pub({ format: "image" }),
      ],
      0
    );
    expect(data.published).toBe(2);
    expect(data.failed).toBe(1);
    expect(data.pendingReview).toBe(1);
    expect(data.formats).toEqual({ carousel: 1, image: 1 });
  });

  it("calcula engajamento médio em % apenas com métricas coletadas", () => {
    const data = buildWeeklyReportData(
      [
        pub({ engagementRate: 0.05, reach: 1000 }),
        pub({ engagementRate: 0.03, reach: 500 }),
        pub({}), // sem métricas — fora da média
      ],
      0
    );
    expect(data.avgEngagementPct).toBe(4);
    expect(data.totalReach).toBe(1500);
  });

  it("sem métricas → avgEngagementPct null (não zero)", () => {
    const data = buildWeeklyReportData([pub({})], 0);
    expect(data.avgEngagementPct).toBeNull();
  });

  it("identifica o top pilar por engajamento médio", () => {
    const data = buildWeeklyReportData(
      [
        pub({ pillar: "Receitas", engagementRate: 0.08 }),
        pub({ pillar: "Receitas", engagementRate: 0.06 }),
        pub({ pillar: "Mitos", engagementRate: 0.02 }),
      ],
      0
    );
    expect(data.topPillar?.name).toBe("Receitas");
    expect(data.topPillar?.avgEngagementPct).toBe(7);
  });

  it("nota média do gate arredondada; cliques repassados", () => {
    const data = buildWeeklyReportData(
      [pub({ qualityScore: 80 }), pub({ qualityScore: 87 })],
      12
    );
    expect(data.avgQualityScore).toBe(84);
    expect(data.linkClicks).toBe(12);
  });
});

// ── M-179: testes do quadro "formato × desempenho" ──────────────────────────

describe("buildFormatStats (M-179)", () => {
  it("agrega posts publicados por formato com reach, saves e shares", () => {
    const rows = [
      pub({ format: "reel", reach: 1000, saves: 20, shares: 5, likes: 80 }),
      pub({ format: "reel", reach: 2000, saves: 30, shares: 10, likes: 120 }),
      pub({ format: "carousel", reach: 500, saves: 50, shares: 20, likes: 40 }),
    ];
    const stats = buildFormatStats(rows);
    // carousel tem savesSharesPerPost = (50+20)/1 = 70; reel = (20+5+30+10)/2 = 32.5
    expect(stats[0].format).toBe("carousel");
    expect(stats[0].savesSharesPerPost).toBe(70);
    expect(stats[1].format).toBe("reel");
    expect(stats[1].savesSharesPerPost).toBe(32.5);
  });

  it("mediana do reach: par → média dos dois centrais", () => {
    const rows = [
      pub({ format: "reel", reach: 100 }),
      pub({ format: "reel", reach: 300 }),
      pub({ format: "reel", reach: 500 }),
      pub({ format: "reel", reach: 700 }),
    ];
    const [stat] = buildFormatStats(rows);
    // sorted [100, 300, 500, 700] → mediana = (300+500)/2 = 400
    expect(stat.medianReach).toBe(400);
  });

  it("mediana do reach: ímpar → central", () => {
    const rows = [
      pub({ format: "image", reach: 100 }),
      pub({ format: "image", reach: 300 }),
      pub({ format: "image", reach: 500 }),
    ];
    const [stat] = buildFormatStats(rows);
    // sorted [100, 300, 500] → mediana = 300
    expect(stat.medianReach).toBe(300);
  });

  it("medianReach é null quando nenhum post tem reach (best-effort)", () => {
    const rows = [
      pub({ format: "carousel", reach: null }),
      pub({ format: "carousel", reach: null }),
    ];
    const [stat] = buildFormatStats(rows);
    expect(stat.medianReach).toBeNull();
    expect(stat.totalReach).toBeNull();
    // savesSharesPerPost ainda funciona (tudo 0 pois saves/shares são null)
    expect(stat.savesSharesPerPost).toBe(0);
  });

  it("reach parcialmente null — só conta os presentes", () => {
    const rows = [
      pub({ format: "reel", reach: 800, saves: 10, shares: 5 }),
      pub({ format: "reel", reach: null, saves: 5, shares: 2 }),
    ];
    const [stat] = buildFormatStats(rows);
    // totalReach = 800 (só 1 post tem reach)
    expect(stat.totalReach).toBe(800);
    expect(stat.medianReach).toBe(800);
    // savesSharesPerPost = (10+5+5+2) / 2 = 11
    expect(stat.savesSharesPerPost).toBe(11);
  });

  it("ignora posts com status != published", () => {
    const rows = [
      pub({ format: "reel", reach: 1000, saves: 10 }),
      pub({ status: "failed", format: "reel", reach: 500, saves: 20 }),
      pub({ status: "pending", format: "reel", reach: 300, saves: 5 }),
    ];
    const stats = buildFormatStats(rows);
    // Apenas 1 reel publicado
    expect(stats).toHaveLength(1);
    expect(stats[0].posts).toBe(1);
    expect(stats[0].totalReach).toBe(1000);
  });

  it("array vazio quando não há publicações", () => {
    expect(buildFormatStats([])).toEqual([]);
    expect(
      buildFormatStats([pub({ status: "failed" }), pub({ status: "pending" })])
    ).toEqual([]);
  });
});

describe("buildWeeklyReportData inclui formatStats (M-179)", () => {
  it("formatStats presente no retorno e ordenado por savesSharesPerPost", () => {
    const data = buildWeeklyReportData(
      [
        pub({ format: "reel", saves: 2, shares: 1 }),
        pub({ format: "carousel", saves: 10, shares: 5 }),
      ],
      0
    );
    expect(data.formatStats).toHaveLength(2);
    expect(data.formatStats[0].format).toBe("carousel"); // 15/post > 3/post
    expect(data.formatStats[0].savesSharesPerPost).toBe(15);
  });

  it("formatStats é array vazio quando sem posts publicados", () => {
    const data = buildWeeklyReportData(
      [pub({ status: "failed" })],
      0
    );
    expect(data.formatStats).toEqual([]);
  });
});

describe("renderWeeklyReportHtml", () => {
  it("gera HTML com métricas, handle e link do painel — com escape", () => {
    const html = renderWeeklyReportHtml({
      userName: 'Rodrigo <"Félix">',
      accountUsername: "minha.conta.ia",
      periodLabel: "03/06 – 09/06",
      data: buildWeeklyReportData(
        [pub({ pillar: "Receitas", engagementRate: 0.05, reach: 900 })],
        3
      ),
      dashboardUrl: "https://postador-web.vercel.app/dashboard",
    });
    expect(html).toContain("@minha.conta.ia");
    expect(html).toContain("03/06 – 09/06");
    expect(html).toContain("Receitas");
    expect(html).toContain("https://postador-web.vercel.app/dashboard");
    // Escape de HTML no nome do usuário.
    expect(html).not.toContain('<"Félix">');
    expect(html).toContain("&lt;&quot;Félix&quot;&gt;");
  });

  it("M-179 — quadro formato×desempenho aparece no HTML quando há publicações", () => {
    const html = renderWeeklyReportHtml({
      userName: "Rodrigo",
      accountUsername: "minha.conta",
      periodLabel: "14/07 – 21/07",
      data: buildWeeklyReportData(
        [
          pub({ format: "reel", saves: 5, shares: 3, reach: 2000 }),
          pub({ format: "carousel", saves: 20, shares: 10, reach: 1000 }),
        ],
        0
      ),
      dashboardUrl: "https://postador-web.vercel.app/dashboard",
    });
    // Quadro deve estar presente.
    expect(html).toContain("Formato × Desempenho");
    expect(html).toContain("Carrossel");
    expect(html).toContain("Reel");
    // Legenda da régua M-141.
    expect(html).toContain("M-141");
    // Carousel vence em savesSharesPerPost (30 vs 8).
    expect(html).toContain("30");
  });

  it("M-179 — sem publicações → quadro formato×desempenho ausente (sem HTML extra)", () => {
    const html = renderWeeklyReportHtml({
      userName: "Rodrigo",
      accountUsername: "minha.conta",
      periodLabel: "14/07 – 21/07",
      data: buildWeeklyReportData([pub({ status: "failed" })], 0),
      dashboardUrl: "https://postador-web.vercel.app/dashboard",
    });
    expect(html).not.toContain("Formato × Desempenho");
  });

  it("M-179 — reach null em todos os posts mostra '—' na coluna de alcance", () => {
    const html = renderWeeklyReportHtml({
      userName: "Rodrigo",
      accountUsername: "conta",
      periodLabel: "14/07 – 21/07",
      data: buildWeeklyReportData(
        [pub({ format: "reel", reach: null, saves: 5, shares: 2 })],
        0
      ),
      dashboardUrl: "https://app.example.com/dashboard",
    });
    // Quadro presente (há publicações) mas alcance é "—".
    expect(html).toContain("Formato × Desempenho");
    expect(html).toContain("—");
  });
});
