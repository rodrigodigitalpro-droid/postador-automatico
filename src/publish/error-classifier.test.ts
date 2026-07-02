import { describe, it, expect } from "vitest";
import {
  isFatalMetaError,
  isFatalContainerStatus,
  isRateLimitMetaError,
  isDailyLimitMetaError,
  isMediaNotReadyMetaError,
  getMetaErrorCode,
  throwClassifiedError,
} from "./error-classifier.js";
import { AbortTaskRunError } from "@trigger.dev/sdk";

describe("isMediaNotReadyMetaError (M-83 — #601 não é falha definitiva)", () => {
  it("reconhece a família 'media not available/processing'", () => {
    expect(isMediaNotReadyMetaError(601)).toBe(true);
    expect(isMediaNotReadyMetaError(9007)).toBe(true);
    expect(isMediaNotReadyMetaError(2207001)).toBe(true);
  });
  it("M-85 — reconhece o 24 do Threads (corrida do create→publish)", () => {
    expect(isMediaNotReadyMetaError(24)).toBe(true);
    expect(isFatalMetaError(24)).toBe(false); // não descarta o post
  });
  it("NÃO marca outros códigos como media-not-ready", () => {
    expect(isMediaNotReadyMetaError(190)).toBe(false); // token morto
    expect(isMediaNotReadyMetaError(4)).toBe(false); // rate-limit
    expect(isMediaNotReadyMetaError(2207004)).toBe(false); // imagem grande (fatal)
  });
  it("#601 não é classificado como fatal (não descarta o reel)", () => {
    expect(isFatalMetaError(601)).toBe(false);
  });
});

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

  // Códigos de RATE-LIMIT/limite diário NÃO são fatais (reclassificados):
  // marcá-los como fatal descartava conteúdo bom que publicaria com espera.
  it("retorna false para código 4 (rate-limit de app — retentável)", () => {
    expect(isFatalMetaError(4)).toBe(false);
  });

  it("retorna false para código 9 (limite diário — retentável amanhã)", () => {
    expect(isFatalMetaError(9)).toBe(false);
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

  it("retorna false para código 2207042 (limite diário de publicações — retentável)", () => {
    expect(isFatalMetaError(2207042)).toBe(false);
  });
});

describe("isRateLimitMetaError / isDailyLimitMetaError", () => {
  it.each([4, 17, 32, 613, 429])("código %i é rate-limit", (code) => {
    expect(isRateLimitMetaError(code)).toBe(true);
  });

  it.each([9, 2207042])("código %i é limite diário", (code) => {
    expect(isDailyLimitMetaError(code)).toBe(true);
  });

  it("código 190 não é rate-limit nem limite diário", () => {
    expect(isRateLimitMetaError(190)).toBe(false);
    expect(isDailyLimitMetaError(190)).toBe(false);
  });
});

describe("getMetaErrorCode", () => {
  it("extrai o código de erros lançados por throwClassifiedError (fatal)", () => {
    try {
      throwClassifiedError(190, "Token expirado", {});
    } catch (err) {
      expect(getMetaErrorCode(err)).toBe(190);
      return;
    }
    expect.unreachable();
  });

  it("extrai o código de erros transitórios/rate-limit", () => {
    try {
      throwClassifiedError(4, "Rate limit", {});
    } catch (err) {
      expect(getMetaErrorCode(err)).toBe(4);
      return;
    }
    expect.unreachable();
  });

  it("retorna undefined para erros de outras origens", () => {
    expect(getMetaErrorCode(new Error("qualquer"))).toBeUndefined();
    expect(getMetaErrorCode(null)).toBeUndefined();
    expect(getMetaErrorCode("string")).toBeUndefined();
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
