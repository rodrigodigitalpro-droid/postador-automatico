import { task, AbortTaskRunError, logger, schedules } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { hoursToCrons } from "../src/scheduling/hours-to-crons.js";
import { pipelineSchedulerTask } from "./pipeline-scheduler.js";

export const setupScheduleTask = task({
  id: "setup-schedule",
  retry: { maxAttempts: 2 },
  run: async (payload: { clientConfig: unknown }) => {
    // Step 0: Validar clientConfig
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const config = configResult.data;

    logger.info("setup-schedule: iniciando", {
      clientId: config.clientId,
      modo: config.modoAgendamento,
    });

    let cronExpressions: string[];

    switch (config.modoAgendamento) {
      case "manual": {
        if (!config.horariosFixos?.length) {
          throw new AbortTaskRunError(
            "modoAgendamento=manual requer horariosFixos com pelo menos 1 horario"
          );
        }
        cronExpressions = hoursToCrons(config.horariosFixos);
        break;
      }
      case "ia-sem-dados":
      case "ia-com-dados": {
        // Modos IA implementados no Plan 02 (suggestSchedule + fetchDailyInsights)
        // Por ora, placeholder que sera substituido — nao eh "v1 simplificado",
        // eh que o Plan 02 adiciona as funcoes e completa este switch.
        throw new AbortTaskRunError(
          `Modo ${config.modoAgendamento} sera implementado no Plan 02`
        );
      }
    }

    // Criar/atualizar schedules (idempotente via deduplicationKey)
    const created = [];
    for (let i = 0; i < cronExpressions.length; i++) {
      const schedule = await schedules.create({
        task: pipelineSchedulerTask.id,
        cron: cronExpressions[i],
        timezone: "America/Sao_Paulo",
        externalId: config.clientId,
        deduplicationKey: `${config.clientId}-schedule-${i}`,
      });
      created.push(schedule);
    }

    logger.info("setup-schedule: crons criados", {
      clientId: config.clientId,
      count: created.length,
      crons: cronExpressions,
    });

    return {
      clientId: config.clientId,
      schedulesCreated: created.length,
      crons: cronExpressions,
    };
  },
});
