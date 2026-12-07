/**
 * ai-label — Fase 15 (M-273): RÓTULO DE IA PELA API (Playbook RB23, RB53–RB57).
 *
 * Post com avatar de IA (`publications.has_ai_avatar`) sai com o rótulo
 * oficial de cada rede:
 *   - Instagram: `is_ai_generated=true` no container (no carrossel, só no pai);
 *   - Threads:   `is_made_with_ai=true` no container (no carrossel, só no pai);
 *   - YouTube:   `status.containsSyntheticMedia` — M-276 (Playbook v1.1, fase
 *                sem avatar): true só com avatar ou no vídeo de terceiro do
 *                radar (RB55t); false no resto (RB55s). Ver
 *                youtubeNeedsSyntheticLabel.
 * O rótulo nunca substitui o selo na tela, e o selo nunca substitui o rótulo.
 *
 * Depois de publicar, a coleta lê o rótulo de volta (RB57) e grava em
 * publication_targets.ai_label_check: ok | falso | nao_verificavel.
 *
 * Flag `AI_LABEL_API` (default ligada): desliga o ENVIO sem deploy.
 */
import { envFlag } from "../config/env.js";
import { META_GRAPH_BASE } from "./meta-api-version.js";

const THREADS_API_BASE = "https://graph.threads.net/v1.0";

export type AiLabelCheck = "ok" | "falso" | "nao_verificavel";

/** Flag do envio do rótulo (default ligada). */
export function aiLabelApiEnabled(): boolean {
  return envFlag("AI_LABEL_API", true);
}

/**
 * O post pede o rótulo de IA? Com avatar, ou (P-0009/T-04, RB55t) com
 * `ai_label_required` (captura de página com saída fotorrealista gerada por
 * IA), e com a flag ligada.
 */
export function wantsAiLabel(pub: { hasAiAvatar?: boolean | null; aiLabelRequired?: boolean | null }): boolean {
  return (pub.hasAiAvatar === true || pub.aiLabelRequired === true) && aiLabelApiEnabled();
}

/**
 * P-0009/T-04 (§8.18.8, RB55t): a ferramenta da Demo está em
 * `ferramentas_saida_fotorrealista`? Então o post do produtor leva
 * `ai_label_required = true`. PURO.
 */
export function rotuloPorFerramenta(ferramenta: string | null | undefined, fotorrealistas: readonly string[]): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!ferramenta) return false;
  const f = norm(ferramenta);
  return fotorrealistas.some((x) => norm(x) === f || f.startsWith(`${norm(x)}_`));
}

/**
 * M-276 — o Short pede `containsSyntheticMedia=true`? (Playbook v1.1 §8.15.6)
 *   - com avatar de IA → sim (RB55);
 *   - vídeo de terceiro trazido pelo radar (semente `outlier_terceiro`): o
 *     robô ainda não sabe se a cena é fotorrealista feita por IA, então vai o
 *     lado seguro, sim (RB55t);
 *   - o resto (sem avatar, sem voz, sem cena fotorrealista gerada) → não
 *     (RB55s; RB56s).
 * `YOUTUBE_SYNTHETIC_ALL=on` volta a declarar em todo Short sem deploy (para
 * o caso de o YouTube passar a rotular sozinho, RB56s). O kill-switch
 * `YOUTUBE_DISABLE_SYNTHETIC_DECLARATION=true` continua desligando tudo.
 */
export function youtubeNeedsSyntheticLabel(pub: {
  hasAiAvatar?: boolean | null;
  seedType?: string | null;
}): boolean {
  if (envFlag("YOUTUBE_SYNTHETIC_ALL", false)) return true;
  return pub.hasAiAvatar === true || pub.seedType === "outlier_terceiro";
}

/** Nome do campo do rótulo em cada rede da Meta. */
export const AI_LABEL_FIELD = {
  instagram: "is_ai_generated",
  instagram_story: "is_ai_generated",
  threads: "is_made_with_ai",
} as const;

/**
 * PURA — interpreta a leitura de volta do rótulo.
 *   - o campo veio true  → ok
 *   - o campo veio false → falso (a rede não aplicou: avisar o dono)
 *   - o campo não veio, ou veio erro → nao_verificavel (não é falha)
 */
export function parseAiLabelReadback(
  data: unknown,
  field: string
): AiLabelCheck {
  if (!data || typeof data !== "object") return "nao_verificavel";
  const obj = data as Record<string, unknown>;
  if (obj.error) return "nao_verificavel";
  const v = obj[field];
  if (v === true || v === "true") return "ok";
  if (v === false || v === "false") return "falso";
  return "nao_verificavel";
}

/** PURA — leitura do YouTube a partir do containsSyntheticMedia do videos.list. */
export function youtubeAiLabelCheck(
  containsSyntheticMedia: boolean | null | undefined
): AiLabelCheck {
  if (containsSyntheticMedia === true) return "ok";
  if (containsSyntheticMedia === false) return "falso";
  return "nao_verificavel";
}

/**
 * Lê o rótulo de volta numa rede da Meta. Nunca lança: falha de rede ou campo
 * desconhecido pela API viram `nao_verificavel`. O token NUNCA é logado.
 */
export async function fetchMetaAiLabel(
  platform: "instagram" | "instagram_story" | "threads",
  mediaId: string,
  accessToken: string
): Promise<AiLabelCheck> {
  const field = AI_LABEL_FIELD[platform];
  const base = platform === "threads" ? THREADS_API_BASE : META_GRAPH_BASE;
  try {
    const res = await fetch(
      `${base}/${mediaId}?fields=${field}&access_token=${accessToken}`,
      { signal: AbortSignal.timeout(15_000) }
    );
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) return "nao_verificavel";
    return parseAiLabelReadback(data, field);
  } catch {
    return "nao_verificavel";
  }
}
