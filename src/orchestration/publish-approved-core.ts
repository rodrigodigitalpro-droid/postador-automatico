/**
 * publish-approved-core — Lógica pura/testável da task publish-approved.
 *
 * Publica UMA linha de `publications` aprovada via um MetaApiClient.
 * Não toca no banco diretamente: recebe os dados já carregados (publicação +
 * conta social) e um cliente Meta, e retorna o mediaId. A task envolve isto
 * com lookup no banco, UPDATEs de status e try/catch por item.
 *
 * Caption final = caption + "\n\n" + hashtags (ESPELHA publish-task.ts).
 * O token NUNCA é logado.
 */

import { capHashtagBlock } from "../generation/anti-slop-guard.js";

// AUD-F2 — janela de "claim em voo". Um claim (status='publishing') mais NOVO
// que STALE_CLAIM_MS pode pertencer a um run VIVO (o cron dá até maxDuration=480s
// por run; um disparo manual pode rodar concorrente). Só recuperamos como órfão
// claims mais velhos que isto — 10min > 480s do run + margem. Falhar um claim em
// voo perderia um item legítimo (e, pior, poderia forçar reaprovação de um post
// que já saiu na Meta → duplicata).
export const STALE_CLAIM_MS = 10 * 60_000; // 10 min

/**
 * AUD-F2 — decide se um claim 'publishing' é ÓRFÃO (de run morto) e pode ser
 * recuperado como 'failed', ou se ainda pode estar EM VOO num run vivo.
 *
 * `claimedAt` = publications.updatedAt no momento da reserva (o Passo 1 carimba).
 *   - null → linha antiga sem carimbo (pré-AUD-F2): trata como órfão (true), pois
 *     não temos como provar que está em voo — o comportamento seguro histórico.
 *   - claim recente (dentro da janela) → EM VOO (false): não mexer.
 *   - claim velho (fora da janela) → órfão (true): recuperar.
 */
export function isStaleClaim(
  claimedAt: Date | null,
  now: Date,
  staleMs: number = STALE_CLAIM_MS
): boolean {
  if (!claimedAt) return true;
  return now.getTime() - claimedAt.getTime() >= staleMs;
}

/** Cliente Meta mínimo (subset de MetaApiClient) — facilita mocking nos testes. */
export interface MetaPublisher {
  publishImage(imageUrl: string, caption: string): Promise<string>;
  publishCarousel(imageUrls: string[], caption: string): Promise<string>;
  publishReel(
    videoUrl: string,
    caption: string,
    coverUrl?: string | null
  ): Promise<string>;
}

/** Linha de publicação relevante para publicar (subset). */
export interface PublishablePublication {
  id: string;
  format: string;
  caption: string | null;
  hashtags: string | null;
  mediaUrl: string | null;
  /** M-140 — variante do reel SEM trilha de biblioteca (YouTube recebe esta
   *  via resolvePublishMediaUrl). Opcional/nullable: fallback pra mediaUrl. */
  mediaUrlNoMusic?: string | null;
  mediaUrls: string | null;
  /** W-41 — capa/thumbnail do reel (cover_url do REELS). Opcional/nullable. */
  coverUrl?: string | null;
  /**
   * M-199/M-204 — duração do vídeo em segundos. Usada pelo Story (teto de 60s
   * da Meta).
   *
   * ⚠️ HISTÓRICO QUE VALE MANTER AQUI: até o M-204 este campo era declarado
   * e NÃO existia como coluna. O comentário original justificava a ausência —
   * "criar uma custaria migration para um caso que quase não ocorre (os reels
   * medidos ficam entre 32s e 55s)". Consequência: o campo chegava sempre
   * `undefined`, o guard de 60s de multi-publisher.ts NUNCA disparou uma vez,
   * e em 09/08/2026 um reel de 66,97s foi mandado à Meta, que recusou o
   * container. A premissa também estava errada — medindo o histórico, os
   * reels vão de 10s a 93s e ~1 em 4 passa do teto. A coluna existe desde a
   * migration 0020; declarar campo sem coluna é fabricar guard que não guarda.
   *
   * Segue opcional só para não quebrar fixtures antigas; em produção vem
   * preenchido pela montagem (ffprobe).
   */
  durationSeconds?: number | null;
  /**
   * Fase 15 (M-273) — o avatar de IA aparece no post: liga o rótulo de IA
   * pela API (Instagram/Threads). Opcional para não quebrar fixtures antigas.
   */
  hasAiAvatar?: boolean | null;
  /** M-276 — tipo da semente (outlier_terceiro = vídeo de terceiro do radar). */
  seedType?: string | null;
  /** P-0009 — 'produtor' para o post do produtor do Playbook. */
  origem?: string | null;
  /**
   * M-204 — variante do reel cortada em 59s com a CTA queimada, gerada na
   * montagem quando o reel passa dos 60s. Presente = é ELA que vai pro Story;
   * o feed continua recebendo o reel inteiro via mediaUrl.
   */
  storyMediaUrl?: string | null;
}

/**
 * Monta a caption final no MESMO padrão de publish-task.ts:
 * caption + "\n\n" + hashtags (quando há hashtags). hashtags já vem como string
 * única do banco (formato do seed).
 *
 * M-233 — o bloco passa pelo teto do Instagram (5 por post, env MAX_HASHTAGS)
 * contando as hashtags do corpo e preservando a assinatura: é a legenda FINAL,
 * então linhas antigas no banco (gravadas com o teto de 8) também respeitam.
 */
export function buildFullCaption(
  caption: string | null,
  hashtags: string | null
): string {
  const base = caption ?? "";
  const tags = capHashtagBlock(base, (hashtags ?? "").trim());
  return base + (tags ? "\n\n" + tags : "");
}

/**
 * Publica a publicação aprovada conforme o formato e retorna o platformMediaId.
 * Lança erro com mensagem clara em caso de dados inválidos ou falha de API.
 */
/** Teto oficial da legenda na Content Publishing API do Instagram. */
const IG_CAPTION_MAX_CHARS = 2200;

/**
 * M-139 — clamp DEFENSIVO da legenda pro Instagram (teto oficial 2200 chars;
 * acima a API rejeita com o código 2207010). Clamp de fronteira de API — a
 * prévia do painel (caption-preview) mostra a legenda completa de propósito:
 * este corte só existe pro caso raro de estouro, preservando palavras. PURA.
 */
export function clampInstagramCaption(caption: string): string {
  if (caption.length <= IG_CAPTION_MAX_CHARS) return caption;
  let cut = caption.slice(0, IG_CAPTION_MAX_CHARS - 1);
  const lastSpace = cut.lastIndexOf(" ");
  cut = cut.slice(
    0,
    lastSpace > IG_CAPTION_MAX_CHARS - 60 ? lastSpace : cut.length
  );
  // review M-139 — o slice pode partir um par substituto (emoji): remove o
  // high surrogate órfão pra nunca mandar UTF-16 inválido pra Graph API.
  cut = cut.replace(/[\uD800-\uDBFF]$/, "");
  return `${cut.trimEnd()}…`;
}

export async function publishApprovedPublication(
  pub: PublishablePublication,
  client: MetaPublisher
): Promise<string> {
  const fullCaption = clampInstagramCaption(
    buildFullCaption(pub.caption, pub.hashtags)
  );

  switch (pub.format) {
    case "image": {
      if (!pub.mediaUrl) {
        throw new Error(`publicação ${pub.id} (image) sem mediaUrl`);
      }
      return client.publishImage(pub.mediaUrl, fullCaption);
    }
    case "carousel": {
      if (!pub.mediaUrls) {
        throw new Error(`publicação ${pub.id} (carousel) sem mediaUrls`);
      }
      let urls: unknown;
      try {
        urls = JSON.parse(pub.mediaUrls);
      } catch {
        throw new Error(
          `publicação ${pub.id} (carousel) com mediaUrls JSON inválido`
        );
      }
      if (!Array.isArray(urls) || urls.length < 2) {
        throw new Error(
          `publicação ${pub.id} (carousel) precisa de pelo menos 2 mediaUrls`
        );
      }
      return client.publishCarousel(urls as string[], fullCaption);
    }
    case "reel": {
      if (!pub.mediaUrl) {
        throw new Error(`publicação ${pub.id} (reel) sem mediaUrl`);
      }
      // W-41 — passa cover_url SÓ quando há capa (mantém compat. retroativa:
      // sem capa, a chamada é idêntica ao comportamento anterior).
      return pub.coverUrl
        ? client.publishReel(pub.mediaUrl, fullCaption, pub.coverUrl)
        : client.publishReel(pub.mediaUrl, fullCaption);
    }
    default:
      throw new Error(
        `publicação ${pub.id} com formato desconhecido: ${pub.format}`
      );
  }
}
