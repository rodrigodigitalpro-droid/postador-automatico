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
//
// Fase 14 (2a) — além da cota (429), o módulo tolera SOBRECARGA do Gemini (503
// "This model is currently overloaded", 5xx, conexão caída), mas só para quem
// pede com `{ overload: true }` no 4º parâmetro do withModelFallback: o caminho
// do radar (legenda queimada e legenda do post do tweet-reel, juiz da
// descoberta). Sem a opção — toda a geração de clientes — nada muda: erro que
// não é de cota continua propagando na hora. Os logs de sobrecarga usam a tag
// `gemini-overload`; a `gemini-quota` segue só para cota.

// gemini-2.5-flash: salto grande de qualidade de copy sobre o flash-lite,
// mantendo custo baixo / free tier. Override via env para experimentação.
export const GEMINI_PRIMARY_MODEL =
  process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

// Rede de segurança do FREE TIER: cada modelo tem pool de quota grátis SEPARADO.
// Quando o flash satura (429 diário/por-minuto), caímos para o flash-lite — pool
// muito maior — em vez de derrubar o post do cliente. Sem dinheiro pra API paga,
// é a diferença entre "autopilot vivo" e "autopilot morto". Desligar com "" ou
// igualando ao primário. Ver withModelFallback.
// Fase 14 (2d) — a legenda queimada do tweet-reel não usa esta reserva: tem a
// própria, medida (GEMINI_TRANSCRIBE_FALLBACK_MODEL, em tweet-reel-transcript.ts).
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

/**
 * M-222 — só para testes: zera os disjuntores do processo (cota diária e, desde
 * a fase 14, o disjuntor curto de sobrecarga).
 */
export function resetQuotaCircuit(): void {
  exhaustedToday.clear();
  overloadedUntil.clear();
}

/**
 * Fase 14 (2a) — erro de SOBRECARGA/indisponibilidade passageira do Gemini (não
 * é cota). Medido em produção (24/11 a 01/12/2026): em 6 de 13 montagens a
 * legenda do post caiu no fallback determinístico porque o gemini-2.5-flash
 * respondeu "[503 Service Unavailable] This model is currently overloaded", e
 * 1 reel saiu sem legenda queimada pelo mesmo erro — só o 429 tinha espera e
 * modelo reserva.
 *
 * Lê por duck typing (sem importar o SDK — o módulo-folha segue sem imports):
 * o GoogleGenerativeAIFetchError traz `status` numérico (500/502/503/504);
 * conexão caída vira GoogleGenerativeAIError com "fetch failed" na mensagem e
 * sem status. Erro de cota nunca conta como sobrecarga: o 429 tem escada
 * própria, que lê o retryDelay.
 */
export function isOverloadError(err: unknown): boolean {
  if (isQuotaError(err)) return false;
  const status = (err as { status?: unknown } | null | undefined)?.status;
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /UNAVAILABLE|overloaded|fetch failed|ECONNRESET/i.test(msg);
}

/**
 * Fase 14 (2a) — interruptor da tolerância a sobrecarga: GEMINI_OVERLOAD_RETRY
 * (default on). "off"/"0"/"false" devolve o comportamento antigo mesmo para
 * quem passa `{ overload: true }`. Lida a cada chamada (não no load) para os
 * testes alternarem, e por process.env direto: este módulo-folha não importa
 * nada (nem src/config/env.ts).
 */
function overloadRetryEnabled(): boolean {
  const raw = (process.env.GEMINI_OVERLOAD_RETRY ?? "").trim().toLowerCase();
  return raw !== "off" && raw !== "0" && raw !== "false";
}

// Fase 14 (2a) — esperas da escada de sobrecarga. A capacidade é POR MODELO,
// então a 1ª troca (primário → reserva) é na hora; as esperas só entram quando
// os dois recusaram. Somam 60 s e nunca se empilham sobre os 75 s da cota: a
// espera total de uma chamada continua dentro do teto antigo (45 s + 75 s), que
// é o que os maxDuration das tasks já consideram (ex.: enrich-radar-candidate).
const OVERLOAD_FIRST_WAIT_MS = 15_000;
const OVERLOAD_SECOND_WAIT_MS = 45_000;

// Fase 14 (2a) — DISJUNTOR CURTO de sobrecarga, em memória por processo: modelo
// que recusou por sobrecarga fica marcado por 2 min. Enquanto a marca do
// primário vale e a reserva está livre, a próxima chamada tolerante do mesmo
// processo começa direto na reserva, sem gastar a 1ª tentativa no modelo que
// acabou de recusar (a montagem de um reel faz 2 a 3 chamadas em sequência:
// legenda queimada, legenda do post, conferência visual). Sucesso no modelo
// apaga a marca.
//
// Diferente do disjuntor de cota diária (M-222), este só DESVIA, nunca derruba:
// com os dois modelos marcados a escada roda inteira, porque sobrecarga costuma
// passar em segundos e uma chamada negada sem tentar vira reel segurado ou
// legenda genérica. Só quem passa `{ overload: true }` marca e consulta — a
// geração de clientes nunca muda de modelo por causa de um 503 visto pelo radar.
//
// O desvio também não pode PIORAR a chamada: o primário foi pulado, não
// tentado. Se a reserva falhar — por cota, ou por erro que não é sobrecarga nem
// cota (modelo aposentado, nome errado) —, o primário ganha a vez antes de a
// chamada desistir. E quem pede `primaryFirst` nunca é desviado.
const OVERLOAD_CIRCUIT_MS = 120_000;
const overloadedUntil = new Map<string, number>();

function isOverloadedNow(model: string): boolean {
  return (overloadedUntil.get(model) ?? 0) > Date.now();
}

/** Fase 14 (2a) — rótulo curto do erro para os logs (nunca a mensagem inteira). */
function errorLabel(err: unknown): string {
  const status = (err as { status?: unknown } | null | undefined)?.status;
  if (typeof status === "number") return `HTTP ${status}`;
  if (isQuotaError(err)) return "cota";
  const msg = err instanceof Error ? err.message : String(err);
  return /fetch failed|ECONNRESET/i.test(msg) ? "conexão caída" : "sem status HTTP";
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

/** Fase 14 (2a) — opções do withModelFallback (4º parâmetro, opcional). */
export interface ModelFallbackOptions {
  /**
   * Tolera sobrecarga do Gemini (503/5xx/conexão caída) com troca de modelo na
   * hora e duas esperas curtas. Só o caminho do radar liga (legenda queimada e
   * legenda do post do tweet-reel, juiz da descoberta, conferência visual do
   * clipe): a geração de clientes segue propagando o erro na hora.
   */
  overload?: boolean;
  /**
   * Fase 14 (2a, revisão) — com `overload`, o primário SEMPRE tem a 1ª
   * tentativa: o disjuntor curto não desvia esta chamada para a reserva. Ela
   * continua marcando o disjuntor para as outras, e a troca para a reserva
   * segue na hora quando o primário recusa.
   *
   * Para o chamador que só mediu o primário — a legenda queimada do
   * tweet-reel: a transcrição de áudio foi medida no gemini-2.5-flash (M-240)
   * e, na reserva da legenda (item 2d), só a sincronia; um "sem fala" dito
   * pela reserva não libera o reel, então a 2ª tentativa precisa chegar ao
   * primário. Custa uma chamada que falha rápido
   * enquanto a sobrecarga durar. Sem `overload` não faz nada.
   */
  primaryFirst?: boolean;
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
 *
 * Fase 14 (2a): com `{ overload: true }` (só o caminho do radar passa) a
 * SOBRECARGA também é tolerada — ver continueAfterOverload. Sem a opção, ou com
 * GEMINI_OVERLOAD_RETRY=off, nenhum ramo novo roda: erro que não é de cota
 * continua propagando na hora, como sempre.
 */
export async function withModelFallback<T>(
  runWithModel: (modelName: string) => Promise<T>,
  primaryModel: string = GEMINI_PRIMARY_MODEL,
  fallbackModel: string = GEMINI_FALLBACK_MODEL,
  options?: ModelFallbackOptions
): Promise<T> {
  const hasFallback = !!fallbackModel && fallbackModel !== primaryModel;
  // Fase 14 (2a) — desligada, `run` É o runWithModel recebido e os disjuntores
  // de sobrecarga não são lidos nem escritos.
  const overload = options?.overload === true && overloadRetryEnabled();
  const run = overload ? trackOverload(runWithModel) : runWithModel;
  // Fase 14 (2a) — true quando o disjuntor curto desviou esta chamada para a
  // reserva (o primário foi pulado, não tentado).
  let divertedByOverload = false;

  // M-222 — disjuntor: o primário já esgotou a cota DIÁRIA neste processo → vai
  // direto ao fallback (sem chamada perdida nem espera). Sem fallback, tenta o
  // primário mesmo assim (é a única opção).
  if (hasFallback && isExhaustedToday(primaryModel)) {
    console.warn(
      `[gemini-client] gemini-quota: ${primaryModel} com cota diária esgotada (disjuntor) — direto para ${fallbackModel}`
    );
  } else if (
    overload &&
    options?.primaryFirst !== true &&
    hasFallback &&
    isOverloadedNow(primaryModel) &&
    !isOverloadedNow(fallbackModel) &&
    !isExhaustedToday(fallbackModel)
  ) {
    // Fase 14 (2a) — disjuntor curto: o primário recusou por sobrecarga há
    // menos de 2 min e a reserva está livre → começa por ela. Com a reserva
    // também marcada (ou sem cota hoje) não há desvio: tenta o primário. Quem
    // pede `primaryFirst` também não é desviado.
    divertedByOverload = true;
    console.warn(
      `[gemini-client] gemini-overload: ${primaryModel} recusou por sobrecarga há menos de 2 min (disjuntor) — direto para ${fallbackModel}`
    );
  } else {
    try {
      return await run(primaryModel);
    } catch (err) {
      if (!isQuotaError(err)) {
        if (overload && isOverloadError(err)) {
          return continueAfterOverload(run, primaryModel, fallbackModel, primaryModel, err);
        }
        throw err;
      }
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
          return await run(primaryModel);
        } catch (err2) {
          if (!isQuotaError(err2)) {
            if (overload && isOverloadError(err2)) {
              return continueAfterOverload(run, primaryModel, fallbackModel, primaryModel, err2);
            }
            throw err2;
          }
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
    return await run(fallbackModel);
  } catch (err3) {
    if (!isQuotaError(err3)) {
      if (overload && isOverloadError(err3)) {
        return continueAfterOverload(run, primaryModel, fallbackModel, fallbackModel, err3);
      }
      if (divertedByOverload) {
        // Fase 14 (2a, revisão) — a reserva falhou com erro que não é
        // sobrecarga nem cota (modelo aposentado ou nome errado → 404; recurso
        // que só o primário aceita → 400) numa chamada DESVIADA: o primário
        // foi pulado, não tentado. Lançar aqui deixava toda chamada tolerante
        // do processo falhando por até 2 min sem consultar o primário, que
        // antes do disjuntor atendia. Repetir a reserva não muda um erro
        // determinístico: a chamada recomeça SEM reserva (o "" abaixo) — o
        // primário na hora e, se ele ainda recusar, as esperas de sempre nele
        // mesmo. Sem reserva não há desvio, então isto não se repete.
        console.warn(
          `[gemini-client] gemini-overload: ${fallbackModel} falhou com erro que não é sobrecarga nem cota (${errorLabel(err3)}) — tentando ${primaryModel}, que o disjuntor tinha pulado`
        );
        return withModelFallback(runWithModel, primaryModel, "", options);
      }
      throw err3;
    }
    if (divertedByOverload) {
      // Fase 14 (2a) — o desvio do disjuntor não pode piorar a chamada: o
      // primário foi pulado, não tentado. Com cota na reserva ele ganha a vez
      // depois dos 15 s, em vez de a chamada esperar (ou morrer) só na reserva.
      if (readQuotaInfo(err3).daily) markExhaustedToday(fallbackModel);
      return continueAfterOverload(run, primaryModel, fallbackModel, fallbackModel, err3);
    }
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
    // Última tentativa: terminal também com `overload` (sobrecarga AQUI não
    // abre a escada de 15 s/45 s — a chamada já esperou o teto da cota).
    return run(fallbackModel);
  }
}

/**
 * Fase 14 (2a) — embrulha a chamada para manter o disjuntor curto em dia:
 * sobrecarga marca o modelo por 2 min, sucesso apaga a marca. Só existe no
 * caminho tolerante.
 */
function trackOverload<T>(
  runWithModel: (modelName: string) => Promise<T>
): (modelName: string) => Promise<T> {
  return async (model) => {
    try {
      const result = await runWithModel(model);
      overloadedUntil.delete(model);
      return result;
    } catch (err) {
      if (isOverloadError(err)) {
        overloadedUntil.set(model, Date.now() + OVERLOAD_CIRCUIT_MS);
      }
      throw err;
    }
  };
}

/**
 * Fase 14 (2a) — segue a chamada depois que `failedModel` recusou por
 * SOBRECARGA. A escada, contada a partir do primário:
 *
 *   primário 503 → reserva NA HORA (capacidade é por modelo) → reserva 503 →
 *   espera 15 s → primário → espera 45 s → reserva → lança o último erro.
 *
 * Quando quem recusou foi a RESERVA (o primário estava sem cota ou no
 * disjuntor), a troca imediata já aconteceu: entra direto na espera de 15 s.
 * É também por aqui que segue a chamada DESVIADA pelo disjuntor curto quando a
 * reserva devolve 429: o primário foi pulado sem ser tentado e precisa ter a
 * vez antes de a chamada desistir.
 *
 * Regras que valem em todo degrau:
 *   • modelo sem cota HOJE (disjuntor M-222) ou reserva não configurada → o
 *     degrau usa o outro modelo; sem nenhum dos dois, desiste sem esperar;
 *   • a troca imediata nunca repete o modelo que acabou de recusar;
 *   • 429 no meio da escada conta como degrau perdido (cota diária marca o
 *     disjuntor M-222) — as esperas de 15 s/45 s fazem as vezes do backoff de
 *     cota, sem somar os 45 s/75 s por cima;
 *   • qualquer outro erro propaga na hora.
 * As esperas passam pelo mesmo sleeper das esperas de cota (setQuotaSleeper).
 */
async function continueAfterOverload<T>(
  run: (modelName: string) => Promise<T>,
  primaryModel: string,
  fallbackModel: string,
  failedModel: string,
  firstError: unknown
): Promise<T> {
  const usable = (model: string) => !!model && !isExhaustedToday(model);
  const other = (model: string) =>
    model === primaryModel ? fallbackModel : primaryModel;
  const steps =
    failedModel === primaryModel
      ? [
          { waitMs: 0, model: fallbackModel },
          { waitMs: OVERLOAD_FIRST_WAIT_MS, model: primaryModel },
          { waitMs: OVERLOAD_SECOND_WAIT_MS, model: fallbackModel },
        ]
      : [
          { waitMs: OVERLOAD_FIRST_WAIT_MS, model: primaryModel },
          { waitMs: OVERLOAD_SECOND_WAIT_MS, model: fallbackModel },
        ];

  let lastError = firstError;
  let lastModel = failedModel;
  for (const step of steps) {
    const model = usable(step.model) ? step.model : other(step.model);
    if (!usable(model)) break;
    if (step.waitMs === 0) {
      if (model === lastModel) continue;
      console.warn(
        `[gemini-client] gemini-overload: ${lastModel} indisponível (${errorLabel(lastError)}) — tentando ${model} na hora`
      );
    } else {
      console.warn(
        `[gemini-client] gemini-overload: ${lastModel} indisponível (${errorLabel(lastError)}) — aguardando ${step.waitMs / 1000}s e tentando ${model}`
      );
      await quotaSleep(step.waitMs);
    }
    try {
      return await run(model);
    } catch (err) {
      if (isQuotaError(err)) {
        if (readQuotaInfo(err).daily) markExhaustedToday(model);
      } else if (!isOverloadError(err)) {
        throw err;
      }
      lastError = err;
      lastModel = model;
    }
  }
  console.warn(
    `[gemini-client] gemini-overload: sem modelo disponível (${errorLabel(lastError)} no ${lastModel}) — desistindo`
  );
  throw lastError;
}
