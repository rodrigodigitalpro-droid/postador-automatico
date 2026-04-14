---
phase: 4
slug: publica-o
status: complete
nyquist_compliant: true
wave_0_complete: true
created: 2026-04-13
audited: 2026-04-14
---

# Phase 4 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest |
| **Config file** | `vitest.config.ts` (se não existir, Wave 0 instala) |
| **Quick run command** | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` |
| **Full suite command** | `npx vitest run --reporter=verbose` |
| **Estimated runtime** | ~15 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts`
- **After every plan wave:** Run `npx vitest run --reporter=verbose`
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 20 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 4-01-01 | 01 | 1 | PUB-01 | T-4-01 | Token nunca aparece em logs | unit | `npx vitest run --reporter=verbose src/publish/__tests__/publish-task.test.ts` | ✅ `src/publish/__tests__/publish-task.test.ts` | ✅ green |
| 4-01-02 | 01 | 1 | PUB-02 | T-4-01 | Multi-step carousel isolado de erro parcial | unit | `npx vitest run --reporter=verbose src/publish/__tests__/publish-task.test.ts` | ✅ `src/publish/__tests__/publish-task.test.ts` | ✅ green |
| 4-01-03 | 01 | 1 | PUB-03 | T-4-02 | Poll status com timeout definido | unit | `npx vitest run --reporter=verbose src/publish/meta-client.test.ts` | ✅ `src/publish/meta-client.test.ts` | ✅ green |
| 4-01-04 | 01 | 1 | PUB-04 | T-4-03 | Erros fatais não retentados (AbortTaskRunError) | unit | `npx vitest run --reporter=verbose src/publish/error-classifier.test.ts` | ✅ `src/publish/error-classifier.test.ts` | ✅ green |
| 4-01-05 | 01 | 1 | PUB-05 | — | Log de status gravado independente de sucesso/falha | unit | `npx vitest run --reporter=verbose src/publish/__tests__/publish-task.test.ts` | ✅ `src/publish/__tests__/publish-task.test.ts` | ✅ green |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] `src/publish/__tests__/publish-task.test.ts` — 20 testes para PUB-01 a PUB-05 + T-4-01 + T-4-02
- [x] `src/publish/meta-client.test.ts` — 10 testes com mock de fetch para Meta Graph API
- [x] `src/publish/error-classifier.test.ts` — 23 testes de classificação de erros fatais/transitórios
- [x] `vitest.config.ts` — configurado com suporte a mocks ESM (vi.hoisted)

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Imagem aparece publicada no Instagram do cliente | PUB-01 | Requer conta Instagram Business real e token válido | Disparar publish-task com payload de imagem real → verificar perfil Instagram no browser |
| Carrossel visível com todos os slides | PUB-02 | Requer conta real | Disparar com array de imagens → verificar no perfil |
| Reel aparece na aba Reels | PUB-03 | Requer conta real + vídeo aprovado pela Meta | Disparar com vídeo gerado em Phase 3 → verificar aba Reels |
| Retry automático publica na 2ª tentativa | PUB-04 | Requer simular falha de API (staging ou conta de teste) | Induzir erro 5xx (configurar URL errada temporariamente) → confirmar que Trigger.dev reexecuta |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or Wave 0 dependencies
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references
- [x] No watch-mode flags
- [x] Feedback latency < 20s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** ✅ 2026-04-14

---

## Validation Audit 2026-04-14

| Metric | Count |
|--------|-------|
| Gaps found | 0 |
| Resolved | 5 |
| Escalated | 0 |
| Tests verified green | 53 (20 publish-task + 10 meta-client + 23 error-classifier) |
| Total suite | 114/114 ✅ |
