import { describe, it, expect } from "vitest";
import { buildPublicationRow, formatHashtags } from "../publication-row.js";
import type { GeneratedContent } from "../../schemas/generated-content.js";
import type { ProducedMedia } from "../produce-media.js";

describe("formatHashtags", () => {
  it("prefixa com '#' e junta por espaço (espelha o seed)", () => {
    expect(formatHashtags(["saude", "habitos"])).toBe("#saude #habitos");
  });

  it("não duplica '#' quando já presente", () => {
    expect(formatHashtags(["#saude", "habitos"])).toBe("#saude #habitos");
  });
});

describe("buildPublicationRow", () => {
  const now = new Date("2026-05-30T12:00:00.000Z");
  const baseContent = {
    caption: "Minha caption",
    hashtags: ["saude", "habitos"],
  };

  it("image → grava mediaUrl, status='pending', hashtags formatadas", () => {
    const content: GeneratedContent = {
      format: "image",
      script: "texto",
      ...baseContent,
    } as GeneratedContent;
    const produced: ProducedMedia = {
      format: "image",
      mediaUrl: "https://r2.example.com/img.png",
    };

    const row = buildPublicationRow({
      id: "pub-1",
      userId: "user-1",
      socialAccountId: "sa-1",
      generatedContent: content,
      produced,
      scheduledFor: null,
      triggerRunId: "run-1",
      now,
    });

    expect(row).toMatchObject({
      id: "pub-1",
      userId: "user-1",
      socialAccountId: "sa-1",
      format: "image",
      caption: "Minha caption",
      hashtags: "#saude #habitos",
      mediaUrl: "https://r2.example.com/img.png",
      mediaUrls: null,
      slides: null,
      status: "pending",
      scheduledFor: null,
      triggerRunId: "run-1",
    });
  });

  it("carousel → grava mediaUrls (JSON) + slides (JSON), mediaUrl null", () => {
    const content: GeneratedContent = {
      format: "carousel",
      slides: ["s1", "s2"],
      ...baseContent,
    } as GeneratedContent;
    const produced: ProducedMedia = {
      format: "carousel",
      mediaUrls: ["https://r2.example.com/1.png", "https://r2.example.com/2.png"],
      slides: ["s1", "s2"],
    };

    const row = buildPublicationRow({
      id: "pub-2",
      userId: "user-1",
      socialAccountId: "sa-1",
      generatedContent: content,
      produced,
      now,
    });

    expect(row.mediaUrl).toBeNull();
    expect(JSON.parse(row.mediaUrls!)).toEqual([
      "https://r2.example.com/1.png",
      "https://r2.example.com/2.png",
    ]);
    expect(JSON.parse(row.slides!)).toEqual(["s1", "s2"]);
    expect(row.format).toBe("carousel");
  });

  it("reel → grava mediaUrl (single)", () => {
    const content: GeneratedContent = {
      format: "video",
      script: "texto longo",
      ...baseContent,
    } as GeneratedContent;
    const produced: ProducedMedia = {
      format: "reel",
      mediaUrl: "https://r2.example.com/vid.mp4",
      durationMs: 30000,
    };

    const row = buildPublicationRow({
      id: "pub-3",
      userId: "user-1",
      socialAccountId: "sa-1",
      generatedContent: content,
      produced,
      now,
    });

    expect(row.format).toBe("reel");
    expect(row.mediaUrl).toBe("https://r2.example.com/vid.mp4");
    expect(row.mediaUrls).toBeNull();
  });
});
