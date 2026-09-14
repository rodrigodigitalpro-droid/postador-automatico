// src/notifications/__tests__/alert-log-m209.test.ts
//
// M-209 — o alerta é GRAVADO antes de qualquer tentativa de entrega, e avisar
// nunca derruba quem avisa.
//
// ── O CASO REAL QUE ESTE TESTE PROTEGE ───────────────────────────────────
// 14/09/2026: o Resend rejeitava todo e-mail com 403 (domínio não verificado).
// Consequência medida: watchdog FAILED 6/6 vezes ao tentar alertar, guarda
// diária engoliu 16/16 avisos, relatório semanal sent:0 em 9/9 semanas com
// run VERDE. O dono nunca soube de nada — e nada no produto mostrava isso.
import { describe, it, expect, vi } from "vitest";
import {
  registraAlertaCom,
  relatorioSemanalFalhou,
  type AlertaDeps,
} from "../alert-log-core.js";

const entrada = {
  source: "watchdog",
  severity: "error" as const,
  subject: "3 falhas no motor",
  html: "<p>x</p>",
  to: "dono@exemplo.com",
};

function deps(overrides: Partial<AlertaDeps> = {}): AlertaDeps & {
  inseridos: unknown[];
  patches: Array<[string, unknown]>;
} {
  const inseridos: unknown[] = [];
  const patches: Array<[string, unknown]> = [];
  return {
    inseridos,
    patches,
    novoId: () => "id-1",
    insert: async (row) => {
      inseridos.push(row);
    },
    update: async (id, patch) => {
      patches.push([id, patch]);
    },
    send: async () => ({ via: "domain" }),
    temChaveDeEmail: true,
    agora: () => new Date("2026-09-14T12:00:00Z"),
    ...overrides,
  };
}

describe("M-209 — grava antes de entregar", () => {
  it("e-mail rejeitado pelo Resend: o alerta FICA gravado com o motivo, e nada é lançado", async () => {
    const d = deps({
      send: async () => {
        throw new Error("Resend respondeu 403: domain is not verified");
      },
    });
    const r = await registraAlertaCom(entrada, d);
    expect(r.gravado).toBe(true);
    expect(r.entregue).toBe(false);
    expect(r.erro).toContain("403");
    expect(d.inseridos).toHaveLength(1);
    // O motivo da não-entrega vai para a linha (é o que o painel mostra).
    expect(d.patches).toEqual([["id-1", { error: expect.stringContaining("403") }]]);
  });

  it("entrega OK registra por qual remetente saiu", async () => {
    const d = deps({ send: async () => ({ via: "sandbox" }) });
    const r = await registraAlertaCom(entrada, d);
    expect(r.entregue).toBe(true);
    expect(r.via).toBe("sandbox");
    expect(d.patches[0][1]).toMatchObject({ deliveredVia: "sandbox" });
  });

  it("sem RESEND_API_KEY: grava e explica, sem tentar enviar", async () => {
    const send = vi.fn(async () => ({ via: "domain" }));
    const d = deps({ temChaveDeEmail: false, send });
    const r = await registraAlertaCom(entrada, d);
    expect(r.gravado).toBe(true);
    expect(r.entregue).toBe(false);
    expect(r.erro).toMatch(/RESEND_API_KEY/);
    expect(send).not.toHaveBeenCalled();
  });

  it("sem destinatário: grava e explica, sem tentar enviar", async () => {
    const send = vi.fn(async () => ({ via: "domain" }));
    const d = deps({ send });
    const r = await registraAlertaCom({ ...entrada, to: null }, d);
    expect(r.gravado).toBe(true);
    expect(r.entregue).toBe(false);
    expect(r.erro).toMatch(/destinatário/);
    expect(send).not.toHaveBeenCalled();
  });

  it("banco indisponível NÃO impede a tentativa de entrega nem lança", async () => {
    // Os dois canais são independentes: se o Postgres cair, o e-mail ainda
    // é a última chance de o dono saber.
    const send = vi.fn(async () => ({ via: "domain" }));
    const d = deps({
      insert: async () => {
        throw new Error("connection refused");
      },
      send,
    });
    const r = await registraAlertaCom(entrada, d);
    expect(r.gravado).toBe(false);
    expect(r.entregue).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("falha do UPDATE de entrega também não lança", async () => {
    const d = deps({
      update: async () => {
        throw new Error("timeout");
      },
    });
    await expect(registraAlertaCom(entrada, d)).resolves.toMatchObject({
      entregue: true,
    });
  });
});

describe("M-209 — relatório semanal com sent:0 é FALHA, não sucesso", () => {
  it("havia contas e nada saiu → falhou", () => {
    expect(relatorioSemanalFalhou(0, 1)).toBe(true);
  });
  it("sem contas não há o que enviar → não é falha", () => {
    expect(relatorioSemanalFalhou(0, 0)).toBe(false);
  });
  it("pelo menos um enviado → não é falha", () => {
    expect(relatorioSemanalFalhou(1, 3)).toBe(false);
  });
});
