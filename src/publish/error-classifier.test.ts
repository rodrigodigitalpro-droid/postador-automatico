import { describe, it, expect } from "vitest";
import {
  isFatalMetaError,
  isFatalContainerStatus,
  throwClassifiedError,
} from "./error-classifier.js";
import { AbortTaskRunError } from "@trigger.dev/sdk";

describe("isFatalMetaError", () => {
  it("retorna true para código 190 (token inválido/expirado)", () => {
    expect(isFatalMetaError(190)).toBe(true);
  });

  it("retorna true para código 2207050 (conta restrita)", () => {
    expect(isFatalMetaError(2207050)).toBe(true);
  });

  it("retorna false para código 500 (transitório)", () => {
    expect(isFatalMetaError(500)).toBe(false);
  });

  it("retorna false para código 503 (transitório)", () => {
    expect(isFatalMetaError(503)).toBe(false);
  });

  // Testar cada código fatal individualmente
  it("retorna true para código 4 (spam/abuse)", () => {
    expect(isFatalMetaError(4)).toBe(true);
  });

  it("retorna true para código 9 (limite diário)", () => {
    expect(isFatalMetaError(9)).toBe(true);
  });

  it("retorna true para código 2207004 (imagem > 8MB)", () => {
    expect(isFatalMetaError(2207004)).toBe(true);
  });

  it("retorna true para código 2207005 (formato de imagem inválido)", () => {
    expect(isFatalMetaError(2207005)).toBe(true);
  });

  it("retorna true para código 2207010 (caption > 2200 chars)", () => {
    expect(isFatalMetaError(2207010)).toBe(true);
  });

  it("retorna true para código 2207023 (media type inválido)", () => {
    expect(isFatalMetaError(2207023)).toBe(true);
  });

  it("retorna true para código 2207028 (carrossel inválido)", () => {
    expect(isFatalMetaError(2207028)).toBe(true);
  });

  it("retorna true para código 2207042 (limite diário de publicações)", () => {
    expect(isFatalMetaError(2207042)).toBe(true);
  });
});

describe("isFatalContainerStatus", () => {
  it("retorna true para status ERROR", () => {
    expect(isFatalContainerStatus("ERROR")).toBe(true);
  });

  it("retorna true para status EXPIRED", () => {
    expect(isFatalContainerStatus("EXPIRED")).toBe(true);
  });

  it("retorna false para status FINISHED", () => {
    expect(isFatalContainerStatus("FINISHED")).toBe(false);
  });

  it("retorna false para status IN_PROGRESS", () => {
    expect(isFatalContainerStatus("IN_PROGRESS")).toBe(false);
  });

  it("retorna false para status UNKNOWN", () => {
    expect(isFatalContainerStatus("UNKNOWN")).toBe(false);
  });
});

describe("throwClassifiedError", () => {
  it("lança AbortTaskRunError para código fatal 190", () => {
    expect(() => throwClassifiedError(190, "Token expirado", {})).toThrow(
      AbortTaskRunError
    );
  });

  it("lança AbortTaskRunError com mensagem contendo o código e a mensagem", () => {
    expect(() =>
      throwClassifiedError(190, "Token expirado", {})
    ).toThrowError(/Erro fatal Meta API \[190\]/);
  });

  it("lança Error normal (não AbortTaskRunError) para código transitório 500", () => {
    expect(() =>
      throwClassifiedError(500, "Internal Server Error", {})
    ).toThrow(Error);
    expect(() =>
      throwClassifiedError(500, "Internal Server Error", {})
    ).not.toThrow(AbortTaskRunError);
  });

  it("lança Error com mensagem contendo o código transitório", () => {
    expect(() =>
      throwClassifiedError(500, "Internal Server Error", {})
    ).toThrowError(/Erro transitório Meta API \[500\]/);
  });

  it("lança AbortTaskRunError para código fatal 2207050", () => {
    expect(() =>
      throwClassifiedError(2207050, "Conta restrita", { endpoint: "media" })
    ).toThrow(AbortTaskRunError);
  });

  it("lança Error para código 503 (transitório)", () => {
    expect(() =>
      throwClassifiedError(503, "Service Unavailable", {})
    ).not.toThrow(AbortTaskRunError);
  });
});
