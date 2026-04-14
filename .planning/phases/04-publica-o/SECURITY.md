# SECURITY.md — Phase 04-01: publish-task Meta Graph API

**Generated:** 2026-04-14
**ASVS Level:** 1
**Phase:** 04-01 — publish-task Meta Graph API image/carousel/reel + retry + logging
**Auditor:** gsd-security-auditor (claude-sonnet-4-6)

---

## Threat Verification Summary

**Threats Closed:** 5/5
**Threats Open:** 0/5
**Unregistered Flags:** 0

---

## Threat Register

| Threat ID | Category | Disposition | Status | Evidence |
|-----------|----------|-------------|--------|----------|
| T-4-01 | Credential Exposure | Mitigate | CLOSED | trigger/publish-task.ts:49-54,107-113,121-128,141-147 — no token in any logger.info/error or metadata.set call. Tests: src/publish/__tests__/publish-task.test.ts:262-289 (two assertions covering all logger and metadata calls). |
| T-4-02 | Duplicate Post / Idempotency | Mitigate | CLOSED | trigger/publish-task.ts:62-76 — metadata.get("instagramMediaId") check before publish. Line 137 — metadata.set("instagramMediaId") is first call after successful publish. Test: publish-task.test.ts:291-307 verifies MetaApiClient not called when existing ID present. |
| T-4-03 | API Abuse / Fatal Error Retry | Mitigate | CLOSED | src/publish/error-classifier.ts:4-15 — FATAL_ERROR_CODES Set with all 10 codes (190, 4, 9, 2207004, 2207005, 2207010, 2207023, 2207028, 2207042, 2207050). FATAL_CONTAINER_STATUSES: ERROR, EXPIRED. throwClassifiedError throws AbortTaskRunError for fatal, Error for transient. All 10 codes tested in error-classifier.test.ts. |
| T-4-04 | Input Injection | Mitigate | CLOSED | src/publish/publish-schemas.ts:3-25 — Zod discriminatedUnion with caption max(2200) and hashtags array max(30) for all three formats. trigger/publish-task.ts:22-27 — PublishPayloadSchema.safeParse called before any API call. |
| T-4-05 | Rate Limit Exhaustion | Mitigate | CLOSED | src/publish/meta-client.ts:87-93 — retry.onThrow with maxAttempts:10, minTimeoutInMs:30000. Worst case 10 calls in ~5 min, within Meta API 200 calls/hour limit. |

---

## Unregistered Threat Flags

None. SUMMARY.md `## Threat Flags` section reports no new attack surface identified beyond the declared threat model.

---

## Accepted Risks Log

None declared.

---

## Informational Notes (Non-blocking)

### Token in GET URL query string (meta-client.ts:160)

`checkContainerStatus` constructs its poll URL as:
`${META_API_BASE}/${containerId}?fields=status_code&access_token=${this.accessToken}`

This places the access token in the URL query string for the Reel poll GET request, rather than in a POST body via `URLSearchParams`. The declared mitigation for T-4-01 specifies "NEVER included in logger.info/error or metadata.set calls" — URL construction is outside the declared scope and this pattern matches the design shown in PLAN.md.

However, tokens in URL query strings are at risk of appearing in:
- Server-side access logs at Meta's infrastructure
- Browser/proxy history if accessed from a client context
- Any HTTP intermediary logging infrastructure

This pattern is consistent with Meta Graph API conventions (their own documentation uses query string tokens for GET requests) and is accepted implicitly by the plan. No registered threat covers this surface. Logged here for future threat model consideration.

**Recommendation (future phase):** Consider migrating Reel status poll to use a POST body or Authorization header if logging hygiene at the transport layer becomes a requirement.
