# Domain Pitfalls

**Domain:** Social media content automation SaaS (Instagram-first, AI-generated video/audio)
**Researched:** 2026-04-10
**Stack in scope:** Meta Graph API, ElevenLabs, Trigger.dev, Claude AI, Node.js

---

## Critical Pitfalls

Mistakes that cause rewrites, account bans, or project shutdown.

---

### Pitfall 1: Meta App Review Blocks the Entire MVP

**What goes wrong:** The `instagram_content_publish` permission requires explicit Meta App Review approval before any real user (including Rodrigo's own account in production mode) can use the app to publish. Without this, you can only publish to test accounts registered inside the developer dashboard. Most developers build the full system, then discover publishing fails for all real users.

**Why it happens:** Meta distinguishes between Development Mode (only test users) and Live Mode (any user). You can develop and test locally in Development Mode, but switching to Live Mode for real publishing requires passing App Review first. Review times range from 3 to 14 business days. Review can be rejected with vague feedback requiring resubmission.

**Consequences:** The entire pipeline — content generation, video rendering, scheduling — is built and working, but nothing can be published to real accounts until approval lands. This is a hard blocker, not a workaround situation.

**Prevention:**
- Submit the App Review request as early as possible — ideally before finishing the pipeline, not after.
- Prepare a clear screencast demonstrating the exact posting flow (container creation → status poll → media_publish).
- Request only the minimum required permissions: `instagram_content_publish`, `instagram_basic`, `pages_read_engagement`. Do not request permissions "just in case" — it triggers rejection.
- Ensure Page Publishing Authorization (PPA) is completed for each connected Instagram Business account. Without PPA, publishing will fail silently even with approved permissions.
- Have a live Privacy Policy URL before submitting.

**Detection:** If `media_publish` returns permission errors on non-test accounts, App Review hasn't been approved or the app is still in Development Mode.

**Phase:** Address in Phase 1 (infrastructure setup) — submit App Review before building the publishing pipeline, not after.

---

### Pitfall 2: Access Token Expiry Silently Kills All Scheduled Posts

**What goes wrong:** Instagram long-lived User Access Tokens expire after 60 days of inactivity. If the token for a client's account expires, every scheduled job for that client fails — silently, or with a generic 400/401 error. In a multi-client setup, tokens expire on different schedules, making the problem intermittent and hard to trace.

**Why it happens:** Short-lived tokens (1 hour) must be exchanged for long-lived tokens (60 days). Long-lived tokens must be actively refreshed every 50-55 days or they expire. There is no automatic renewal — your code must do it. Token refresh requires the app secret, so it must happen server-side only.

**Consequences:** A client's posts stop publishing silently. Without a monitoring layer, this goes unnoticed until the client complains. In a zero-human-intervention system, there is no fallback.

**Prevention:**
- Build a `TokenRefreshJob` in Trigger.dev that runs every 50 days for each connected account.
- Store token expiry timestamps in the database. Flag accounts where expiry is within 7 days.
- Implement a health-check alert (email or webhook) when a token refresh fails.
- Never store tokens client-side. Refresh endpoint calls must be server-side only (requires app secret).

**Detection:** 401 errors on `media_publish` or `media` endpoints. Posts silently not appearing despite successful job execution.

**Phase:** Address in Phase 2 (publishing pipeline) — build token refresh before onboarding the first real client.

---

### Pitfall 3: Instagram Reels Rejected Due to Wrong Video Specs

**What goes wrong:** The Meta API accepts the container creation request even for non-compliant video files. The failure happens during asynchronous processing — the container status moves to `ERROR` instead of `FINISHED`. At that point, the container cannot be published and must be discarded. If the polling logic doesn't handle `ERROR` status explicitly, the job hangs or retries forever.

**Why it happens:** Instagram's video processing pipeline enforces its own validation independently of the API layer. A file can pass the upload step but fail encoding validation.

**Exact required specs for Reels (HIGH confidence):**
- Resolution: 1080 x 1920 px (9:16 aspect ratio)
- Codec: H.264 video, AAC audio
- Format: MP4 (preferred) or MOV
- Frame rate: minimum 30 fps
- Bitrate: 3,500–5,000 kbps for reliable processing
- File size: under 100 MB for reliable processing (maximum 4 GB, but large files fail more)
- Duration: 3 seconds to 15 minutes (in-app cap is 90 seconds; API allows up to 15 minutes)
- Instagram does not support 4K — maximum is 1080p

**Prevention:**
- Fix the output pipeline to always render to these exact specs. Use FFmpeg with explicit codec/resolution flags — do not rely on default settings.
- Validate file specs locally before uploading (FFprobe can read codec/resolution/duration/bitrate).
- When polling container status, handle `ERROR` state explicitly: log the error, discard the container, and trigger a re-render job rather than a retry of the same upload.
- Meta's recommendation on upload failures: retry 1-2 times max, then generate a new container.

**Detection:** Container status returns `ERROR` after polling. Jobs appear to succeed but no post appears on the account.

**Phase:** Address in Phase 2 (video rendering) — validate output specs before publishing integration is built.

---

### Pitfall 4: AI-Generated Content Labeled or Reach-Restricted by Instagram

**What goes wrong:** Instagram automatically detects AI-generated content using C2PA/IPTC metadata, embedded watermarks from AI tools, and pattern recognition on audio/video. Content flagged as AI-generated receives an "AI info" label, which studies report reduces engagement by 15–80% depending on content type. In some cases, repeated policy violations trigger account restrictions.

**Why it happens:** Meta's AI detection operates at the platform level, not at the API level. Content passes through the publishing API successfully but gets labeled or suppressed after posting. ElevenLabs audio, in particular, may carry detectable signatures. The policy targets "realistic-sounding synthetic audio" specifically.

**Consequences:** The core value proposition — authentic-feeling, non-generic content — is undermined if posts are automatically labeled as AI. Client accounts may experience reduced reach without understanding why.

**Prevention:**
- Strip metadata from generated audio and video files before upload (FFmpeg can do this: `-map_metadata -1`).
- Research whether ElevenLabs embeds C2PA metadata in output audio — if yes, strip it programmatically.
- Avoid pure AI voiceover narration as the sole audio track. Mixing with background music reduces detection risk.
- Test content detection behavior during Phase 1 validation on Rodrigo's own account before scaling to clients.
- Design prompts to generate regionally and tonally specific content — generic-sounding scripts are flagged more often than content with strong contextual specificity.
- Monitor the "AI info" label appearance on published posts and track engagement delta.

**Detection:** Published Reels show an "AI info" badge in the Instagram interface. Engagement drops sharply on posts from specific content batches.

**Phase:** Address in Phase 1 (validation) — test AI detection on Rodrigo's accounts before building the client-facing pipeline.

---

### Pitfall 5: ElevenLabs Free Tier Exhausted Mid-Month, Jobs Fail

**What goes wrong:** ElevenLabs free tier provides 10,000 characters per month. A typical 60-second Reel script is approximately 800–1,200 characters narrated. That means the free tier covers roughly 8–12 Reels per month across the entire account — not per client, but total. With even 3 clients posting daily, the free tier is exhausted in under a week.

**Why it happens:** The 10,000 character cap is a hard monthly limit, not a throttle. When exceeded, the API returns an error immediately. There is a per-generation cap of 2,500 characters on free plans. There is no grace period or queuing — the job simply fails.

**Consequences:** All narration jobs fail for the rest of the month. Since narration is required for Reels production, content generation stops. Jobs that fail mid-way (audio generated, video not yet rendered) create orphaned state.

**Prevention:**
- Track ElevenLabs character usage per generated audio file and store it in the database.
- Implement a usage guard: before calling ElevenLabs, check remaining monthly quota against the cost of the request. If insufficient, pause generation and alert.
- Plan for the Starter paid tier ($5/month — 30,000 characters) as the actual MVP operating budget, not the free tier.
- Keep scripts concise: a well-structured 45-second Reel script can be under 600 characters without losing impact.
- Cache voice audio for identical or near-identical scripts — don't re-generate if the same narration has already been produced this month.

**Detection:** ElevenLabs API returns `quota_exceeded` or HTTP 429. Narration jobs fail; video pipeline stalls downstream.

**Phase:** Address in Phase 1 — build the character-usage counter before onboarding any client. Do not assume free tier is sufficient for multi-client operation.

---

### Pitfall 6: Trigger.dev Free Tier Concurrency Collision Under Multi-Client Load

**What goes wrong:** Trigger.dev free tier allows 20 concurrent production runs and 10,000 runs per month. This sounds generous, but in a multi-client SaaS where each client has a scheduled daily content generation job — which itself spawns child tasks (script generation, audio synthesis, video render, API upload) — concurrency spikes quickly. At 5 clients with 3 posts/day each, a scheduled batch triggers 45+ tasks simultaneously, hitting the concurrency ceiling.

**Why it happens:** Trigger.dev counts each active task execution as a concurrent run. A single "generate and publish post" workflow broken into sub-tasks (generate script, generate audio, render video, upload, publish) produces 4-5 concurrent runs per post. Multiplication across clients causes contention.

**Consequences:** Tasks queue up but don't start. Scheduled posts are delayed, miss their publication window, or time out. Since Trigger.dev uses a job queue, overflow tasks wait but don't fail immediately — making the problem invisible until posts appear hours late.

**Prevention:**
- Design jobs as sequential pipelines rather than parallel fan-outs where possible — a single sequential task for one client uses 1 concurrent slot instead of 5.
- Stagger scheduled jobs across clients by 5-10 minutes to spread concurrency load.
- Monitor run counts per month and concurrency peaks in the Trigger.dev dashboard.
- The paid tier ($29/month) raises concurrency to 100 runs and removes the monthly run limit — plan for this at 5+ clients.

**Detection:** Posts publish hours after their scheduled time. Trigger.dev dashboard shows runs stuck in "queued" state for extended periods.

**Phase:** Address in Phase 3 (scaling) — design job structure in Phase 2 to minimize concurrent task count, then monitor as clients are added.

---

### Pitfall 7: Trigger.dev Retry Storms Creating Duplicate Posts

**What goes wrong:** Trigger.dev retries failed tasks automatically. If the `media_publish` call to Instagram succeeds (post is live) but the response times out before Trigger.dev receives the confirmation, the task is marked as failed and retried. The retry triggers a second `media_publish` call, which creates a duplicate post.

**Why it happens:** Distributed systems problem: network timeouts between task success and acknowledgment cause the orchestrator to treat a successful operation as a failure. Retrying non-idempotent operations produces duplicate side effects.

**Consequences:** Client accounts get the same post published twice, sometimes minutes apart. Looks unprofessional. Multiple duplicates could trigger Instagram's spam detection.

**Prevention:**
- Store the Instagram container ID and publish status in the database before calling `media_publish`.
- Before retrying a publish task, query Instagram's API to check if the container was already published (check the container status or the media endpoint).
- Use Trigger.dev's built-in idempotency keys on child tasks to prevent duplicate triggers across retries.
- Separate the "upload container" task from the "publish container" task so each step can be retried independently without restarting the entire pipeline.

**Detection:** Duplicate posts appearing on client Instagram accounts. Trigger.dev run history shows the same job completing multiple times for the same content item.

**Phase:** Address in Phase 2 (publishing pipeline) — design for idempotency before the first real client publishes.

---

## Moderate Pitfalls

---

### Pitfall 8: Claude API Cost Overrun at Scale

**What goes wrong:** Running Claude for script + caption + hashtag generation for every post, for every client, every day, accumulates costs faster than expected. At 50 clients posting 1 post/day, with an average script of 1,500 tokens input + 800 tokens output, and using Claude Sonnet at $3/$15 per million tokens: 50 posts/day × 365 days = ~18,250 scripts/year × 2,300 tokens avg = ~42 million tokens/year = approximately $315/year at current pricing. This seems manageable, but costs spike if prompts are verbose, context windows are large, or the wrong model is selected.

**Why it happens:** Prompt engineering at scale is different from single-use prompting. System prompts that are hundreds of tokens long, repeated verbatim for every generation call, add up fast. Using Opus for tasks Haiku can handle wastes 5–10x the token budget.

**Prevention:**
- Use Claude Haiku 4.5 ($1/$5 per million tokens) for structured, deterministic tasks: hashtag generation, caption formatting, CTA selection. Reserve Sonnet for the script body.
- Implement prompt caching for static portions of the system prompt (the "you are a social media expert for X niche" context). Cached input costs 10% of standard input price after the first call.
- Use the Batch API for non-time-sensitive generation (editorial calendar planning, bulk script drafts). Batch API runs at 50% of standard price.
- Track token usage per client in the database. Identify clients or niches generating unusually long outputs.
- Cap maximum output tokens per generation call to prevent runaway outputs.

**Detection:** Monthly Anthropic invoice growing faster than client count. Token logs showing high output-to-input ratios on specific prompt templates.

**Phase:** Address in Phase 2 (content generation) — build cost tracking alongside the generation pipeline.

---

### Pitfall 9: Content Still Feels Generic Despite "Personalization"

**What goes wrong:** The product promises authentic, personalized content. But with a single prompt template that takes `{niche}`, `{tone_of_voice}`, `{target_audience}` as variables, the output feels like the same skeleton with different words. Two clients in adjacent niches (fitness and wellness) produce posts that read nearly identically. The differentiation promise fails.

**Why it happens:** Shallow personalization (variable substitution into a fixed template) is not the same as contextual adaptation. Claude produces coherent, grammatically correct content from thin parameters but defaults to high-frequency patterns in the training data — the same advice, hooks, and structures everyone else uses.

**Prevention:**
- Collect rich onboarding context: specific terms the client uses, topics they explicitly avoid, 3-5 example posts they admire, their main competitor, their audience's specific pain points (not just "people who want to lose weight" but "women 35–50 who tried diets and failed").
- Include this richer context verbatim in the generation prompt — not just as template variables but as real narrative context.
- Build a "content memory" per client: track which hooks, topics, and formats have already been used. Pass this history into the generation prompt to explicitly request variety.
- Separate the editorial calendar generation (what to post about) from the script generation (how to say it). The calendar should ensure strategic variety; the script should handle tone and style.

**Detection:** Two clients with different niches produce scripts with the same structure and similar opening hooks. Client feedback: "this doesn't sound like me."

**Phase:** Address in Phase 1 (onboarding design) and Phase 2 (prompt engineering) — get the onboarding data model right before building the content loop.

---

### Pitfall 10: Instagram Rate Limit Exhaustion on Multi-Client Batched Publishing

**What goes wrong:** Instagram's Graph API enforces a limit of 100 API-published posts per 24-hour rolling window per Instagram account. At first glance this seems irrelevant (no single client will post 100 times/day). The problem is different: every failed API request — including rate limit errors, validation errors, and network timeouts — consumes a request from the quota. A buggy publishing loop that hammers the API during debugging or a retry storm (see Pitfall 7) can exhaust the daily quota on a client account, blocking all posts for the rest of the day.

**Prevention:**
- Implement exponential backoff with jitter on all API calls. On 429 errors, wait the duration specified in the `Retry-After` header.
- Never retry a `media_publish` call more than twice without checking whether the post already succeeded.
- Log every API call with timestamp, endpoint, and response code to detect loop conditions early.
- In development and testing, use a dedicated test Instagram account — never the client's production account.

**Detection:** HTTP 429 errors in API logs. Posts stop publishing partway through the day for a specific account. Rate limit errors mixed with successful calls in the same session.

**Phase:** Address in Phase 2 (publishing pipeline).

---

## Minor Pitfalls

---

### Pitfall 11: Video Rendering Blocking the Job Queue

**What goes wrong:** Video rendering (compositing text animations over background video with audio) is CPU-intensive. If rendering runs inside the Trigger.dev task process, it occupies a concurrent run slot for minutes per video — blocking other tasks from executing.

**Prevention:** Offload rendering to a dedicated service or use a cloud rendering API (Shotstack, Creatomate). Keep Trigger.dev tasks thin: orchestrate steps, don't execute compute-heavy work inline.

**Phase:** Address in Phase 2 (video pipeline architecture).

---

### Pitfall 12: Hashtag Strategy Degrading Reach Over Time

**What goes wrong:** Instagram limits accounts to 30 hashtags per post and limits API-side unique hashtag searches to 30 per week per account. Using the same set of high-competition hashtags on every post signals spam behavior and reduces discoverability over time. Generated hashtags that look plausible but have millions of posts provide zero reach benefit.

**Prevention:** Build a hashtag rotation system. Generate 3–4 hashtag clusters per niche (broad, medium, niche-specific). Rotate clusters per post. Track which hashtags are being reused and enforce variation. Include 2–3 highly specific micro-niche hashtags (under 100k posts) per batch.

**Phase:** Address in Phase 2 (caption/hashtag generation).

---

### Pitfall 13: Rigid Per-Client Scheduling Clashing With Instagram Algorithm Windows

**What goes wrong:** Scheduling every client's post at the same fixed time (e.g., 09:00 every day) is simple to implement but ignores that optimal posting times vary by audience timezone, niche, and day of week. Posts that land outside the algorithm's engagement window get suppressed before they accumulate early engagement signals.

**Prevention:** Store each client's target audience timezone. Randomize publish time within a 60-minute window around the target time (avoids bot-pattern recognition). In Phase 2, add a simple time-slot picker in the client profile.

**Phase:** Address in Phase 2 (scheduling logic).

---

## Phase-Specific Warnings

| Phase Topic | Likely Pitfall | Mitigation |
|-------------|----------------|------------|
| Initial infrastructure setup | App Review not submitted early enough — blocks all real-account publishing | Submit App Review during Phase 1, before pipeline is built |
| Token storage and auth | Long-lived token expiry silently breaks all posts after 60 days | Build TokenRefreshJob and expiry tracking in Phase 2 |
| Video rendering pipeline | Wrong codec/resolution causes container `ERROR` status with no clear feedback | Validate FFmpeg output specs with FFprobe before upload |
| Content generation at scale | Claude API costs grow non-linearly if model routing and caching are not built in | Add cost tracking and model routing from the first generation call |
| ElevenLabs integration | Free tier exhausted at 8–12 Reels — far below any real multi-client scenario | Budget for Starter tier ($5/month); build quota guard before onboarding clients |
| Publishing pipeline | Retry storms creating duplicate posts | Design for idempotency using container ID checks before every publish call |
| Scaling to 5+ clients | Trigger.dev concurrency ceiling at 20 concurrent runs | Stagger schedules; structure jobs as sequential pipelines; upgrade plan at 5 clients |
| Prompt design | Generic content that defeats the personalization promise | Rich onboarding data model + content memory per client + editorial variety enforcement |
| AI content detection | ElevenLabs audio and AI-generated video flagged by Instagram's detection | Strip metadata from outputs; test on own account before client rollout |

---

## Sources

- Meta Graph API rate limits: https://developers.facebook.com/docs/graph-api/overview/rate-limiting/
- Meta content publishing: https://developers.facebook.com/docs/instagram-platform/content-publishing/
- Meta App Review: https://developers.facebook.com/docs/instagram-platform/app-review/
- Meta access token refresh: https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token/
- Instagram Reels specs (Hootsuite): https://blog.hootsuite.com/instagram-video-sizes/
- Instagram Reels specs (SocialPilot): https://www.socialpilot.co/instagram-marketing/instagram-video-size-specifications
- Instagram Reels API publishing guide: https://postproxy.dev/blog/instagram-reels-api-publishing-guide/
- Instagram AI content labeling policy: https://napolify.com/blogs/news/instagram-ai-label-policy
- Meta AI labeling transparency: https://transparency.meta.com/governance/tracking-impact/labeling-ai-content/
- Instagram automation ban risks: https://www.spurnow.com/en/blogs/instagram-automated-behaviour
- ElevenLabs free tier limits: https://elevenlabs.io/pricing
- ElevenLabs character limit details: https://help.elevenlabs.io/hc/en-us/articles/13298164480913-What-s-the-maximum-amount-of-characters-and-text-I-can-generate
- Trigger.dev errors and retrying: https://trigger.dev/docs/errors-retrying
- Trigger.dev limits: https://trigger.dev/docs/limits
- Claude API pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Meta App Review rejection guide: https://developers.facebook.com/docs/resp-plat-initiatives/appreview/tutorial/rejection-guide/
