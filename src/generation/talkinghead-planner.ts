/**
 * talkinghead-planner — F1.C: tipos do PLANO DE CONTEÚDO do reel talking-head.
 *
 * O editor "pensa antes de cortar": em vez da EDL puramente heurística
 * (planTalkingHeadEdl), um PLANO por trecho decide o tratamento de cada parte do
 * vídeo:
 *   - hook / intro / CTA / payoff → "face-direct" (avatar falando direto pra
 *     câmera, SEM b-roll; só Ken Burns sutil);
 *   - explicação / demonstração → "broll" (b-roll demonstrativo da ferramenta;
 *     `brollQuery` diz O QUE buscar — usado pelo b-roll sob demanda).
 *
 * O plano vem do LLM (planTalkingHeadContent) com FALLBACK gracioso para a EDL
 * heurística. `edlFromContentPlan` (em video-builder) mapeia plano→EDL. As regras
 * duras (hook/CTA nunca recebem b-roll) são reforçadas no mapeamento, não só no
 * prompt (LLM é inconsistente).
 */
import { z } from "zod";

/** Papel do trecho na narrativa (hook→corpo→CTA). */
export const TH_TRECHO_TIPOS = [
  "hook",
  "intro",
  "explicacao",
  "demo",
  "transicao",
  "cta",
  "payoff",
] as const;

/** Tratamento visual do trecho. */
export const TH_TREATMENTS = ["face-direct", "broll"] as const;

/** Tipos que SÃO sempre avatar-direto (nunca b-roll), por regra de produção. */
export const FACE_ONLY_TIPOS: ReadonlySet<string> = new Set([
  "hook",
  "intro",
  "cta",
  "payoff",
]);

export const ThTrechoSchema = z.object({
  tipo: z.enum(TH_TRECHO_TIPOS),
  /** início do trecho em segundos (no relógio do vídeo do rosto). */
  t0: z.number().nonnegative(),
  /** fim do trecho em segundos. */
  t1: z.number().positive(),
  tratamento: z.enum(TH_TREATMENTS),
  /** precisa de b-roll demonstrativo? (só faz sentido com tratamento "broll"). */
  brollNeeded: z.boolean().default(false),
  /** 2-5 palavras EN do QUE mostrar no b-roll (ex.: "canva editor ui"). */
  brollQuery: z.string().max(120).optional(),
  /**
   * F2 — domínio OFICIAL da ferramenta mostrada neste b-roll (ex.: "canva.com").
   * Quando presente, o b-roll usa a UI REAL (screenshot da homepage) em vez de
   * imagem genérica de IA. "" / ausente → cai pra IA (brollQuery).
   */
  brollDomain: z.string().max(120).optional(),
  /** dica de zoom sutil (informativo; Ken Burns já é aplicado na base). */
  zoom: z.boolean().optional(),
});
export type ThTrecho = z.infer<typeof ThTrechoSchema>;

export const ContentPlanSchema = z.object({
  /** frase-âncora do HOOK (tarja vermelha); pode ser "" (sem hook). */
  hookFrase: z.string().max(160).default(""),
  trechos: z.array(ThTrechoSchema).min(1),
});
export type ContentPlan = z.infer<typeof ContentPlanSchema>;

/**
 * Faz o parse + validação de um ContentPlan vindo do LLM (JSON). Retorna null em
 * qualquer falha (o chamador cai no fallback heurístico — planTalkingHeadEdl).
 * NÃO lança. PURA.
 */
export function parseContentPlan(raw: unknown): ContentPlan | null {
  const result = ContentPlanSchema.safeParse(raw);
  return result.success ? result.data : null;
}
