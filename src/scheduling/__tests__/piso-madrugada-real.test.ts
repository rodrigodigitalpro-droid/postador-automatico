// src/scheduling/__tests__/piso-madrugada-real.test.ts
//
// PISO ANTI-MADRUGADA (M-190) — rede de regressão com a config REAL da conta.
//
// ORIGEM (04/08/2026): eu abri um alarme de que o piso tinha regredido, porque
// uma query de diagnóstico mostrava reels agendados às 02:58, 03:05 e 03:06
// BRT. O alarme era FALSO e o erro era da minha query:
//
//   -- ERRADO (o que eu rodei)
//   scheduled_for AT TIME ZONE 'America/Sao_Paulo'
//   -- CERTO
//   scheduled_for AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'
//
// `scheduled_for` é `timestamp` SEM fuso. Um único `AT TIME ZONE 'x'` numa
// coluna dessas INTERPRETA o valor como sendo de 'x' e converte PARA UTC —
// soma 3h em vez de subtrair. Os horários reais eram 14:56 / 17:59 / 20:58 /
// 21:05 BRT: as janelas 15h/18h/21h do nicho com o jitter de ±8min. O piso
// nunca falhou.
//
// Os testes ficam porque o piso não tinha cobertura com a config REAL da conta
// (nicho "Inteligência Artificial", postsPerDay=3, scheduleTimes e
// scheduleDays NULL), e porque agora existe um lugar onde a armadilha de fuso
// está escrita.
import { describe, it, expect } from "vitest";
import { planPublishTimes, nextFreeSlot, brtHourOfDate } from "../schedule-plan.js";

/** Constrói um Date UTC a partir de uma hora BRT (BRT = UTC-3). */
function brt(dia: string, hora: number, minuto = 0): Date {
  return new Date(`${dia}T${String(hora + 3).padStart(2, "0")}:${String(minuto).padStart(2, "0")}:00.000Z`);
}

const CONTA_REAL = {
  niche: "Inteligência Artificial",
  scheduleTimes: null,
  scheduleDays: null,
  postsPerDay: 3,
};

describe("piso anti-madrugada (M-190) com a config REAL da conta", () => {
  it("planPublishTimes não devolve NENHUM horário entre 0h e 8h BRT", () => {
    // O cron do enqueue roda 12:0x BRT (é o horário de criação das 3 linhas).
    const agora = brt("2026-08-04", 12, 3);
    // planPublishTimes decide as HORAS do dia; os DIAS da semana são filtro do
    // nextFreeSlot (por isso `scheduleDays` não entra aqui).
    const slots = planPublishTimes({
      niche: CONTA_REAL.niche,
      scheduleTimes: CONTA_REAL.scheduleTimes,
      postsPerDay: CONTA_REAL.postsPerDay,
      now: agora,
    });
    const madrugada = slots
      .map((d) => ({ iso: d.toISOString(), h: brtHourOfDate(d) }))
      .filter((s) => s.h >= 0 && s.h < 8);
    expect(madrugada, `slots gerados: ${slots.map((d) => brtHourOfDate(d).toFixed(2)).join(", ")}`).toEqual([]);
  });

  it("nextFreeSlot não devolve madrugada nem com a agenda do dia LOTADA", () => {
    // Cenário do assemble-tweet-reel: as janelas de hoje já foram ocupadas, o
    // slot tem que ir pro dia seguinte. É aqui que o `startOfBrtDayUtc` entra
    // com dayNow = meia-noite BRT, e a janela de 1h-3h do dia seguinte fica a
    // mais de 45min de distância — o filtro de viabilidade a aceitaria.
    const agora = brt("2026-08-04", 12, 3);
    const ocupados = [brt("2026-08-04", 15), brt("2026-08-04", 18), brt("2026-08-04", 21)];
    const slot = nextFreeSlot({
      niche: CONTA_REAL.niche,
      scheduleTimes: CONTA_REAL.scheduleTimes,
      scheduleDays: CONTA_REAL.scheduleDays,
      postsPerDay: CONTA_REAL.postsPerDay,
      taken: ocupados,
      now: agora,
    });
    // Assertivo de propósito: `if (slot)` deixaria o teste passar vazio caso a
    // função devolvesse null, e um teste que passa sem exercitar nada é pior
    // que teste nenhum — dá a sensação de cobertura sem a cobertura.
    expect(slot, "agenda lotada deveria empurrar pro dia seguinte, não desistir").not.toBeNull();
    const h = brtHourOfDate(slot!);
    expect(h, `nextFreeSlot devolveu ${slot!.toISOString()} = ${h.toFixed(2)}h BRT`).toBeGreaterThanOrEqual(8);
  });

  it("janela APRENDIDA de madrugada é barrada pelo piso (windowsOverride)", () => {
    // O M-174 aprende janelas do engajamento real da conta. Se o histórico
    // tiver posts de madrugada com bom número, a janela aprendida pode CAIR na
    // madrugada — e aí ela entra por windowsOverride, contornando os picos do
    // nicho. O piso precisa valer para essa via também.
    const agora = brt("2026-08-04", 12, 3);
    const slot = nextFreeSlot({
      niche: CONTA_REAL.niche,
      scheduleTimes: null,
      scheduleDays: null,
      postsPerDay: 3,
      taken: [],
      now: agora,
      windowsOverride: [1, 3, 5],
    });
    // Aqui null É resposta legítima: se TODAS as janelas aprendidas caem na
    // madrugada, não sobra horário válido. O que não pode é devolver uma delas.
    if (slot !== null) {
      const h = brtHourOfDate(slot);
      expect(
        h,
        `janela aprendida de madrugada passou: ${slot.toISOString()}`
      ).toBeGreaterThanOrEqual(8);
    }
  });
});
