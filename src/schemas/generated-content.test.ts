import { describe, it, expect } from "vitest";
import { GeneratedContentSchema } from "./generated-content.js";

const VALID_HASHTAGS = ["#fitness", "#gym", "#workout", "#training", "#health"];

describe("GeneratedContentSchema", () => {
  describe("image variant", () => {
    it("accepts valid image with script/caption/hashtags(5)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "image",
        script: "This is a great fitness tip. Push your limits every day. Stay consistent.",
        caption: "Ready to transform your body? Save this for your next session.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
    });

    it("rejects image missing script", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "image",
        caption: "Great caption here.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(false);
    });
  });

  describe("carousel variant", () => {
    it("accepts valid carousel with slides(3)/caption/hashtags(5)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        slides: ["Slide 1: Introduction", "Slide 2: Main point", "Slide 3: Conclusion"],
        caption: "Swipe through for the full breakdown. Follow for daily fitness tips.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
    });

    it("rejects carousel missing slides (has script instead)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        script: "This should not be here.",
        caption: "Caption here.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(false);
    });

    it("accepts carousel with template 'thread' (W-28)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        template: "thread",
        slides: ["Hook tweet aqui.", "Beat dois.", "Payoff + CTA."],
        caption: "Legenda com CTA.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
      if (result.success && result.data.format === "carousel") {
        expect(result.data.template).toBe("thread");
      }
    });

    it("rejects carousel with unknown template", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        template: "tweet-fake",
        slides: ["a", "b"],
        caption: "cap",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(false);
    });

    it("accepts dramatic carousel com slideDomains (logo real da ferramenta)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        template: "dramatic",
        slides: [
          "PARE DE PERDER TEMPO",
          "Canva Magic Studio::Design pro em minutos.",
          "Notion AI::Organiza tudo.",
          "Reflexão antes do fim.",
          "Salva e me segue.",
        ],
        caption: "Legenda com CTA.",
        hashtags: VALID_HASHTAGS,
        slideDomains: ["", "canva.com", "notion.so", "", ""],
      });
      expect(result.success).toBe(true);
      if (result.success && result.data.format === "carousel") {
        expect(result.data.slideDomains).toEqual([
          "",
          "canva.com",
          "notion.so",
          "",
          "",
        ]);
      }
    });

    it("carousel sem slideDomains continua válido (campo opcional)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        slides: ["a", "b"],
        caption: "cap",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
    });

    it("aceita carousel com sourceProof completo (M-110)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        template: "dramatic",
        slides: ["CAPA", "Ponto::sub", "Reflexão.", "Salva::SALVA"],
        caption: "Legenda com CTA.",
        hashtags: VALID_HASHTAGS,
        sourceProof: {
          publisher: "Reuters",
          headline: "OpenAI lança GPT-5.5",
          dateISO: "2026-07-03",
          url: "https://www.reuters.com/technology/openai-gpt-55/",
        },
      });
      expect(result.success).toBe(true);
      if (result.success && result.data.format === "carousel") {
        expect(result.data.sourceProof?.publisher).toBe("Reuters");
        expect(result.data.sourceProof?.url).toContain("reuters.com");
      }
    });

    it("aceita carousel com sourceProof SEM dateISO (opcional)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        slides: ["a", "b"],
        caption: "cap",
        hashtags: VALID_HASHTAGS,
        sourceProof: {
          publisher: "The Verge",
          headline: "Gemini roda agentes",
          url: "https://www.theverge.com/2026/7/2/gemini-agents",
        },
      });
      expect(result.success).toBe(true);
    });

    it("carousel SEM sourceProof continua válido (payloads antigos)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        slides: ["a", "b"],
        caption: "cap",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
    });

    it("rejeita sourceProof sem url (url é obrigatória dentro do objeto)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "carousel",
        slides: ["a", "b"],
        caption: "cap",
        hashtags: VALID_HASHTAGS,
        sourceProof: { publisher: "Reuters", headline: "X" },
      });
      expect(result.success).toBe(false);
    });
  });

  describe("video variant", () => {
    it("accepts valid video with script/caption/hashtags(5)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "video",
        script:
          "Hook: Are you making this mistake at the gym? Main: Here are three things to fix today. " +
          "CTA: Follow for more gym tips and drop a comment with your biggest challenge.",
        caption: "This one mistake is costing you gains. Drop a ❤️ if this resonates.",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(true);
    });
  });

  describe("text variant (post de texto puro do Threads)", () => {
    it("aceita text com caption; hashtags opcional", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "text",
        caption: "A IA não vai te substituir. Quem usa IA vai.",
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.format).toBe("text");
      }
    });

    it("aceita text com hashtags opcionais", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "text",
        caption: "Frase de impacto.",
        hashtags: ["#ia"],
      });
      expect(result.success).toBe(true);
    });

    it("rejeita text sem caption", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "text",
        hashtags: ["#ia"],
      });
      expect(result.success).toBe(false);
    });

    it("rejeita text com caption > 500 chars (limite Threads)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "text",
        caption: "x".repeat(501),
      });
      expect(result.success).toBe(false);
    });
  });

  describe("common validation", () => {
    it("rejects any variant with fewer than 3 hashtags (M-125: piso desceu de 5 → 3 junto com o prompt 3-6)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "image",
        script: "Short script here.",
        caption: "Caption here.",
        hashtags: ["#tag1", "#tag2"],
      });
      expect(result.success).toBe(false);
    });

    it("aceita 3-4 hashtags (M-125: o prompt agora pede 3-6 específicas — min(5) derrubaria geração legítima)", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "image",
        script: "Short script here.",
        caption: "Caption here.",
        hashtags: ["#promptengineering", "#iaparanegocios", "#chatgptbrasil"],
      });
      expect(result.success).toBe(true);
    });

    it("rejects any variant with empty caption", () => {
      const result = GeneratedContentSchema.safeParse({
        format: "image",
        script: "Short script here.",
        caption: "",
        hashtags: VALID_HASHTAGS,
      });
      expect(result.success).toBe(false);
    });
  });
});
