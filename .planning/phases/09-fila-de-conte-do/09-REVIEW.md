---
phase: 09-fila-de-conte-do
reviewed: 2026-04-20T01:00:00Z
depth: standard
files_reviewed: 2
files_reviewed_list:
  - web/components/publication-card.tsx
  - web/app/(dashboard)/actions.ts
findings:
  critical: 1
  warning: 2
  info: 1
  total: 4
status: issues_found
---

# Phase 09: Code Review Report (Gap Closure — Round 2)

**Reviewed:** 2026-04-20T01:00:00Z
**Depth:** standard
**Files Reviewed:** 2 (gap closure files only)
**Status:** issues_found

## Scope

This review covers only the two gap-closure files changed after the initial phase-09 review:

- `web/components/publication-card.tsx` — `useOptimistic` updater function added (was CR-03)
- `web/app/(dashboard)/actions.ts` — `requestRegeneration` replaced non-atomic SELECT+UPDATE with conditional atomic UPDATE using `WHERE lt(counter, limit)` + `.returning()` (was CR-01)

The previous critical finding CR-02 (`AlertDialogTrigger` span/click regression) and warnings WR-01 through WR-05 were identified in the prior review of the full 11-file set and are not re-evaluated here.

---

## Summary

**CR-03 (`useOptimistic` updater):** Correctly and completely fixed. The updater function is present with correct type parameters.

**CR-01 (`requestRegeneration` race condition):** The counter-level race condition is correctly addressed — PostgreSQL serializes the two concurrent UPDATE statements at the row level, so no two requests can both see `counter < limit` and both succeed. However, the fix introduces a partial-failure gap (counter incremented but publication status not updated if step 3 fails), and a pre-existing latent bug with `Infinity` as a PostgreSQL integer value is exposed but not resolved. One new critical issue is identified.

---

## Critical Issues

### CR-01: `requestRegeneration` — `Infinity` limit serialized as PostgreSQL integer causes runtime crash for `agency` plan

**File:** `web/app/(dashboard)/actions.ts:146,176`

**Issue:** `PLAN_LIMITS['agency']` is `Infinity` (a JavaScript floating-point special value). When `DEFAULT_PLAN` resolves to `'agency'` — or when Phase 11 billing integration wires up a real plan lookup — the expression `lt(socialAccounts.regenerationsUsedThisMonth, limit)` passes `Infinity` to Drizzle ORM as a query parameter. Drizzle binds it to the PostgreSQL `integer` column as the literal value, and PostgreSQL's wire protocol for `integer` does not support `Infinity`. The query throws a serialization error at runtime:

```
error: invalid input syntax for type integer: "Infinity"
```

Every `agency`-plan user who attempts to regenerate content receives a 500-level error with the generic message `'Erro desconhecido'`, burning no quota but being unable to regenerate at all.

The bug is latent today because `DEFAULT_PLAN` is hardcoded to `'starter'`, but it is a correctness defect in the code as written and will surface at Phase 11.

**Fix:** Guard the `lt` clause so it is only applied when the limit is finite:

```typescript
const updated = await db
  .update(socialAccounts)
  .set({ regenerationsUsedThisMonth: sql`${socialAccounts.regenerationsUsedThisMonth} + 1` })
  .where(
    and(
      eq(socialAccounts.id, pub.socialAccountId),
      eq(socialAccounts.userId, userId),
      // Only enforce the numeric limit when the plan has a finite quota.
      // Infinity means unlimited — skip the lt() guard entirely.
      limit === Infinity
        ? undefined
        : lt(socialAccounts.regenerationsUsedThisMonth, limit)
    )
  )
  .returning({ regenerationsUsedThisMonth: socialAccounts.regenerationsUsedThisMonth });
```

Note: Drizzle's `and()` ignores `undefined` conditions, so passing `undefined` when unlimited correctly removes the WHERE clause fragment.

---

## Warnings

### WR-01: Counter increment and publication status update are not atomic — partial failure leaves inconsistent state

**File:** `web/app/(dashboard)/actions.ts:169-193`

**Issue:** The new implementation correctly serializes concurrent counter increments at the database level. However, steps 2 and 3 remain in separate statements outside any transaction:

```
Step 2: UPDATE social_accounts SET counter = counter + 1  ← succeeds, counter consumed
Step 3: UPDATE publications SET status = 'pending'        ← can fail independently
```

If step 3 fails (network interruption, Postgres write timeout, process crash), the user's regeneration quota is decremented but the publication is never set to `pending`. The user sees the card remain in its previous state after the spinner clears, loses one quota slot with no visible content change, and receives the generic `'Erro desconhecido'` message on the next attempt (or no error at all if the action returns `success: true` before step 3's exception propagates — the current `try/catch` wraps both, so the error is caught and returned, but the counter decrement is already committed).

**Fix:** Wrap steps 2 and 3 in a single transaction. Because the conditional reset (step 1) is idempotent and only updates if the month has rolled over, it can remain outside or inside the transaction without changing correctness:

```typescript
const result = await db.transaction(async (tx) => {
  const updated = await tx
    .update(socialAccounts)
    .set({ regenerationsUsedThisMonth: sql`${socialAccounts.regenerationsUsedThisMonth} + 1` })
    .where(
      and(
        eq(socialAccounts.id, pub.socialAccountId),
        eq(socialAccounts.userId, userId),
        limit === Infinity ? undefined : lt(socialAccounts.regenerationsUsedThisMonth, limit)
      )
    )
    .returning({ regenerationsUsedThisMonth: socialAccounts.regenerationsUsedThisMonth });

  if (updated.length === 0) return null; // limit reached — tx auto-commits, no changes

  await tx
    .update(publications)
    .set({ status: 'pending', updatedAt: new Date() })
    .where(eq(publications.id, publicationId));

  return updated[0]!;
});

if (!result) {
  return { success: false, error: 'Limite de gerações atingido para este mês', limitReached: true };
}
return { success: true, used: result.regenerationsUsedThisMonth, limit };
```

---

### WR-02: `handleApprove` rollback `updateOptimistic` call remains dead code

**File:** `web/components/publication-card.tsx:138-139`

**Issue:** Now that `useOptimistic` is correctly initialized with an updater function, the automatic revert behavior on transition completion is fully active. The explicit rollback call in the failure branch:

```typescript
if (!result.success) {
  updateOptimistic({ status: optimistic.status, caption: optimistic.caption }); // still dead
  setActionError(result.error);
}
```

still has no effect. When the `startTransition` callback completes (whether successfully or not), React discards all pending optimistic state and reverts to the committed state automatically. The explicit `updateOptimistic` call fires after the transition has already settled. The comment or intent here is misleading to future maintainers.

**Fix:** Remove the redundant call:

```typescript
if (!result.success) {
  // useOptimistic reverts automatically when the transition completes.
  setActionError(result.error);
}
```

---

## Info

### IN-01: `useOptimistic` fix is correct — verification note

**File:** `web/components/publication-card.tsx:83-86`

**Issue:** None — this is a verification note. The CR-03 fix is correctly applied:

```typescript
const [optimistic, updateOptimistic] = useOptimistic<OptimisticState, OptimisticState>(
  { status: publication.status as PublicationStatus, caption: publication.caption },
  (_currentState: OptimisticState, nextState: OptimisticState): OptimisticState => nextState
);
```

Both the second type parameter `OptimisticState` (the action type) and the updater function are present. The updater correctly replaces current state with the dispatched next state, which matches all call sites (`updateOptimistic({ status: ..., caption: ... })`). The TypeScript signature is sound. No issues found with this fix.

---

_Reviewed: 2026-04-20T01:00:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
