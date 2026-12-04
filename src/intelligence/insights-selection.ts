/**
 * insights-selection — M-229: seleção POR CONTA do lote do collect-insights.
 *
 * Antes: 40 posts GLOBAIS mais recentes por run. Com várias contas, a conta
 * que publica muito monopolizava o lote e as outras nunca eram re-coletadas;
 * e posts antigos da janela de 30d nunca voltavam a ser atualizados.
 *
 * Agora, para CADA conta (chave de agrupamento):
 *   1) posts publicados nas últimas `recentHours` (72h) entram SEMPRE — é
 *      quando o engajamento ainda cresce e o loop de aprendizado mais precisa;
 *   2) o restante da cota (`perAccountLimit`) vai para os posts com a coleta
 *      MAIS ANTIGA (metricsCollectedAt null primeiro), desempate pelo mais
 *      recentemente publicado — rodízio natural: quem foi coletado agora vai
 *      para o fim da fila no próximo run.
 *
 * PURA (sem I/O, `now` injetado) e testável.
 */

export interface InsightsCandidate {
  /** Chave da conta (socialAccountId no IG; userId no Threads). */
  groupKey: string;
  publishedAt: Date | null;
  metricsCollectedAt: Date | null;
}

export interface InsightsSelectionOptions {
  now: Date;
  /** Posts publicados há até N horas entram sempre (default 72). */
  recentHours?: number;
  /** Cota por conta preenchida pelo rodízio (os recentes podem excedê-la). */
  perAccountLimit: number;
  /**
   * Fase 15 (M-271) — itens que entram SEMPRE, como os recentes (ex.: post
   * com retrato de 7 d vencendo; sem isto ele podia ficar fora do rodízio e
   * perder o marco).
   */
  alwaysInclude?: (item: InsightsCandidate) => boolean;
}

const time = (d: Date | null): number => (d ? d.getTime() : 0);

export function selectInsightsBatchPerAccount<T extends InsightsCandidate>(
  items: readonly T[],
  opts: InsightsSelectionOptions
): T[] {
  const recentMs = (opts.recentHours ?? 72) * 60 * 60 * 1000;
  const recentCutoff = opts.now.getTime() - recentMs;
  const limit = Math.max(0, Math.floor(opts.perAccountLimit));

  const byGroup = new Map<string, T[]>();
  for (const item of items) {
    const list = byGroup.get(item.groupKey) ?? [];
    list.push(item);
    byGroup.set(item.groupKey, list);
  }

  const selected: T[] = [];
  for (const list of byGroup.values()) {
    const recent = list.filter(
      (i) =>
        (i.publishedAt !== null && i.publishedAt.getTime() >= recentCutoff) ||
        (opts.alwaysInclude?.(i) ?? false)
    );
    const rest = list
      .filter((i) => !recent.includes(i))
      .sort((a, b) => {
        // Nunca coletado (null) primeiro; depois a coleta mais antiga.
        const ca = a.metricsCollectedAt ? a.metricsCollectedAt.getTime() : -1;
        const cb = b.metricsCollectedAt ? b.metricsCollectedAt.getTime() : -1;
        if (ca !== cb) return ca - cb;
        return time(b.publishedAt) - time(a.publishedAt);
      });
    selected.push(...recent);
    selected.push(...rest.slice(0, Math.max(0, limit - recent.length)));
  }
  return selected;
}
