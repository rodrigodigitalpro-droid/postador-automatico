# Architecture Patterns: Social Media Content Automation

**Domain:** Faceless content automation SaaS (Instagram-first)
**Researched:** 2026-04-10
**Confidence:** HIGH for pipeline structure and Trigger.dev; MEDIUM for video production layer (tooling still evolving)

---

## Recommended Architecture

### System in One Sentence

A cloud-native pipeline where a Trigger.dev cron job reads a client config, calls Claude to generate a script, calls ElevenLabs to produce audio, assembles a video via an external render API, uploads the result to Cloudflare R2, and publishes to Instagram via Meta Graph API — with no server, no frontend, and no human in the loop.

---

## Component Map

```
┌─────────────────────────────────────────────────────────┐
│                     TRIGGER.DEV CLOUD                   │
│                                                         │
│  [SCHEDULER]                                            │
│   Cron task (per client)                                │
│       │                                                 │
│       ▼                                                 │
│  [ORCHESTRATOR TASK]                                    │
│   pipeline-run                                          │
│       │                                                 │
│       ├──triggerAndWait──▶ [GENERATION TASK]            │
│       │                    generate-content             │
│       │                    └── calls Claude API         │
│       │                    └── returns: script,         │
│       │                        caption, hashtags        │
│       │                                                 │
│       ├──triggerAndWait──▶ [AUDIO TASK]                 │
│       │                    generate-audio               │
│       │                    └── calls ElevenLabs API     │
│       │                    └── uploads .mp3 to R2       │
│       │                    └── returns: R2 audio URL    │
│       │                                                 │
│       ├──triggerAndWait──▶ [VIDEO TASK]                 │
│       │                    produce-video                │
│       │                    └── calls render API         │
│       │                        (JSON2Video or similar)  │
│       │                    └── polls until rendered     │
│       │                    └── uploads .mp4 to R2       │
│       │                    └── returns: R2 video URL    │
│       │                                                 │
│       └──triggerAndWait──▶ [PUBLISH TASK]               │
│                            publish-to-instagram         │
│                            └── POST /media (container)  │
│                            └── polls container status   │
│                            └── POST /media_publish      │
│                            └── returns: post ID         │
│                                                         │
└─────────────────────────────────────────────────────────┘

External Storage:
  Cloudflare R2 ──▶ audio files (.mp3)
                ──▶ video files (.mp4)
                ──▶ background images/assets

Client Config:
  JSON file (per client) ──▶ read by orchestrator at run start
  Fields: niche, tone, language, voice_id, ig_user_id,
          ig_access_token, post_frequency, content_types_enabled
```

---

## Component Boundaries

| Component | Responsibility | Inputs | Outputs |
|-----------|---------------|--------|---------|
| **Scheduler** | Fires the pipeline on client's configured schedule | Cron expression, client_id | Triggers orchestrator |
| **Orchestrator** | Sequences all pipeline steps, carries state between them | client_id | Final post_id or error report |
| **Generation Task** | Produces all text: script, caption, hashtags, format decision | Client config (niche, tone, language, topic hint) | `{ script, caption, hashtags, format }` |
| **Audio Task** | Converts script to narration audio | `script`, `voice_id` (ElevenLabs) | R2 URL of `.mp3` file |
| **Video Task** | Assembles final video with background, text overlay, audio | R2 audio URL, script text, format | R2 URL of `.mp4` file |
| **Publish Task** | Uploads to Instagram and monitors publication | R2 video URL, caption, hashtags, IG credentials | `post_id` or retry signal |
| **R2 Storage** | Holds all generated media between pipeline steps | Audio/video binary | HTTPS URL for downstream use |
| **Client Config Store** | Holds per-client settings (initially JSON files) | — | Config object per client |

---

## Data Flow (Linear)

```
client_id
    │
    ▼
client config (niche, tone, voice_id, ig_credentials, language)
    │
    ▼
Claude API ──▶ { script, caption, hashtags, format: "reel|carousel|image" }
    │
    ▼
ElevenLabs API ──▶ audio binary ──▶ R2 upload ──▶ audio_url
    │
    ▼
Render API (JSON2Video) ──▶ video binary ──▶ R2 upload ──▶ video_url
    │
    ▼
Meta Graph API ──▶ container_id ──▶ poll status ──▶ publish ──▶ post_id
```

At each step, the orchestrator task holds intermediate results in its payload and passes them explicitly to the next child task via `triggerAndWait` return values. No shared mutable state outside of Trigger.dev's own run context.

---

## How Trigger.dev Orchestrates the Pipeline

Trigger.dev is the execution backbone. Every step is a separate task, and the orchestrator sequences them with `triggerAndWait`.

**Key Trigger.dev patterns used:**

- **`triggerAndWait`**: Orchestrator calls each task and blocks until it returns. Enables sequential chaining with typed return values. Each step only starts when the previous one finishes.
- **Automatic retry**: Each task has retry config (e.g., `maxAttempts: 3`). Meta API publish failures retry independently without re-running generation. Only the failed step re-executes.
- **Scheduled cron tasks**: Each client gets a schedule (cron expression). Free tier supports 10 schedules — enough for MVP with up to 10 clients.
- **Idempotency via checkpoint**: Trigger.dev checkpoints state between tasks. If the process crashes mid-pipeline, it resumes from the last successful step, not from the beginning.
- **Free tier constraint**: 10 concurrent runs, 10 schedules, 1-day log retention. For MVP (1 client, then up to 10), this is sufficient. Each pipeline run involves 4 sequential child tasks — they count as separate runs against the concurrency limit.

**Concurrency math for MVP:**
One client posting twice per day = 2 pipeline runs per day, each using ~4 child run slots briefly. At 10 concurrent run limit, you can safely run 2 clients posting simultaneously without hitting the ceiling.

---

## Where Generated Media Lives

All binary assets (audio, video, images) are stored in **Cloudflare R2**. This is the right choice because:

- Free tier: 10 GB storage, zero egress fees (critical — Meta API fetches the video from R2 during container creation)
- S3-compatible API — well-documented, works with standard AWS SDK
- No server required — upload directly from Trigger.dev task via HTTP
- HTTPS URLs required by Meta API for video upload — R2 public bucket provides this

**Storage lifecycle:**
Files can be deleted after successful publication to stay within the 10 GB free limit. A cleanup task should run after each successful publish.

---

## How Client Configuration Flows Through the System

**MVP approach (JSON files):**
Each client has a config file stored in the repo or in a Trigger.dev environment variable. The orchestrator reads it at run start and passes relevant fields as payload to each child task.

**Config structure per client:**
```json
{
  "client_id": "rodrigo-saude",
  "niche": "saúde e emagrecimento",
  "tone": "motivacional, direto, empático",
  "target_audience": "mulheres 30-50, querem emagrecer sem sofrimento",
  "language": "pt-BR",
  "voice_id": "elevenlabs-voice-id-here",
  "post_frequency": "0 9 * * 1,3,5",
  "content_types_enabled": ["reel", "carousel"],
  "ig_user_id": "...",
  "ig_access_token": "..."
}
```

**Flow:**
1. Cron fires with `client_id` in payload
2. Orchestrator loads full config
3. Config fields are included in each child task's payload
4. Generation task uses `niche + tone + language` to prompt Claude
5. Audio task uses `voice_id` for ElevenLabs
6. Publish task uses `ig_user_id + ig_access_token` for Meta API

**Secrets handling:** `ig_access_token` and ElevenLabs API key must NOT live in a file checked into git. Use Trigger.dev environment variables for API keys. Client tokens can be stored in environment variables per client prefix (e.g., `CLIENT_RODRIGO_IG_TOKEN`).

---

## Separation of Concerns

| Layer | What it knows | What it does NOT know |
|-------|--------------|----------------------|
| Generation | Client niche, tone, language, format types | How audio is made, how video is rendered |
| Audio | Script text, voice ID | What the content is about, how it gets published |
| Video | Audio URL, script text, format type | Who the client is, where it gets published |
| Publish | Video URL, caption, IG credentials | How the video was created |
| Orchestrator | Everything (coordinates) | Implementation details of each step |
| Config | Client preferences | Pipeline internals |

This separation means each task can be replaced independently. If ElevenLabs becomes too expensive, swap the audio task. If Meta API changes, only the publish task is affected.

---

## MVP Architecture

The MVP is intentionally minimal. No database. No frontend. No authentication system.

**What exists in MVP:**
- Trigger.dev project with 5 tasks (orchestrator + 4 pipeline tasks)
- Cloudflare R2 bucket (1 bucket, all clients share it with prefixed keys)
- Client configs as JSON (stored locally, sensitive fields in Trigger.dev env vars)
- CLI script to manually register a new client (create their cron schedule)
- Single test client: Rodrigo's own Instagram account

**What MVP explicitly does NOT include:**
- Database (configs are files/env vars)
- User-facing web interface
- Payment processing
- Multi-platform publishing
- Approval workflow
- Analytics

**MVP data persistence:** Trigger.dev run logs (1-day retention on free tier) serve as the audit trail. R2 stores media. No other persistence layer needed.

---

## Future Scaling Concerns

These are NOT in scope for MVP but inform how to structure code now to avoid rewrites later.

| Concern | MVP approach | Future approach |
|---------|-------------|-----------------|
| Client config storage | JSON files + env vars | Postgres/Supabase database with client management UI |
| IG access tokens | Env vars | Encrypted database column with OAuth refresh flow |
| Schedule management | Manual Trigger.dev dashboard | Admin UI that calls Trigger.dev API to create/modify schedules |
| Multi-platform | Instagram only | Add publish task variants per platform, orchestrator selects based on config |
| Video production | External render API (JSON2Video or similar) | Possibly own rendering if cost becomes significant at scale |
| Media cleanup | Manual | Scheduled cleanup task with configurable retention policy |
| Concurrency | 10 runs (free tier) | Trigger.dev paid plan or migrate to self-hosted |

**Code decisions to make now that help later:**
- Use a `ClientConfig` TypeScript interface from day one — allows swapping storage backend without changing task code
- Keep each task's payload typed — no loosely-typed `any` objects passing between steps
- Wrap Meta API calls in a `publishingService` module — isolation makes platform expansion cleaner

---

## Suggested Build Order (Dependencies)

Build in this order. Each phase depends on the previous one being functional.

```
Phase 1: Storage + Config Foundation
  └── Cloudflare R2 bucket setup
  └── Client config schema + first test config
  └── R2 upload utility (reused by audio and video tasks)

Phase 2: Generation
  └── generate-content task (Claude API)
  └── Verify prompts produce good output for the test niche

Phase 3: Audio Production
  └── generate-audio task (ElevenLabs API)
  └── Upload audio to R2
  └── Verify voice quality on test script

Phase 4: Video Production
  └── produce-video task (render API)
  └── Assemble video from audio + background assets
  └── Upload final video to R2

Phase 5: Publishing
  └── publish-to-instagram task (Meta Graph API)
  └── Container creation, polling loop, publish
  └── Retry logic for API failures

Phase 6: Orchestration
  └── pipeline-run orchestrator task
  └── Chains phases 2-5 with triggerAndWait
  └── Error handling across full pipeline

Phase 7: Scheduling
  └── Cron schedule per client
  └── CLI script to register new clients
  └── End-to-end test on Rodrigo's own account
```

**Why this order:**
- Storage first because all other phases depend on R2 URLs
- Generation before audio because the script is audio's input
- Audio before video because the rendered video needs the audio URL
- Publishing before orchestration because the publish task needs to be tested standalone first
- Scheduling last because it wraps everything — don't automate until the manual run is proven

---

## Key Architecture Decisions

| Decision | Rationale |
|----------|-----------|
| Trigger.dev as sole orchestrator | No separate queue, no server required, retry built-in, free tier covers MVP |
| Sequential tasks via triggerAndWait | Simpler than fan-out; pipeline steps are data-dependent (can't parallelize) |
| Cloudflare R2 for media storage | Zero egress cost, HTTPS URLs for Meta API, 10 GB free — fits MVP perfectly |
| No database in MVP | Adds complexity with zero benefit when there is 1 client; add when client count justifies it |
| Client config as typed JSON | Easy to evolve, no schema migrations, simple to read in TypeScript |
| Separate tasks per pipeline stage | Each can retry independently; generation failure does not re-run publish |
| External render API for video | Video encoding in serverless is painful; APIs like JSON2Video handle format/codec complexity |

---

## Risk Register

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Meta API approval for publishing permissions not granted | HIGH | Blocks entire project | Apply for permissions early (parallel to development); test with Rodrigo's own developer account first |
| Trigger.dev free tier 10-schedule limit | MEDIUM | Blocks >10 clients on MVP | Each client needs 1 schedule; upgrade to Hobby ($10/mo) adds 1,000 schedules |
| ElevenLabs free tier character limit | HIGH | Audio generation fails mid-month | Track usage per client; 10k chars/month free — monitor closely; 1 Reel script ~300 chars narration |
| Video render API adds cost at scale | LOW | Budget constraint | JSON2Video free tier is 600 seconds (10 min) of video with watermark; paid required for production use — budget this early |
| Meta container expiration (24h) | LOW | Silent publish failure | Trigger retry within 1 hour window; never let a container sit unpublished |
| R2 storage fills up | LOW | Upload failures | Add cleanup task from Phase 1; delete media after confirmed publish |

---

## Sources

- [Trigger.dev — How it works](https://trigger.dev/docs/how-it-works) — HIGH confidence
- [Trigger.dev — Triggering patterns](https://trigger.dev/docs/triggering) — HIGH confidence
- [Trigger.dev — Free tier limits](https://trigger.dev/docs/limits) — HIGH confidence
- [Instagram Reels API publishing guide](https://postproxy.dev/blog/instagram-reels-api-publishing-guide/) — MEDIUM confidence
- [Meta Graph API — Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/) — HIGH confidence
- [Cloudflare R2 free tier](https://developers.cloudflare.com/r2/pricing/) — HIGH confidence
- [ElevenLabs text-to-speech API](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) — HIGH confidence
- [JSON2Video API](https://json2video.com/) — MEDIUM confidence (free tier has watermark — verify before using in production)
- [Vadim's blog — Trigger.dev Deep Dive](https://vadim.blog/trigger-dev-deep-dive) — MEDIUM confidence
