import { describe, it, expect } from "vitest";
import { ClientConfigSchema } from "./client-config";

const validConfig = {
  clientId: "rodrigo-felix",
  nicho: "saude-emagrecimento",
  tom: "inspirador" as const,
  idioma: "pt-BR" as const,
  frequencia: 2,
  modoAgendamento: "ia-com-dados" as const,
  instagram: {
    pageId: "123456789",
    accessTokenEnvVar: "INSTAGRAM_TOKEN_RODRIGO",
  },
};

describe("ClientConfigSchema", () => {
  describe("objeto válido", () => {
    it("valida config completo sem erros", () => {
      expect(() => ClientConfigSchema.parse(validConfig)).not.toThrow();
    });

    it("valida config com horariosFixos quando modo manual", () => {
      const config = {
        ...validConfig,
        modoAgendamento: "manual" as const,
        horariosFixos: ["09:00", "18:00"],
      };
      expect(() => ClientConfigSchema.parse(config)).not.toThrow();
    });

    it("valida config sem horariosFixos (campo opcional)", () => {
      const { horariosFixos, ...configSemHorarios } = {
        ...validConfig,
        horariosFixos: undefined,
      };
      expect(() => ClientConfigSchema.parse(configSemHorarios)).not.toThrow();
    });

    it("valida config com userId e socialAccountId (fluxo SaaS)", () => {
      const config = {
        ...validConfig,
        userId: "user-123",
        socialAccountId: "sa-456",
      };
      const parsed = ClientConfigSchema.parse(config);
      expect(parsed.userId).toBe("user-123");
      expect(parsed.socialAccountId).toBe("sa-456");
    });

    it("valida config sem userId/socialAccountId (campos opcionais, caminho legado)", () => {
      const parsed = ClientConfigSchema.parse(validConfig);
      expect(parsed.userId).toBeUndefined();
      expect(parsed.socialAccountId).toBeUndefined();
    });
  });

  describe("rejeita objetos inválidos", () => {
    it("rejeita clientId vazio", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, clientId: "" });
      expect(result.success).toBe(false);
    });

    it("rejeita tom inválido", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, tom: "agressivo" });
      expect(result.success).toBe(false);
    });

    it("rejeita idioma inválido", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, idioma: "fr-FR" });
      expect(result.success).toBe(false);
    });

    it("rejeita frequencia fora do range (0)", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, frequencia: 0 });
      expect(result.success).toBe(false);
    });

    it("rejeita frequencia fora do range (8)", () => {
      const result = ClientConfigSchema.safeParse({ ...validConfig, frequencia: 8 });
      expect(result.success).toBe(false);
    });

    it("rejeita modoAgendamento inválido", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        modoAgendamento: "automatico",
      });
      expect(result.success).toBe(false);
    });

    it("rejeita accessTokenEnvVar com formato inválido (minúsculas)", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        instagram: { ...validConfig.instagram, accessTokenEnvVar: "instagram_token_rodrigo" },
      });
      expect(result.success).toBe(false);
    });

    it("rejeita horário em formato inválido em horariosFixos", () => {
      const result = ClientConfigSchema.safeParse({
        ...validConfig,
        modoAgendamento: "manual",
        horariosFixos: ["9:00", "18h00"],
      });
      expect(result.success).toBe(false);
    });
  });

  describe("segurança — FUND-04", () => {
    it("campo accessTokenEnvVar existe (não accessToken)", () => {
      const parsed = ClientConfigSchema.parse(validConfig);
      expect(parsed.instagram).toHaveProperty("accessTokenEnvVar");
      expect(parsed.instagram).not.toHaveProperty("accessToken");
    });
  });
});
