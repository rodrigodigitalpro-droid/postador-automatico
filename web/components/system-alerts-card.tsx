import { AlertTriangle, BellOff, CheckCircle2, Mail, MailX } from 'lucide-react';

// ============================================================
// M-209 — "Alertas do motor": o que o Postador tentou te dizer.
//
// Auditoria de 14/09/2026: nenhum e-mail do motor chegou ao dono em 9 semanas
// (Resend 403) e nada no produto mostrava isso — "silêncio = tudo certo" era
// indistinguível de "ninguém conseguiu falar". Este card lê system_alerts,
// que o motor grava ANTES de tentar entregar: se o e-mail morrer, o alerta
// aparece aqui com o motivo. Silêncio passa a ser auditável.
// ============================================================

export interface SystemAlertView {
  id: string;
  createdAt: Date;
  source: string;
  severity: string;
  subject: string;
  deliveredVia: string | null;
  error: string | null;
}

const FONTE_LABEL: Record<string, string> = {
  watchdog: 'Vigia do motor',
  'daily-guard': 'Guarda diária',
  'send-weekly-report': 'Relatório semanal',
  'collect-insights': 'Coleta de métricas',
  'publish-approved': 'Publicação',
  'refresh-tokens': 'Renovação de acesso',
};

function formatBrt(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function haQuantoTempo(date: Date, agora: Date): string {
  const min = Math.max(0, Math.round((agora.getTime() - date.getTime()) / 60_000));
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dias`;
}

export function SystemAlertsCard({ alerts, agora = new Date() }: { alerts: SystemAlertView[]; agora?: Date }) {
  const ultimo = alerts[0] ?? null;
  const naoEntregues = alerts.filter((a) => !a.deliveredVia).length;

  return (
    <div className="space-y-3 rounded-xl border border-border/60 bg-card/40 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-lg font-semibold">Alertas do motor</h3>
        <span className="text-xs text-muted-foreground">
          {ultimo ? `último ${haQuantoTempo(ultimo.createdAt, agora)}` : 'nenhum alerta registrado'}
        </span>
      </div>

      {alerts.length === 0 ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
          Nenhum alerta. O motor grava aqui tudo que precisar te dizer — mesmo
          quando o e-mail não sai. Silêncio aqui significa que o dia está em ordem.
        </p>
      ) : (
        <>
          {naoEntregues > 0 && (
            <p className="flex items-start gap-2 text-xs text-amber-300">
              <MailX className="mt-0.5 size-3.5 shrink-0" />
              {naoEntregues} alerta{naoEntregues !== 1 ? 's' : ''} não chegou por e-mail — o motivo
              está em cada linha. Verificar o domínio no Resend resolve.
            </p>
          )}
          <ul className="divide-y divide-border/40">
            {alerts.map((a) => (
              <li key={a.id} className="flex gap-3 py-2 text-sm">
                {a.severity === 'error' ? (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
                ) : a.severity === 'warn' ? (
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                ) : (
                  <BellOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{a.subject}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatBrt(a.createdAt)} · {FONTE_LABEL[a.source] ?? a.source}
                    {a.deliveredVia ? (
                      <span className="ml-2 inline-flex items-center gap-1 text-emerald-400">
                        <Mail className="size-3" /> e-mail enviado
                        {a.deliveredVia === 'sandbox' ? ' (remetente provisório)' : ''}
                      </span>
                    ) : (
                      <span className="ml-2 inline-flex items-center gap-1 text-amber-400">
                        <MailX className="size-3" /> e-mail não saiu
                        {a.error ? `: ${a.error.slice(0, 90)}` : ''}
                      </span>
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
