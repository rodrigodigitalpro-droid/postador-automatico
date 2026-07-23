// src/reporting/weekly-report.ts
//
// RELATÓRIO SEMANAL ESTILO AGÊNCIA (v4.0 Sprint 2)
//
// Funções PURAS (agregação + render HTML) consumidas pela task
// send-weekly-report. O usuário recebe toda segunda um e-mail com o que a
// "agência IA" fez na semana: posts, engajamento, top pilar, cliques no
// link, nota média do quality gate — o valor do produto, entregue proativo.
//
// M-179 (Movimento 4): adicionado quadro "formato × desempenho" com reach,
// likes, comments, saves, shares e destaque saves+shares/post (régua viral
// M-141: interações que o algoritmo do Instagram recompensa de verdade).

/** Linha mínima de publicação que o relatório consome. */
export interface ReportPublicationRow {
  status: string;
  format: string;
  pillar: string | null;
  engagementRate: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  // M-179 — shares ausente antes: a query do send-weekly-report não selecionava
  // esta coluna, então o cruzamento formato×saves+shares era impossível.
  shares: number | null;
  qualityScore: number | null;
}

/**
 * M-179 — Estatísticas por formato para o quadro "formato × desempenho".
 * Cada entrada agrega as publicações PUBLICADAS de um formato na janela.
 * `medianReach` é null quando não há nenhum post com reach conhecido.
 * `savesSharesPerPost` é a régua M-141 (saves+shares / posts publicados):
 * estas são as interações que o algoritmo do Instagram RECOMPENSA de verdade
 * — separam "formato ruim" de "distribuição zero" melhor que likes sozinhos.
 */
export interface FormatStats {
  format: string;
  posts: number;
  totalReach: number | null;
  medianReach: number | null;
  totalLikes: number;
  totalComments: number;
  totalSaves: number;
  totalShares: number;
  /** (saves + shares) / posts — régua viral M-141. */
  savesSharesPerPost: number;
}

/**
 * M-179 — Agrega publicações da janela em estatísticas por formato.
 * Retorna uma linha por formato com posts publicados, em ordem decrescente
 * de savesSharesPerPost (o melhor formato aparece primeiro no e-mail).
 * PURA e testável.
 */
export function buildFormatStats(
  rows: ReportPublicationRow[]
): FormatStats[] {
  const published = rows.filter((r) => r.status === "published");

  // Agrupa por formato.
  const byFormat = new Map<
    string,
    {
      posts: ReportPublicationRow[];
    }
  >();
  for (const r of published) {
    const entry = byFormat.get(r.format) ?? { posts: [] };
    entry.posts.push(r);
    byFormat.set(r.format, entry);
  }

  const stats: FormatStats[] = [];
  for (const [format, { posts }] of byFormat) {
    const n = posts.length;

    // Reach: só considera posts com reach conhecido (>= 0). null quando nenhum.
    const withReach = posts
      .map((p) => p.reach)
      .filter((v): v is number => v !== null);
    const totalReach = withReach.length > 0 ? withReach.reduce((s, v) => s + v, 0) : null;

    // Mediana do reach — mais robusta que média (evita distorção de um outlier).
    let medianReach: number | null = null;
    if (withReach.length > 0) {
      const sorted = [...withReach].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      medianReach =
        sorted.length % 2 === 0
          ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
          : sorted[mid];
    }

    const totalLikes = posts.reduce((s, p) => s + (p.likes ?? 0), 0);
    const totalComments = posts.reduce((s, p) => s + (p.comments ?? 0), 0);
    const totalSaves = posts.reduce((s, p) => s + (p.saves ?? 0), 0);
    const totalShares = posts.reduce((s, p) => s + (p.shares ?? 0), 0);

    // Régua viral M-141: saves + shares por post publicado.
    // Exemplo: 3 carrosséis com 10 saves+shares cada → 10/post = o formato
    // vence um reel com 100 likes mas 0 saves, que entrega 0/post.
    const savesSharesPerPost = round2((totalSaves + totalShares) / n);

    stats.push({
      format,
      posts: n,
      totalReach,
      medianReach,
      totalLikes,
      totalComments,
      totalSaves,
      totalShares,
      savesSharesPerPost,
    });
  }

  // Ordena pelo destaque M-141 (melhor primeiro).
  stats.sort((a, b) => b.savesSharesPerPost - a.savesSharesPerPost);
  return stats;
}

export interface WeeklyReportData {
  published: number;
  failed: number;
  pendingReview: number;
  /** Engajamento médio (%) entre posts com métricas coletadas. Null sem dados. */
  avgEngagementPct: number | null;
  /** Alcance somado entre posts com métricas. */
  totalReach: number;
  /** Pilar com melhor engajamento médio (>=1 post com métricas). */
  topPillar: { name: string; avgEngagementPct: number } | null;
  /** Cliques no link rastreável na janela. */
  linkClicks: number;
  /** Nota média do quality gate entre posts avaliados. Null sem avaliações. */
  avgQualityScore: number | null;
  /** Contagem por formato (apenas publicados). */
  formats: Record<string, number>;
  /**
   * M-179 — Quadro "formato × desempenho": uma linha por formato publicado
   * na janela, ordenado por savesSharesPerPost (régua viral M-141).
   * Array vazio quando não há publicações na janela.
   */
  formatStats: FormatStats[];
}

/** Agrega as publicações da semana em dados de relatório. PURA. */
export function buildWeeklyReportData(
  rows: ReportPublicationRow[],
  linkClicksCount: number
): WeeklyReportData {
  const published = rows.filter((r) => r.status === "published");
  const failed = rows.filter((r) => r.status === "failed").length;
  const pendingReview = rows.filter((r) => r.status === "pending").length;

  const withMetrics = published.filter(
    (r) => typeof r.engagementRate === "number"
  );
  const avgEngagementPct =
    withMetrics.length > 0
      ? round2(
          (withMetrics.reduce((s, r) => s + (r.engagementRate ?? 0), 0) /
            withMetrics.length) *
            100
        )
      : null;

  const totalReach = published.reduce((s, r) => s + (r.reach ?? 0), 0);

  // Top pilar por engajamento médio.
  const byPillar = new Map<string, { sum: number; n: number }>();
  for (const r of withMetrics) {
    if (!r.pillar) continue;
    const cur = byPillar.get(r.pillar) ?? { sum: 0, n: 0 };
    cur.sum += r.engagementRate ?? 0;
    cur.n += 1;
    byPillar.set(r.pillar, cur);
  }
  let topPillar: WeeklyReportData["topPillar"] = null;
  for (const [name, { sum, n }] of byPillar) {
    const avg = (sum / n) * 100;
    if (!topPillar || avg > topPillar.avgEngagementPct) {
      topPillar = { name, avgEngagementPct: round2(avg) };
    }
  }

  const scored = rows.filter((r) => typeof r.qualityScore === "number");
  const avgQualityScore =
    scored.length > 0
      ? Math.round(
          scored.reduce((s, r) => s + (r.qualityScore ?? 0), 0) / scored.length
        )
      : null;

  const formats: Record<string, number> = {};
  for (const r of published) {
    formats[r.format] = (formats[r.format] ?? 0) + 1;
  }

  // M-179 — quadro "formato × desempenho" (saves+shares/post = régua M-141).
  const formatStats = buildFormatStats(rows);

  return {
    published: published.length,
    failed,
    pendingReview,
    avgEngagementPct,
    totalReach,
    topPillar,
    linkClicks: linkClicksCount,
    avgQualityScore,
    formats,
    formatStats,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const FORMAT_LABEL: Record<string, string> = {
  image: "Imagem",
  carousel: "Carrossel",
  reel: "Reel",
  video: "Vídeo",
};

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface RenderReportInput {
  userName: string;
  accountUsername: string | null;
  periodLabel: string; // ex.: "03/06 – 09/06"
  data: WeeklyReportData;
  dashboardUrl: string;
  /** v4.5 (M-40) — total atual de seguidores (null = sem snapshot). */
  followersNow?: number | null;
  /** v4.5 (M-40) — variação na janela (null = sem base de comparação). */
  newFollowers?: number | null;
}

/** Renderiza o e-mail HTML do relatório. PURA (inline styles p/ e-mail). */
export function renderWeeklyReportHtml(input: RenderReportInput): string {
  const {
    userName,
    accountUsername,
    periodLabel,
    data,
    dashboardUrl,
    followersNow = null,
    newFollowers = null,
  } = input;

  const metric = (label: string, value: string, sub?: string) => `
    <td style="padding:14px 16px;background:#f6f7f9;border-radius:10px;vertical-align:top">
      <div style="font-size:12px;color:#6b7280;text-transform:uppercase;letter-spacing:.04em">${esc(label)}</div>
      <div style="font-size:24px;font-weight:700;color:#111827;margin-top:2px">${esc(value)}</div>
      ${sub ? `<div style="font-size:12px;color:#6b7280;margin-top:2px">${esc(sub)}</div>` : ""}
    </td>`;

  const formatsLine =
    Object.entries(data.formats)
      .map(([f, n]) => `${n}× ${FORMAT_LABEL[f] ?? f}`)
      .join(" · ") || "—";

  const insightBlock = data.topPillar
    ? `<p style="margin:0;font-size:14px;color:#374151;line-height:1.6">
         📈 O pilar <strong>${esc(data.topPillar.name)}</strong> teve o melhor
         engajamento da semana (${data.topPillar.avgEngagementPct}%). O
         estrategista vai priorizá-lo nas próximas gerações.</p>`
    : `<p style="margin:0;font-size:14px;color:#374151;line-height:1.6">
         📊 Ainda coletando métricas dos posts desta semana — o Instagram
         libera os números ao longo de alguns dias.</p>`;

  const gateBlock =
    data.avgQualityScore !== null
      ? `<p style="margin:8px 0 0;font-size:14px;color:#374151;line-height:1.6">
           🛡️ Curadoria automática: nota média de qualidade
           <strong>${data.avgQualityScore}/100</strong>${
             data.pendingReview > 0
               ? ` — ${data.pendingReview} post(s) aguardando sua revisão no painel`
               : ""
           }.</p>`
      : "";

  const failBlock =
    data.failed > 0
      ? `<p style="margin:8px 0 0;font-size:14px;color:#b91c1c;line-height:1.6">
           ⚠️ ${data.failed} publicação(ões) falharam — veja o motivo no painel.</p>`
      : "";

  // M-179 — Quadro "formato × desempenho" (régua viral M-141: saves+shares/post).
  // Separa "formato ruim" de "distribuição zero": reach mostra se o algoritmo
  // distribuiu o post; saves+shares mostram se o conteúdo valeu ser guardado/
  // repassado. Se reach ainda é null (coluna nova), exibe "—" sem quebrar.
  const formatStatsBlock =
    data.formatStats.length > 0
      ? `<div style="margin-top:20px">
           <div style="font-size:13px;font-weight:600;color:#374151;margin-bottom:8px">Formato × Desempenho (últimos 7 dias)</div>
           <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12px">
             <tr style="background:#f3f4f6">
               <th style="padding:6px 8px;text-align:left;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Formato</th>
               <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Posts</th>
               <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Alcance (mediana)</th>
               <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Likes</th>
               <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Saves</th>
               <th style="padding:6px 8px;text-align:center;color:#6b7280;font-weight:600;border-bottom:1px solid #e5e7eb">Shares</th>
               <th style="padding:6px 8px;text-align:center;color:#374151;font-weight:700;border-bottom:1px solid #e5e7eb" title="Saves + shares por post — régua viral M-141">💾+🔁/post</th>
             </tr>
             ${data.formatStats
               .map(
                 (fs) => `
             <tr>
               <td style="padding:6px 8px;color:#111827;border-bottom:1px solid #f3f4f6">${esc(FORMAT_LABEL[fs.format] ?? fs.format)}</td>
               <td style="padding:6px 8px;text-align:center;color:#374151;border-bottom:1px solid #f3f4f6">${fs.posts}</td>
               <td style="padding:6px 8px;text-align:center;color:#374151;border-bottom:1px solid #f3f4f6">${fs.medianReach !== null ? fs.medianReach.toLocaleString("pt-BR") : "—"}</td>
               <td style="padding:6px 8px;text-align:center;color:#374151;border-bottom:1px solid #f3f4f6">${fs.totalLikes.toLocaleString("pt-BR")}</td>
               <td style="padding:6px 8px;text-align:center;color:#374151;border-bottom:1px solid #f3f4f6">${fs.totalSaves.toLocaleString("pt-BR")}</td>
               <td style="padding:6px 8px;text-align:center;color:#374151;border-bottom:1px solid #f3f4f6">${fs.totalShares.toLocaleString("pt-BR")}</td>
               <td style="padding:6px 8px;text-align:center;font-weight:700;color:#111827;border-bottom:1px solid #f3f4f6">${fs.savesSharesPerPost.toLocaleString("pt-BR")}</td>
             </tr>`
               )
               .join("")}
           </table>
           <p style="margin:6px 0 0;font-size:11px;color:#9ca3af">💾+🔁/post = saves + shares por post publicado (sinal top do ranking do Instagram — M-141)</p>
         </div>`
      : "";

  return `<!DOCTYPE html>
<html lang="pt-BR"><body style="margin:0;padding:0;background:#eef0f3;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%">
      <tr><td style="padding:0 4px 12px">
        <div style="font-size:13px;font-weight:600;color:#6b7280;letter-spacing:.08em">POSTADOR AUTOMÁTICO</div>
      </td></tr>
      <tr><td style="background:#ffffff;border-radius:14px;padding:28px">
        <h1 style="margin:0 0 4px;font-size:20px;color:#111827">Seu relatório da semana 📬</h1>
        <p style="margin:0 0 20px;font-size:14px;color:#6b7280">
          ${esc(periodLabel)}${accountUsername ? ` · @${esc(accountUsername)}` : ""} · Olá, ${esc(userName)}!
        </p>

        <table role="presentation" width="100%" cellpadding="0" cellspacing="8">
          <tr>
            ${metric("Publicados", String(data.published), formatsLine)}
            ${metric("Alcance", data.totalReach > 0 ? data.totalReach.toLocaleString("pt-BR") : "—", "contas alcançadas")}
          </tr>
          <tr>
            ${metric("Engajamento médio", data.avgEngagementPct !== null ? `${data.avgEngagementPct}%` : "—", "por alcance")}
            ${metric("Cliques no link", String(data.linkClicks), "rumo à sua oferta")}
          </tr>
          <tr>
            ${metric(
              "Novos seguidores",
              newFollowers !== null
                ? `${newFollowers >= 0 ? "+" : ""}${newFollowers.toLocaleString("pt-BR")}`
                : "—",
              "na semana"
            )}
            ${metric(
              "Seguidores",
              followersNow !== null ? followersNow.toLocaleString("pt-BR") : "—",
              "total atual"
            )}
          </tr>
        </table>

        <div style="margin-top:20px;padding:16px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px">
          ${insightBlock}
          ${gateBlock}
          ${failBlock}
        </div>

        ${formatStatsBlock}

        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px auto 4px"><tr><td style="border-radius:10px;background:#111827">
          <a href="${esc(dashboardUrl)}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none">Abrir painel completo →</a>
        </td></tr></table>
      </td></tr>
      <tr><td style="padding:14px 4px;text-align:center">
        <p style="margin:0;font-size:12px;color:#9ca3af">Sua agência de conteúdo IA, trabalhando 24/7.</p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}
