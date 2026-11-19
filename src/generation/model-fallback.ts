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
 * M-223 — "thinking" desligado nos JUÍZES e RESPOSTAS curtas (quality-gate,
 * resposta/rascunho de comentário, frase do radar, reescrita de legenda). O
 * gemini-2.5-flash pensa por padrão: tokens de raciocínio contam na cota grátis
 * e somam segundos a tarefas de classificação/texto curto que não ganham com
 * isso. Flag GEMINI_JUDGE_THINKING="0" → `thinkingBudget: 0`; vazio/"default"
 * (ou qualquer outro valor) → `{}` = comportamento atual. Lida a cada chamada
 * (não no load) para os testes poderem alternar.
 *
 * NÃO usar em visual-qa nem na geração criativa (lá o raciocínio paga a conta).
 *
 * O SDK @google/generative-ai 0.24 não tipa `thinkingConfig`, mas repassa o
 * generationConfig cru ao REST. Os chamadores fazem SPREAD deste retorno no
 * literal do generationConfig (spread não sofre checagem de propriedade
 * excedente) — sem migrar SDK e sem cast espalhado. Lido via process.env
 * direto porque este módulo-folha não importa nada (nem src/config/env.ts).
 */
export function judgeGenerationConfig(): {
  thinkingConfig?: { thinkingBudget: number };
} {
  const raw = (process.env.GEMINI_JUDGE_THINKING ?? "").trim();
  return raw === "0" ? { thinkingConfig: { thinkingBudget: 0 } } : {};
}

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
 * M-222 — o que o 429 do Gemini diz sobre si mesmo. O SDK @google/generative-ai
 * (GoogleGenerativeAIFetchError) expõe `errorDetails` com o payload google.rpc:
 *   - QuotaFailure.violations[].quotaId contendo "PerDay" → cota DIÁRIA (esperar
 *     45s/75s não adianta — só troca de modelo resolve);
 *   - RetryInfo.retryDelay ("37s", "1.5s") → quanto a janela por-minuto pede.
 * Tolerante por contrato: formato inesperado/ausente → `{ daily: false }` sem
 * retryDelay, e o chamador segue o comportamento anterior (backoff fixo).
 * Lê por duck typing (sem importar o SDK) — o módulo-folha segue sem imports.
 */
export interface QuotaInfo {
  daily: boolean;
  retryDelayMs?: number;
}

export function readQuotaInfo(err: unknown): QuotaInfo {
  const info: QuotaInfo = { daily: false };
  try {
    const details = (err as { errorDetails?: unknown } | null)?.errorDetails;
    if (!Array.isArray(details)) return info;
    for (const d of details) {
      if (!d || typeof d !== "object") continue;
      const type = String((d as Record<string, unknown>)["@type"] ?? "");
      if (type.endsWith("QuotaFailure")) {
        const violations = (d as { violations?: unknown }).violations;
        if (!Array.isArray(violations)) continue;
        for (const v of violations) {
          const quotaId = (v as { quotaId?: unknown } | null)?.quotaId;
          if (typeof quotaId === "string" && /PerDay/i.test(quotaId)) {
            info.daily = true;
          }
        }
      } else if (type.endsWith("RetryInfo")) {
        const raw = (d as { retryDelay?: unknown }).retryDelay;
        const m =
          typeof raw === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(raw.trim()) : null;
        if (m) info.retryDelayMs = Math.ceil(Number(m[1]) * 1000);
      }
    }
  } catch {
    return { daily: false };
  }
  return info;
}

/** M-222 — espera pedida pelo RetryInfo, limitada ao teto existente; sem info → teto. */
function backoffMs(info: QuotaInfo, capMs: number): number {
  return info.retryDelayMs !== undefined
    ? Math.min(info.retryDelayMs, capMs)
    : capMs;
}

// M-222 — DISJUNTOR em memória por processo: modelo com cota DIÁRIA estourada
// é pulado nas chamadas seguintes do mesmo processo (cada post faz N chamadas:
// rascunho, otimizador, juiz, visual-qa… — sem isso, CADA uma repetia a escada
// inteira contra um pool que não volta hoje). Chave de dia em UTC: a cota do
// Gemini reseta à meia-noite do Pacífico, então no pior caso o disjuntor
// "rearma" algumas horas cedo e custa UMA chamada extra que volta 429 — nunca
// prende o modelo além do dia.
const exhaustedToday = new Map<string, string>();

function dayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function isExhaustedToday(model: string): boolean {
  return exhaustedToday.get(model) === dayKey();
}

function markExhaustedToday(model: string): void {
  exhaustedToday.set(model, dayKey());
}

/** M-222 — só para testes: zera o disjuntor do processo. */
export function resetQuotaCircuit(): void {
  exhaustedToday.clear();
}

// M-222 — quem ESPERA o backoff. Default: setTimeout (o processo fica vivo e o
// Trigger.dev cobra compute pela espera). O init do Trigger pode registrar um
// sleeper com checkpoint (wait.for — espera sem cobrar), atrás da flag
// QUOTA_WAIT_CHECKPOINT. Este módulo NÃO importa o SDK do Trigger: recebe a
// função pronta. Se o sleeper registrado lançar, cai no timer (o mecanismo de
// espera nunca derruba a geração nem pula a espera).
export type QuotaSleeper = (ms: number) => Promise<void>;

const timerSleep: QuotaSleeper = (ms) =>
  new Promise((r) => setTimeout(r, ms));

let quotaSleeper: QuotaSleeper | null = null;

/** M-222 — registra (ou, com `null`, remove) o sleeper das esperas de quota. */
export function setQuotaSleeper(fn: QuotaSleeper | null): void {
  quotaSleeper = fn;
}

async function quotaSleep(ms: number): Promise<void> {
  if (quotaSleeper) {
    try {
      await quotaSleeper(ms);
      return;
    } catch (err) {
      console.warn(
        `[gemini-client] gemini-quota: sleeper de checkpoint falhou (${err instanceof Error ? err.message : String(err)}) — esperando no timer`
      );
    }
  }
  await timerSleep(ms);
}

/**
 * Executa a chamada ao Gemini com UMA segunda tentativa após espera longa
 * quando o erro é de quota. Demais erros propagam imediatamente (o retry
 * do Trigger.dev cobre transientes comuns).
 * M-222: cota DIÁRIA propaga na hora (esperar 45s não a reseta); por-minuto
 * espera o retryDelay informado, com o teto de 45s.
 */
export async function withQuotaBackoff<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isQuotaError(err)) throw err;
    const info = readQuotaInfo(err);
    if (info.daily) {
      console.warn(
        `[gemini-client] gemini-quota: cota DIÁRIA excedida (429) — sem espera (retry não resolveria)`
      );
      throw err;
    }
    const ms = backoffMs(info, QUOTA_BACKOFF_MS);
    console.warn(
      `[gemini-client] quota excedida (429) — aguardando ${ms / 1000}s antes de retentar`
    );
    await quotaSleep(ms);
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
 *
 * M-222: o 429 é LIDO (readQuotaInfo) — cota diária pula as esperas e marca o
 * disjuntor do processo; por-minuto espera o retryDelay pedido (teto 45s/75s).
 * As esperas passam pelo sleeper registrável (setQuotaSleeper).
 */
export async function withModelFallback<T>(
  runWithModel: (modelName: string) => Promise<T>,
  primaryModel: string = GEMINI_PRIMARY_MODEL,
  fallbackModel: string = GEMINI_FALLBACK_MODEL
): Promise<T> {
  const hasFallback = !!fallbackModel && fallbackModel !== primaryModel;

  // M-222 — disjuntor: o primário já esgotou a cota DIÁRIA neste processo → vai
  // direto ao fallback (sem chamada perdida nem espera). Sem fallback, tenta o
  // primário mesmo assim (é a única opção).
  if (hasFallback && isExhaustedToday(primaryModel)) {
    console.warn(
      `[gemini-client] gemini-quota: ${primaryModel} com cota diária esgotada (disjuntor) — direto para ${fallbackModel}`
    );
  } else {
    try {
      return await runWithModel(primaryModel);
    } catch (err) {
      if (!isQuotaError(err)) throw err;
      const info = readQuotaInfo(err);
      if (info.daily) {
        // M-222 — cota DIÁRIA: esperar não adianta; marca o disjuntor e pula
        // o retry no primário.
        markExhaustedToday(primaryModel);
        if (!hasFallback) throw err;
        console.warn(
          `[gemini-client] gemini-quota: cota DIÁRIA do ${primaryModel} esgotada — fallback para ${fallbackModel} sem espera`
        );
      } else {
        const ms = backoffMs(info, QUOTA_BACKOFF_MS);
        console.warn(
          `[gemini-client] gemini-quota: 429 no ${primaryModel} — aguardando ${ms / 1000}s + 1 retry`
        );
        await quotaSleep(ms);
        try {
          return await runWithModel(primaryModel);
        } catch (err2) {
          if (!isQuotaError(err2)) throw err2;
          if (readQuotaInfo(err2).daily) markExhaustedToday(primaryModel);
          if (!hasFallback) throw err2;
          console.warn(
            `[gemini-client] gemini-quota: quota persistente — fallback para ${fallbackModel} (pool grátis separado)`
          );
        }
      }
    }
  }

  // M-222 — fallback também esgotado no dia (disjuntor): nada a tentar. Erro
  // com cara de 429 para os chamadores que tratam quota continuarem tratando.
  if (isExhaustedToday(fallbackModel)) {
    throw new Error(
      `429 RESOURCE_EXHAUSTED: gemini-quota — cota diária esgotada em ${primaryModel} e ${fallbackModel} (disjuntor M-222)`
    );
  }
  try {
    return await runWithModel(fallbackModel);
  } catch (err3) {
    if (!isQuotaError(err3)) throw err3;
    if (readQuotaInfo(err3).daily) {
      // M-222 — cota diária do fallback: a última cartada de 75s não resolveria.
      markExhaustedToday(fallbackModel);
      console.warn(
        `[gemini-client] gemini-quota: cota DIÁRIA TAMBÉM esgotada no fallback ${fallbackModel} — sem última tentativa`
      );
      throw err3;
    }
    // Saturação DUPLA (primário + fallback): última cartada com backoff
    // mais longo em vez de derrubar o post do cliente.
    const ms = backoffMs(readQuotaInfo(err3), FALLBACK_BACKOFF_MS);
    console.warn(
      `[gemini-client] gemini-quota: 429 TAMBÉM no fallback ${fallbackModel} — última tentativa em ${ms / 1000}s`
    );
    await quotaSleep(ms);
    return runWithModel(fallbackModel);
  }
}
