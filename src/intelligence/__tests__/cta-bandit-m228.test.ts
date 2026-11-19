// M-228 — testes do bandit de Thompson por tipo de CTA. Funções PURAS: o
// sorteio usa PRNG com semente, então cada asserção é reprodutível.
import { describe, it, expect, afterEach } from "vitest";
import {
  CTA_ARMS,
  CTA_EXPLORATION_FLOOR,
  chooseCtaArm,
  chooseCtaArmForAccount,
  ctaBanditMode,
  ctaBanditSeed,
  ctaDirectiveForArm,
  emptyCtaArmStats,
  isCtaRewarded,
  mulberry32,
  sampleBeta,
  tallyCtaArms,
  type CtaArm,
  type CtaArmStats,
} from "../cta-bandit.js";
import { CLOSED_QUESTION_CTA_DIRECTIVE } from "../../generation/formula-guard.js";

const stats = (
  c: [number, number],
  o: [number, number],
  s: [number, number]
): CtaArmStats => ({
  closed_question: { successes: c[0], failures: c[1] },
  open_question: { successes: o[0], failures: o[1] },
  save_share: { successes: s[0], failures: s[1] },
});

const DIA = new Date("2026-11-19T12:00:00Z");

describe("PRNG e semente (M-228)", () => {
  it("mesma semente → mesma sequência; sem Math.random", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const sa = Array.from({ length: 5 }, a);
    const sb = Array.from({ length: 5 }, b);
    expect(sa).toEqual(sb);
    for (const v of sa) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("semente depende de conta e dia (UTC), não da hora", () => {
    const manha = new Date("2026-11-19T01:00:00Z");
    expect(ctaBanditSeed("acc-1", manha)).toBe(ctaBanditSeed("acc-1", DIA));
    expect(ctaBanditSeed("acc-1", DIA)).not.toBe(ctaBanditSeed("acc-2", DIA));
    expect(ctaBanditSeed("acc-1", DIA)).not.toBe(
      ctaBanditSeed("acc-1", new Date("2026-11-20T12:00:00Z"))
    );
  });

  it("escolha da conta é determinística por (conta, dia)", () => {
    const st = stats([5, 10], [6, 9], [4, 12]);
    const r1 = chooseCtaArmForAccount(st, "acc-1", DIA);
    const r2 = chooseCtaArmForAccount(st, "acc-1", new Date("2026-11-19T23:00:00Z"));
    expect(r1).toEqual(r2);
  });

  it("sampleBeta fica em (0,1) e a média converge para a/(a+b)", () => {
    const rng = mulberry32(7);
    let soma = 0;
    const n = 4000;
    for (let i = 0; i < n; i++) {
      const v = sampleBeta(3, 7, rng);
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(1);
      soma += v;
    }
    expect(soma / n).toBeCloseTo(0.3, 1);
  });
});

describe("aquecimento (M-228)", () => {
  it("braço com menos de 6 amostras sai primeiro — o menos amostrado", () => {
    const st = stats([20, 5], [1, 2], [0, 4]);
    for (let seed = 0; seed < 20; seed++) {
      expect(chooseCtaArm(st, mulberry32(seed))).toEqual({
        arm: "open_question",
        reason: "warmup",
      });
    }
  });

  it("sem histórico: começa pelo primeiro braço da ordem", () => {
    expect(chooseCtaArm(emptyCtaArmStats(), mulberry32(1)).arm).toBe(
      "closed_question"
    );
  });

  it("todos com ≥6 amostras: sai do aquecimento", () => {
    const st = stats([3, 3], [3, 3], [3, 3]);
    expect(chooseCtaArm(st, mulberry32(1)).reason).not.toBe("warmup");
  });
});

describe("piso de exploração e convergência (M-228)", () => {
  const frequencias = (st: CtaArmStats, n: number) => {
    const rng = mulberry32(12345);
    const cont: Record<CtaArm, number> = {
      closed_question: 0,
      open_question: 0,
      save_share: 0,
    };
    for (let i = 0; i < n; i++) cont[chooseCtaArm(st, rng).arm]++;
    return cont;
  };

  it("braço dominado ainda sai em ≥15% das escolhas", () => {
    const n = 6000;
    const cont = frequencias(stats([80, 20], [1, 99], [1, 99]), n);
    for (const arm of CTA_ARMS) {
      // Margem de amostragem: 13% (o piso teórico é 15%).
      expect(cont[arm] / n).toBeGreaterThan(CTA_EXPLORATION_FLOOR - 0.02);
    }
  });

  it("dados sintéticos: o braço com maior taxa real vira o mais escolhido", () => {
    // Simula 600 posts com taxas reais 0.6 / 0.3 / 0.15, realimentando o bandit.
    const taxa: Record<CtaArm, number> = {
      closed_question: 0.15,
      open_question: 0.6,
      save_share: 0.3,
    };
    const st = emptyCtaArmStats();
    const rng = mulberry32(2026);
    const mundo = mulberry32(99);
    const ultimas: CtaArm[] = [];
    for (let i = 0; i < 600; i++) {
      const { arm } = chooseCtaArm(st, rng);
      if (mundo() < taxa[arm]) st[arm].successes++;
      else st[arm].failures++;
      if (i >= 400) ultimas.push(arm);
    }
    const n = (a: CtaArm) => st[a].successes + st[a].failures;
    expect(n("open_question")).toBeGreaterThan(n("save_share"));
    expect(n("open_question")).toBeGreaterThan(n("closed_question"));
    const fracFinal =
      ultimas.filter((a) => a === "open_question").length / ultimas.length;
    // Teto teórico: 15% + 55% × P(Thompson) ≈ 70%.
    expect(fracFinal).toBeGreaterThan(0.55);
  });
});

describe("recompensa e contagem (M-228)", () => {
  const AGORA = new Date("2026-11-19T12:00:00Z");
  const velho = new Date("2026-11-15T12:00:00Z");
  const novo = new Date("2026-11-18T12:00:00Z");

  it("comentário próprio do M-227 desconta 1", () => {
    expect(isCtaRewarded(1)).toBe(true);
    expect(isCtaRewarded(1, true)).toBe(false);
    expect(isCtaRewarded(2, true)).toBe(true);
    expect(isCtaRewarded(0)).toBe(false);
    expect(isCtaRewarded(null)).toBe(false);
  });

  it("conta por classifyCta, ignora <48h, sem métrica e fechos fora dos braços", () => {
    const st = tallyCtaArms(
      [
        { caption: "Novidade.\nVocê pagaria por isso: sim ou não?", comments: 3, publishedAt: velho },
        { caption: "Novidade.\nO que você acha disso?", comments: 0, publishedAt: velho },
        { caption: "Novidade.\nSalva esse post pra não perder.", comments: 1, publishedAt: velho, ownFirstComment: true },
        { caption: "Novidade.\nVocê pagaria por isso: sim ou não?", comments: 5, publishedAt: novo },
        { caption: "Novidade.\nO que você acha disso?", comments: null, publishedAt: velho },
        { caption: "Novidade sem fecho nenhum.", comments: 4, publishedAt: velho },
      ],
      AGORA
    );
    expect(st).toEqual(stats([1, 0], [0, 1], [0, 1]));
  });
});

describe("diretiva e flag (M-228)", () => {
  const original = process.env.CTA_BANDIT;
  afterEach(() => {
    if (original === undefined) delete process.env.CTA_BANDIT;
    else process.env.CTA_BANDIT = original;
  });

  it("pergunta fechada reutiliza a diretiva do M-227; braços têm diretivas distintas", () => {
    expect(ctaDirectiveForArm("closed_question")).toBe(CLOSED_QUESTION_CTA_DIRECTIVE);
    const set = new Set(CTA_ARMS.map(ctaDirectiveForArm));
    expect(set.size).toBe(3);
  });

  it("CTA_BANDIT default é 'shadow'; valor inválido cai no default", () => {
    delete process.env.CTA_BANDIT;
    expect(ctaBanditMode()).toBe("shadow");
    process.env.CTA_BANDIT = "on";
    expect(ctaBanditMode()).toBe("on");
    process.env.CTA_BANDIT = "off";
    expect(ctaBanditMode()).toBe("off");
    process.env.CTA_BANDIT = "talvez";
    expect(ctaBanditMode()).toBe("shadow");
  });
});
