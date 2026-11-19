// trigger/init.ts
import { tasks, wait } from "@trigger.dev/sdk";
import * as Sentry from "@sentry/node";
import { envFlag } from "../src/config/env.js";
import { setQuotaSleeper } from "../src/generation/model-fallback.js";

/**
 * M-222 — esperas de quota do Gemini (45s/75s) via checkpoint (wait.for), que
 * não cobra compute enquanto espera, em vez do setTimeout com o processo vivo.
 * Atrás de QUOTA_WAIT_CHECKPOINT (default OFF). O middleware global sabe a task
 * do run (ctx.task.id) e NÃO registra o sleeper nas tasks de mídia — elas
 * guardam estado em disco/processos filhos (ffmpeg, Chrome) que não devem
 * atravessar checkpoint/restore. Lista configurável em
 * QUOTA_WAIT_CHECKPOINT_EXCLUDE (IDs separados por vírgula; default abaixo).
 * Falha do wait.for cai no timer dentro do próprio model-fallback.
 */
const QUOTA_CHECKPOINT_EXCLUDE_DEFAULT =
  "video-task,assemble-tweet-reel,carousel-task";

if (envFlag("QUOTA_WAIT_CHECKPOINT", false)) {
  const excluded = new Set(
    (process.env.QUOTA_WAIT_CHECKPOINT_EXCLUDE ?? QUOTA_CHECKPOINT_EXCLUDE_DEFAULT)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  tasks.middleware("quota-wait-checkpoint", async ({ ctx, next }) => {
    if (excluded.has(ctx.task.id)) {
      setQuotaSleeper(null);
      return next();
    }
    setQuotaSleeper(async (ms) => {
      await wait.for({ seconds: Math.max(1, Math.ceil(ms / 1000)) });
    });
    try {
      await next();
    } finally {
      setQuotaSleeper(null);
    }
  });
}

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
