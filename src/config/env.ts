// src/config/env.ts
//
// VALIDAÇÃO CENTRAL DE VARIÁVEIS DE AMBIENTE (AUD-F8 item 1).
//
// PORQUÊ: o motor tinha 45+ leituras espalhadas de process.env com typos
// silenciosos — o pior padrão era `Number(process.env.X ?? default)`, que
// vira NaN em qualquer valor não-numérico ("low", "", "on") e DESLIGA a
// proteção sem avisar (ex.: CAROUSEL_STOCK_MIN_SCORE: score < NaN é sempre
// falso → qualquer foto passa). E flags lidas com fallback silencioso
// (`?? "on"`) aceitam qualquer typo como "não-off".
//
// Estes helpers CENTRALIZAM o parsing: valor inesperado sempre gera um
// console.warn CLARO (aponta o NOME da env e o valor recebido) e cai no
// default seguro — nunca silencioso. NÃO refatoramos as 45 leituras de uma
// vez (risco alto); migramos só os casos de MAIOR risco (caps de orçamento
// do carrossel e o piso de stock).

/** Tokens aceitos como "ligado"/"desligado" numa flag booleana. */
const TRUE_TOKENS = new Set(["on", "1", "true"]);
const FALSE_TOKENS = new Set(["off", "0", "false"]);

/**
 * Lê uma flag booleana de env. Aceita on/off, 1/0, true/false (case-insensitive).
 * Ausente → default (silencioso, é o caso normal). Valor PRESENTE mas não
 * reconhecido → warn (aponta o typo) + default.
 */
export function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (TRUE_TOKENS.has(v)) return true;
  if (FALSE_TOKENS.has(v)) return false;
  console.warn(
    `[env] valor inesperado em ${name}=${raw}, usando default ${fallback}`
  );
  return fallback;
}

/**
 * Lê um inteiro de env. NaN (valor não-numérico) ou negativo → warn + default.
 * `min` opcional aplica um piso adicional (ex.: min:0 já coberto pelo guard de
 * negativo; min:1 exige pelo menos 1). O valor é truncado a inteiro (floor).
 */
export function envInt(
  name: string,
  fallback: number,
  opts?: { min?: number }
): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.warn(
      `[env] valor inesperado em ${name}=${raw}, usando default ${fallback}`
    );
    return fallback;
  }
  const floored = Math.floor(n);
  if (opts?.min !== undefined && floored < opts.min) {
    console.warn(
      `[env] valor inesperado em ${name}=${raw} (abaixo do mínimo ${opts.min}), usando default ${fallback}`
    );
    return fallback;
  }
  return floored;
}

/**
 * Lê um enum de string de env, restrito a `allowed`. Valor fora do conjunto
 * → warn + default. Comparação case-sensitive (os valores canônicos do motor
 * são minúsculos; passe-os assim).
 */
export function envEnum<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T
): T {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  if ((allowed as readonly string[]).includes(raw)) return raw as T;
  console.warn(
    `[env] valor inesperado em ${name}=${raw}, usando default ${fallback}`
  );
  return fallback;
}
