// web/app/api/zernio/webhook/route.ts
//
// M-142 — receptor dos WEBHOOKS do Zernio (fase 1). O motor publica com
// publishNow (resposta síncrona), então este receptor cobre o que chega
// DEPOIS: o permalink do TikTok (post.tiktok.url_resolved — o id público
// resolve minutos após a publicação) e falhas PERMANENTES tardias
// (post.platform.failed) — a mesma vigilância pós-publicação do M-139.
//
// Segurança: assinatura HMAC-SHA256 do body cru (X-Zernio-Signature) com
// ZERNIO_WEBHOOK_SECRET. Sem o secret no env → 503 (nunca aceita às cegas).
// Idempotência: os UPDATEs são SETs idempotentes; o retry do Zernio (7x)
// re-aplica o mesmo estado sem efeito colateral.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { publications, publicationTargets } from '@/db/schema';
import { and, eq, isNull, or, lt, sql } from 'drizzle-orm';
import {
  verifyZernioSignature,
  parseZernioWebhook,
  formatPlatformFailure,
} from '@/lib/zernio-webhook';

/** M-142 — só redes publicadas via Zernio (allowlist estrutural). */
const ZERNIO_PLATFORMS = new Set(['tiktok', 'linkedin']);

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const secret = (process.env.ZERNIO_WEBHOOK_SECRET ?? '').trim();
  if (!secret) {
    // Sem secret configurado o endpoint não valida nada — recusa (o painel
    // do Zernio desabilita o webhook após falhas; melhor que aceitar cego).
    return NextResponse.json(
      { error: 'ZERNIO_WEBHOOK_SECRET não configurado' },
      { status: 503 },
    );
  }

  const rawBody = await req.text();
  const signature =
    req.headers.get('x-zernio-signature') ??
    req.headers.get('x-late-signature');
  if (!verifyZernioSignature(rawBody, signature, secret)) {
    return NextResponse.json({ error: 'assinatura inválida' }, { status: 401 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400 });
  }
  const event = parseZernioWebhook(parsed);
  // Evento fora do contrato/desconhecido, sem vínculo com a nossa publicação,
  // ou de rede que NÃO publicamos via Zernio → 200 (nunca gerar retry-storm).
  if (
    !event ||
    !event.publicationId ||
    !event.platformName ||
    !ZERNIO_PLATFORMS.has(event.platformName)
  ) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  // review M-142 — ORDENAÇÃO: o webhook pode chegar FORA DE ORDEM (um
  // 'published' atrasado revertendo um 'failed' mais novo, ou vice-versa). O
  // publishedAt do target vira a âncora: a transição só se aplica se o evento
  // for MAIS NOVO que o último aplicado (sem coluna nova). Evento sem
  // timestamp → agora (aplica; retry do MESMO evento é idempotente no SET).
  const eventTs = event.timestamp ? new Date(event.timestamp) : new Date();
  const isNewer = or(
    isNull(publicationTargets.publishedAt),
    lt(publicationTargets.publishedAt, eventTs),
  );

  try {
    if (
      event.event === 'post.tiktok.url_resolved' ||
      event.event === 'post.platform.published'
    ) {
      // Consolida o id público da rede (o motor pode ter gravado o
      // placeholder "zernio:<postId>" quando o TikTok ainda não tinha
      // resolvido o id) e marca published — só se este evento é o mais novo.
      await db
        .update(publicationTargets)
        .set({
          status: 'published',
          ...(event.platformPostId
            ? { platformMediaId: event.platformPostId }
            : {}),
          failureReason: null,
          publishedAt: eventTs,
        })
        .where(
          and(
            eq(publicationTargets.publicationId, event.publicationId),
            eq(publicationTargets.platform, event.platformName),
            isNewer,
          ),
        );

      // Permalink: a coluna é única por publicação (o IG manda em post
      // multi-rede) — só preenche quando ainda está vazia.
      if (event.publishedUrl) {
        await db
          .update(publications)
          .set({ permalink: event.publishedUrl })
          .where(
            and(
              eq(publications.id, event.publicationId),
              isNull(publications.permalink),
            ),
          );
      }
    } else if (event.event === 'post.platform.failed') {
      // Só falha PERMANENTE dispara este evento (contrato do Zernio). Só
      // reverte pra failed se for mais novo que o último estado aplicado
      // (um failed atrasado não derruba um published mais recente).
      await db
        .update(publicationTargets)
        .set({
          status: 'failed',
          // M-212 — capacidade do provedor ganha o prefixo [capacidade].
          failureReason: formatPlatformFailure(event.platformName, event.platformError),
          publishedAt: eventTs,
        })
        .where(
          and(
            eq(publicationTargets.publicationId, event.publicationId),
            eq(publicationTargets.platform, event.platformName),
            isNewer,
          ),
        );
    }
    // demais eventos: ack silencioso (assinamos só os que tratamos).

    return NextResponse.json({ ok: true });
  } catch (err) {
    // Erro de banco transitório → 500 (o Zernio retenta com backoff).
    console.error(
      '[zernio-webhook] falha ao processar evento',
      event.event,
      err instanceof Error ? err.message : String(err),
    );
    return NextResponse.json({ error: 'erro interno' }, { status: 500 });
  }
}
