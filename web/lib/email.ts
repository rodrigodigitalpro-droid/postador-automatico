import { Resend } from 'resend';
import type { Publication } from '@/db/schema';

// ============================================================
// EMAIL (Fase 12 — NOTIF-01 / NOTIF-02)
// Reutiliza o padrão de envio do Better Auth (lib/auth.ts):
//   new Resend(process.env.RESEND_API_KEY)
//   from: "Postador Automático <noreply@postadorautomatico.com>"
// Init LAZY: NÃO lançar erro no carregamento do módulo se a env var
// faltar (senão o build quebra sem chaves). O erro só ocorre quando
// uma função de envio é realmente chamada.
// ============================================================

const FROM = 'Postador Automático <noreply@postadorautomatico.com>';

let _resend: Resend | null = null;

function getResend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    throw new Error('RESEND_API_KEY não está configurada');
  }
  if (!_resend) {
    _resend = new Resend(key);
  }
  return _resend;
}

/** Base URL da aplicação para montar links absolutos nos emails. */
function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
}

const FORMAT_LABEL: Record<string, string> = {
  image: 'Imagem',
  carousel: 'Carrossel',
  reel: 'Reel',
  // M-108 #C4 — 'text' é o post de texto puro nativo do Threads (produce-media
  // emite format:"text"). Sem esta entrada, o email de falha caía no fallback
  // e mostrava o slug cru "text" em vez de um rótulo legível.
  text: 'Texto',
};

interface SendPublicationFailureEmailArgs {
  to: string;
  publication: Publication;
  accountUsername: string | null;
}

/**
 * NOTIF-01 — Email de falha de publicação.
 * Envia ao dono o motivo da falha e um link para o histórico.
 */
export async function sendPublicationFailureEmail({
  to,
  publication,
  accountUsername,
}: SendPublicationFailureEmailArgs): Promise<void> {
  const formatLabel = FORMAT_LABEL[publication.format] ?? publication.format;
  const account = accountUsername ?? 'sua conta conectada';
  const reason = publication.failureReason ?? 'Motivo não informado';
  const historyUrl = `${appUrl()}/history`;

  await getResend().emails.send({
    from: FROM,
    to,
    subject: 'Falha ao publicar seu conteúdo',
    html: `
      <p>Olá,</p>
      <p>Não foi possível publicar o conteúdo (<strong>${formatLabel}</strong>) em <strong>${account}</strong>.</p>
      <p><strong>Motivo:</strong> ${reason}</p>
      <p>Veja os detalhes e reenvie pelo seu <a href="${historyUrl}">histórico de publicações</a>.</p>
      <p>— Postador Automático</p>
    `,
  });
}

interface SendTrialEndingEmailArgs {
  to: string;
  trialEndsAt: Date;
}

/**
 * NOTIF-02 — Email de trial expirando.
 * Enviado quando faltam ~3 dias para o fim do período de teste.
 */
export async function sendTrialEndingEmail({
  to,
  trialEndsAt,
}: SendTrialEndingEmailArgs): Promise<void> {
  const billingUrl = `${appUrl()}/billing`;
  const endsAtLabel = trialEndsAt.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  await getResend().emails.send({
    from: FROM,
    to,
    subject: 'Seu período de teste está acabando',
    html: `
      <p>Olá,</p>
      <p>Seu período de teste do Postador Automático termina em <strong>${endsAtLabel}</strong>.</p>
      <p>Para continuar publicando sem interrupções, escolha um plano:</p>
      <p><a href="${billingUrl}">Ver planos e assinar</a></p>
      <p>— Postador Automático</p>
    `,
  });
}

interface SendPaymentFailedEmailArgs {
  to: string;
}

/**
 * AUD-F4 (DUNNING) — Email de falha de pagamento (transição p/ 'past_due').
 * Enviado UMA vez na entrada em past_due pelo webhook do Stripe (o guard
 * shouldNotifyPastDue garante que não spamamos a cada retry de cobrança).
 *
 * GRACIOSO POR DESIGN: diferente dos outros envios (chamados pelo cron, que
 * captura exceções), este roda DENTRO do webhook, que deve devolver 200 rápido.
 * Sem RESEND_API_KEY apenas loga (sem chave = sem envio, não é erro); qualquer
 * falha de envio é engolida com log — NUNCA deixa o webhook cair (não-2xx faria
 * o Stripe reprocessar o evento inteiro à toa). Nunca loga a chave/segredos.
 */
export async function sendPaymentFailedEmail({
  to,
}: SendPaymentFailedEmailArgs): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.info('[email] RESEND_API_KEY ausente — email de falha de pagamento não enviado (fallback gracioso)');
    return;
  }
  const billingUrl = `${appUrl()}/billing`;
  try {
    await getResend().emails.send({
      from: FROM,
      to,
      subject: 'Falha no pagamento — sua assinatura do Postador',
      html: `
        <p>Olá,</p>
        <p>Não conseguimos processar o pagamento da sua assinatura do <strong>Postador Automático</strong>.</p>
        <p>Enquanto o pagamento estiver pendente, <strong>as publicações automáticas serão pausadas</strong> se o cartão não for atualizado.</p>
        <p>Atualize seu meio de pagamento para continuar publicando sem interrupções:</p>
        <p><a href="${billingUrl}">Atualizar meu cartão</a></p>
        <p>— Postador Automático</p>
      `,
    });
  } catch (err) {
    // Best-effort: falha de email não pode derrubar o webhook.
    console.error('[email] falha ao enviar email de pagamento pendente', err);
  }
}
