import { describe, it, expect } from "vitest";
import { summarizeRecentContentForPrompt } from "../recent-content.js";

describe("summarizeRecentContentForPrompt (anti-repetição de tópico)", () => {
  it("vazio / sem gancho → '' (não polui o prompt)", () => {
    expect(summarizeRecentContentForPrompt([])).toBe("");
    expect(
      summarizeRecentContentForPrompt([{ caption: "", pillar: null, format: "image" }])
    ).toBe("");
    expect(
      summarizeRecentContentForPrompt([{ caption: null, pillar: null, format: "reel" }])
    ).toBe("");
  });

  it("lista gancho + formato + pilar e MANDA não repetir", () => {
    const out = summarizeRecentContentForPrompt([
      { caption: "5 IAs que economizam seu tempo\n\nveja a lista", pillar: "educacao", format: "carousel" },
      { caption: "O erro que todo iniciante comete", pillar: null, format: "reel" },
    ]);
    expect(out).toContain("<recent_content>");
    expect(out).toContain("(carousel) [educacao] 5 IAs que economizam seu tempo");
    expect(out).toContain("(reel) O erro que todo iniciante comete");
    expect(out.toLowerCase()).toContain("não repita");
    expect(out).toContain("</recent_content>");
  });

  it("usa a 1ª linha não-vazia como gancho e encurta os longos", () => {
    const out = summarizeRecentContentForPrompt([
      { caption: "x".repeat(200), pillar: null, format: "image" },
    ]);
    expect(out).toContain("…");
  });
});
