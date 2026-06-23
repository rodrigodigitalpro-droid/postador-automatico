import { describe, it, expect } from "vitest";
import { buildThreadsTextUserPrompt } from "../gemini-client.js";

describe("buildThreadsTextUserPrompt (post de texto puro do Threads)", () => {
  it("pede post curto, text-first, com hook e SEM mídia/bloco de hashtag", () => {
    const p = buildThreadsTextUserPrompt().toLowerCase();
    expect(p).toContain("threads");
    expect(p).toContain("text-first");
    expect(p).toMatch(/short|scroll-stopping/);
    expect(p).toContain("hook test");
    expect(p).toMatch(/no image|no hashtag/);
    expect(p).toMatch(/280|500/); // limite de tamanho
  });

  it("reforça as regras de CTA honesta (sem link na bio / DM / URL inventada)", () => {
    const p = buildThreadsTextUserPrompt().toLowerCase();
    expect(p).toContain("link na bio");
    expect(p).toContain("dm");
    expect(p).toContain("url");
  });
});
