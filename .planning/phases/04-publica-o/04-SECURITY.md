---
phase: "04"
slug: publica-o
status: verified
threats_open: 0
asvs_level: 1
created: 2026-04-14
---

# Phase 04 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| process.env → task runtime | Access token lido da variável de ambiente e passado ao MetaApiClient | Instagram access token (high sensitivity) |
| Trigger.dev task → Meta Graph API | Chamadas HTTP via fetch nativo com access_token em URLSearchParams | Access token, media URLs, captions (medium sensitivity) |
| Trigger.dev metadata | Metadados de estado armazenados pelo SDK após publicação | instagramMediaId, status, publishedAt (low sensitivity) |
| User input → PublishPayload | Payload gerado por tarefas upstream (image-task, etc.) validado por Zod | caption, hashtags, mediaUrls (low sensitivity) |

---

## Threat Register

| Threat ID | Category | Component | Disposition | Mitigation | Status |
|-----------|----------|-----------|-------------|------------|--------|
| T-4-01 | Credential Exposure | MetaApiClient / logger / metadata | Mitigate | Token lido de `process.env`, passado apenas via URLSearchParams. Nenhuma chamada a `logger.info/error` ou `metadata.set` inclui o token. Verificado por 2 testes unitários em `publish-task.test.ts`. **Nota:** URL de poll de Reel inclui `access_token` em query string (padrão documentado da Meta API — ver nota informacional). | closed |
| T-4-02 | Duplicate Post / Idempotency | publish-task | Mitigate | Verificação de `metadata.get("instagramMediaId")` antes de qualquer chamada à API. Se já publicado, retorna resultado existente sem republicar. `metadata.set("instagramMediaId")` executado imediatamente após publish bem-sucedido. Verificado por teste unitário. | closed |
| T-4-03 | API Abuse / Fatal Error Retry | error-classifier | Mitigate | `AbortTaskRunError` lançado para 10 códigos fatais (190, 4, 9, 2207004, 2207005, 2207010, 2207023, 2207028, 2207042, 2207050) e status de container ERROR/EXPIRED. `Error` normal para erros transitórios. Cada código fatal coberto por teste unitário individual. | closed |
| T-4-04 | Input Injection | publish-schemas / meta-client | Mitigate | Zod `PublishPayloadSchema.safeParse()` como primeira operação da task. Caption limitada a 2200 chars, hashtags a 30 itens. Falha de validação lança `AbortTaskRunError` antes de qualquer chamada à API. | closed |
| T-4-05 | Rate Limit Exhaustion | meta-client (Reel poll) | Mitigate | Poll de Reel via `retry.onThrow` com `minTimeoutInMs: 30000` (30s fixo) e `maxAttempts: 10`. Pior caso: 10 chamadas em ~5 min, dentro do limite de 200 calls/hora da Meta API. | closed |

*Status: open · closed*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

No accepted risks.

---

## Informational Notes

| Note ID | Description | Impact | Action |
|---------|-------------|--------|--------|
| INFO-4-01 | `meta-client.ts` inclui `access_token` como query string no GET de poll de Reel (`?fields=status_code&access_token=...`). Fora do escopo de T-4-01 (que cobre logger/metadata). Padrão explícito na documentação da Meta Graph API. | Token pode aparecer em logs de rede/proxy em texto plano. | Considerar migrar para cabeçalho Authorization em fase futura se o nível ASVS for elevado para L2. |

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-04-14 | 5 | 5 | 0 | gsd-security-auditor (sonnet) |

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-04-14
