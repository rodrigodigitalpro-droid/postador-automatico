import { describe, it, expect } from "vitest";
import {
  isScheduledDay,
  parseFixedTimes,
  planPublishTimes,
  parseDefaultPlatforms,
  brtWeekday,
  nextFreeSlot,
  isNightFloorHour,
  isNightInterval,
  brtHourOfDate,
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

  it("picos automáticos: postsPerDay=2 pega as 2 primeiras janelas do nicho (fora do piso)", () => {
    // M-173 — saude → janelas [7.5, 12.5, 20.0] BRT.
    // M-190 — o piso anti-madrugada (0h-8h BRT) BLOQUEIA 7.5h BRT (07:30),
    // que está dentro da faixa proibida. Esse comportamento é correto: 07:30
    // é um horário com baixo alcance confirmado na conta. postsPerDay=2
    // pega as 2 primeiras janelas FORA do piso: 12.5h e 20.0h BRT.
    // (15:30 UTC = 12:30 BRT; 23:00 UTC = 20:00 BRT)
    const times = planPublishTimes({
      niche: "saude",
      postsPerDay: 2,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times.map((t) => t.toISOString())).toEqual([
      "2026-06-10T15:30:00.000Z",
      "2026-06-10T23:00:00.000Z",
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
    // M-173 — saude tem 3 janelas [7.5, 12.5, 20.0]; postsPerDay=9 → teto 3.
    // M-190 — o piso anti-madrugada (0h-8h BRT) bloqueia 7.5h BRT (07:30),
    // reduzindo para 2 janelas disponíveis. Isso é o comportamento CORRETO:
    // 07:30 BRT tem baixo alcance confirmado. Para forçar 3 posts/dia no nicho
    // saude com o piso ativo, o perfil precisaria de uma 4ª janela >= 8h BRT.
    // O teto MAX_POSTS_PER_DAY=3 e o piso são CUMULATIVOS: corta no menor.
    const times = planPublishTimes({
      niche: "saude",
      postsPerDay: 9,
      now: WED_MORNING,
      random: noJitter,
    });
    expect(times).toHaveLength(2); // 7.5h bloqueado, sobram 12.5h e 20.0h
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
    // M-190: nicho tech agora tem janelas [15.0, 18.0, 21.0] BRT
    // (dado real: 21h=538 alcance, 18h=195). postsPerDay=1 → só a 1ª janela
    // conta por dia (15h BRT = 18:00 UTC). Quando ocupada, vai para amanhã.
    const slot = nextFreeSlot({
      niche: "tech",
      postsPerDay: 1,
      taken: [new Date("2026-06-10T18:00:00Z")], // 15h BRT de hoje ocupado
      now: WED_MORNING,
      random: noJitter,
    });
    expect(slot?.toISOString()).toBe("2026-06-11T18:00:00.000Z"); // 15h BRT de amanhã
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

// ── M-190 — PISO ANTI-MADRUGADA (30/07/2026) ───────────────────────────
// Dado real: 4 reels saíram entre 01:32 e 01:42 BRT — 20% da produção no
// pior horário (alcance médio: 21h=538, 18h=195, 1h=80). A causa: janelas
// aprendidas (M-174) ou scheduleTimes fixos com horário ruim tornavam slots
// de madrugada "viáveis" quando nextFreeSlot calculava o dia seguinte a partir
// de meia-noite BRT. O piso impõe 0h-8h BRT como intervalo proibido.

describe("isNightInterval (lógica pura do piso, M-190)", () => {
  it("intervalo normal [0,8): dentro → true, fora → false", () => {
    expect(isNightInterval(0, 0, 8)).toBe(true);    // meia-noite
    expect(isNightInterval(1.5, 0, 8)).toBe(true);  // 01:30 — horário problemático real
    expect(isNightInterval(7.9, 0, 8)).toBe(true);  // 07:54
    expect(isNightInterval(8, 0, 8)).toBe(false);   // limite superior exclusive
    expect(isNightInterval(21, 0, 8)).toBe(false);
  });

  it("START == END → false para qualquer hora (guard anti-agenda-vazia)", () => {
    // Sem este guard, h >= X || h < X é always-true e esvazia a agenda inteira.
    // Caso real: ENV NIGHT_FLOOR_START_BRT=8 NIGHT_FLOOR_END_BRT=8 por engano.
    expect(isNightInterval(0, 8, 8)).toBe(false);
    expect(isNightInterval(12, 8, 8)).toBe(false);
    expect(isNightInterval(21, 8, 8)).toBe(false);
    expect(isNightInterval(0, 0, 0)).toBe(false);
  });

  it("intervalo circular (START > END): e.g. [22h, 6h) cobre a madrugada", () => {
    expect(isNightInterval(22, 22, 6)).toBe(true);
    expect(isNightInterval(0, 22, 6)).toBe(true);
    expect(isNightInterval(5.9, 22, 6)).toBe(true);
    expect(isNightInterval(6, 22, 6)).toBe(false);  // fim exclusive
    expect(isNightInterval(21.9, 22, 6)).toBe(false);
  });
});

describe("isNightFloorHour (M-190)", () => {
  it("horas dentro do piso (0h-8h BRT) retornam true", () => {
    expect(isNightFloorHour(0)).toBe(true);    // meia-noite
    expect(isNightFloorHour(1.5)).toBe(true);  // 01:30 — o horário problemático real
    expect(isNightFloorHour(4)).toBe(true);    // 04:00
    expect(isNightFloorHour(7.9)).toBe(true);  // 07:54
  });

  it("horas fora do piso retornam false", () => {
    expect(isNightFloorHour(8)).toBe(false);   // limite superior exclusive
    expect(isNightFloorHour(12)).toBe(false);
    expect(isNightFloorHour(18)).toBe(false);
    expect(isNightFloorHour(21)).toBe(false);
    expect(isNightFloorHour(23.9)).toBe(false);
  });
});

describe("brtHourOfDate (M-190)", () => {
  it("converte UTC para hora BRT decimal corretamente", () => {
    // 04:00 UTC = 01:00 BRT
    expect(brtHourOfDate(new Date("2026-07-22T04:00:00Z"))).toBeCloseTo(1.0);
    // 21:00 UTC = 18:00 BRT
    expect(brtHourOfDate(new Date("2026-07-22T21:00:00Z"))).toBeCloseTo(18.0);
    // 00:00 UTC = 21:00 BRT do dia anterior
    expect(brtHourOfDate(new Date("2026-07-23T00:00:00Z"))).toBeCloseTo(21.0);
  });
});

describe("planPublishTimes com piso anti-madrugada (M-190)", () => {
  it("janela aprendida de 1h BRT é bloqueada pelo piso para HOJE e AMANHÃ", () => {
    // Simula: nextFreeSlot chama planPublishTimes com meia-noite BRT de amanhã
    // e windowsOverride inclui 1h BRT (janela aprendida de histórico ruim).
    // A janela de 1h DEVE ser filtrada e só 12h e 19.5h chegam.

    // dayNow = meia-noite BRT de 23/07 = 03:00 UTC de 23/07
    const dayNow = new Date("2026-07-23T03:00:00Z");
    const slots = planPublishTimes({
      niche: "tech",
      postsPerDay: 3,
      now: dayNow,
      random: noJitter,
      windowsOverride: [1.0, 12.0, 19.5], // 1h BRT deve ser bloqueado
    });
    // Espera só 12h e 19.5h (1h bloqueado pelo piso)
    const brtHours = slots.map((d) => brtHourOfDate(d));
    expect(brtHours.every((h) => h >= 8)).toBe(true);
    expect(slots).toHaveLength(2);
  });

  it("scheduleTimes fixo com 01:30 BRT é bloqueado pelo piso", () => {
    // Caso: usuário configurou '01:30' + '18:00' + '21:00' manualmente.
    // O piso deve remover 01:30 e manter 18:00 e 21:00.
    const dayNow = new Date("2026-07-23T03:00:00Z"); // meia-noite BRT de amanhã
    const slots = planPublishTimes({
      niche: "tech",
      scheduleTimes: '["01:30","18:00","21:00"]',
      now: dayNow,
      random: noJitter,
    });
    const brtHours = slots.map((d) => brtHourOfDate(d));
    expect(brtHours.every((h) => h >= 8)).toBe(true);
    expect(slots).toHaveLength(2); // apenas 18h e 21h
  });

  it("nextFreeSlot: janela aprendida de 1h BRT não é escolhida — pula para a próxima", () => {
    // Simula o cenário real: cron rodou às 22:30 BRT (01:30 UTC de D+1),
    // as janelas de hoje já passaram, vai para D+1 com meia-noite BRT como dayNow.
    // Com janelas [1.0, 12.0, 19.5], o piso deve bloquear 1h e retornar 12h.
    const now = new Date("2026-06-11T01:30:00Z"); // 22:30 BRT de 10/06
    const slot = nextFreeSlot({
      niche: "tech",
      taken: [],
      now,
      random: noJitter,
      windowsOverride: [1.0, 12.0, 19.5], // 1h BRT deve ser bloqueado
    });
    // Deve retornar 12h BRT de 11/06 = 15:00 UTC de 11/06 (não 1h BRT)
    expect(slot?.toISOString()).toBe("2026-06-11T15:00:00.000Z");
  });

  it("nextFreeSlot: scheduleTimes '01:32' não produz slot de madrugada", () => {
    // Caso real: 4 reels saíram entre 01:32 e 01:42 BRT.
    // Com o piso, o único scheduleTimes de madrugada deve ser bloqueado e
    // o próximo slot viável é no dia SEGUINTE em que houver horário >= 8h BRT.
    // Usamos '["01:32","18:00"]' — o 01:32 é bloqueado, 18:00 passa.
    const now = new Date("2026-06-11T01:30:00Z"); // 22:30 BRT de 10/06
    const slot = nextFreeSlot({
      niche: "tech",
      scheduleTimes: '["01:32","18:00"]',
      taken: [],
      now,
      random: noJitter,
    });
    // 18:00 BRT de 11/06 = 21:00 UTC de 11/06
    const brtH = slot ? brtHourOfDate(slot) : null;
    expect(brtH).not.toBeNull();
    expect(brtH!).toBeGreaterThanOrEqual(8);
  });

  it("piso NÃO bloqueia janelas legítimas (8h, 12h, 18h, 21h BRT)", () => {
    // Garante que o piso não sobre-filtra horários úteis.
    const dayNow = new Date("2026-07-23T03:00:00Z"); // meia-noite BRT de 23/07
    const slots = planPublishTimes({
      niche: "tech",
      postsPerDay: 3,
      now: dayNow,
      random: noJitter,
      windowsOverride: [8.0, 12.0, 18.0, 21.0],
    });
    // Todas as 4 janelas passam, mas postsPerDay=3 corta em 3.
    expect(slots).toHaveLength(3);
    const brtHours = slots.map((d) => brtHourOfDate(d));
    expect(brtHours.every((h) => h >= 8)).toBe(true);
  });
});

describe("janelas do nicho TECH refletem dado real (M-190)", () => {
  it("família TECH usa [15.0, 18.0, 21.0] BRT após dado real da conta", async () => {
    // M-190: dado real @inteligenciafelix: 21h=538 views médios, 18h=195.
    // Janelas anteriores eram [12.0, 15.5, 19.5] — 12h e 15.5h subutilizadas.
    // A família TECH agora prioriza o prime time (21h) e tarde (18h).
    const { windowsForNiche } = await import("../optimal-time.js");
    const windows = windowsForNiche("inteligência artificial");
    expect(windows).toEqual([15.0, 18.0, 21.0]);
  });

  it("nicho 'tech' também recebe as janelas atualizadas", async () => {
    const { windowsForNiche } = await import("../optimal-time.js");
    expect(windowsForNiche("tech")).toEqual([15.0, 18.0, 21.0]);
  });

  it("todas as janelas TECH estão fora do piso anti-madrugada", () => {
    [15.0, 18.0, 21.0].forEach((h) => {
      expect(isNightFloorHour(h)).toBe(false);
    });
  });
});
