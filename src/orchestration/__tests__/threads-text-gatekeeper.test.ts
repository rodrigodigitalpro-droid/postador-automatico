// M-135 — testes do PORTEIRO do texto do Threads (decisão de status PURA).
// Princípio inegociável: REPROVADO NUNCA PUBLICA SOZINHO.
import { describe, it, expect } from "vitest";
import { decideThreadsTextStatus } from "../threads-text-gatekeeper.js";

const T = 75; // threshold de teste (espelha o default QUALITY_GATE_THRESHOLD)

describe("decideThreadsTextStatus (M-135)", () => {
  describe("modo auto (piloto automático)", () => {
    it("nota >= teto → aprova sozinho", () => {
      expect(
        decideThreadsTextStatus({ mode: "auto", verdictScore: 80, threshold: T, hardSlop: false })
      ).toEqual({ status: "approved", heldByEditor: false });
    });

    it("nota < teto → SEGURA na fila (reprovado nunca publica sozinho)", () => {
      expect(
        decideThreadsTextStatus({ mode: "auto", verdictScore: 60, threshold: T, hardSlop: false })
      ).toEqual({ status: "pending", heldByEditor: true });
    });

    it("juiz indisponível (null) → fail-open: produção não para por quota", () => {
      expect(
        decideThreadsTextStatus({ mode: "auto", verdictScore: null, threshold: T, hardSlop: false })
      ).toEqual({ status: "approved", heldByEditor: false });
    });

    it("slop duro NUNCA aprova, mesmo com nota alta (defesa em profundidade)", () => {
      expect(
        decideThreadsTextStatus({ mode: "auto", verdictScore: 95, threshold: T, hardSlop: true })
      ).toEqual({ status: "pending", heldByEditor: true });
    });

    it("nota exatamente no teto aprova (>= é inclusivo, igual ao gate)", () => {
      expect(
        decideThreadsTextStatus({ mode: "auto", verdictScore: T, threshold: T, hardSlop: false })
      ).toEqual({ status: "approved", heldByEditor: false });
    });
  });

  describe("modo gate", () => {
    it("nota >= teto e sem slop → aprova", () => {
      expect(
        decideThreadsTextStatus({ mode: "gate", verdictScore: 90, threshold: T, hardSlop: false })
      ).toEqual({ status: "approved", heldByEditor: false });
    });

    it("nota < teto → pending (comportamento de sempre, sem prefixo de editor)", () => {
      expect(
        decideThreadsTextStatus({ mode: "gate", verdictScore: 60, threshold: T, hardSlop: false })
      ).toEqual({ status: "pending", heldByEditor: false });
    });

    it("juiz indisponível → fail-closed (a promessa do gate é 'só publica com nota')", () => {
      expect(
        decideThreadsTextStatus({ mode: "gate", verdictScore: null, threshold: T, hardSlop: false })
      ).toEqual({ status: "pending", heldByEditor: false });
    });

    it("slop duro barra mesmo com nota alta", () => {
      expect(
        decideThreadsTextStatus({ mode: "gate", verdictScore: 95, threshold: T, hardSlop: true })
      ).toEqual({ status: "pending", heldByEditor: false });
    });
  });

  describe("modo manual (e desconhecido)", () => {
    it("tudo pending — humano revisa tudo", () => {
      expect(
        decideThreadsTextStatus({ mode: "manual", verdictScore: 99, threshold: T, hardSlop: false })
      ).toEqual({ status: "pending", heldByEditor: false });
      expect(
        decideThreadsTextStatus({ mode: "xpto", verdictScore: null, threshold: T, hardSlop: false })
      ).toEqual({ status: "pending", heldByEditor: false });
    });
  });
});
