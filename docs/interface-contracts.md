# Interface Contracts: pipeline-run (Phase 5)

**Purpose:** Reference document for pipeline-run implementation. Describes the mandatory translations between generation schemas and publish schemas.

**Source schemas:**
- `src/schemas/generated-content.ts` — `GeneratedContentSchema` (output of Phase 2 generation)
- `src/publish/publish-schemas.ts` — `PublishPayloadSchema` (input of Phase 4 publish-task)

***

## Contract 1: Format Translation ("video" → "reel")

**Problem:** `GeneratedContent.format` uses the discriminant `"video"`, but `PublishPayload.format` expects `"reel"`. These schemas cannot be connected without translation.

**Rule:** When `format === "video"`, pipeline-run maps to `"reel"` before calling publish-task. All other format values (`"image"`, `"carousel"`) pass through unchanged.

**Implementation snippet (pipeline-run responsibility):**

```typescript
const publishFormat =
  generatedContent.format === "video" ? "reel" : generatedContent.format;
```

**Schema reference:**
```
GeneratedContentSchema discriminants: "image" | "carousel" | "video"
PublishPayloadSchema discriminants:   "image" | "carousel" | "reel"
                                                               ^^^^^ no "video" here
```

***

## Contract 2: Script-to-Slides Split (script: string → slides: string[])

**Problem:** `GeneratedContent` with `format === "video"` has `script: string`. However, `video-task` (Phase 3) expects `slides: string[]` to generate individual frames. A split algorithm is required.

**Ownership:** pipeline-run (Phase 5), NOT video-task. video-task always receives `slides: string[]` already processed.

Per decisions D-04 through D-07.

**Implementation — `scriptToSlides(script: string): string[]`:**

```typescript
function scriptToSlides(script: string): string[] {
  // Step 1: Split on sentence-ending punctuation followed by whitespace
  let slides = script
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim().length > 0);

  // Step 2: Guard minimum — if fewer than 3 slides, re-split on clauses
  if (slides.length < 3) {
    slides = script
      .split(/[,;]\s+/)
      .filter((s) => s.trim().length > 0);
  }

  // Step 3: Guard maximum — if more than 15 slides, merge consecutive pairs
  if (slides.length > 15) {
    const merged: string[] = [];
    for (let i = 0; i < slides.length; i += 2) {
      if (i + 1 < slides.length) {
        merged.push(slides[i] + " " + slides[i + 1]);
      } else {
        merged.push(slides[i]);
      }
    }
    slides = merged;
  }

  return slides;
}
```

**Guards summary:**
- Minimum: `slides.length < 3` → re-split by comma/semicolon clauses (`/[,;]\s+/`)
- Maximum: `slides.length > 15` → merge consecutive pairs

**Usage in pipeline-run:**
```typescript
// When generatedContent.format === "video":
const slides = scriptToSlides(generatedContent.script);
// Pass slides to video-task payload
```

***

## Contract 3: Field Rename (media task output → publish-task input)

**Problem:** Media tasks (image-task, carousel-task, video-task) return URL fields under different names than what `PublishPayloadSchema` expects. pipeline-run is responsible for renaming before forwarding.

| Media Task | Task Returns | pipeline-run passes to publish-task | Publish Format |
|---|---|---|---|
| `image-task` | `{ url: string }` | `{ mediaUrl: string }` | `"image"` |
| `carousel-task` | `{ urls: string[] }` | `{ mediaUrls: string[] }` | `"carousel"` |
| `video-task` | `{ url: string }` | `{ mediaUrl: string }` | `"reel"` |

**Implementation snippet:**

```typescript
// image-task result → publish payload
const imagePublishPayload = {
  format: "image" as const,
  mediaUrl: imageTaskResult.url,       // url → mediaUrl
  caption: generatedContent.caption,
  hashtags: generatedContent.hashtags,
  clientConfig,
};

// carousel-task result → publish payload
const carouselPublishPayload = {
  format: "carousel" as const,
  mediaUrls: carouselTaskResult.urls,  // urls → mediaUrls
  caption: generatedContent.caption,
  hashtags: generatedContent.hashtags,
  clientConfig,
};

// video-task result → publish payload (also applies Contract 1: "video" → "reel")
const reelPublishPayload = {
  format: "reel" as const,             // Contract 1 applied here
  mediaUrl: videoTaskResult.url,       // url → mediaUrl
  caption: generatedContent.caption,
  hashtags: generatedContent.hashtags,
  clientConfig,
};
```

**Fields that pass through unchanged:** `caption`, `hashtags`, `clientConfig`.

***

## Contract 4: Video Frame Scale+Crop (video-task)

**Problem:** Pillow (image-task / carousel-task) generates frames at 1080×1080 (square). Instagram Reels require 9:16 aspect ratio (1080×1920). Presenting square frames in a Reel produces letterboxing (black bars).

**Ownership:** video-task (Phase 3). pipeline-run does NOT apply this transformation.

**FFmpeg filter:**
```
scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920
```

**Explanation:**
- `scale=1080:1920:force_original_aspect_ratio=increase` — scales the frame up so both dimensions meet or exceed the target, preserving aspect ratio (no distortion)
- `crop=1080:1920` — center-crops to exact 9:16 dimensions, removing overflow

**Why this works:** Pillow centers text with padding. The center-crop preserves the relevant content area and eliminates black bars.

**video-task FFmpeg integration (reference):**
```python
ffmpeg_filter = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920"
# Apply to each frame when compositing slides into the Reel video
```

***

## Implementation Checklist for pipeline-run

When implementing `pipeline-run` (Phase 5), verify all 5 items are handled:

- [ ] **Format mapped** — `"video"` discriminant translated to `"reel"` before calling publish-task (Contract 1)
- [ ] **Script split** — `script: string` from video GeneratedContent converted to `slides: string[]` via `scriptToSlides()` with min-3 / max-15 guards (Contract 2)
- [ ] **URL renamed** — `url` → `mediaUrl` for image and reel; `urls` → `mediaUrls` for carousel (Contract 3)
- [ ] **Caption/hashtags passthrough** — `caption` and `hashtags` forwarded as-is from `GeneratedContent` to `PublishPayload`
- [ ] **clientConfig attached** — `clientConfig` (from client configuration, not GeneratedContent) attached to every `PublishPayload`
