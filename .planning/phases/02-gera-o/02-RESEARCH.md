# Phase 2: Geração — Research

**Researched:** 2026-04-12
**Domain:** Claude API structured output generation, Trigger.dev task patterns, Zod v4 schema design
**Confidence:** HIGH

---

## Summary

Phase 2 builds the content generation core: a single Trigger.dev task (`generate-content`) that receives a `ClientConfig` payload, calls the Anthropic Claude API, and returns a fully validated `GeneratedContent` object containing format decision, script/slides, caption with CTA, and niche-specific hashtags.

The most significant finding is that `@anthropic-ai/sdk` v0.88.0 (current as of 2026-04-12) ships native structured output support via `output_config.format` + `messages.parse()` + `zodOutputFormat()`. This approach guarantees schema-compliant JSON responses through constrained decoding — eliminating all `JSON.parse()` error handling. The SDK's Zod peer dependency explicitly supports Zod v4 (`^3.25.0 || ^4.0.0`), matching the project's installed zod@4.3.6.

Format diversification (GER-01) must be implemented through prompt instructions since it is a creative editorial decision, not a parsing concern. The prompt must explicitly enumerate all three formats, provide diversification rationale, and include a `recentFormats` hint in the payload. Multilingual generation (GER-05) is handled entirely via the system prompt — one sentence directing Claude to produce all content in the configured language is sufficient and reliable.

**Primary recommendation:** Use `client.messages.parse()` + `zodOutputFormat()` for structured output, one `ClientConfig`-shaped payload passed directly to the task, and a system prompt that encodes niche/tone/language context with a `<diversification>` XML block instructing Claude to vary formats across executions.

---

## Project Constraints (from CLAUDE.md)

- Windows 10 environment; shell commands use Unix syntax (bash)
- All secrets from `process.env` — never hardcoded
- Task files go in `trigger/` directory
- Source/helper files go in `src/` directory
- Zod v4 uses `error` string param, NOT `errorMap`
- `accessTokenEnvVar` stores env var name, not token value
- Model: `claude-3-5-haiku-20241022`
- No database in MVP — configs as JSON + env vars

---

## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| GER-01 | Claude decides format per publication (image/carousel/video) with diversification | Prompt engineering with `recentFormats` hint; `z.enum(["image","carousel","video"])` in schema |
| GER-02 | Claude generates personalized script/slides by niche and tone | System prompt with client context; discriminated union: `script` (string) for image/video, `slides` (string[]) for carousel |
| GER-03 | Claude generates caption with CTA | Explicit CTA instruction in system prompt; `caption` field with Zod `.min(1)` |
| GER-04 | Claude generates hashtags by niche | Niche-specific prompt instruction; `hashtags` array with `.min(5).max(30)` guard |
| GER-05 | Multilingual support configured per client | Single system prompt sentence: "Respond in {language}"; maps `idioma` enum to language name |

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|-------------|
| `@anthropic-ai/sdk` | `0.88.0` (latest as of 2026-04-12) | Claude API client | Official SDK; ships `messages.parse()` + `zodOutputFormat()` for guaranteed structured output |
| `zod` | `4.3.6` (already installed) | Schema definition + output validation | SDK peer dep supports Zod v4; project already uses it; `zodOutputFormat()` converts Zod schema → JSON Schema for API |
| `@trigger.dev/sdk` | `4.4.3` (already installed) | Task execution + retry | Already configured; `AbortTaskRunError` for non-retriable failures |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| (none new) | — | — | All required libraries are already in package.json except `@anthropic-ai/sdk` |

**Installation — one new dependency:**

```bash
npm install @anthropic-ai/sdk
```

`@anthropic-ai/sdk` is NOT yet in package.json (Phase 1 didn't need it). All other dependencies are already installed.

**Version verification:** [VERIFIED: npm registry 2026-04-12]
- `@anthropic-ai/sdk` latest: `0.88.0`
- `zod` installed: `4.3.6` — satisfies SDK peer dep `^3.25.0 || ^4.0.0`

---

## Architecture Patterns

### Recommended Project Structure (additions for Phase 2)

```
src/
├── schemas/
│   ├── client-config.ts          # Already exists (Phase 1)
│   └── generated-content.ts      # NEW — GeneratedContentSchema + type
├── generation/
│   └── build-prompt.ts           # NEW — buildSystemPrompt(client: ClientConfig): string
trigger/
├── smoke-test.ts                 # Already exists
├── test-r2-upload.ts             # Already exists
└── generate-content.ts           # NEW — generate-content task
```

### Pattern 1: Structured Output with `messages.parse()` + `zodOutputFormat()`

**What:** Use the SDK's native structured output feature — pass a Zod schema through `zodOutputFormat()` to `output_config.format`, call `messages.parse()`, read `response.parsed_output`. Claude's response is constrained at the decoding level; invalid JSON is impossible.

**When to use:** Whenever the task output must match a known TypeScript type. This is the only correct approach for `generate-content`.

**Source:** [VERIFIED: platform.claude.com/docs/en/docs/build-with-claude/structured-outputs — TypeScript tab]

```typescript
// Source: platform.claude.com/docs/en/docs/build-with-claude/structured-outputs
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Discriminated union: slides only for carousel; script for image/video
const GeneratedContentSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("image"),
    script: z.string().min(1),
    caption: z.string().min(1),
    hashtags: z.array(z.string()).min(5).max(30),
  }),
  z.object({
    format: z.literal("carousel"),
    slides: z.array(z.string()).min(2).max(10),
    caption: z.string().min(1),
    hashtags: z.array(z.string()).min(5).max(30),
  }),
  z.object({
    format: z.literal("video"),
    script: z.string().min(1),
    caption: z.string().min(1),
    hashtags: z.array(z.string()).min(5).max(30),
  }),
]);

const response = await client.messages.parse({
  model: "claude-3-5-haiku-20241022",
  max_tokens: 1024,
  system: systemPrompt,
  messages: [{ role: "user", content: userPrompt }],
  output_config: { format: zodOutputFormat(GeneratedContentSchema) },
});

// parsed_output is typed as GeneratedContent | null
const content = response.parsed_output;
```

**Note on `discriminatedUnion` vs `union`:** Zod's `z.discriminatedUnion` is preferred over `z.union` here because the format field is the discriminant — it produces cleaner JSON Schema output and faster runtime parsing.

**Note on `output_config` support in claude-3-5-haiku-20241022:** The structured outputs docs state that the feature is "generally available" for Claude Haiku 4.5 and above. `claude-3-5-haiku-20241022` (the project's chosen model) is NOT listed explicitly. [ASSUMED — see Assumptions Log A1]. The safe fallback is JSON prompt engineering (Pattern 2) if the API rejects `output_config` for this model.

### Pattern 2: JSON Prompt Engineering (Fallback)

**What:** If `output_config` is not supported for `claude-3-5-haiku-20241022`, use explicit JSON instructions in the prompt + manual `JSON.parse()` + Zod `.safeParse()`. This is the classic approach and works on all Claude models.

**When to use:** Only if Pattern 1 API call returns a 400/validation error due to model incompatibility.

```typescript
// Fallback: prompt-based JSON
const systemPrompt = `
You are a content generation system. You MUST respond with ONLY valid JSON matching this exact structure:
{
  "format": "image" | "carousel" | "video",
  "script": "string (for image and video formats)",
  "slides": ["string", ...] (for carousel format only, 2–10 items),
  "caption": "string with CTA",
  "hashtags": ["string", ...]
}
Do not include any text outside the JSON object.
`;

const rawText = response.content[0].text; // type: "text" block
const parsed = GeneratedContentSchema.safeParse(JSON.parse(rawText));
if (!parsed.success) {
  throw new Error(`Schema validation failed: ${parsed.error.message}`);
}
```

### Pattern 3: System Prompt Architecture for Generation

**What:** Encode all client context (niche, tone, language, diversification logic) in the system prompt. Pass the generation trigger in the user message. XML tags structure the system prompt for reliable parsing by Claude. [CITED: platform.claude.com/docs/en/docs/build-with-claude/prompt-engineering/claude-prompting-best-practices]

```typescript
// src/generation/build-prompt.ts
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
  return `
<role>
You are a social media content specialist for Instagram. You create highly personalized, niche-specific posts that feel authentic — never generic or AI-generated in style.
</role>

<client_profile>
Niche: ${client.nicho}
Tone of voice: ${TONE_MAP[client.tom]}
Language: ALL content (script, caption, hashtags) MUST be written entirely in ${LANGUAGE_MAP[client.idioma]}
</client_profile>

<diversification>
You must decide the format for this post: "image", "carousel", or "video".
- image: single impactful image with a short script (2–4 sentences) that the designer will overlay as text
- carousel: swipe-through content with 3–8 slides, each a self-contained point or tip
- video: narrated reel script (45–90 seconds when read aloud), structured with hook → content → CTA

Make your format decision based on what best serves the content idea. Vary the format — do not pick the same format every time.
</diversification>

<caption_rules>
The caption MUST:
1. Start with a hook sentence that stops the scroll
2. Deliver the core value in 2–4 sentences
3. End with a clear, actionable CTA (call-to-action) specific to the ${client.nicho} niche
   Examples: "Save this for your next session.", "Drop a ❤️ if this resonates.", "Follow for daily ${client.nicho} tips."
</caption_rules>

<hashtag_rules>
Generate 15–25 hashtags. Rules:
- ALL hashtags must be directly relevant to the ${client.nicho} niche — no generic tags like #motivation, #success, #love
- Mix sizes: 3–5 large (1M+ posts), 5–8 medium (100k–1M), 5–8 micro-niche (under 100k)
- Write hashtags in ${LANGUAGE_MAP[client.idioma]} unless the niche conventionally uses English tags
</hashtag_rules>
`.trim();
}

export function buildUserPrompt(recentFormats?: string[]): string {
  const diversificationHint =
    recentFormats && recentFormats.length > 0
      ? `\n\nNote: The last ${recentFormats.length} post(s) used: ${recentFormats.join(", ")}. Choose a different format if possible to maintain variety.`
      : "";

  return `Generate a complete Instagram post for today.${diversificationHint}`;
}
```

### Pattern 4: Trigger.dev Task Structure

**What:** The `generate-content` task accepts a payload with `clientConfig` and optional `recentFormats`, calls Claude, validates output, and returns `GeneratedContent`. Error handling distinguishes retriable errors (transient API failures) from non-retriable errors (persistent schema failures). [VERIFIED: trigger.dev/docs/errors-retrying]

```typescript
// trigger/generate-content.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { GeneratedContentSchema } from "../src/schemas/generated-content.js";
import { buildSystemPrompt, buildUserPrompt } from "../src/generation/build-prompt.js";

const anthropicClient = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

export const generateContentTask = task({
  id: "generate-content",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    clientConfig: unknown;      // validated below with Zod
    recentFormats?: string[];   // optional hint for diversification
  }) => {
    // Validate the client config from payload
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      // Config validation errors are not retriable — bad input
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const client = configResult.data;

    const systemPrompt = buildSystemPrompt(client);
    const userPrompt = buildUserPrompt(payload.recentFormats);

    console.log(`[generate-content] Generating for client: ${client.clientId}, niche: ${client.nicho}`);

    const response = await anthropicClient.messages.parse({
      model: "claude-3-5-haiku-20241022",
      max_tokens: 1024,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
      output_config: { format: zodOutputFormat(GeneratedContentSchema) },
    });

    if (!response.parsed_output) {
      // null parsed_output means schema validation failed at SDK level
      // This is retriable — may be a transient model hiccup
      throw new Error("Claude returned null parsed_output — retrying");
    }

    console.log(`[generate-content] Format decided: ${response.parsed_output.format}`);
    return response.parsed_output;
  },
});
```

### Pattern 5: GeneratedContent Schema Design

**What:** Discriminated union on `format` field. `slides` only exists when `format === "carousel"`. `script` only exists when `format === "image"` or `"video"`. This prevents the planner from having to handle undefined fields. [ASSUMED — schema design choice, see Assumptions Log A2]

```typescript
// src/schemas/generated-content.ts
import { z } from "zod";

export const GeneratedContentSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("image"),
    script: z.string().min(1, "script é obrigatório para image"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
  }),
  z.object({
    format: z.literal("carousel"),
    slides: z.array(z.string().min(1)).min(2).max(10),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
  }),
  z.object({
    format: z.literal("video"),
    script: z.string().min(1, "script é obrigatório para video"),
    caption: z.string().min(1, "caption é obrigatório"),
    hashtags: z.array(z.string().min(1)).min(5).max(30),
  }),
]);

export type GeneratedContent = z.infer<typeof GeneratedContentSchema>;
```

**Why discriminated union over a flat schema with optional fields:**
- Downstream tasks (image-task, carousel-task, video-task in Phase 3) can narrow the type with a `switch(content.format)` and get fully typed access to `script` or `slides` without null checks
- JSON Schema generated by `zodOutputFormat()` correctly marks `slides` as only present in the carousel variant
- TypeScript catches format/field mismatches at compile time

### Anti-Patterns to Avoid

- **`z.union` instead of `z.discriminatedUnion`:** Produces worse JSON Schema for the API and slower runtime validation. Use `z.discriminatedUnion` when there is a known discriminant field.
- **Hardcoding the Anthropic API key:** Always `process.env.ANTHROPIC_API_KEY` — never inline.
- **Catching ALL errors in the task run function:** Swallowing errors prevents Trigger.dev from retrying. Only catch errors you can handle; let transient failures propagate.
- **Using `response.content[0].text` directly:** With `messages.parse()`, use `response.parsed_output`. `content[0].text` is the raw JSON string; skipping `parsed_output` means skipping the SDK's type-safe parsing layer.
- **Passing full prompt as user message with no system prompt:** Niche context, tone, and language rules belong in `system`, not in `messages[0].content`. System prompts are more reliably followed for consistent style.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| JSON schema validation of Claude output | Custom regex / JSON.parse + try/catch | `zodOutputFormat()` + `messages.parse()` | Constrained decoding guarantees valid JSON; no parse errors possible |
| Retry logic for API failures | Custom retry loop with setTimeout | Trigger.dev's built-in `retry` config + uncaught error propagation | Already configured in trigger.config.ts; handles exponential backoff, randomization |
| TypeScript types for generated content | Manual interface definitions | `z.infer<typeof GeneratedContentSchema>` | Single source of truth — schema and type stay in sync automatically |
| Non-retriable error signaling | Custom error classes | `AbortTaskRunError` from `@trigger.dev/sdk` | Native Trigger.dev mechanism; stops retry loop immediately |

**Key insight:** The structured output + Zod integration in `@anthropic-ai/sdk` v0.88 eliminates an entire class of fragile post-processing code. The planner should not build any JSON parsing or schema coercion utilities.

---

## Common Pitfalls

### Pitfall 1: `output_config` Not Supported for claude-3-5-haiku-20241022

**What goes wrong:** The official structured outputs docs list supported models as "Claude Haiku 4.5", "Claude Sonnet 4.5", "Claude Opus 4.5", and later. `claude-3-5-haiku-20241022` is a 3.x model (not 4.x). The API may return a 400 error with `unsupported_parameter` when `output_config` is included for this model.

**Why it happens:** Structured outputs via constrained decoding is a feature added to Claude 4.x models. The 3.x model family may not support `output_config`.

**How to avoid:** Wave 0 of the plan should include a canary test: call `messages.parse()` with `output_config` against the model and assert success. If the API returns 400, switch to the JSON prompt engineering fallback (Pattern 2). The fallback adds ~10 lines but is fully reliable.

**Warning signs:** `BadRequestError: structured outputs not supported for this model` or similar.

**See also:** Assumptions Log A1.

### Pitfall 2: Format Diversification Fails — Claude Always Returns Same Format

**What goes wrong:** Without explicit diversification instructions and without a history hint, Claude tends to default to whichever format appears first in the schema or system prompt. Testing against success criterion 2 (format varies between executions) would fail.

**Why it happens:** Claude's training distribution likely has "image" posts as the most common Instagram content type. Without counterpressure, it favors that default.

**How to avoid:** The `<diversification>` block in the system prompt explains WHY each format is used and explicitly states "do not pick the same format every time." The `recentFormats` payload parameter lets the caller pass the last 2–3 used formats as a hint ("last 2 posts used: image, image — choose something different"). This is cheaper than tracking history in a database.

**Warning signs:** Five consecutive test runs all return `format: "image"`.

### Pitfall 3: Hashtags Are Generic Despite Niche Instruction

**What goes wrong:** Claude generates `#health`, `#wellness`, `#motivation`, `#success` regardless of niche. These violate success criterion 3.

**Why it happens:** High-frequency generic hashtags dominate training data. The model defaults to them unless explicitly prohibited.

**How to avoid:** The `<hashtag_rules>` block in the system prompt explicitly bans generic tags by name: "no generic tags like #motivation, #success, #love". It also requires micro-niche hashtags (under 100k posts) which forces specificity.

**Warning signs:** Hashtag arrays containing `#motivation`, `#success`, `#inspiration`, `#lifestyle`.

### Pitfall 4: Multilingual Generation Produces Mixed Languages

**What goes wrong:** With `idioma: "en-US"`, Claude generates script and caption in English but hashtags remain in Portuguese/Spanish, or vice versa.

**Why it happens:** Hashtags are often treated as a separate context from prose. Without a unified language instruction, Claude may generate hashtags in the language it "associates" with the niche (e.g., English for fitness, regardless of `idioma`).

**How to avoid:** The system prompt includes: "ALL content (script, caption, hashtags) MUST be written entirely in ${LANGUAGE_MAP[client.idioma]}". The "ALL content" and "entirely" wording are critical. Add a clarifier: "This includes hashtags — even if they are typically written in English for this niche."

**Warning signs:** Hashtags in a different language from the caption text.

### Pitfall 5: Schema Validation Fails for Carousel Because `slides` Is Missing

**What goes wrong:** Claude returns `format: "carousel"` but includes `script` instead of `slides` (or both). Schema validation fails.

**Why it happens:** The `script`/`slides` distinction is subtle. Without explicit schema enforcement in the prompt, Claude may default to always including `script` even for carousel format.

**How to avoid:** The `zodOutputFormat()` schema sends the discriminated union as JSON Schema to the API, which signals to Claude that `slides` is the correct field for carousel. Additionally, the `<diversification>` block defines each format explicitly: "carousel: swipe-through content with 3–8 slides".

**Warning signs:** `parsed_output` is null (schema mismatch); `ZodError: required field 'slides' missing for format 'carousel'`.

### Pitfall 6: Zod `z.discriminatedUnion` + `zodOutputFormat` JSON Schema Representation

**What goes wrong:** If the Zod schema uses features that `zodOutputFormat` cannot represent in JSON Schema, the helper will silently strip constraints (per docs: "removing unsupported constraints"). This could mean `min(5)` on hashtags arrays is not enforced at the API level.

**Why it happens:** JSON Schema for structured outputs has known limitations. Array min/max constraints on items may not be supported. [ASSUMED — A3]

**How to avoid:** Treat `min(5)` / `max(30)` on `hashtags` as defensive Zod validation AFTER receiving the response, not as constraints Claude will enforce. The prompt is the primary mechanism for controlling hashtag count ("Generate 15–25 hashtags").

---

## Code Examples

### Complete Task File Template

```typescript
// trigger/generate-content.ts
import { task, AbortTaskRunError } from "@trigger.dev/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ClientConfigSchema } from "../src/schemas/client-config.js";
import { GeneratedContentSchema } from "../src/schemas/generated-content.js";
import { buildSystemPrompt, buildUserPrompt } from "../src/generation/build-prompt.js";

const anthropicClient = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

export const generateContentTask = task({
  id: "generate-content",
  retry: {
    maxAttempts: 3,
    factor: 2,
    minTimeoutInMs: 1000,
    maxTimeoutInMs: 10000,
    randomize: true,
  },
  run: async (payload: {
    clientConfig: unknown;
    recentFormats?: string[];
  }) => {
    const configResult = ClientConfigSchema.safeParse(payload.clientConfig);
    if (!configResult.success) {
      throw new AbortTaskRunError(
        `Invalid clientConfig: ${configResult.error.message}`
      );
    }
    const client = configResult.data;

    const systemPrompt = buildSystemPrompt(client);
    const userPrompt = buildUserPrompt(payload.recentFormats);

    console.log(`[generate-content] client=${client.clientId} niche=${client.nicho} lang=${client.idioma}`);

    let parsed_output;
    try {
      const response = await anthropicClient.messages.parse({
        model: "claude-3-5-haiku-20241022",
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
        output_config: { format: zodOutputFormat(GeneratedContentSchema) },
      });
      parsed_output = response.parsed_output;
    } catch (err: unknown) {
      // Check if this is an unsupported model error (see Pitfall 1 / Assumption A1)
      const isUnsupported =
        err instanceof Error &&
        err.message.toLowerCase().includes("unsupported");
      if (isUnsupported) {
        throw new AbortTaskRunError(
          "output_config not supported for claude-3-5-haiku-20241022 — switch to JSON prompt fallback"
        );
      }
      throw err; // propagate for retry
    }

    if (!parsed_output) {
      throw new Error("Claude returned null parsed_output — retrying");
    }

    console.log(`[generate-content] format=${parsed_output.format} hashtags=${parsed_output.hashtags.length}`);
    return parsed_output;
  },
});
```

### Test Harness (No Real API Calls)

```typescript
// src/schemas/generated-content.test.ts
import { describe, it, expect } from "vitest";
import { GeneratedContentSchema } from "./generated-content.js";

describe("GeneratedContentSchema", () => {
  it("validates image format", () => {
    const result = GeneratedContentSchema.safeParse({
      format: "image",
      script: "Transform your health in 30 days.",
      caption: "Your body remembers every choice. Make it count. Follow for daily health tips.",
      hashtags: ["#saude", "#bemestar", "#vidasaudavel", "#dieta", "#fitness"],
    });
    expect(result.success).toBe(true);
  });

  it("validates carousel format", () => {
    const result = GeneratedContentSchema.safeParse({
      format: "carousel",
      slides: ["5 signs your gut is unhealthy", "Slide 2", "Slide 3"],
      caption: "Swipe to discover the signs. Save this post!",
      hashtags: ["#guthealth", "#digestion", "#wellness", "#nutrition", "#healthtips"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects carousel without slides", () => {
    const result = GeneratedContentSchema.safeParse({
      format: "carousel",
      script: "wrong field",
      caption: "...",
      hashtags: ["#a", "#b", "#c", "#d", "#e"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects image without script", () => {
    const result = GeneratedContentSchema.safeParse({
      format: "image",
      caption: "...",
      hashtags: ["#a", "#b", "#c", "#d", "#e"],
    });
    expect(result.success).toBe(false);
  });
});

describe("buildSystemPrompt", () => {
  it("includes niche and language in prompt", () => {
    const { buildSystemPrompt } = await import("../generation/build-prompt.js");
    const config = {
      clientId: "test",
      nicho: "fitness",
      tom: "inspirador" as const,
      idioma: "en-US" as const,
      frequencia: 5,
      modoAgendamento: "manual" as const,
      instagram: { pageId: "123", accessTokenEnvVar: "TOKEN_TEST" },
    };
    const prompt = buildSystemPrompt(config);
    expect(prompt).toContain("fitness");
    expect(prompt).toContain("English");
    expect(prompt).toContain("motivational");
  });
});
```

**Testing strategy for Claude generation without real API calls:**

Unit tests cover:
1. `GeneratedContentSchema` validation (all three format variants, valid + invalid cases)
2. `buildSystemPrompt` output contains expected niche/language/tone strings
3. `buildUserPrompt` includes `recentFormats` hint when provided

Integration / smoke test (requires real API key, run manually or in staging):
- Trigger the task via Trigger.dev CLI: `npx trigger.dev@latest trigger generate-content`
- Assert returned JSON matches `GeneratedContentSchema`
- Run 3 times, assert formats are not all identical (diversification check)

Do NOT mock the Anthropic SDK in unit tests — the SDK interaction is tested by the smoke test. Unit tests should only exercise pure functions (schema validation, prompt builders).

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|-----------------|-------------|--------|
| `JSON.parse(response.content[0].text)` + manual validation | `messages.parse()` + `zodOutputFormat()` + `response.parsed_output` | SDK v0.80+ (structured outputs GA) | Eliminates entire class of parse errors; type-safe output |
| `errorMap` in Zod enum definitions | `error: "string"` (direct string param) | Zod v4.0 | Already applied in Phase 1; confirmed in client-config.ts |
| Prefilled assistant messages to force JSON | `output_config.format` parameter | Claude 4.x (prefill deprecated for 4.6+) | Prefill still works for claude-3-5-haiku-20241022 as a fallback but not recommended |
| `thinking: { type: "enabled", budget_tokens: N }` | `thinking: { type: "adaptive" }` + `effort` param | Claude 4.x | Not applicable — claude-3-5-haiku-20241022 does not support thinking |

---

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|--------------|
| A1 | `output_config.format` (structured outputs) is supported for `claude-3-5-haiku-20241022` | Pattern 1, Pitfall 1 | API returns 400; must switch to JSON prompt fallback (Pattern 2, ~10 lines). Task must detect this and throw `AbortTaskRunError` with clear message. |
| A2 | `z.discriminatedUnion` schema is correctly serialized by `zodOutputFormat()` to a JSON Schema that the API accepts | Pattern 5 | API may not support `oneOf` JSON Schema constructs; fallback is a flat schema with optional `script`/`slides` fields and manual validation. |
| A3 | Array `min()`/`max()` constraints on `hashtags` may not be enforced at API constrained-decoding level | Pitfall 6 | Claude may return fewer than 5 hashtags; Zod post-validation catches this and triggers a retry. |

**Mitigation for A1 (highest risk):** Wave 0 of the plan must include a canary test that calls `messages.parse()` with `output_config` and asserts no 400 error. If it fails, the plan should automatically switch the task implementation to Pattern 2.

---

## Open Questions

1. **Does `claude-3-5-haiku-20241022` support `output_config`?**
   - What we know: Docs explicitly list Claude Haiku 4.5 (not 3.5) as supported. The 3.x model family may be excluded.
   - What's unclear: No explicit "unsupported models" list in the docs. Empirical test required.
   - Recommendation: Wave 0 of the plan includes a canary test task. If it fails, the plan uses Pattern 2.

2. **Should `GeneratedContent` include a `generatedAt` timestamp?**
   - What we know: Phase 5 (Orquestração) will need to correlate generation with publication.
   - What's unclear: Whether this should be added in Phase 2 or Phase 5.
   - Recommendation: Add `generatedAt: z.string()` to the schema now (populated by the task, not by Claude). Zero cost to add early; expensive to migrate later.

3. **Should `recentFormats` be stored somewhere persistent?**
   - What we know: No database in MVP. Format history lives only in the task payload.
   - What's unclear: Who tracks and provides `recentFormats` when the task is triggered by a scheduler?
   - Recommendation: For MVP, the scheduler (Phase 6) or orchestrator (Phase 5) maintains a simple in-memory list or reads from Trigger.dev run history. Out of scope for Phase 2.

---

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|---------|
| `@anthropic-ai/sdk` | generate-content task | Not installed | 0.88.0 (npm) | None — must install |
| `ANTHROPIC_API_KEY` env var | Anthropic client init | Unknown (must be set in Trigger.dev dashboard) | — | None — generation impossible without it |
| Node.js `>=18` | `@anthropic-ai/sdk` requirement | Assumed ✓ (Trigger.dev runtime: node) | — | Upgrade Node if needed |

**Missing dependencies:**
- `@anthropic-ai/sdk`: install with `npm install @anthropic-ai/sdk` — no fallback
- `ANTHROPIC_API_KEY`: must be added to Trigger.dev environment variables before deploying

---

## Validation Architecture

### Test Framework

| Property | Value |
|----------|-------|
| Framework | vitest ^3.0.0 |
| Config file | `vitest.config.ts` (already exists from Phase 1) |
| Quick run command | `npx vitest run src/schemas/generated-content.test.ts` |
| Full suite command | `npx vitest run` |

### Phase Requirements → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| GER-01 | Format field is one of "image"/"carousel"/"video" | unit | `npx vitest run src/schemas/generated-content.test.ts` | ❌ Wave 0 |
| GER-02 | Discriminated schema: slides for carousel, script for image/video | unit | `npx vitest run src/schemas/generated-content.test.ts` | ❌ Wave 0 |
| GER-03 | Caption field is non-empty string | unit | `npx vitest run src/schemas/generated-content.test.ts` | ❌ Wave 0 |
| GER-04 | Hashtags array non-empty, min 5 items | unit | `npx vitest run src/schemas/generated-content.test.ts` | ❌ Wave 0 |
| GER-05 | buildSystemPrompt includes correct language name for all idioma values | unit | `npx vitest run src/generation/build-prompt.test.ts` | ❌ Wave 0 |
| GER-01 (diversification) | Format varies across runs | smoke | Manual: trigger task 3x, assert formats differ | manual-only |
| GER-03 (CTA) | Caption contains CTA-like text | smoke | Manual: inspect caption field from real API call | manual-only |

### Sampling Rate

- **Per task commit:** `npx vitest run src/schemas/generated-content.test.ts`
- **Per wave merge:** `npx vitest run`
- **Phase gate:** Full suite green + smoke test confirms diversification before `/gsd-verify-work`

### Wave 0 Gaps

- [ ] `src/schemas/generated-content.ts` — defines `GeneratedContentSchema` and `GeneratedContent` type (covers GER-01, GER-02, GER-03, GER-04)
- [ ] `src/schemas/generated-content.test.ts` — unit tests for all schema variants
- [ ] `src/generation/build-prompt.ts` — `buildSystemPrompt` and `buildUserPrompt` functions
- [ ] `src/generation/build-prompt.test.ts` — unit tests for prompt builders (covers GER-05)
- [ ] Install dependency: `npm install @anthropic-ai/sdk`
- [ ] `trigger/generate-content.ts` — the actual task
- [ ] Canary verification: call `messages.parse()` with `output_config` to confirm model compatibility (addresses Assumption A1)

---

## Security Domain

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | — |
| V3 Session Management | no | — |
| V4 Access Control | no | — |
| V5 Input Validation | yes | `ClientConfigSchema.safeParse()` on all task payload inputs — never trust raw `payload.clientConfig` |
| V6 Cryptography | no | — |

### Known Threat Patterns

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Prompt injection via `clientConfig.nicho` field | Tampering | `nicho` is a free-text string from client config — potential to inject instructions into system prompt. Mitigation: the system prompt uses `${client.nicho}` inside a bounded XML tag (`<client_profile>`). XML tag scoping limits injection scope. For MVP with 1 client this is low risk; add sanitization before multi-client scale. |
| ANTHROPIC_API_KEY exposure in logs | Info disclosure | Never log the key. The `Anthropic` client reads it from `process.env` at init — never echo it. |
| Uncapped `max_tokens` leading to runaway costs | Denial of service | Set `max_tokens: 1024` (sufficient for caption + script + hashtags). Never use `max_tokens: 4096+` for this task. |

---

## Sources

### Primary (HIGH confidence)
- `platform.claude.com/docs/en/docs/build-with-claude/structured-outputs` — TypeScript `messages.parse()` + `zodOutputFormat()` patterns; `output_config.format` API shape [CITED]
- `platform.claude.com/docs/en/docs/build-with-claude/prompt-engineering/claude-prompting-best-practices` — XML tag prompting, role prompting, multilingual generation [CITED]
- `platform.claude.com/docs/en/api/messages` — `messages.create` parameter structure, tool choice [CITED]
- `trigger.dev/docs/errors-retrying` — `AbortTaskRunError`, retry config, task error handling [CITED]
- `registry.npmjs.org/@anthropic-ai/sdk/0.88.0` — version confirmed; Zod peer dep `^3.25.0 || ^4.0.0` confirmed [VERIFIED: npm registry]
- `npm view @anthropic-ai/sdk version` → `0.88.0` [VERIFIED: npm registry 2026-04-12]
- `npm view zod version` → `4.3.6` [VERIFIED: npm registry 2026-04-12]

### Secondary (MEDIUM confidence)
- Structured outputs support model list: Claude Haiku 4.5, Sonnet 4.5, Opus 4.5 explicitly listed — 3.5 models not mentioned. `output_config` for `claude-3-5-haiku-20241022` is [ASSUMED] until canary test confirms.

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — npm verified, official docs confirmed
- Architecture patterns: HIGH — verified against official Anthropic SDK docs
- Prompt engineering: HIGH — directly from official prompting best practices doc
- Structured output compatibility with claude-3-5-haiku: LOW — model not in supported list; flagged in Assumptions Log

**Research date:** 2026-04-12
**Valid until:** 2026-05-12 (SDK and docs are stable; re-verify if `@anthropic-ai/sdk` upgrades past v0.89)
