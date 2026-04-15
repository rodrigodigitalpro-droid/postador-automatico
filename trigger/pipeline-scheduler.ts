import { schedules, logger } from "@trigger.dev/sdk";
import { pipelineRunTask } from "./pipeline-run.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";

export const pipelineSchedulerTask = schedules.task({
  id: "pipeline-scheduler",
  run: async (payload) => {
    const clientId = payload.externalId;
    if (!clientId) {
      throw new Error("externalId (clientId) nao definido no schedule");
    }

    // Carregar config do env var (pattern do projeto: sem banco de dados)
    const configEnvVar = `CLIENT_CONFIG_${clientId.toUpperCase().replace(/-/g, "_")}`;
    const rawConfig = process.env[configEnvVar];
    if (!rawConfig) {
      throw new Error(`Config nao encontrada: ${configEnvVar}`);
    }

    let clientConfig: unknown;
    try {
      clientConfig = JSON.parse(rawConfig);
    } catch {
      throw new Error(`ClientConfig invalido em ${configEnvVar}: JSON parse failed`);
    }

    // Validar config antes de acionar pipeline
    const configResult = ClientConfigSchema.safeParse(clientConfig);
    if (!configResult.success) {
      throw new Error(`ClientConfig invalido: ${configResult.error.message}`);
    }

    logger.info("pipeline-scheduler: disparando pipeline", { clientId });

    const result = await pipelineRunTask.triggerAndWait({ clientConfig });
    if (!result.ok) {
      throw new Error(`pipeline-run falhou: ${JSON.stringify(result.error)}`);
    }

    logger.info("pipeline-scheduler: pipeline concluido", {
      clientId,
      format: (result.output as any).format,
    });

    return result.output;
  },
});
