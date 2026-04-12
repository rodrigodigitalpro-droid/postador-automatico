---
phase: 02-gera-o
plan: 01
subsystem: content-generation
tags: [gemini, zod, trigger.dev, instagram, content]
dependency_graph:
  requires: [src/schemas/client-config.ts, trigger.dev-sdk]
  provides: [GeneratedContent, generateContent, generate-content-task]
  affects: [trigger/generate-content.ts, src/generation/gemini-client.ts]
tech_stack:
  added: ["@google/generative-ai ^0.24.1"]
  patterns: [discriminated-union-schema, json-mode-llm, trigger-retry-backoff]
key_files:
  created:
    - src/schemas/generated-content.ts
    - src/generation/build-prompt.ts
    - src/generation/gemini-client.ts
    - src/schemas/generated-content.test.ts
    - src/generation/build-prompt.test.ts
    - trigger/generate-content.ts
  modified:
    - package.json
    - package-lock.json
decisions:
  - "Gemini 2.0 Flash Lite (free tier) replaces Claude 3.5 Haiku — no Anthropic API key available"
  - "JSON mode (responseMimeType: application/json) used for reliable structured output from Gemini"
  - "AbortTaskRunError on invalid clientConfig — bad input is non-retriable by design"
metrics:
  duration: "~20 minutes"
  completed: "2026-04-12"
  tasks_completed: 3
  files_created: 6
  files_modified: 2
  tests_added: 15
  tests_total_after: 27
requirements: [GER-01, GER-02, GER-03, GER-04, GER-05]
---

# Phase 2 Plan 01: Geração de Conteúdo via Gemini Summary

**One-liner:** Gemini 2.0 Flash Lite generates validated Instagram content (image/carousel/video with caption + niche hashtags) via JSON mode, exposed as a Trigger.dev task with 3-attempt exponential backoff.

## What Was Built

### Task 1 — Install Gemini SDK (commit `8ec8e55`)
Installed `@google/generative-ai ^0.24.1` as replacement for the planned `@anthropic-ai/sdk`. No canary test needed — Gemini JSON mode is documented and stable.

### Task 2 — Schema, Prompt Builder, Gemini Client (commit `57f0ba5`)

**`src/schemas/generated-content.ts`**
Zod discriminated union on `format` with three variants:
- `image`: `script` + `caption` + `hashtags[5..30]`
- `carousel`: `slides[2..10]` + `caption` + `hashtags[5..30]`
- `video`: `script` + `caption` + `hashtags[5..30]`

**`src/generation/build-prompt.ts`**
`buildSystemPrompt(ClientConfig)` generates language/tone/diversification/caption/hashtag rules.
`buildUserPrompt(recentFormats?)` generates the user turn with optional format diversification hint.

**`src/generation/gemini-client.ts`**
`generateContent(clientConfig, recentFormats?)` calls Gemini 2.0 Flash Lite with JSON mode (`responseMimeType: "application/json"`), then validates the response through `GeneratedContentSchema`. Defensive markdown fence stripping included.

Tests: 15 passing (7 schema + 8 prompt builder).

### Task 3 — Trigger.dev Task (commit `8ad6494`)

**`trigger/generate-content.ts`**
`generate-content` task with:
- Runtime validation of `clientConfig` via `ClientConfigSchema`
- `AbortTaskRunError` on invalid config (non-retriable)
- 3-attempt exponential backoff (1s–10s, randomized)
- Delegates to `generateContent()` for API call + validation

Full suite: 27/27 tests pass. `tsc --noEmit` clean.

## Deviations from Plan

### Planned Deviation (user-directed)

**[User Direction] Gemini replaces Claude/Anthropic throughout**
- **Reason:** No Anthropic API key available for programmatic use
- **Change:** `@anthropic-ai/sdk` → `@google/generative-ai ^0.24.1`; `claude-client.ts` → `gemini-client.ts`; model `claude-3-5-haiku-20241022` → `gemini-2.0-flash-lite`
- **Impact:** No functional change to interface — `generateContent()` signature identical; Task 1 canary test skipped (not needed for Gemini JSON mode)
- **Commits:** `8ec8e55`, `57f0ba5`, `8ad6494`

## Known Stubs

None. All schema fields are wired to the Gemini API response. The GEMINI_API_KEY env var is required at runtime but not at test time (tests cover schema/prompt logic only, no API calls).

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: api-key-exposure | src/generation/gemini-client.ts | GEMINI_API_KEY read from process.env — ensure it is set as a Trigger.dev secret, not in .env committed to repo |

## Self-Check: PASSED

- [x] `src/schemas/generated-content.ts` — FOUND
- [x] `src/generation/build-prompt.ts` — FOUND
- [x] `src/generation/gemini-client.ts` — FOUND
- [x] `src/schemas/generated-content.test.ts` — FOUND
- [x] `src/generation/build-prompt.test.ts` — FOUND
- [x] `trigger/generate-content.ts` — FOUND
- [x] Commit `8ec8e55` — FOUND
- [x] Commit `57f0ba5` — FOUND
- [x] Commit `8ad6494` — FOUND
- [x] 27/27 tests passing
- [x] `tsc --noEmit` exit 0
