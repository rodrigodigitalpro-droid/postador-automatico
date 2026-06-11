import { describe, it, expect } from "vitest";
import {
  accountToClientConfig,
  SYNTHETIC_INSTAGRAM_TOKEN_ENV_VAR,
} from "../account-to-config.js";
import { ClientConfigSchema } from "../../schemas/client-config.js";
import type { SocialAccount } from "../../db/schema.js";

const baseAccount: SocialAccount = {
  id: "acc-123",
  userId: "user-1",
  platform: "instagram",
  platformAccountId: "ig-page-999",
  platformUsername: "minha_conta",
  accessToken: "SECRET-REAL-TOKEN-do-not-leak",
  refreshToken: null,
  tokenExpiresAt: null,
  nicho: "fitness",
  tom: "casual",
  idioma: "en-US",
  frequencia: 5,
  modoAgendamento: "ia-com-dados",
  autoPublishMode: "manual",
  scheduleDays: null,
  scheduleTimes: null,
  postsPerDay: 1,
  defaultPlatforms: null,
  isActive: true,
  regenerationsUsedThisMonth: 0,
  regenerationsResetAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe("accountToClientConfig", () => {
  it("mapeia campos corretamente e produz ClientConfig válido", () => {
    const { config } = accountToClientConfig(baseAccount);
    expect(config).not.toBeNull();
    expect(config).toMatchObject({
      clientId: "saas-acc-123",
      userId: "user-1",
      socialAccountId: "acc-123",
      nicho: "fitness",
      tom: "casual",
      idioma: "en-US",
      frequencia: 5,
      modoAgendamento: "ia-com-dados",
      instagramHandle: "minha_conta",
      instagram: {
        pageId: "ig-page-999",
        accessTokenEnvVar: SYNTHETIC_INSTAGRAM_TOKEN_ENV_VAR,
      },
    });

    // O resultado passa pelo schema real.
    const parsed = ClientConfigSchema.safeParse(config);
    expect(parsed.success).toBe(true);
  });

  it("bloco instagram é sintético e NÃO contém o accessToken real", () => {
    const { config } = accountToClientConfig(baseAccount);
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain(baseAccount.accessToken);
    expect(config!.instagram.accessTokenEnvVar).toBe("UNUSED_SAAS_TOKEN");
    // clientId casa o regex do schema.
    expect(config!.clientId).toMatch(/^[a-zA-Z0-9_-]+$/);
  });

  it("pula a conta sem nicho (config=null + skipReason)", () => {
    const { config, skipReason } = accountToClientConfig({
      ...baseAccount,
      nicho: null,
    });
    expect(config).toBeNull();
    expect(skipReason).toBeTruthy();
  });

  it("pula a conta com nicho em branco", () => {
    const { config } = accountToClientConfig({
      ...baseAccount,
      nicho: "   ",
    });
    expect(config).toBeNull();
  });

  it("aplica defaults para tom/idioma/modo inválidos ou ausentes", () => {
    const { config } = accountToClientConfig({
      ...baseAccount,
      tom: "tom-invalido",
      idioma: null,
      modoAgendamento: "outra-coisa",
      platformUsername: null,
    });
    expect(config).toMatchObject({
      tom: "inspirador",
      idioma: "pt-BR",
      modoAgendamento: "ia-sem-dados",
    });
    // Sem platformUsername → instagramHandle ausente.
    expect(config!.instagramHandle).toBeUndefined();
  });

  it("default frequencia=3 quando nula e clamp em 1..7", () => {
    expect(accountToClientConfig({ ...baseAccount, frequencia: null }).config!
      .frequencia).toBe(3);
    expect(accountToClientConfig({ ...baseAccount, frequencia: 0 }).config!
      .frequencia).toBe(1);
    expect(accountToClientConfig({ ...baseAccount, frequencia: 99 }).config!
      .frequencia).toBe(7);
  });
});
