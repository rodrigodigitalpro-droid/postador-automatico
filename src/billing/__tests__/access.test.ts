import { describe, it, expect } from "vitest";
import { hasActiveAccess } from "../access.js";

describe("hasActiveAccess (W-26 paywall)", () => {
  const now = new Date("2026-06-12T12:00:00Z");
  const future = new Date("2026-06-15T12:00:00Z");
  const past = new Date("2026-06-10T12:00:00Z");

  it("plano ativo sempre libera", () => {
    expect(hasActiveAccess({ status: "active", trialEndsAt: null }, now)).toBe(true);
    expect(hasActiveAccess({ status: "active", trialEndsAt: past }, now)).toBe(true);
  });

  it("trial dentro da validade libera", () => {
    expect(hasActiveAccess({ status: "trialing", trialEndsAt: future }, now)).toBe(true);
  });

  it("trial vencido bloqueia", () => {
    expect(hasActiveAccess({ status: "trialing", trialEndsAt: past }, now)).toBe(false);
  });

  it("trial sem data de fim bloqueia (defensivo)", () => {
    expect(hasActiveAccess({ status: "trialing", trialEndsAt: null }, now)).toBe(false);
  });

  it("cancelado / pagamento pendente bloqueiam", () => {
    expect(hasActiveAccess({ status: "canceled", trialEndsAt: future }, now)).toBe(false);
    expect(hasActiveAccess({ status: "past_due", trialEndsAt: future }, now)).toBe(false);
  });

  it("assinatura ausente bloqueia", () => {
    expect(hasActiveAccess(null, now)).toBe(false);
    expect(hasActiveAccess(undefined, now)).toBe(false);
  });
});
