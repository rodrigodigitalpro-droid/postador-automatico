// src/generation/model-fallback.ts
//
// M-136 — resiliência de quota do FREE TIER num MÓDULO-FOLHA (zero imports do
// projeto). PORQUÊ do move (era parte do gemini-client): o quality-gate
// precisa julgar com o mesmo fallback de modelo do gerador — provado em
// produção no 1º dia do porteiro M-135 (post das 21:01 BRT publicado com
// score null: o gerador sobreviveu ao 429 via flash-lite, o juiz morreu na
// primeira chamada e o fail-open abriu passagem). gemini-client importa
// scoreContentQuality do quality-gate (optimizeContent M-42), então o
// quality-gate importar do gemini-client criaria ciclo — daqui não: este
// arquivo não importa nada.
//
// Os logs mantêm o prefixo "[gemini-client] gemini-quota:" BYTE A BYTE — o
// watchdog/dashboard grepa a tag `gemini-quota` (não renomear).

// gemini-2.5-flash: salto grande de qualidade de copy sobre o flash-lite,
// mantendo custo baixo / free tier. Override via env para experimentação.
export const GEMINI_PRIMARY_MODEL =
  process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

// Rede de segurança do FREE TIER: cada modelo tem pool de quota grátis SEPARADO.
// Quando o flash satura (429 diário/por-minuto), caímos para o flash-lite — pool
// muito maior — em vez de derrubar o post do cliente. Sem dinheiro pra API paga,
// é a diferença entre "autopilot vivo" e "autopilot morto". Desligar com "" ou
// igualando ao primário. Ver withModelFallback.
export const GEMINI_FALLBACK_MODEL =
  process.env.GEMINI_FALLBACK_MODEL ?? "gemini-2.5-flash-lite";

/**
 * Detecta erro de QUOTA/rate-limit do Gemini (429 / RESOURCE_EXHAUSTED).
 * O retry padrão do Trigger.dev usa backoff de 1–10s — rápido demais para
 * quota, que reseta em janelas de minutos. Sem isso, as 3 tentativas queimam
 * em segundos e o pipeline diário do cliente morre.
 */
export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /\b429\b|RESOURCE_EXHAUSTED|Too Many Requests|quota/i.test(msg);
}

const QUOTA_BACKOFF_MS = 45_000;
// AUD-F3 — backoff mais longo quando o FALLBACK também recebe 429 (saturação
// dupla): 75s dá tempo da janela por-minuto do free tier resetar. Antes, o 2º
// 429 no fallback matava a geração na hora — era o modo de falha mais provável
// do produto (pico das 9h UTC com N contas gerando).
const FALLBACK_BACKOFF_MS = 75_000;

/**
 * Executa a chamada ao Gemini com UMA segunda tentativa após espera longa
 * quando o erro é de quota. Demais erros propagam imediatamente (o retry
 * do Trigger.dev cobre transientes comuns).
 */
export async function withQuotaBackoff<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isQuotaError(err)) throw err;
    console.warn(
      `[gemini-client] quota excedida (429) — aguardando ${QUOTA_BACKOFF_MS / 1000}s antes de retentar`
    );
    await new Promise((r) => setTimeout(r, QUOTA_BACKOFF_MS));
    return fn();
  }
}

/**
 * Resiliência de quota do FREE TIER para os caminhos de CONTEÚDO (geração visual
 * e texto do Threads) E para os juízes (quality-gate M-136, visual-qa, copy do
 * tweet-reel, frase do radar): o `runWithModel` recebe o NOME do modelo e
 * constrói+chama.
 *   1. tenta o modelo primário;
 *   2. sob 429: espera longa + 1 retry no primário (cobre limite POR-MINUTO);
 *   3. ainda 429: cai para GEMINI_FALLBACK_MODEL (flash-lite — pool de quota
 *      grátis SEPARADO e maior), cobrindo a cota DIÁRIA estourada do flash.
 * Erros não-quota propagam na hora. Generaliza o withQuotaBackoff trocando o
 * modelo no último passo — o que o backoff sozinho não faz (cota diária não
 * reseta em 45s).
 *
 * AUD-F3: se o FALLBACK também recebe 429 (saturação dupla — o modo de falha
 * mais provável no pico), NÃO morre: espera FALLBACK_BACKOFF_MS e dá a última
 * tentativa. Os logs carregam a tag `gemini-quota` (grep no watchdog/dashboard).
 * Exportada para teste (429 duplo → retry com backoff, não morte).
 */
export async function withModelFallback<T>(
  runWithModel: (modelName: string) => Promise<T>,
  primaryModel: string = GEMINI_PRIMARY_MODEL,
  fallbackModel: string = GEMINI_FALLBACK_MODEL
): Promise<T> {
  try {
    return await runWithModel(primaryModel);
  } catch (err) {
    if (!isQuotaError(err)) throw err;
    console.warn(
      `[gemini-client] gemini-quota: 429 no ${primaryModel} — aguardando ${QUOTA_BACKOFF_MS / 1000}s + 1 retry`
    );
    await new Promise((r) => setTimeout(r, QUOTA_BACKOFF_MS));
    try {
      return await runWithModel(primaryModel);
    } catch (err2) {
      if (!isQuotaError(err2)) throw err2;
      if (fallbackModel && fallbackModel !== primaryModel) {
        console.warn(
          `[gemini-client] gemini-quota: quota persistente — fallback para ${fallbackModel} (pool grátis separado)`
        );
        try {
          return await runWithModel(fallbackModel);
        } catch (err3) {
          if (!isQuotaError(err3)) throw err3;
          // Saturação DUPLA (primário + fallback): última cartada com backoff
          // mais longo em vez de derrubar o post do cliente.
          console.warn(
            `[gemini-client] gemini-quota: 429 TAMBÉM no fallback ${fallbackModel} — última tentativa em ${FALLBACK_BACKOFF_MS / 1000}s`
          );
          await new Promise((r) => setTimeout(r, FALLBACK_BACKOFF_MS));
          return runWithModel(fallbackModel);
        }
      }
      throw err2;
    }
  }
}
