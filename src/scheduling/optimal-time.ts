// src/scheduling/optimal-time.ts
//
// JANELAS DE PICO POR NICHO (v4.0 Sprint 2)
//
// Janelas de pico de engajamento por nicho em HORÁRIO DE BRASÍLIA (público
// PT-BR), baseadas em boas práticas do Instagram. Consumidas por
// `planPublishTimes` (schedule-plan.ts) para escolher os horários do autopilot.
//
// M-65 #8: `pickOptimalPublishTime` (+ helpers brtHourToUtcDate / constantes de
// lead/jitter) foram REMOVIDOS — eram resíduo morto da v4.0 Sprint 2, substituído
// por `planPublishTimes`. Só `windowsForNiche` segue em uso no caminho vivo.

import { resolveNicheProfile } from "../niches/niche-profile.js";

/**
 * Resolve as janelas (hora BRT decimal) para um nicho. Delegada ao perfil
 * único de nicho (M-16). Exportada p/ teste.
 */
export function windowsForNiche(niche: string): number[] {
  return resolveNicheProfile(niche).windows;
}
