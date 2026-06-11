// src/scheduling/optimal-time.ts
//
// HORÁRIO ÓTIMO DE PUBLICAÇÃO (v4.0 Sprint 2)
//
// Antes: o autopilot enfileirava sem scheduledFor → publicava no próximo
// ciclo de 10min do publish-approved (≈ 06:00 BRT, horário de engajamento
// fraco). Agora cada post recebe um horário de pico do nicho.
//
// v1 DETERMINÍSTICA (sem IA, sem tokens, sem rede):
//   - Janelas de pico por nicho em HORÁRIO DE BRASÍLIA (público PT-BR),
//     baseadas em boas práticas de engajamento do Instagram.
//   - Escolhe a PRÓXIMA janela viável (>= now + margem de produção da mídia);
//     se todas já passaram hoje, usa a primeira janela de amanhã.
//   - Jitter de ±12min para não publicar em horários roboticamente exatos.
//
// Upgrade futuro: refinar janelas com fetchDailyInsights + suggestSchedule
// (já existem em src/scheduling) cacheado por conta.

/** Offset fixo de Brasília (UTC-3). Brasil não tem horário de verão desde 2019. */
const BRT_OFFSET_HOURS = -3;

/** Margem mínima entre o enqueue e a publicação (geração + mídia + aprovação no gate). */
const MIN_LEAD_MINUTES = 45;

/** Jitter máximo (± minutos) para humanizar o horário. */
const JITTER_MINUTES = 12;

import { resolveNicheProfile } from "../niches/niche-profile.js";

/**
 * Resolve as janelas (hora BRT decimal) para um nicho. Delegada ao perfil
 * único de nicho (M-16). Exportada p/ teste.
 */
export function windowsForNiche(niche: string): number[] {
  return resolveNicheProfile(niche).windows;
}

/** Converte hora BRT decimal de um dia (UTC) para Date UTC. */
function brtHourToUtcDate(dayUtc: Date, brtHour: number): Date {
  const utcHourDecimal = brtHour - BRT_OFFSET_HOURS; // BRT 12.5 → UTC 15.5
  const d = new Date(
    Date.UTC(
      dayUtc.getUTCFullYear(),
      dayUtc.getUTCMonth(),
      dayUtc.getUTCDate(),
      0,
      0,
      0,
      0
    )
  );
  d.setUTCMinutes(Math.round(utcHourDecimal * 60));
  return d;
}

/**
 * Escolhe o horário ótimo de publicação para o nicho.
 *
 * @param niche  nicho da conta (define as janelas)
 * @param now    "agora" injetável para testes determinísticos
 * @param random gerador [0,1) injetável para testes (default Math.random)
 * @returns Date UTC da próxima janela de pico viável (com jitter)
 */
export function pickOptimalPublishTime(
  niche: string,
  now: Date = new Date(),
  random: () => number = Math.random
): Date {
  const windows = windowsForNiche(niche);
  const earliest = new Date(now.getTime() + MIN_LEAD_MINUTES * 60 * 1000);

  // Janelas de hoje e de amanhã, em ordem — pega a primeira >= earliest.
  const candidates: Date[] = [];
  for (const dayOffset of [0, 1]) {
    const day = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    for (const w of windows) {
      candidates.push(brtHourToUtcDate(day, w));
    }
  }
  candidates.sort((a, b) => a.getTime() - b.getTime());

  const chosen =
    candidates.find((c) => c.getTime() >= earliest.getTime()) ??
    candidates[candidates.length - 1];

  // Jitter ±JITTER_MINUTES, nunca antes de `earliest`.
  const jitterMs = (random() * 2 - 1) * JITTER_MINUTES * 60 * 1000;
  const jittered = new Date(chosen.getTime() + jitterMs);
  return jittered.getTime() < earliest.getTime() ? chosen : jittered;
}
