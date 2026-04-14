---
phase: 05-orquestra-o
plan: "01"
subsystem: orchestration
tags: [trigger.dev, orchestration, pipeline, tdd]
dependency_graph:
  requires:
    - trigger/generate-content.ts
    - trigger/image-task.ts
    - trigger/carousel-task.ts
    - trigger/video-task.ts
    - trigger/publish-task.ts
    - src/schemas/client-config.ts
    - src/schemas/generated-content.ts
    - src/publish/publish-schemas.ts
  provides:
    - trigger/pipeline-run.ts (pipelineRunTask)
    - src/orchestration/script-to-slides.ts (scriptToSlides)
  affects:
    - docs/interface-contracts.md (contracts 1-3 now implemented)
tech_stack:
  added: []
  patterns:
    - TDD (RED→GREEN) for orchestration task
    - vi.hoisted() for mock declarations in Vitest
    - triggerAndWait pattern with ok/error check
    - AbortTaskRunError for fatal validation failures
key_files:
  created:
    - trigger/pipeline-run.ts
    - src/orchestration/script-to-slides.ts
    - src/orchestration/__tests__/pipeline-run.test.ts
  modified: []
decisions:
  - "scriptToSlides ownership in pipeline-run: video-task always receives slides[] already processed — this keeps video-task generic"
  - "pipeline-run retry maxAttempts=2 (not higher) to avoid multiplying retries with subtask retries (2 x subtask_retries is sufficient)"
  - "Pre-existing TypeScript errors in src/publish/meta-client.test.ts and error-classifier.ts are out of scope — not caused by this plan"
metrics:
  duration_minutes: 15
  completed_date: "2026-04-14"
  tasks_completed: 2
  files_created: 3
  files_modified: 0
---

# Phase 5 Plan 01: Pipeline-Run Orchestration Task Summary

**One-liner:** Trigger.dev pipeline-run task that chains generate-content → image/carousel/video production → publish-task with full contract translation (video→reel, url→mediaUrl, scriptToSlides).

## What Was Built

### trigger/pipeline-run.ts

The Phase 5 orchestrator task (`id: "pipeline-run"`) that:

1. Validates `clientConfig` via `ClientConfigSchema.safeParse()` — throws `AbortTaskRunError` on failure (fatal, no retry)
2. Calls `generateContentTask.triggerAndWait()` for AI content generation
3. Routes to correct production task based on generated format:
   - `"image"` → `imageTask.triggerAndWait({ script, clientConfig })`
   - `"carousel"` → `carouselTask.triggerAndWait({ slides, clientConfig })`
   - `"video"` → `scriptToSlides(script)` → `videoTask.triggerAndWait({ slides, clientConfig })`
4. Translates interface contracts before calling `publishTask.triggerAndWait()`
5. Returns `PublishResult` from publish-task

**Interface contracts implemented:**
- Contract 1: format `"video"` → publish receives format `"reel"` (not `"video"`)
- Contract 2: `script:string` → `slides:string[]` via `scriptToSlides()` for video format
- Contract 3: `url` → `mediaUrl`, `urls` → `mediaUrls` (field rename for publish payload)

**Security (threat model compliance):**
- T-5-01: clientConfig validated at entry, AbortTaskRunError on invalid
- T-5-04: Never logs full clientConfig — only `clientId` and `nicho`
- T-5-05: retry maxAttempts=2 (avoids retry storm multiplication)

### src/orchestration/script-to-slides.ts

Helper function `scriptToSlides(script: string): string[]` with:
- Step 1: Split on sentence-ending punctuation (`.!?`) followed by whitespace
- Step 2: Guard minimum — if < 3 slides, re-split on commas/semicolons
- Step 3: Guard maximum — if > 15 slides, merge consecutive pairs

### src/orchestration/__tests__/pipeline-run.test.ts

14 unit tests covering:

| Describe block | Tests |
|----------------|-------|
| ORC-02 — Roteamento por formato | 3 (image/carousel/video routing exclusivity) |
| Contratos de interface | 3 (Contract 1: reel, Contract 2: slides, Contract 3: field rename) |
| ORC-01 — Fluxo completo | 1 (generate→produce→publish order + return value) |
| Error handling | 4 (generate fail, media fail, publish fail, invalid clientConfig) |
| scriptToSlides | 3 (sentence split, comma fallback, max-15 merge) |

**TDD flow:**
- RED: Tests imported `pipeline-run.js` which didn't exist — module not found error
- GREEN: All 14 tests pass after implementing `trigger/pipeline-run.ts`

## Verification Results

```
Test Files  1 passed (1)
Tests       14 passed (14)
Duration    3.77s
```

TypeScript: No errors in new files (`trigger/pipeline-run.ts`, `src/orchestration/script-to-slides.ts`). Pre-existing errors in `src/publish/meta-client.test.ts` and `error-classifier.ts` are out of scope.

## Deviations from Plan

### Out-of-scope TypeScript errors (deferred)

**Found during:** TypeScript check (`npx tsc --noEmit`)

**Issue:** Pre-existing TypeScript errors in `src/publish/meta-client.test.ts` (25 errors around tuple type indexing and fetch mock typing) and `src/publish/error-classifier.ts` (1 error: expected 1 argument, got 3). These existed before this plan.

**Action:** Logged to deferred items — not caused by this plan's changes. New files compile clean.

## Known Stubs

None — all data flows are wired. Pipeline-run calls real subtasks (mocked only in tests).

## Threat Flags

None — no new network endpoints or auth paths introduced beyond what was planned. The `pipeline-run` task is a Trigger.dev internal task (intra-Trigger.dev communication), consistent with the plan's threat model.

## Self-Check: PASSED

- `trigger/pipeline-run.ts` — EXISTS, exports `pipelineRunTask`
- `src/orchestration/script-to-slides.ts` — EXISTS, exports `scriptToSlides`
- `src/orchestration/__tests__/pipeline-run.test.ts` — EXISTS, 14 tests
- Commits: `0564be8` (Task 1), `3e13f8a` (Task 2) — both exist in git log
- No `console.log` in pipeline-run.ts
- clientConfig not logged directly (only `clientId` and `nicho`)
