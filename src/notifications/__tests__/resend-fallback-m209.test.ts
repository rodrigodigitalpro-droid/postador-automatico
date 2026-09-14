// src/notifications/__tests__/resend-fallback-m209.test.ts
//
// M-209 — 403 "domain is not verified" cai para o remetente sandbox do Resend.
// É o erro EXATO que matou 100% dos e-mails do motor até 14/09/2026.
import { describe, it, expect, vi } from "vitest";
import {
  sendEmail,
  isDomainNotVerified,
  EMAIL_FROM,
  EMAIL_FROM_SANDBOX,
} from "../resend.js";

const RESPOSTA_403 =
  '{"statusCode":403,"message":"The postadorautomatico.com domain is not verified. Please, add and verify your domain","name":"validation_error"}';

function fetchQueResponde(...respostas: Array<{ status: number; body?: string }>) {
  const chamadas: Array<{ from: string }> = [];
  let i = 0;
  const fn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? "{}")) as { from: string };
    chamadas.push({ from: payload.from });
    const r = respostas[Math.min(i++, respostas.length - 1)];
    return new Response(r.body ?? "", { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, chamadas };
}

const payload = { to: "dono@exemplo.com", subject: "s", html: "<p>h</p>" };

describe("M-209 — fallback de remetente", () => {
  it("403 de domínio não verificado → retenta pelo sandbox e informa via='sandbox'", async () => {
    const { fn, chamadas } = fetchQueResponde(
      { status: 403, body: RESPOSTA_403 },
      { status: 200 }
    );
    const r = await sendEmail("re_x", payload, fn);
    expect(r.via).toBe("sandbox");
    expect(chamadas.map((c) => c.from)).toEqual([EMAIL_FROM, EMAIL_FROM_SANDBOX]);
  });

  it("200 de primeira → via='domain', uma chamada só", async () => {
    const { fn, chamadas } = fetchQueResponde({ status: 200 });
    const r = await sendEmail("re_x", payload, fn);
    expect(r.via).toBe("domain");
    expect(chamadas).toHaveLength(1);
  });

  it("403 por OUTRO motivo não cai no sandbox — lança na primeira", async () => {
    const { fn, chamadas } = fetchQueResponde({
      status: 403,
      body: '{"message":"API key is restricted"}',
    });
    await expect(sendEmail("re_x", payload, fn)).rejects.toThrow(/403/);
    expect(chamadas).toHaveLength(1);
  });

  it("sandbox também falhando → lança dizendo que foi após o 403 de domínio", async () => {
    const { fn } = fetchQueResponde(
      { status: 403, body: RESPOSTA_403 },
      { status: 422, body: '{"message":"You can only send testing emails to your own email address"}' }
    );
    await expect(sendEmail("re_x", payload, fn)).rejects.toThrow(/sandbox/);
  });

  it("isDomainNotVerified é específico: 403 + a frase", () => {
    expect(isDomainNotVerified(403, RESPOSTA_403)).toBe(true);
    expect(isDomainNotVerified(403, "forbidden")).toBe(false);
    expect(isDomainNotVerified(500, RESPOSTA_403)).toBe(false);
  });
});
