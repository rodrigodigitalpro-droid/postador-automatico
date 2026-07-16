// web/lib/zernio-webhook.ts
//
// M-142 — verificação e parse dos WEBHOOKS do Zernio. Funções PURAS
// (testáveis sem rede); a rota app/api/zernio/webhook consome.
//
// Contrato (docs.zernio.com/webhooks): assinatura = HMAC-SHA256 hex minúsculo
// do BODY CRU com o secret do webhook, no header X-Zernio-Signature (alias
// legado X-Late-Signature). Dedup por payload.id == X-Zernio-Event-Id.
// Entrega exige 2xx em 5s; retry 7x com backoff.
import { createHmac, timingSafeEqual } from 'crypto';

/** Verifica a assinatura HMAC-SHA256 do body cru. PURA; timing-safe. */
export function verifyZernioSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string,
): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const provided = signature.trim().toLowerCase();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Subconjunto do payload que a rota usa (WebhookPayloadPost/PostPlatform). */
export interface ZernioWebhookEvent {
  id: string;
  event: string;
  /** ISO 8601 do evento — âncora de ORDEM (o mais novo vence, mesmo fora de ordem). */
  timestamp: string | null;
  publicationId: string | null;
  platformName: string | null;
  platformStatus: string | null;
  platformPostId: string | null;
  publishedUrl: string | null;
  platformError: string | null;
}

/**
 * Parse TOLERANTE do payload do webhook → campos que usamos. PURA; null =
 * fora do contrato (a rota responde 200 e ignora — evento desconhecido nunca
 * gera retry-storm). O vínculo com a NOSSA publicação é o metadata ecoado
 * ({publicationId}, enviado pelo motor no createPost).
 */
export function parseZernioWebhook(raw: unknown): ZernioWebhookEvent | null {
  if (raw === null || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id : null;
  const event = typeof obj.event === 'string' ? obj.event : null;
  if (!id || !event) return null;

  const post = (obj.post ?? {}) as Record<string, unknown>;
  const metadata = (post.metadata ?? {}) as Record<string, unknown>;
  const platform = (obj.platform ?? {}) as Record<string, unknown>;

  return {
    id,
    event,
    timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : null,
    publicationId:
      typeof metadata.publicationId === 'string' ? metadata.publicationId : null,
    platformName: typeof platform.name === 'string' ? platform.name : null,
    platformStatus:
      typeof platform.status === 'string' ? platform.status : null,
    platformPostId:
      typeof platform.platformPostId === 'string'
        ? platform.platformPostId
        : null,
    publishedUrl:
      typeof platform.publishedUrl === 'string' ? platform.publishedUrl : null,
    platformError: typeof platform.error === 'string' ? platform.error : null,
  };
}
