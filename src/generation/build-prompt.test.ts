import { describe, it, expect } from "vitest";
import { buildSystemPrompt, buildUserPrompt } from "./build-prompt.js";
import type { ClientConfig } from "../schemas/client-config.js";

const baseConfig: ClientConfig = {
  clientId: "client-001",
  nicho: "fitness",
  tom: "inspirador",
  idioma: "en-US",
  frequencia: 3,
  modoAgendamento: "ia-sem-dados",
  instagram: {
    pageId: "123456789",
    accessTokenEnvVar: "INSTAGRAM_TOKEN_CLIENT001",
  },
};

describe("buildSystemPrompt", () => {
  it('contains "fitness", "English", and "motivational" for fitness/en-US/inspirador config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("fitness");
    expect(prompt).toContain("English");
    expect(prompt).toContain("motivational");
  });

  it('contains "Brazilian Portuguese" for pt-BR config', () => {
    const prompt = buildSystemPrompt({ ...baseConfig, idioma: "pt-BR" });
    expect(prompt).toContain("Brazilian Portuguese");
  });

  it("contains CTA instruction for any config", () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("CTA");
  });

  it('contains "ALL content" and "MUST be written entirely" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("ALL content");
    expect(prompt).toContain("MUST be written entirely");
  });

  it('contains "do not pick the same format every time" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("do not pick the same format every time");
  });

  it('contains "no generic tags" for any config', () => {
    const prompt = buildSystemPrompt(baseConfig);
    expect(prompt).toContain("no generic tags");
  });
});

describe("buildUserPrompt", () => {
  it('returns string containing "Generate" with no args', () => {
    const prompt = buildUserPrompt();
    expect(prompt).toContain("Generate");
  });

  it("contains recent format hints when recentFormats provided", () => {
    const prompt = buildUserPrompt(["image", "image"]);
    expect(prompt).toContain("image");
  });
});
