---
phase: 4
slug: publica-o
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-04-13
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
| 4-01-01 | 01 | 1 | PUB-01 | T-4-01 | Token nunca aparece em logs | unit | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` | ❌ W0 | ⬜ pending |
| 4-01-02 | 01 | 1 | PUB-02 | T-4-01 | Multi-step carousel isolado de erro parcial | unit | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` | ❌ W0 | ⬜ pending |
| 4-01-03 | 01 | 1 | PUB-03 | T-4-02 | Poll status com timeout definido | unit | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` | ❌ W0 | ⬜ pending |
| 4-01-04 | 01 | 1 | PUB-04 | T-4-03 | Erros fatais não retentados (AbortTaskRunError) | unit | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` | ❌ W0 | ⬜ pending |
| 4-01-05 | 01 | 1 | PUB-05 | — | Log de status gravado independente de sucesso/falha | unit | `npx vitest run --reporter=verbose src/trigger/publish-task.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `src/trigger/__tests__/publish-task.test.ts` — stubs para PUB-01 a PUB-05
- [ ] `src/trigger/__tests__/meta-client.test.ts` — mock da Meta Graph API
- [ ] `vitest.config.ts` — se não existir, configurar com suporte a mocks ESM

*Se vitest já estiver configurado das fases anteriores, apenas criar os arquivos de teste.*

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

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 20s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
