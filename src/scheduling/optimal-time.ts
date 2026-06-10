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

/**
 * Janelas de pico por nicho, em hora BRT (decimal: 19.5 = 19:30).
 * Ordem cronológica. Match por substring (mais específico vence).
 */
const NICHE_WINDOWS: Record<string, number[]> = {
  // Fitness/treino: antes do treino da manhã e fim de tarde pré-academia.
  fitness: [6.5, 17.5, 19.5],
  treino: [6.5, 17.5, 19.5],
  academia: [6.5, 17.5, 19.5],
  // Saúde/emagrecimento/nutrição: almoço (decisão de comida) e noite.
  saude: [12.5, 20.0],
  "saúde": [12.5, 20.0],
  emagrecimento: [12.5, 20.0],
  nutri: [12.5, 20.0],
  // Negócios/marketing/finanças: começo do expediente e almoço.
  negocios: [8.0, 12.0, 18.5],
  "negócios": [8.0, 12.0, 18.5],
  empreend: [8.0, 12.0, 18.5],
  marketing: [8.0, 12.0, 18.5],
  financas: [8.0, 12.0, 18.5],
  "finanças": [8.0, 12.0, 18.5],
  investimento: [8.0, 12.0, 18.5],
  // Beleza/moda: fim de tarde e noite (scroll de lazer).
  beleza: [13.0, 19.0, 21.0],
  moda: [13.0, 19.0, 21.0],
  // Gastronomia: pré-almoço e pré-jantar (fome decide).
  gastronomia: [11.0, 18.0],
  culinaria: [11.0, 18.0],
  "culinária": [11.0, 18.0],
  receita: [11.0, 18.0],
  // Educação: noite (estudo pós-expediente).
  educacao: [12.5, 20.5],
  "educação": [12.5, 20.5],
  concurso: [12.5, 20.5],
  // Espiritualidade: manhã cedo e fim de noite.
  espiritualidade: [7.0, 21.5],
  espiritual: [7.0, 21.5],
  meditacao: [7.0, 21.5],
  "meditação": [7.0, 21.5],
};

/** Janelas default (qualquer nicho): almoço e pico noturno do Instagram BR. */
const DEFAULT_WINDOWS = [12.0, 19.5];

/** Resolve as janelas (hora BRT decimal) para um nicho. Exportada p/ teste. */
export function windowsForNiche(niche: string): number[] {
  const n = (niche ?? "").toLowerCase();
  let bestKey: string | null = null;
  for (const key of Object.keys(NICHE_WINDOWS)) {
    if (n.includes(key) && (bestKey === null || key.length > bestKey.length)) {
      bestKey = key;
    }
  }
  return bestKey ? NICHE_WINDOWS[bestKey] : DEFAULT_WINDOWS;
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
