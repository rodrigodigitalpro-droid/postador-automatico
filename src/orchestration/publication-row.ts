/**
 * publication-row — Mapeia GeneratedContent + mídia produzida em uma linha da
 * tabela `publications` (status 'pending') do dashboard.
 *
 * Espelha o formato gravado por web/app/api/seed/route.ts:
 *   - hashtags: string única, tokens prefixados com '#', separados por espaço
 *     (ex.: "#saude #habitos").
 *   - slides: JSON.stringify de array de strings (textos dos slides), só carousel.
 *   - mediaUrl: single (image/reel). mediaUrls: JSON array de URLs (carousel).
 *
 * Função pura e testável — o INSERT real fica na task enqueue-content.
 */
import type { GeneratedContent } from "../schemas/generated-content.js";
import type { ProducedMedia } from "./produce-media.js";
// M-215 — o fallback de hashtags passa pela MESMA denylist da copy gerada.
import { sanitizeHashtags } from "../generation/anti-slop-guard.js";
import type { NewPublication } from "../db/schema.js";

/**
 * Formata hashtags no MESMO formato do seed: string única com tokens prefixados
 * por '#' separados por espaço. Idempotente quanto ao '#' (não duplica).
 */
export function formatHashtags(hashtags: string[]): string {
  return hashtags
    .map((h) => (h.startsWith("#") ? h : `#${h}`))
    .join(" ");
}

/**
 * M-215 — hashtag do NICHO: translitera acentos (NFD) antes de filtrar.
 * O filtro antigo /[^a-z0-9]/ APAGAVA o acento — "Inteligência Artificial"
 * virou "#intelignciaartificial" em 11 posts publicados. PURA.
 */
export function nicheHashtag(niche: string | null | undefined): string {
  return (niche ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/**
 * M-215 — hashtags de FALLBACK (quando a copy gerada não trouxe nenhuma):
 * nicho transliterado + extras, tudo passando por sanitizeHashtags — a
 * denylist do próprio motor. "#viral #reels" (ambas na denylist) saíram em 8
 * posts porque formatHashtags só prefixa '#'. Sem tag boa → string vazia:
 * melhor nenhuma hashtag que tag de spam. PURA.
 */
export function fallbackHashtags(
  niche: string | null | undefined,
  extras: readonly string[]
): string {
  const candidatas = Array.from(
    new Set([nicheHashtag(niche), ...extras.map((e) => e.trim().toLowerCase())])
  ).filter((t) => t.length > 0);
  const { hashtags } = sanitizeHashtags(candidatas);
  return formatHashtags(hashtags);
}

/**
 * Remove markdown de ênfase do texto (a IA às vezes escreve *assim* ou **assim**;
 * o Instagram mostra os símbolos LITERALMENTE). Belt — o prompt também proíbe.
 */
export function stripMarkdown(s: string): string {
  return s.replace(/\*\*/g, "").replace(/\*/g, "").replace(/`/g, "");
}

export interface BuildPublicationRowInput {
  id: string;
  userId: string;
  socialAccountId: string;
  generatedContent: GeneratedContent;
  produced: ProducedMedia;
  scheduledFor?: Date | null;
  triggerRunId?: string | null;
  now?: Date;
  /** Fase 3 — atribuição editorial (pilar/etapa/intenção). */
  pillar?: string | null;
  funnelStage?: string | null;
  intent?: string | null;
  /** Fase 4 — link rastreável (short code + URL de destino com UTMs). */
  shortCode?: string | null;
  trackedUrl?: string | null;
  /**
   * v4.0 Sprint 2 — modo autopilot: status inicial da linha.
   * 'pending' (default, revisão humana) ou 'approved' (auto-publicação:
   * modo 'auto' ou modo 'gate' com nota >= threshold).
   */
  status?: "pending" | "approved";
  /** v4.0 Sprint 2 — veredito do quality gate (null quando o gate não rodou). */
  qualityScore?: number | null;
  qualityNotes?: string | null;
  /** v4.3 — redes-alvo padrão do autopilot (null = instagram na publicação). */
  targetPlatforms?: string[] | null;
  /**
   * M-114 #comment-to-DM — keyword do funil comentário→direct (null = post sem
   * funil DM). O append da linha de convite na LEGENDA é feito ANTES (no
   * enqueue-content, via appendDmFunnelToCaption), pois o motor decide isso com
   * base na conta+trackedUrl; aqui só carimbamos a keyword na linha.
   */
  dmKeyword?: string | null;
}

/**
 * Constrói a linha de publicação (status='pending') a partir do conteúdo gerado
 * e da mídia produzida. Não toca no banco.
 */
export function buildPublicationRow(
  input: BuildPublicationRowInput
): NewPublication {
  const {
    id,
    userId,
    socialAccountId,
    generatedContent,
    produced,
    scheduledFor = null,
    triggerRunId = null,
    now = new Date(),
    pillar = null,
    funnelStage = null,
    intent = null,
    shortCode = null,
    trackedUrl = null,
    status = "pending",
    qualityScore = null,
    qualityNotes = null,
    targetPlatforms = null,
    dmKeyword = null,
  } = input;

  const row: NewPublication = {
    id,
    userId,
    socialAccountId,
    format: produced.format, // 'image' | 'carousel' | 'reel' | 'text'
    caption: stripMarkdown(generatedContent.caption),
    // text (Threads) pode não ter hashtags → guarda. Demais formatos sempre têm.
    hashtags: formatHashtags(generatedContent.hashtags ?? []),
    mediaUrl: null,
    // review M-140 — null no row BASE (não só no case reel): a regeneração
    // in-place (W-36) faz spread do row sobre a linha antiga — sem a chave
    // aqui, um regen reel→image deixaria a variante ANTIGA órfã na coluna.
    mediaUrlNoMusic: null,
    // M-196 — mesma doutrina do M-140: null no row BASE. Na regeneração
    // in-place (W-36) um regen reel→image deixaria a capa ANTIGA órfã.
    coverUrl: null,
    mediaUrls: null,
    slides: null,
    status,
    scheduledFor,
    triggerRunId,
    // Fase 3 — atribuição editorial.
    pillar,
    funnelStage,
    intent,
    // Fase 4 — link rastreável.
    shortCode,
    trackedUrl,
    // v4.0 Sprint 2 — quality gate.
    qualityScore,
    qualityNotes,
    // v4.3 — multiplataforma (JSON; null = instagram).
    targetPlatforms:
      targetPlatforms && targetPlatforms.length > 0
        ? JSON.stringify(targetPlatforms)
        : null,
    // M-114 — keyword do funil comentário→direct (null = sem funil).
    dmKeyword,
    createdAt: now,
    updatedAt: now,
  };

  // Convenção: image/reel → mediaUrl (single); carousel → mediaUrls (JSON array).
  switch (produced.format) {
    case "image":
      row.mediaUrl = produced.mediaUrl;
      break;
    case "reel":
      row.mediaUrl = produced.mediaUrl;
      // M-140 — variante SEM trilha de biblioteca (o YouTube recebe esta;
      // resolvePublishMediaUrl decide por rede). null = uma variante só.
      row.mediaUrlNoMusic = produced.mediaUrlNoMusic ?? null;
      // M-196 — poster do reel (frame do próprio vídeo). Sem ele o card do
      // painel abre a prévia vazia e o dono aprova sem ver o que vai ao ar.
      row.coverUrl = produced.coverUrl ?? null;
      break;
    case "carousel":
      row.mediaUrls = JSON.stringify(produced.mediaUrls);
      row.slides = JSON.stringify(produced.slides);
      break;
  }

  return row;
}
