import { task, AbortTaskRunError, logger, schedules } from "@trigger.dev/sdk";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { hoursToCrons } from "../src/scheduling/hours-to-crons.js";
import { pipelineSchedulerTask } from "./pipeline-scheduler.js";
import { suggestSchedule } from "../src/scheduling/build-schedule-prompt.js";
import { fetchDailyInsights } from "../src/scheduling/meta-insights.js";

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
      case "ia-sem-dados": {
        const suggestion = await suggestSchedule(config);
        cronExpressions = hoursToCrons(suggestion.suggested_times);
        logger.info("setup-schedule: horarios sugeridos por IA (sem dados)", {
          clientId: config.clientId,
          times: suggestion.suggested_times,
          justification: suggestion.justification,
        });
        break;
      }
      case "ia-com-dados": {
        const token = process.env[config.instagram.accessTokenEnvVar];
        if (!token) {
          // Fallback gracioso: se token nao disponivel, usar ia-sem-dados
          logger.info("setup-schedule: token nao encontrado, fallback para ia-sem-dados", {
            clientId: config.clientId,
            envVar: config.instagram.accessTokenEnvVar,
          });
          const suggestion = await suggestSchedule(config);
          cronExpressions = hoursToCrons(suggestion.suggested_times);
          break;
        }

        let insights;
        try {
          insights = await fetchDailyInsights(config.instagram.pageId, token);
        } catch (err) {
          // Fallback gracioso: se Meta API falha (ex: permissao negada), usar ia-sem-dados
          logger.info("setup-schedule: Meta Insights falhou, fallback para ia-sem-dados", {
            clientId: config.clientId,
            error: err instanceof Error ? err.message : String(err),
          });
          const suggestion = await suggestSchedule(config);
          cronExpressions = hoursToCrons(suggestion.suggested_times);
          break;
        }

        // Combinar dados reais com analise Gemini
        const suggestion = await suggestSchedule(config, insights);
        cronExpressions = hoursToCrons(suggestion.suggested_times);
        logger.info("setup-schedule: horarios otimizados por IA (com dados reais)", {
          clientId: config.clientId,
          times: suggestion.suggested_times,
          justification: suggestion.justification,
          insightDays: insights.length,
        });
        break;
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
