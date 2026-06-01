import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import {
  encryptToken,
  decryptToken,
  isEncrypted,
} from "./token-crypto.js";

// Chave de teste gerada no setup (32 bytes base64). NUNCA é uma chave real.
beforeAll(() => {
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("isEncrypted", () => {
  it("true para valores no formato versionado v1:", () => {
    expect(isEncrypted("v1:aaa:bbb:ccc")).toBe(true);
  });

  it("false para texto puro", () => {
    expect(isEncrypted("EAAxxxxxxx")).toBe(false);
    expect(isEncrypted("")).toBe(false);
  });
});

describe("encryptToken / decryptToken round-trip", () => {
  it("decrypt(encrypt(x)) === x", () => {
    const plain = "EAAG-token-de-acesso-longo-12345";
    const enc = encryptToken(plain);
    expect(isEncrypted(enc)).toBe(true);
    expect(enc).not.toContain(plain); // não vaza o texto puro
    expect(decryptToken(enc)).toBe(plain);
  });

  it("formato versionado v1:<iv>:<tag>:<ct> com 4 partes", () => {
    const enc = encryptToken("abc");
    const parts = enc.split(":");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
  });

  it("IV aleatório → mesmo texto gera ciphertexts diferentes", () => {
    const a = encryptToken("mesmo-token");
    const b = encryptToken("mesmo-token");
    expect(a).not.toBe(b);
    expect(decryptToken(a)).toBe("mesmo-token");
    expect(decryptToken(b)).toBe("mesmo-token");
  });
});

describe("tolerância a texto puro (migração)", () => {
  it("decrypt de valor não-versionado retorna o mesmo valor e loga 1 aviso", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const plain = "token-legado-em-texto-puro";
    expect(decryptToken(plain)).toBe(plain);
    expect(warn).toHaveBeenCalledTimes(1);
    // não vaza o valor no log
    const logged = warn.mock.calls[0]?.join(" ") ?? "";
    expect(logged).not.toContain(plain);
  });
});

describe("erro em tag adulterada / valor corrompido", () => {
  it("lança erro quando a authTag é adulterada", () => {
    const enc = encryptToken("token-x");
    const parts = enc.split(":");
    // Adultera a tag (terceira parte) mantendo base64 válido de mesmo tamanho.
    parts[2] = Buffer.from(randomBytes(16)).toString("base64");
    const tampered = parts.join(":");
    expect(() => decryptToken(tampered)).toThrow(/falha ao decifrar/i);
  });

  it("lança erro em estrutura versionada malformada", () => {
    expect(() => decryptToken("v1:apenas-uma-parte")).toThrow(/malformado/i);
  });
});

describe("chave ausente/inválida", () => {
  it("encrypt lança erro claro se TOKEN_ENCRYPTION_KEY ausente", () => {
    const saved = process.env.TOKEN_ENCRYPTION_KEY;
    delete process.env.TOKEN_ENCRYPTION_KEY;
    try {
      expect(() => encryptToken("x")).toThrow(/TOKEN_ENCRYPTION_KEY ausente/);
    } finally {
      process.env.TOKEN_ENCRYPTION_KEY = saved;
    }
  });

  it("encrypt lança erro se a chave não tem 32 bytes", () => {
    const saved = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.from("curta").toString("base64");
    try {
      expect(() => encryptToken("x")).toThrow(/32/);
    } finally {
      process.env.TOKEN_ENCRYPTION_KEY = saved;
    }
  });
});
