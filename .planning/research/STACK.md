# Technology Stack

**Project:** Postador Automático
**Researched:** 2026-04-10
**Confidence:** MEDIUM-HIGH overall (see per-component assessments)

---

## Critical Constraint: Zero-Budget MVP

Every component below must have a usable free tier for the MVP. Paid tiers are documented so you know exactly when/if you need to upgrade. This constraint shapes several decisions.

---

## Recommended Stack

### Runtime & Language

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| Node.js | 20 LTS | Runtime for all components | LTS stability; required by `@anthropic-ai/sdk` (≥18) and `@trigger.dev/sdk` (≥18); strong ffmpeg ecosystem in JS |
| TypeScript | 5.x | Language | Type safety catches API shape errors at compile time — critical when calling 4+ external APIs |

**Why Node.js over Python:** Trigger.dev, ElevenLabs JS SDK, and the Meta Graph API have better-maintained JS/TS wrappers. The `ffmpeg` integration story in Node is more mature for serverless. Python is a valid alternative but would require bridging two runtimes with no benefit for this stack.

---

### Core API SDKs

| Library | Version | Purpose | Why |
|---------|---------|---------|-----|
| `@anthropic-ai/sdk` | `^0.85.0` | Claude AI text generation (scripts, captions, hashtags) | Official Anthropic SDK; Node.js ≥18 required; install: `npm i @anthropic-ai/sdk` |
| `elevenlabs` | `^latest` (check npm before install) | Text-to-speech narration | Official ElevenLabs JS SDK on npm as `elevenlabs`; GitHub: `elevenlabs/elevenlabs-js` |

**Claude model to use for MVP:** `claude-3-5-haiku-20241022` — cheapest current model at $0.80/MTok input, $4/MTok output. A typical script generation call (~500 tokens in, ~800 tokens out) costs approximately $0.0004. Suitable for MVP volume.

**Do NOT use:** `claude-opus-4` or `claude-sonnet-4` for script generation — 4-20x more expensive with no quality difference for structured short-form content generation.

**Confidence:** HIGH — verified via npmjs.com and official Anthropic docs.

---

### Instagram Publishing

| Approach | Why |
|----------|-----|
| Direct HTTP calls to Meta Graph API using `axios` or native `fetch` | No official Meta Node.js SDK exists. Community wrappers like `instagram-graph-api` (last published 2 years ago) are effectively abandoned. Direct API calls are safer, require zero dependencies, and the Meta Graph API is a straightforward REST API. |

**Required permissions for publishing:**
- `instagram_business_basic`
- `instagram_business_content_publish`

**Publishing workflow (two-step):**
1. `POST /<IG_ID>/media` with `media_type=REELS`, `video_url=<public URL>` → returns container ID
2. `POST /<IG_ID>/media_publish` with `creation_id=<container ID>` → publishes the reel

**Video must be publicly accessible at publish time** — this directly mandates the file storage decision (Cloudflare R2 with public URL).

**Reel specs enforced by API:**
- Duration: 5–90 seconds (API-enforced for Reels tab eligibility)
- Aspect ratio: 9:16 (1080×1920 px)
- Max file size: 100 MB
- Format: MP4

**Rate limit:** 100 published posts per 24-hour rolling window per account.

**Confidence:** HIGH — verified via official Meta developer documentation.

---

### Background Job Scheduling

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| `@trigger.dev/sdk` | `^4.3.3` | Scheduled cloud jobs, retry logic, job orchestration | Runs fully in the cloud with no server; free tier includes $5/month compute credit; native retry and scheduling built in; first-class ffmpeg support via build extension |

**Trigger.dev free tier (verified 2026-04):**
- $5/month compute credit (recurring)
- 20 concurrent production runs
- 10 schedules (enough for MVP: one schedule per client per posting frequency)
- 1-day log retention
- Dev and Prod environments included

**Critical note on schedules:** 10 schedules on the free tier means you can have ~10 posting slots. For the MVP serving Rodrigo's own accounts plus 2-3 early clients, this is sufficient. At ~5 clients you hit the ceiling and need the paid plan ($10/month for 1,000 schedules).

**FFmpeg in Trigger.dev:** Use the built-in `ffmpeg()` build extension in `trigger.config.ts`. Trigger.dev bundles ffmpeg into the deployment container automatically — no need to manually provision it.

```typescript
// trigger.config.ts
import { ffmpeg } from "@trigger.dev/build/extensions/core";
import { defineConfig } from "@trigger.dev/sdk";

export default defineConfig({
  project: "<project ref>",
  build: {
    extensions: [ffmpeg()],
  },
});
```

**Confidence:** HIGH — verified via official Trigger.dev pricing page and documentation.

---

### Video Generation

| Technology | Version | Purpose | Why |
|------------|---------|---------|-----|
| `fluent-ffmpeg` | `^2.1.3` | Video assembly: images + audio + text overlays | Mature Node.js wrapper for ffmpeg; supports complex filter graphs for text overlays, image slideshow, audio mixing; runs in Trigger.dev with the ffmpeg extension |
| `ffmpeg-static` | `^5.2.0` | Provides ffmpeg binary for local dev | Bundles ffmpeg binary; not needed in Trigger.dev (handled by build extension) but required for local development |

**Video pipeline per Reel:**
1. ElevenLabs generates audio file (MP3/WAV) → stored in R2
2. Fetch stock/AI background images → stored in R2
3. `fluent-ffmpeg` assembles: images as slideshow + audio track + text overlay (script text) → outputs MP4 at 1080×1920
4. Upload final MP4 to R2 → get public URL
5. Pass public URL to Meta Graph API container creation

**Do NOT use `videoshow` npm package** — last commit is from 2018, effectively abandoned. Use `fluent-ffmpeg` directly.

**Do NOT use Remotion** for MVP — Remotion requires a full React rendering pipeline with Chromium, which is heavy for a serverless job runner. Only justified if you need complex animations; overkill for slideshow + text overlay.

**Confidence:** MEDIUM — ffmpeg + fluent-ffmpeg is the established approach, but the exact filter graph for text overlays requires hands-on testing. The Trigger.dev ffmpeg extension is verified functional from official docs.

---

### File Storage

| Technology | Purpose | Why |
|------------|---------|-----|
| Cloudflare R2 | Store generated videos, audio files, images with public URLs | Zero egress fees (critical: Meta API pulls the video from your URL at publish time); 10 GB free per month; S3-compatible API |

**Cloudflare R2 free tier (verified):**
- 10 GB-month storage
- 1 million Class A requests/month (writes/uploads)
- 10 million Class B requests/month (reads)
- Zero egress fees always (not just free tier — egress is permanently free)

**Use AWS SDK v3 (`@aws-sdk/client-s3`) to interact with R2** — R2 is S3-compatible, so the standard AWS SDK works with a custom endpoint:

```typescript
import { S3Client } from "@aws-sdk/client-s3";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
  },
});
```

**Why not Supabase Storage:** Only 1 GB free — a single day of video generation would exhaust it.

**Why not Backblaze B2:** Free egress only via Cloudflare CDN partnership; configuration complexity not worth it when R2 is simpler and has more free storage.

**Confidence:** HIGH — verified via official Cloudflare R2 documentation and pricing page.

---

### Minimal Backend / Glue

For the MVP (CLI-only, no web interface), there is no web server needed. The "backend" is:

1. **Trigger.dev tasks** — all async job logic lives here
2. **A plain TypeScript CLI script** (`src/cli.ts`) — to trigger jobs manually, onboard clients, check status

When a web interface becomes necessary (Phase 2+), use **Hono** — not Express or Fastify.

**Why Hono over Express for when the time comes:**
- 3x faster than Express in benchmarks
- Runs on Cloudflare Workers (natural pairing with R2)
- TypeScript-first
- Same code works on Node.js and edge runtimes

**Why not NestJS or Next.js API routes:** Overkill complexity for a glue backend. NestJS in particular imposes Angular-style boilerplate that slows down a solo developer.

**Confidence:** MEDIUM — framework choice for Phase 2, not needed for MVP.

---

## Free Tier Summary (MVP Budget: $0)

| Service | Free Tier | Hard Limit | Upgrade Trigger |
|---------|-----------|------------|-----------------|
| Anthropic Claude API | $5 one-time credit (not recurring) | Pay-as-you-go after | ~$0.0004/post — monitor spend; budget $5–10/month at scale |
| ElevenLabs | 10,000 credits/month (~10 min audio) | **No commercial rights on free** | Upgrade to Starter ($5/mo) before charging any client — commercial rights required |
| Trigger.dev | $5/month compute + 10 schedules | 10 schedules = ~10 clients max | Upgrade at ~5 paying clients ($19/mo Hobby plan) |
| Cloudflare R2 | 10 GB + zero egress | 10 GB storage | At ~50 videos/day (100 MB each) you hit ~5 GB/week — monitor storage growth |
| Meta Graph API | Free, no quota cost | 100 posts/24h per account | Not a concern for MVP |

**Critical warning on ElevenLabs:** The free tier explicitly prohibits commercial use and requires ElevenLabs attribution on all content. You cannot sell the service to clients while generating audio on the free plan. The Starter plan at $5/month unlocks commercial rights and raises the limit to 30,000 credits (~30 min audio). Budget this from day one.

---

## Alternatives Considered

| Category | Recommended | Alternative | Why Not |
|----------|-------------|-------------|---------|
| LLM for scripts | Claude 3.5 Haiku | GPT-4o mini | Claude was already in the project's chosen stack; no reason to add OpenAI dependency |
| TTS | ElevenLabs | Google Cloud TTS, Azure TTS | ElevenLabs quality is significantly more human-sounding; project's stated differentiator is "non-robotic narration" |
| Job scheduling | Trigger.dev | BullMQ + Redis, AWS Step Functions | Trigger.dev requires no infrastructure to manage; BullMQ needs a Redis server; Step Functions is complex and AWS-locked |
| Video assembly | fluent-ffmpeg | Remotion, Creatomate | Remotion requires Chromium, too heavy; Creatomate is paid-only SaaS with no free tier |
| Storage | Cloudflare R2 | Supabase Storage, AWS S3 | R2 has zero egress (critical for Meta API video pulls); Supabase only 1 GB free; S3 charges egress |
| Instagram wrapper | Direct fetch calls | `instagram-graph-api` npm | Community wrapper last published 2 years ago, effectively abandoned; direct REST calls are more reliable |
| Backend framework | Hono (Phase 2) | Express | Express is 3x slower; Hono works on edge runtimes matching R2/CF Workers ecosystem |
| Language | TypeScript / Node.js | Python | Better-maintained JS SDKs for this specific combination of tools; Trigger.dev is TypeScript-native |

---

## Installation

```bash
# Core runtime dependency
npm init -y
npm install typescript tsx @types/node --save-dev

# Claude AI
npm install @anthropic-ai/sdk

# ElevenLabs TTS
npm install elevenlabs

# Trigger.dev
npm install @trigger.dev/sdk
npm install @trigger.dev/build --save-dev

# Video generation
npm install fluent-ffmpeg ffmpeg-static
npm install @types/fluent-ffmpeg --save-dev

# File storage (S3-compatible client for R2)
npm install @aws-sdk/client-s3 @aws-sdk/lib-storage

# HTTP client for Meta Graph API calls
npm install axios
# OR use native fetch (available in Node.js 18+)
```

---

## Sources

- [Meta Instagram Content Publishing Docs](https://developers.facebook.com/docs/instagram-platform/content-publishing/) — HIGH confidence
- [@anthropic-ai/sdk on npm](https://www.npmjs.com/package/@anthropic-ai/sdk) — HIGH confidence
- [ElevenLabs Pricing 2026 - BIGVU breakdown](https://bigvu.tv/blog/elevenlabs-pricing-2026-plans-credits-commercial-rights-api-costs/) — MEDIUM confidence (third-party, corroborated by multiple sources)
- [Trigger.dev Pricing Page](https://trigger.dev/pricing) — HIGH confidence (official)
- [Trigger.dev FFmpeg Integration Docs](https://trigger.dev/docs/guides/examples/ffmpeg-video-processing) — HIGH confidence (official)
- [Cloudflare R2 Pricing](https://developers.cloudflare.com/r2/pricing/) — HIGH confidence (official)
- [fluent-ffmpeg GitHub](https://github.com/fluent-ffmpeg/node-fluent-ffmpeg) — MEDIUM confidence (library active, no 2025-specific version noted)
- [Anthropic Claude Pricing](https://platform.claude.com/docs/en/about-claude/pricing) — HIGH confidence (official)
- [Hono vs Express vs Fastify comparison 2025](https://betterstack.com/community/guides/scaling-nodejs/fastify-vs-express-vs-hono/) — MEDIUM confidence (third-party benchmark)
