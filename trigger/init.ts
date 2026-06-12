// trigger/init.ts
import { tasks } from "@trigger.dev/sdk";
import * as Sentry from "@sentry/node";

/**
 * init — carregado automaticamente pelo Trigger.dev antes de qualquer task
 * (convenção: arquivo init.ts dentro de `dirs`). Observabilidade central (I-03).
 *
 * Sem SENTRY_DSN no ambiente: nenhum init, nenhum hook — o motor se comporta
 * exatamente como antes. Com a variável definida, toda task que falhar em
 * definitivo (após esgotar os retries) envia a exceção ao Sentry.
 */
const dsn = process.env.SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    // defaultIntegrations:false — as integrações default do @sentry/node
    // conflitam com o interceptor de console do Trigger.dev; a captura
    // manual no hook abaixo é suficiente para o nosso caso.
    defaultIntegrations: false,
    environment:
      process.env.NODE_ENV === "production" ? "production" : "development",
  });

  tasks.onFailure(async ({ payload, error, ctx }) => {
    Sentry.captureException(error, {
      extra: {
        taskId: ctx.task.id,
        runId: ctx.run.id,
        // Payloads de task nunca carregam tokens (regra de segurança do projeto).
        // Truncado: o limite de evento do Sentry é 200KB — payload gigante
        // derrubaria o evento inteiro silenciosamente.
        payload: JSON.stringify(payload ?? null).slice(0, 8192),
      },
    });
    // O processo do run encerra logo após o hook — flush garante o envio.
    await Sentry.flush(2000);
  });
}
