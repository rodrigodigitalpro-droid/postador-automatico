// ============================================================
// W-58 — Funil de conversão do /admin, sem analytics externo.
//
// Módulo PURO (sem DB): recebe as contagens já agregadas pela página e
// calcula as taxas. O funil é CUMULATIVO — cada etapa conta só quem também
// passou pelas anteriores (a query do /admin aplica as condições em cascata),
// então as contagens são não-crescentes. Mesmo assim a função é defensiva:
// contagem inválida vira 0 e taxa nunca passa de 100%.
// ============================================================

export const FUNNEL_STAGES = [
  { key: 'signup', label: 'Cadastro' },
  { key: 'emailVerified', label: 'E-mail verificado' },
  { key: 'onboarded', label: 'Onboarding concluído' },
  { key: 'socialConnected', label: 'Conta social ativa' },
  { key: 'published', label: '1ª publicação' },
  { key: 'subscribed', label: 'Assinatura ativa' },
] as const;

export type FunnelStageKey = (typeof FUNNEL_STAGES)[number]['key'];
export type FunnelCounts = Record<FunnelStageKey, number>;

export interface FunnelStep {
  key: FunnelStageKey;
  label: string;
  count: number;
  /** Fração (0–1) em relação à etapa anterior; null na 1ª etapa ou se a anterior é 0. */
  fromPrevious: number | null;
  /** Fração (0–1) em relação ao cadastro; null se não há cadastros. */
  fromTop: number | null;
}

function sanitize(n: unknown): number {
  const v = typeof n === 'string' ? Number(n) : n;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

function ratio(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.min(1, part / whole);
}

/** W-58 — monta as etapas do funil com taxa etapa-a-etapa e taxa sobre o topo. */
export function computeFunnel(counts: Partial<Record<FunnelStageKey, unknown>>): FunnelStep[] {
  const values = FUNNEL_STAGES.map((s) => sanitize(counts[s.key]));
  const top = values[0];
  return FUNNEL_STAGES.map((s, i) => ({
    key: s.key,
    label: s.label,
    count: values[i],
    fromPrevious: i === 0 ? null : ratio(values[i], values[i - 1]),
    fromTop: ratio(values[i], top),
  }));
}

/** W-58 — formata fração como porcentagem pt-BR ("42,5%"); "—" quando indefinida. */
export function formatRate(rate: number | null): string {
  if (rate === null) return '—';
  return `${(rate * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
}
