import { describe, it, expect } from "vitest";
import {
  isScheduledDay,
  parseFixedTimes,
  planPublishTimes,
  parseDefaultPlatforms,
  brtWeekday,
  nextFreeSlot,
} from "../schedule-plan.js";

const noJitter = () => 0.5;
// 2026-06-10 é uma QUARTA-FEIRA. 09:00 UTC = 06:00 BRT.
const WED_MORNING = new Date("2026-06-10T09:00:00Z");

describe("brtWeekday / isScheduledDay", () => {
  it("calcula o dia da semana em BRT (quarta = 3)", () => {
    expect(brtWeekday(WED_MORNING)).toBe(3);
  });

  it("vira o dia corretamente perto da meia-noite BRT", () => {
    // 02:00 UTC de quinta = 23:00 BRT de QUARTA.
    expect(brtWeekday(new Date("2026-06-11T02:00:00Z"))).toBe(3);
  });

  it("null/vazio/inválido → publica todos os dias", () => {
    expect(isScheduledDay(null, WED_MORNING)).toBe(true);
    expect(isScheduledDay("[]", WED_MORNING)).toBe(true);
    expect(isScheduledDay("lixo", WED_MORNING)).toBe(true);
  });

  it("respeita os dias escolhidos (seg/ter/qua → quarta publica)", () => {
    expect(isScheduledDay("[1,2,3]", WED_MORNING)).toBe(true);
    expect(isScheduledDay("[1,2]", WED_MORNING)).toBe(false); // qua fora
  });
});

describe("parseFixedTimes", () => {
  it("parseia HH:MM, deduplica, ordena e limita a 3", () => {
    expect(parseFixedTimes('["20:00","09:00","15:30","09:00","22:00"]')).toEqual([
      9, 15.5, 20,
    ]);
  });

  it("descarta formatos inválidos; tudo inválido → null", () => {
    expect(parseFixedTimes('["25:00","9h","x"]')).toBeNull();
    expect(parseFixedTimes(null)).toBeNull();
    expect(parseFixedTimes("nao-json")).toBeNull();
  });
});

describe("planPublishTimes", () => {
  it("horários FIXOS do usuário: 09:00/15:00/20:00 BRT → 12/18/23 UTC", () => {
    const times = planPublishTimes({
      niche: "qualquer",
      scheduleTimes: '["09:00","15:00","20:00"]',
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times.map((t) => t.toISOString())).toEqual([
      "2026-06-10T12:00:00.000Z",
      "2026-06-10T18:00:00.000Z",
      "2026-06-10T23:00:00.000Z",
    ]);
  });

  it("picos automáticos: postsPerDay=2 pega as 2 primeiras janelas do nicho", () => {
    // M-173 — saude → janelas [7.5, 12.5, 20.0] BRT → corta nas 2 primeiras
    // (10:30 e 15:30 UTC).
    const times = planPublishTimes({
      niche: "saude",
      postsPerDay: 2,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times.map((t) => t.toISOString())).toEqual([
      "2026-06-10T10:30:00.000Z",
      "2026-06-10T15:30:00.000Z",
    ]);
  });

  it("pula horários que já passaram (margem de 45min)", () => {
    // 17:45 UTC = 14:45 BRT: o fixo de 09:00 já passou; 15:00 está a 15min
    // (< margem) → pula; sobra só 20:00.
    const times = planPublishTimes({
      niche: "x",
      scheduleTimes: '["09:00","15:00","20:00"]',
      now: new Date("2026-06-10T17:45:00Z"),
      random: noJitter,
    });
    expect(times.map((t) => t.toISOString())).toEqual([
      "2026-06-10T23:00:00.000Z",
    ]);
  });

  it("postsPerDay é limitado ao nº de janelas e ao teto de 3", () => {
    // M-173 — saude agora tem 3 janelas (todo perfil >= MAX_POSTS_PER_DAY);
    // postsPerDay=9 continua cortado no teto global de 3.
    const times = planPublishTimes({
      niche: "saude",
      postsPerDay: 9,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times).toHaveLength(3);
  });

  it("nicho com 1ª janela cedo (fitness 06:30) ainda publica: pega a PRÓXIMA janela viável", () => {
    // Cron às 06:00 BRT: 06:30 está a 30min (< margem 45min) → inviável;
    // o planner deve cair para 17:30 BRT (20:30 UTC), não para vazio.
    const times = planPublishTimes({
      niche: "fitness", // janelas [6.5, 17.5, 19.5]
      postsPerDay: 1,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times.map((t) => t.toISOString())).toEqual([
      "2026-06-10T20:30:00.000Z",
    ]);
  });
});

describe("parseDefaultPlatforms", () => {
  it("null/inválido → instagram", () => {
    expect(parseDefaultPlatforms(null)).toEqual(["instagram"]);
    expect(parseDefaultPlatforms("x")).toEqual(["instagram"]);
  });

  it("parseia e deduplica", () => {
    expect(parseDefaultPlatforms('["instagram","threads","instagram"]')).toEqual([
      "instagram",
      "threads",
    ]);
  });
});

// ── M-138 — próximo slot LIVRE da agenda (radar entra na fila, nunca "agora") ──
describe("nextFreeSlot (M-138)", () => {
  const FIXED = '["09:00","15:00","20:00"]'; // BRT → 12/18/23 UTC

  it("sem posts agendados → primeira janela viável de HOJE", () => {
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: FIXED,
      taken: [],
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-10T12:00:00.000Z");
  });

  it("janela ocupada (post a <30min dela) → pula pra próxima do dia", () => {
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: FIXED,
      taken: [new Date("2026-06-10T12:10:00Z")], // conflita com 12:00
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-10T18:00:00.000Z");
  });

  it("dia inteiro ocupado → primeira janela de AMANHÃ", () => {
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: FIXED,
      taken: [
        new Date("2026-06-10T12:00:00Z"),
        new Date("2026-06-10T18:00:00Z"),
        new Date("2026-06-10T23:00:00Z"),
      ],
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-11T12:00:00.000Z");
  });

  it("respeita scheduleDays: amanhã (qui=4) fora da agenda → pula pra sexta", () => {
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: FIXED,
      scheduleDays: "[3,5]", // qua e sex
      taken: [
        new Date("2026-06-10T12:00:00Z"),
        new Date("2026-06-10T18:00:00Z"),
        new Date("2026-06-10T23:00:00Z"),
      ],
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-12T12:00:00.000Z");
  });

  it("modo picos respeita a QUANTIDADE (postsPerDay=1): pico do dia ocupado → pico de amanhã", () => {
    // nicho tech: janelas [12.0, 19.5] BRT → 15:00/22:30 UTC; postsPerDay=1 →
    // só a 1ª janela conta por dia (a quantidade estipulada não é furada).
    const slot = nextFreeSlot({
      niche: "tech",
      postsPerDay: 1,
      taken: [new Date("2026-06-10T15:00:00Z")],
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-11T15:00:00.000Z");
  });

  it("nada livre no horizonte de 7 dias → null (caller degrada gracioso)", () => {
    const taken: Date[] = [];
    for (let d = 10; d <= 18; d++) {
      taken.push(new Date(`2026-06-${d}T12:00:00Z`));
    }
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: '["09:00"]', // 1 janela/dia, todas ocupadas
      taken,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot).toBeNull();
  });

  it("hoje sem janela viável (fim do dia) → primeira de amanhã", () => {
    // 23:30 BRT de quarta = 02:30 UTC de quinta; nada viável hoje.
    const lateNight = new Date("2026-06-11T02:30:00Z");
    const slot = nextFreeSlot({
      niche: "qualquer",
      scheduleTimes: FIXED,
      taken: [],
      now: lateNight,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-11T12:00:00.000Z");
  });
});
