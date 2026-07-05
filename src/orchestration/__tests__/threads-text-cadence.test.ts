import { describe, it, expect } from "vitest";
import {
  resolveThreadsTextIntervalHours,
  isThreadsTextDue,
} from "../threads-text-cadence.js";

describe("resolveThreadsTextIntervalHours", () => {
  it("coluna do painel (>0) manda sobre o env", () => {
    expect(resolveThreadsTextIntervalHours(2, 6)).toBe(2);
    expect(resolveThreadsTextIntervalHours(1, 0)).toBe(1);
  });

  it("coluna 0/null/undefined → cai pro fallback do env", () => {
    expect(resolveThreadsTextIntervalHours(0, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(null, 4)).toBe(4);
    expect(resolveThreadsTextIntervalHours(undefined, 4)).toBe(4);
  });

  it("ambos desligados (<=0/ausentes) → 0", () => {
    expect(resolveThreadsTextIntervalHours(0, 0)).toBe(0);
    expect(resolveThreadsTextIntervalHours(null, null)).toBe(0);
    expect(resolveThreadsTextIntervalHours(undefined, undefined)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-1, -5)).toBe(0);
  });

  it("valores inválidos (NaN) tratados como desligados", () => {
    expect(resolveThreadsTextIntervalHours(Number.NaN, 6)).toBe(6);
    expect(resolveThreadsTextIntervalHours(Number.NaN, Number.NaN)).toBe(0);
    expect(resolveThreadsTextIntervalHours(3, Number.NaN)).toBe(3);
  });

  it("F2 (M-108) — coluna negativa (sentinela 'Desligado') → 0 MESMO com env positivo", () => {
    // Antes, '0' = "usar env", então 'Desligado' não desligava se o env estivesse
    // setado. Agora o painel grava -1 e a cadência fica desligada de fato, sem o
    // env conseguir reativá-la à revelia do usuário.
    expect(resolveThreadsTextIntervalHours(-1, 6)).toBe(0);
    expect(resolveThreadsTextIntervalHours(-2, 12)).toBe(0);
  });
});

describe("isThreadsTextDue", () => {
  const NOW = new Date("2026-07-02T17:00:00Z"); // 14:00 BRT

  it("sem post publicado anterior (null/undefined) → sempre na hora", () => {
    expect(isThreadsTextDue(null, 6, NOW)).toBe(true);
    expect(isThreadsTextDue(undefined, 6, NOW)).toBe(true);
  });

  it("último publicado há menos que o intervalo → ainda NÃO é hora", () => {
    // publicado 2h atrás, intervalo 6h → falta esperar.
    const twoHoursAgo = new Date(NOW.getTime() - 2 * 3_600_000);
    expect(isThreadsTextDue(twoHoursAgo, 6, NOW)).toBe(false);
  });

  it("último publicado há exatamente o intervalo → já é hora (>=)", () => {
    const sixHoursAgo = new Date(NOW.getTime() - 6 * 3_600_000);
    expect(isThreadsTextDue(sixHoursAgo, 6, NOW)).toBe(true);
  });

  it("último publicado há mais que o intervalo → é hora", () => {
    const eightHoursAgo = new Date(NOW.getTime() - 8 * 3_600_000);
    expect(isThreadsTextDue(eightHoursAgo, 6, NOW)).toBe(true);
  });

  it("AUD-F7 — aprovado com ATRASO NÃO encurta o intervalo (usa publishedAt, não createdAt)", () => {
    // Cenário do bug: post CRIADO às 08:00 BRT (11:00Z) mas só PUBLICADO às
    // 14:00 BRT (17:00Z = NOW). Intervalo de 6h.
    //
    // Com createdAt (11:00Z), o gap até agora (17:00Z) seria 6h → liberaria um
    // texto novo AGORA, colado no que acabou de publicar. Errado.
    //
    // Com publishedAt (17:00Z = NOW), o gap é 0h → NÃO é hora. Certo: o próximo
    // texto só sai 6h após a PUBLICAÇÃO real, não após a criação.
    const publishedNow = new Date(NOW.getTime()); // publicado agora (com atraso)
    expect(isThreadsTextDue(publishedNow, 6, NOW)).toBe(false);

    // Prova complementar: se a âncora fosse o createdAt (08:00 BRT = 11:00Z),
    // o intervalo já teria "vencido" (6h), o que é exatamente o encurtamento
    // indevido que a correção elimina.
    const createdAt = new Date(NOW.getTime() - 6 * 3_600_000); // 08:00 BRT
    expect(isThreadsTextDue(createdAt, 6, NOW)).toBe(true); // seria liberado (bug)
  });
});
