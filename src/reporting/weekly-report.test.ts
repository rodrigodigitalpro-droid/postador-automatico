import { describe, it, expect } from "vitest";
import {
  buildWeeklyReportData,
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

describe("renderWeeklyReportHtml", () => {
  it("gera HTML com métricas, handle e link do painel — com escape", () => {
    const html = renderWeeklyReportHtml({
      userName: 'Rodrigo <"Félix">',
      accountUsername: "herbcitrum.shape",
      periodLabel: "03/06 – 09/06",
      data: buildWeeklyReportData(
        [pub({ pillar: "Receitas", engagementRate: 0.05, reach: 900 })],
        3
      ),
      dashboardUrl: "https://postador-web.vercel.app/dashboard",
    });
    expect(html).toContain("@herbcitrum.shape");
    expect(html).toContain("03/06 – 09/06");
    expect(html).toContain("Receitas");
    expect(html).toContain("https://postador-web.vercel.app/dashboard");
    // Escape de HTML no nome do usuário.
    expect(html).not.toContain('<"Félix">');
    expect(html).toContain("&lt;&quot;Félix&quot;&gt;");
  });
});
