/**
 * metric-snapshots — Fase 15 (M-271): RETRATOS FIXOS DE 24 h E 7 d.
 *
 * O collect-insights sobrescreve as métricas do post a cada 6 h. O loop de
 * aprendizado (Playbook §7.2 e §7.3) precisa do número CONGELADO em dois
 * marcos: 24 h (alerta precoce) e 7 d (a classe do post; "3x a mediana").
 *
 * Regra:
 *   - o marco é tirado no PRIMEIRO passe da coleta em que o post está dentro
 *     da janela do marco: 24 h → [24 h, 48 h); 7 d → [168 h, 216 h);
 *   - passou da janela sem retrato (robô parado, deploy), o marco fica
 *     PERDIDO: nunca gravamos um número atrasado como se fosse de 24 h/7 d;
 *   - a idade real (horas desde a publicação) vai junto no retrato.
 *
 * PURO (sem I/O, `now` injetado) e testável.
 */

export type SnapshotCheckpoint = "24h" | "7d";
export type SnapshotPlatform = "instagram" | "threads" | "youtube";

export interface CheckpointWindow {
  checkpoint: SnapshotCheckpoint;
  /** Início da janela, em horas desde a publicação (inclusivo). */
  fromHours: number;
  /** Fim da janela, em horas (exclusivo). Depois disso o marco é perdido. */
  toHours: number;
}

export const SNAPSHOT_WINDOWS: readonly CheckpointWindow[] = [
  { checkpoint: "24h", fromHours: 24, toHours: 48 },
  { checkpoint: "7d", fromHours: 168, toHours: 216 },
];

const HOUR_MS = 60 * 60 * 1000;

/** Horas desde a publicação (null sem data de publicação). */
export function hoursSincePublish(
  publishedAt: Date | null,
  now: Date
): number | null {
  if (!publishedAt) return null;
  return (now.getTime() - publishedAt.getTime()) / HOUR_MS;
}

/**
 * Marcos que vencem AGORA para um post: a idade cai na janela e o retrato
 * ainda não existe. `taken` = marcos já gravados para este post e rede.
 */
export function dueCheckpoints(
  publishedAt: Date | null,
  now: Date,
  taken: ReadonlySet<SnapshotCheckpoint> | readonly SnapshotCheckpoint[] = []
): SnapshotCheckpoint[] {
  const age = hoursSincePublish(publishedAt, now);
  if (age === null || age < 0) return [];
  const has = (c: SnapshotCheckpoint) =>
    Array.isArray(taken)
      ? (taken as readonly SnapshotCheckpoint[]).includes(c)
      : (taken as ReadonlySet<SnapshotCheckpoint>).has(c);
  return SNAPSHOT_WINDOWS.filter(
    (w) => age >= w.fromHours && age < w.toHours && !has(w.checkpoint)
  ).map((w) => w.checkpoint);
}

/**
 * O post está dentro de ALGUMA janela de marco (com ou sem retrato)? Usado
 * pela seleção do lote: post com marco vencendo entra sempre, além da cota.
 */
export function isInSnapshotWindow(publishedAt: Date | null, now: Date): boolean {
  const age = hoursSincePublish(publishedAt, now);
  if (age === null) return false;
  return SNAPSHOT_WINDOWS.some((w) => age >= w.fromHours && age < w.toHours);
}

/** Métricas que entram no retrato (o que a rede devolver; o resto null). */
export interface SnapshotMetrics {
  views?: number | null;
  reach?: number | null;
  likes?: number | null;
  comments?: number | null;
  saves?: number | null;
  shares?: number | null;
  avgWatchMs?: number | null;
}

export interface SnapshotRow {
  id: string;
  publicationId: string;
  platform: SnapshotPlatform;
  checkpoint: SnapshotCheckpoint;
  views: number | null;
  reach: number | null;
  likes: number | null;
  comments: number | null;
  saves: number | null;
  shares: number | null;
  avgWatchMs: number | null;
  hoursAfterPublish: number;
}

/**
 * Linhas de retrato a gravar para um post numa rede. Vazio = nada vence
 * agora. As linhas vão com `onConflictDoNothing` (chave única post+rede+marco):
 * duas coletas concorrentes nunca reescrevem um retrato.
 */
export function buildSnapshotRows(input: {
  publicationId: string;
  platform: SnapshotPlatform;
  publishedAt: Date | null;
  now: Date;
  metrics: SnapshotMetrics;
  taken?: readonly SnapshotCheckpoint[];
  newId: () => string;
}): SnapshotRow[] {
  const due = dueCheckpoints(input.publishedAt, input.now, input.taken ?? []);
  if (due.length === 0) return [];
  const age = hoursSincePublish(input.publishedAt, input.now) as number;
  const m = input.metrics;
  return due.map((checkpoint) => ({
    id: input.newId(),
    publicationId: input.publicationId,
    platform: input.platform,
    checkpoint,
    views: m.views ?? null,
    reach: m.reach ?? null,
    likes: m.likes ?? null,
    comments: m.comments ?? null,
    saves: m.saves ?? null,
    shares: m.shares ?? null,
    avgWatchMs: m.avgWatchMs ?? null,
    hoursAfterPublish: Math.round(age * 10) / 10,
  }));
}
