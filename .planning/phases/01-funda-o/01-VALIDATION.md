---
phase: 1
slug: funda-o
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-04-10
---

# Phase 1 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest (TypeScript-native) — Wave 0 instala |
| **Config file** | `vitest.config.ts` — Wave 0 cria |
| **Quick run command** | `npx vitest run` |
| **Full suite command** | `npx vitest run --coverage` |
| **Estimated runtime** | ~5 seconds |

---

## Sampling Rate

- **After every task commit:** Run `npx vitest run`
- **After every plan wave:** Run `npx vitest run --coverage`
- **Before `/gsd-verify-work`:** Full suite verde + smoke tests FUND-02/FUND-03 verificados manualmente
- **Max feedback latency:** ~5 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 1-01-01 | 01 | 0 | FUND-01 | — | Schema rejeita objeto sem campos obrigatórios | unit | `npx vitest run src/schemas/client-config.test.ts` | ❌ W0 | ⬜ pending |
| 1-01-02 | 01 | 0 | FUND-01 | — | Schema valida objeto completo sem erros | unit | `npx vitest run src/schemas/client-config.test.ts` | ❌ W0 | ⬜ pending |
| 1-01-03 | 01 | 0 | FUND-01 | T-1-04 | accessTokenEnvVar armazena nome da var, não o token | unit | `npx vitest run src/schemas/client-config.test.ts` | ❌ W0 | ⬜ pending |
| 1-01-04 | 01 | 1 | FUND-02 | — | smokeTestTask executa na nuvem sem máquina local | smoke/manual | Deploy + trigger via dashboard | ❌ manual | ⬜ pending |
| 1-01-05 | 01 | 1 | FUND-03 | T-1-01 | Upload R2 retorna URL com status 200 via curl | smoke/manual | `curl -I <url>` após upload | ❌ manual | ⬜ pending |
| 1-01-06 | 01 | 0 | FUND-04 | T-1-01/02 | Nenhuma credencial hardcoded em código ou git history | lint/audit | `git log --all -p \| grep -E "(AKIA\|secret\|password\|token)"` | ❌ W0 script | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `src/schemas/client-config.test.ts` — unit tests para FUND-01 (valida e rejeita schema)
- [ ] `vitest.config.ts` — configuração base do Vitest
- [ ] `package.json` com scripts `"test": "vitest run"` e `"test:watch": "vitest"`
- [ ] `vitest` instalado: `npm install --save-dev vitest`

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| smokeTestTask executa na nuvem sem máquina local | FUND-02 | Requer conta Trigger.dev real + deploy em produção | 1. Deploy via `npx trigger.dev@latest deploy` 2. Acionar via dashboard ou CLI 3. Verificar log no dashboard mostrando execução |
| Arquivo sobe no R2 e URL pública retorna conteúdo via HTTPS | FUND-03 | Requer bucket R2 real com acesso público habilitado | 1. Executar test-r2-task 2. `curl -I <url_retornada>` deve retornar HTTP 200 |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 5s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
