import { describe, it, expect } from "vitest";
// AUD-F4 — os guards puros VIVEM no web (web/lib/stripe-webhook-guards.ts,
// importados pela rota do webhook), mas o runner de teste é o vitest da RAIZ
// (que cobre src/). Importamos por caminho relativo para atravessar a fronteira
// web↔motor sem alias @/ (que só existe no tsconfig do web). Este arquivo é
// EXCLUÍDO do tsc da raiz (tsconfig.typecheck.json ignora *.test.ts), então a
// importação cross-boundary não afeta nenhum dos gates de tipos.
import {
  mapStatus,
  shouldApplyEvent,
  shouldNotifyPastDue,
  statusFromCheckout,
  stripeEventDate,
} from "../../../web/lib/stripe-webhook-guards";

describe("AUD-F4 · stripe-webhook-guards", () => {
  describe("stripeEventDate (epoch segundos → Date)", () => {
    it("converte segundos epoch em Date de milissegundos", () => {
      expect(stripeEventDate(1_700_000_000).getTime()).toBe(1_700_000_000_000);
    });
  });

  describe("shouldApplyEvent (guard de ordem)", () => {
    const older = new Date("2026-06-10T12:00:00Z");
    const newer = new Date("2026-06-12T12:00:00Z");

    it("aplica quando não há evento anterior (null/undefined)", () => {
      expect(shouldApplyEvent(older, null)).toBe(true);
      expect(shouldApplyEvent(older, undefined)).toBe(true);
    });

    it("aplica evento mais novo que o último aplicado", () => {
      expect(shouldApplyEvent(newer, older)).toBe(true);
    });

    it("aplica em empate exato (>=)", () => {
      expect(shouldApplyEvent(newer, new Date(newer.getTime()))).toBe(true);
    });

    it("IGNORA evento fora de ordem (updated velho após deleted)", () => {
      // Cenário do paywall furado: 'deleted' aplicado com created=newer, depois
      // chega um 'updated' atrasado com created=older → NÃO reabrir a assinatura.
      expect(shouldApplyEvent(older, newer)).toBe(false);
    });
  });

  describe("shouldNotifyPastDue (dunning 1x na transição)", () => {
    it("notifica na TRANSIÇÃO active → past_due", () => {
      expect(shouldNotifyPastDue("active", "past_due")).toBe(true);
    });

    it("notifica na transição trialing → past_due", () => {
      expect(shouldNotifyPastDue("trialing", "past_due")).toBe(true);
    });

    it("NÃO re-notifica quando já estava past_due (evita spam de retries)", () => {
      expect(shouldNotifyPastDue("past_due", "past_due")).toBe(false);
    });

    it("não notifica quando o novo status não é past_due", () => {
      expect(shouldNotifyPastDue("past_due", "active")).toBe(false);
      expect(shouldNotifyPastDue("active", "canceled")).toBe(false);
    });

    it("notifica quando não há status anterior conhecido (null/undefined)", () => {
      expect(shouldNotifyPastDue(null, "past_due")).toBe(true);
      expect(shouldNotifyPastDue(undefined, "past_due")).toBe(true);
    });
  });

  describe("W-49 · mapStatus (status do Stripe → status local)", () => {
    it("mantém active/trialing", () => {
      expect(mapStatus("active")).toBe("active");
      expect(mapStatus("trialing")).toBe("trialing");
    });

    it("bloqueia (past_due) cobrança pendente/pausada", () => {
      for (const s of ["past_due", "unpaid", "incomplete", "paused"]) {
        expect(mapStatus(s)).toBe("past_due");
      }
    });

    it("mapeia terminais para canceled", () => {
      expect(mapStatus("canceled")).toBe("canceled");
      expect(mapStatus("incomplete_expired")).toBe("canceled");
    });

    it("status desconhecido NÃO concede acesso", () => {
      expect(mapStatus("status_novo_do_stripe")).toBe("past_due");
    });
  });

  describe("W-49 · statusFromCheckout (checkout.session.completed)", () => {
    it("com subscription usa o status REAL dela (não 'active' fixo)", () => {
      expect(statusFromCheckout("paid", "active")).toBe("active");
      expect(statusFromCheckout("paid", "trialing")).toBe("trialing");
      expect(statusFromCheckout("unpaid", "incomplete")).toBe("past_due");
      expect(statusFromCheckout("paid", "incomplete_expired")).toBe("canceled");
    });

    it("sem subscription: active só se pago ou sem cobrança", () => {
      expect(statusFromCheckout("paid", null)).toBe("active");
      expect(statusFromCheckout("no_payment_required", undefined)).toBe("active");
    });

    it("sem subscription e pagamento pendente fica bloqueado", () => {
      expect(statusFromCheckout("unpaid", null)).toBe("past_due");
      expect(statusFromCheckout(null, null)).toBe("past_due");
    });
  });
});
