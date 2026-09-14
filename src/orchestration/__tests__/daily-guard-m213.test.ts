// src/orchestration/__tests__/daily-guard-m213.test.ts
//
// M-213 — a guarda mede a verdade.
//
// ── O QUE FOI MEDIDO (auditoria de 14/09/2026, runs.retrieve de 22 dias) ──
// A guarda rodou 22/22 dias e devolveu ok:false em 16/16 vezes em que agiu —
// tendo, no banco, criado 15 posts nesses dias. Dois defeitos de MEDIÇÃO:
//   1. Re-media ~90 s antes de os assemble-* gravarem a linha (o enqueue
//      dispara os filhos e retorna em 369 ms).
//   2. Lia o estoque às 08:00 — a única hora do dia em que ele está no
//      mínimo, logo após o enqueue das 06:00 consumir o que o radar das
//      04:00 trouxe. "0 em estoque" com radar produtivo NÃO é radar seco.
// Se o e-mail estivesse funcionando (M-209), teriam sido 16 falsos alarmes.
import { describe, it, expect, vi } from "vitest";
import { avaliaDia, esperaAteQue, PISO_ESTOQUE_VIDEO } from "../daily-guard-core.js";

describe("M-213 — o estoque das 08:00 é lido junto com o que o radar trouxe hoje", () => {
  it("estoque zerado MAS o radar das 04:00 trouxe material hoje → dia produtivo, não seco", () => {
    const d = avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: 5 });
    expect(d.radarSeco).toBe(false);
    expect(d.ok).toBe(true);
  });

  it("estoque baixo E o radar trouxe menos que o piso → seco (dispara a varredura de resgate)", () => {
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 1, descobertosHoje: 1 }).radarSeco).toBe(true);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: 0 }).radarSeco).toBe(true);
  });

  it("o piso vale para os descobertos também: 1 descoberto não salva o dia", () => {
    expect(PISO_ESTOQUE_VIDEO).toBe(2);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: 1 }).radarSeco).toBe(true);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 0, descobertosHoje: 2 }).radarSeco).toBe(false);
  });

  it("chamador antigo (sem o campo) mantém a regra do M-207", () => {
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 1 }).radarSeco).toBe(true);
    expect(avaliaDia({ postsDoDia: 3, estoqueVideo: 2 }).radarSeco).toBe(false);
  });

  it("estoque no piso dispensa olhar o radar do dia", () => {
    expect(
      avaliaDia({ postsDoDia: 3, estoqueVideo: PISO_ESTOQUE_VIDEO, descobertosHoje: 0 }).radarSeco
    ).toBe(false);
  });
});

describe("M-213 — esperaAteQue: a guarda espera as montagens antes de re-medir", () => {
  it("resolve assim que a condição fecha, dormindo entre as tentativas", async () => {
    let n = 0;
    const sleep = vi.fn(async () => {});
    const ok = await esperaAteQue(async () => ++n >= 3, {
      timeoutMs: 10_000,
      intervaloMs: 1_000,
      sleep,
    });
    expect(ok).toBe(true);
    expect(n).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1_000);
  });

  it("desiste no timeout e devolve false — a guarda então re-mede e conta a verdade", async () => {
    let relogio = 0;
    const sleep = vi.fn(async (ms: number) => {
      relogio += ms;
    });
    const ok = await esperaAteQue(async () => false, {
      timeoutMs: 3_000,
      intervaloMs: 1_000,
      sleep,
      agora: () => relogio,
    });
    expect(ok).toBe(false);
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it("condição verdadeira de cara não dorme", async () => {
    const sleep = vi.fn(async () => {});
    const ok = await esperaAteQue(async () => true, {
      timeoutMs: 1_000,
      intervaloMs: 100,
      sleep,
    });
    expect(ok).toBe(true);
    expect(sleep).not.toHaveBeenCalled();
  });
});
