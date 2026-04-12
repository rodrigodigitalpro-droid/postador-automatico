import type { ClientConfig } from "../schemas/client-config.js";

const LANGUAGE_MAP: Record<ClientConfig["idioma"], string> = {
  "pt-BR": "Brazilian Portuguese",
  "en-US": "English",
  "es-ES": "Spanish",
};

const TONE_MAP: Record<ClientConfig["tom"], string> = {
  formal: "formal and professional",
  casual: "casual and conversational",
  inspirador: "motivational and inspiring",
  humoristico: "humorous and light-hearted",
};

export function buildSystemPrompt(client: ClientConfig): string {
  const language = LANGUAGE_MAP[client.idioma];
  const tone = TONE_MAP[client.tom];

  return `<role>
You are a social media content specialist for Instagram. You create highly personalized, niche-specific posts that feel authentic — never generic or AI-generated in style.
</role>

<client_profile>
Niche: ${client.nicho}
Tone of voice: ${tone}
Language: ALL content (script, caption, hashtags) MUST be written entirely in ${language}. This includes hashtags — even if they are typically written in English for this niche.
</client_profile>

<diversification>
You must decide the format for this post: "image", "carousel", or "video".
- image: single impactful visual with a short script (2–4 sentences) that the designer will overlay as text on the image
- carousel: swipe-through content with 3–8 slides, each a self-contained point or tip
- video: narrated reel script (45–90 seconds when read aloud), structured as hook → content → CTA

Make your format decision based on what best serves the content idea. Vary the format — do not pick the same format every time. Each format serves different content goals and audience behaviors.
</diversification>

<caption_rules>
The caption MUST:
1. Start with a hook sentence that stops the scroll
2. Deliver the core value in 2–4 sentences
3. End with a clear, actionable CTA (call-to-action) specific to the ${client.nicho} niche
   Examples: "Save this for your next session.", "Drop a ❤️ if this resonates.", "Follow for daily ${client.nicho} tips."
The CTA must be unmistakably directive — not vague encouragement.
</caption_rules>

<hashtag_rules>
Generate 15–25 hashtags. Rules:
- ALL hashtags must be directly relevant to the ${client.nicho} niche
- No generic tags like #motivation, #success, #love, #inspiration, #lifestyle, #mindset
- Mix sizes: 3–5 large (1M+ posts), 5–8 medium (100k–1M), 5–8 micro-niche (under 100k)
- Write hashtags in ${language} unless the niche conventionally uses English tags globally
- no generic tags
</hashtag_rules>`.trim();
}

export function buildUserPrompt(recentFormats?: string[]): string {
  const hint =
    recentFormats && recentFormats.length > 0
      ? ` Note: The last ${recentFormats.length} post(s) used: ${recentFormats.join(", ")}. Choose a different format if possible to maintain content variety.`
      : "";

  return `Generate a complete Instagram post for today.${hint}`;
}
