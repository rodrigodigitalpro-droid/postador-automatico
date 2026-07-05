// src/billing/plan-formats.ts
//
// M-109 #escada-de-formatos — ESPELHO no MOTOR da matriz de formatos por plano.
//
// CANÔNICO: web/lib/plans.ts (PLANS[plan].allowedFormats + canUseFormat). O painel
// é quem VENDE a promessa (LP + billing), então a fonte de verdade mora lá. Aqui
// no motor NÃO importamos o arquivo do web (é outro pacote / outro tsconfig, sem
// caminho de módulo entre eles), então replicamos a matriz à mão — mesma doutrina
// do schema espelhado (web/db/schema.ts ↔ src/db/schema.ts): dois arquivos que
// DEVEM ficar 1:1. Ao mexer na escada de um lado, mexa no outro.
//
// PORQUÊ o motor precisa disso: o rodízio de formato (format-rotation.ts) e o
// enqueue multiusuário decidem QUE formato gerar por post. Sem gating, o motor
// gera reel pra todo mundo — furando a promessa nos dois sentidos (quem paga
// Agency não recebe a exclusiva; quem paga Starter recebe além do contratado).
//
// A escada:
//   trial   → image + carousel + reel  (prova o produto inteiro nos 7 dias)
//   starter → image
//   pro     → image + carousel
//   agency  → image + carousel + reel
//
// Vocabulário: 'reel' (formato PRODUZIDO/prometido na página), igual ao web. O
// rodízio usa 'video' internamente e faz a ponte video↔reel na hora de filtrar.

/** Planos válidos (espelho do type Plan em web/lib/plans.ts). */
export type Plan = "trial" | "starter" | "pro" | "agency";

/** Formatos de conteúdo (espelho do type ContentFormat em web/lib/plans.ts). */
export type ContentFormat = "image" | "carousel" | "reel";

/**
 * Matriz de formatos liberados por plano. Espelho 1:1 de PLANS[plan].allowedFormats
 * em web/lib/plans.ts — mantenha os dois lados sincronizados.
 */
const ALLOWED_FORMATS_BY_PLAN: Record<Plan, readonly ContentFormat[]> = {
  trial: ["image", "carousel", "reel"],
  starter: ["image"],
  pro: ["image", "carousel"],
  agency: ["image", "carousel", "reel"],
};

/**
 * Formatos liberados para o plano. Plano DESCONHECIDO → fail-closed no mais
 * restrito, mas NUNCA vazio: ['image']. PORQUÊ: um valor de plano inesperado
 * (dado legado / corrompido) não deve liberar reel por acidente, mas também não
 * pode zerar a geração (a lane de imagem é o piso do produto).
 */
export function allowedFormatsForPlan(plan: string): ContentFormat[] {
  const allowed = ALLOWED_FORMATS_BY_PLAN[plan as Plan];
  return allowed ? [...allowed] : ["image"];
}

/** True se o plano libera o formato informado (espelho de canUseFormat do web). */
export function canUseFormat(plan: string, format: ContentFormat): boolean {
  return allowedFormatsForPlan(plan).includes(format);
}
