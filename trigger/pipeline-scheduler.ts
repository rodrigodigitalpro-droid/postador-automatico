import { schedules, logger } from "@trigger.dev/sdk";
import { pipelineRunTask } from "./pipeline-run.js";
import { ClientConfigSchema } from "../src/schemas/client-config.js";

// ⚠️ FLUXO LEGADO SINGLE-TENANT (pré-SaaS). Lê a config de uma env var
// `CLIENT_CONFIG_<clientId>` que SÓ o operador do projeto define — não é
// alcançável por usuários do SaaS. Por isso fica FORA do paywall por
// assinatura (W-26), que gera o fluxo MULTIUSUÁRIO dirigido pelo banco
// (enqueue-for-active-accounts + publish-approved). O caminho SaaS é o
// canônico; este permanece apenas como atalho manual do operador.
// Se um dia for reaproveitado para clientes, ADICIONAR aqui o gate de
// elegibilidade (hasActiveAccess) antes de disparar o pipeline.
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
