---
phase: 3
slug: produ-o-de-m-dia
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-04-12
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (já configurado no projeto) |
| **Config file** | vitest.config.ts (Wave 0 cria se ausente) |
| **Quick run command** | `npx vitest run --reporter=verbose` |
| **Full suite command** | `npx vitest run --reporter=verbose` |
| **Estimated runtime** | ~15 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run --reporter=verbose`
- **After every plan wave:** Run `npx vitest run --reporter=verbose`
- **Before `/gsd-verify-work`:** Full suite must be green
- **Max feedback latency:** 15 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 3-01-01 | 01 | 0 | MEDIA-01 | — | N/A | unit | `npx vitest run src/media/image-task.test.ts` | ❌ W0 | ⬜ pending |
| 3-01-02 | 01 | 1 | MEDIA-01 | — | N/A | integration | `npx vitest run src/media/image-task.test.ts` | ❌ W0 | ⬜ pending |
| 3-01-03 | 01 | 1 | MEDIA-02 | — | N/A | unit | `npx vitest run src/media/carousel-task.test.ts` | ❌ W0 | ⬜ pending |
| 3-01-04 | 01 | 2 | MEDIA-02 | — | N/A | integration | `npx vitest run src/media/carousel-task.test.ts` | ❌ W0 | ⬜ pending |
| 3-01-05 | 01 | 2 | MEDIA-03 | — | N/A | unit | `npx vitest run src/media/video-task.test.ts` | ❌ W0 | ⬜ pending |
| 3-01-06 | 01 | 3 | MEDIA-03, MEDIA-04 | — | N/A | integration | `npx vitest run src/media/video-task.test.ts` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `src/media/image-task.test.ts` — stubs para MEDIA-01
- [ ] `src/media/carousel-task.test.ts` — stubs para MEDIA-02
- [ ] `src/media/video-task.test.ts` — stubs para MEDIA-03, MEDIA-04
- [ ] Verificar se `vitest.config.ts` existe; criar se ausente

*Se framework já configurado: apenas os arquivos de test stub são obrigatórios.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| MP4 reproduzível sem corrupção | MEDIA-04 | Requer player de vídeo para confirmar integridade | Baixar o arquivo da URL R2 e reproduzir no VLC/browser |
| Narração em voz audível e sincronizada | MEDIA-03 | Qualidade subjetiva de áudio | Ouvir o MP4 gerado e confirmar que a voz narra o script |
| Imagem PNG visualmente correta | MEDIA-01 | Qualidade visual subjetiva | Abrir a imagem da URL R2 no browser |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 15s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
