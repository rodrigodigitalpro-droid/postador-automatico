// src/intelligence/__tests__/rescue-seed-m213.test.ts
//
// M-213 — a varredura de RESGATE da guarda não repete as queries do cron.
//
// ── O DEFEITO (aritmética confirmada por 3 revisores em 14/09/2026) ──────
// rotationWindowIndex = floor(t / 6h). O cron do radar roda 07:00 UTC e a
// guarda 11:00 UTC — a MESMA janela [06:00, 12:00) → a mesma semente → as
// mesmas 8+8 queries que o dedup vida-inteira acabou de esgotar. A varredura
// de resgate voltava vazia por construção. A guarda agora passa seedOffset=1.
import { describe, it, expect } from "vitest";
import {
  rotateQueries,
  rotationWindowIndex,
  QUERY_POOL_PROVEN,
  QUERY_POOL_SURGING,
} from "../viral-radar.js";

describe("M-213 — semente de resgate", () => {
  it("cron (07:00 UTC) e guarda (11:00 UTC) caem na MESMA janela de 6h — a semente crua é a mesma", () => {
    const cron = new Date("2026-09-14T07:00:00Z");
    const guarda = new Date("2026-09-14T11:01:00Z");
    expect(rotationWindowIndex(cron)).toBe(rotationWindowIndex(guarda));
    // Fase 14 (1d) — a rodada principal do cron foi para 08:30 UTC: segue na
    // mesma janela da guarda, então o deslocamento continua necessário.
    expect(rotationWindowIndex(new Date("2026-09-14T08:30:00Z"))).toBe(
      rotationWindowIndex(guarda)
    );
    // 13:00 UTC já é outra janela — por isso o deslocamento na semente é a
    // solução, não mover o cron (que colidiria com outras janelas do dia).
    expect(rotationWindowIndex(new Date("2026-09-14T13:00:00Z"))).toBe(
      rotationWindowIndex(cron) + 1
    );
  });

  it("seed+1 devolve um trecho DIFERENTE do pool nos dois modos, em várias janelas", () => {
    let total = 0;
    let checks = 0;
    for (const pool of [QUERY_POOL_PROVEN, QUERY_POOL_SURGING]) {
      for (const seed of [82841, 82842, 82845, 90000, 7]) {
        const doCron = new Set(rotateQueries(pool, 8, seed));
        const daGuarda = rotateQueries(pool, 8, seed + 1);
        const inter = daGuarda.filter((q) => doCron.has(q)).length;
        // Nunca a mesma lista (era o defeito) e nunca quase a mesma.
        expect(inter, `pool ${pool.length} seed ${seed}`).toBeLessThanOrEqual(4);
        total += inter;
        checks++;
      }
    }
    // Esperança da interseção com 8 de ~45: ~1,4 por varredura. Um total
    // próximo de 8×checks significaria que o deslocamento não age.
    expect(total).toBeLessThanOrEqual(3 * checks);
  });
});
