import { describe, it, expect } from "vitest";
import {
  buildWeeklyReportData,
  buildFormatStats,
  buildRecommendations,
  MAX_RECOMMENDATIONS,
  renderWeeklyReportHtml,
  type ReportPublicationRow,
} from "./weekly-report.js";
import { classifyCta } from "../generation/formula-guard.js";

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

// ============================================================
// M-231 — recomendações determinísticas
// ============================================================
describe("M-231 — buildRecommendations", () => {
  const FECHADA = "A OpenAI liberou o Sora.\nVocê pagaria por isso: sim ou não?";
  const SALVA = "Cinco atalhos que poupam horas.\nSalva esse post pra usar depois.";
  // 20h BRT (noite) e 09h BRT (manhã) — BRT = UTC-3.
  const NOITE = new Date("2026-11-10T23:00:00Z");
  const MANHA = new Date("2026-11-10T12:00:00Z");

  it("sanidade: as legendas de fixture caem nos fechos esperados", () => {
    expect(classifyCta(FECHADA)).toBe("closed_question");
    expect(classifyCta(SALVA)).toBe("save_share");
  });

  it("dados vazios → lista vazia", () => {
    expect(buildRecommendations({ rows: [] })).toEqual([]);
    expect(buildWeeklyReportData([], 0).recommendations).toEqual([]);
  });

  describe("regra de rede", () => {
    it("dispara com falha > 50% na semana, citando o número", () => {
      const recs = buildRecommendations({
        rows: [],
        falhasPorRede: [
          { platform: "tiktok", failed: 8, published: 2, motivo: null },
          { platform: "threads", failed: 0, published: 10, motivo: null },
        ],
      });
      expect(recs).toHaveLength(1);
      expect(recs[0].rule).toBe("rede");
      expect(recs[0].text).toContain("TikTok");
      expect(recs[0].text).toContain("8 de 10");
      expect(recs[0].text).toContain("80%");
    });

    it("não dispara com falha de exatamente 50% nem com 1 falha isolada", () => {
      const recs = buildRecommendations({
        rows: [],
        falhasPorRede: [
          { platform: "tiktok", failed: 5, published: 5, motivo: null },
          { platform: "youtube", failed: 1, published: 0, motivo: null },
        ],
      });
      expect(recs).toEqual([]);
    });
  });

  describe("regra de formato", () => {
    it("dispara quando a mediana de um formato < 10% da do melhor", () => {
      const recs = buildRecommendations({
        rows: [
          pub({ format: "reel", reach: 5000 }),
          pub({ format: "reel", reach: 3000 }),
          pub({ format: "image", reach: 100 }),
          pub({ format: "image", reach: 200 }),
        ],
      });
      expect(recs).toHaveLength(1);
      expect(recs[0].rule).toBe("formato");
      expect(recs[0].text).toContain("Pare de produzir Imagem");
      expect(recs[0].text).toContain("150");
      expect(recs[0].text).toContain("4.000");
    });

    it("não dispara quando o pior formato tem >= 10% do melhor", () => {
      const recs = buildRecommendations({
        rows: [
          pub({ format: "reel", reach: 1000 }),
          pub({ format: "reel", reach: 1000 }),
          pub({ format: "image", reach: 150 }),
          pub({ format: "image", reach: 150 }),
        ],
      });
      expect(recs.find((r) => r.rule === "formato")).toBeUndefined();
    });

    it("não dispara com amostra de 1 post no formato fraco", () => {
      const recs = buildRecommendations({
        rows: [
          pub({ format: "reel", reach: 5000 }),
          pub({ format: "reel", reach: 3000 }),
          pub({ format: "image", reach: 10 }),
        ],
      });
      expect(recs).toEqual([]);
    });
  });

  describe("regra de CTA", () => {
    it("dispara apontando o fecho com mais comentários e o % de posts sem comentário", () => {
      const recs = buildRecommendations({
        rows: [
          pub({ caption: FECHADA, comments: 6 }),
          pub({ caption: FECHADA, comments: 2 }),
          pub({ caption: SALVA, comments: 0 }),
          pub({ caption: SALVA, comments: 0 }),
        ],
      });
      expect(recs).toHaveLength(1);
      expect(recs[0].rule).toBe("cta");
      expect(recs[0].text).toContain("pergunta fechada");
      expect(recs[0].text).toContain("4 comentários/post");
      expect(recs[0].text).toContain("50% dos posts");
    });

    it("não dispara sem legenda, com um só fecho ou com empate", () => {
      expect(
        buildRecommendations({ rows: [pub({ comments: 5 }), pub({ comments: 0 })] })
      ).toEqual([]);
      expect(
        buildRecommendations({
          rows: [pub({ caption: FECHADA, comments: 5 }), pub({ caption: FECHADA, comments: 1 })],
        })
      ).toEqual([]);
      expect(
        buildRecommendations({
          rows: [
            pub({ caption: FECHADA, comments: 1 }),
            pub({ caption: FECHADA, comments: 1 }),
            pub({ caption: SALVA, comments: 1 }),
            pub({ caption: SALVA, comments: 1 }),
          ],
        })
      ).toEqual([]);
    });
  });

  describe("regra de horário", () => {
    it("dispara apontando a faixa BRT com maior mediana de alcance", () => {
      const recs = buildRecommendations({
        rows: [
          pub({ publishedAt: NOITE, reach: 1200 }),
          pub({ publishedAt: NOITE, reach: 800 }),
          pub({ publishedAt: MANHA, reach: 300 }),
          pub({ publishedAt: MANHA, reach: 100 }),
        ],
      });
      expect(recs).toHaveLength(1);
      expect(recs[0].rule).toBe("horario");
      expect(recs[0].text).toContain("noite (18h–24h)");
      expect(recs[0].text).toContain("1.000");
      expect(recs[0].text).toContain("manhã (6h–12h)");
    });

    it("não dispara com uma só faixa ou sem publishedAt", () => {
      expect(
        buildRecommendations({
          rows: [pub({ publishedAt: NOITE, reach: 100 }), pub({ publishedAt: NOITE, reach: 200 })],
        })
      ).toEqual([]);
      expect(
        buildRecommendations({ rows: [pub({ reach: 100 }), pub({ reach: 900 })] })
      ).toEqual([]);
    });
  });

  it("todas as regras disparando → no máximo 3, na ordem de prioridade", () => {
    const rows = [
      pub({ format: "reel", reach: 5000, publishedAt: NOITE, caption: FECHADA, comments: 6 }),
      pub({ format: "reel", reach: 3000, publishedAt: NOITE, caption: FECHADA, comments: 2 }),
      pub({ format: "image", reach: 100, publishedAt: MANHA, caption: SALVA, comments: 0 }),
      pub({ format: "image", reach: 200, publishedAt: MANHA, caption: SALVA, comments: 0 }),
    ];
    const falhasPorRede = [{ platform: "tiktok", failed: 9, published: 1, motivo: null }];
    const recs = buildRecommendations({ rows, falhasPorRede });
    expect(recs).toHaveLength(MAX_RECOMMENDATIONS);
    expect(recs.map((r) => r.rule)).toEqual(["rede", "formato", "cta"]);

    // Sem a rede quebrada, o horário entra como 3ª.
    expect(buildRecommendations({ rows }).map((r) => r.rule)).toEqual([
      "formato",
      "cta",
      "horario",
    ]);
  });

  it("buildWeeklyReportData repassa falhasPorRede e o HTML renderiza a seção", () => {
    const data = buildWeeklyReportData([pub({})], 0, [
      { platform: "tiktok", failed: 4, published: 0, motivo: null },
    ]);
    expect(data.recommendations).toHaveLength(1);
    const html = renderWeeklyReportHtml({
      userName: "Rodrigo",
      accountUsername: "conta",
      periodLabel: "14/07 – 21/07",
      data,
      dashboardUrl: "https://app.example.com/dashboard",
    });
    expect(html).toContain("Recomendações para a próxima semana");
    expect(html).toContain("4 de 4 publicações");
  });

  it("sem recomendações → seção ausente do HTML", () => {
    const html = renderWeeklyReportHtml({
      userName: "Rodrigo",
      accountUsername: "conta",
      periodLabel: "14/07 – 21/07",
      data: buildWeeklyReportData([pub({})], 0),
      dashboardUrl: "https://app.example.com/dashboard",
    });
    expect(html).not.toContain("Recomendações para a próxima semana");
  });
});
