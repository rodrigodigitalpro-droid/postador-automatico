import { task } from "@trigger.dev/sdk";

/**
 * Smoke test task — verifica que o projeto está deployado e rodando na nuvem.
 * Disparar via dashboard Trigger.dev ou CLI: npx trigger.dev@latest trigger smoke-test
 */
export const smokeTestTask = task({
  id: "smoke-test",
  run: async (payload: { message?: string }) => {
    const message = payload.message ?? "Smoke test executado com sucesso";
    const executedAt = new Date().toISOString();

    console.log(`[smoke-test] ${message}`);
    console.log(`[smoke-test] Executando na nuvem em: ${executedAt}`);
    console.log(`[smoke-test] Ambiente: ${process.env.TRIGGER_ENVIRONMENT ?? "desconhecido"}`);

    return {
      success: true,
      message,
      executedAt,
      environment: process.env.TRIGGER_ENVIRONMENT ?? "desconhecido",
    };
  },
});
