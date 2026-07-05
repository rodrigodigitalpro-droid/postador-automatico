import { describe, it, expect } from "vitest";
import {
  accountToClientConfig,
  SYNTHETIC_INSTAGRAM_TOKEN_ENV_VAR,
} from "../account-to-config.js";
import { ClientConfigSchema } from "../../schemas/client-config.js";
import { makeAccount } from "./fixtures.js";

// AUD-F1 — fixture via factory compartilhada (fixtures.ts): a cópia local
// divergia do schema a cada coluna nova e quebrava o typecheck.
const baseAccount = makeAccount({
  id: "acc-123",
  platformAccountId: "ig-page-999",
  platformUsername: "minha_conta",
  accessToken: "SECRET-REAL-TOKEN-do-not-leak",
  idioma: "en-US",
  frequencia: 5,
  modoAgendamento: "ia-com-dados",
});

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

  // ── M-109 #controle-de-marca — repasse dos controles do conteúdo da marca ──
  describe("controles de marca (M-109)", () => {
    it("repassa trendjacking/followSlide e mapeia a voz do reel", () => {
      const { config } = accountToClientConfig({
        ...baseAccount,
        trendjackingEnabled: false,
        followSlideEnabled: false,
        reelVoice: "feminina",
      });
      expect(config).toMatchObject({
        trendjackingEnabled: false,
        followSlideEnabled: false,
        reelVoice: "feminina",
      });
      // O resultado passa pelo schema real (enum de reelVoice).
      expect(ClientConfigSchema.safeParse(config).success).toBe(true);
    });

    it("reelVoice null/legado → chave ausente (padrão do sistema)", () => {
      const nullVoice = accountToClientConfig({ ...baseAccount, reelVoice: null }).config!;
      expect(nullVoice.reelVoice).toBeUndefined();
      const legacy = accountToClientConfig({ ...baseAccount, reelVoice: "robotica" }).config!;
      expect(legacy.reelVoice).toBeUndefined();
    });

    it("defaults ligados (true) chegam ao config", () => {
      const { config } = accountToClientConfig(baseAccount);
      expect(config!.trendjackingEnabled).toBe(true);
      expect(config!.followSlideEnabled).toBe(true);
    });
  });
});
