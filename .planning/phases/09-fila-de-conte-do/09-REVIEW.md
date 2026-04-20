---
phase: 09-fila-de-conte-do
reviewed: 2026-04-20T00:00:00Z
depth: standard
files_reviewed: 11
files_reviewed_list:
  - web/app/(dashboard)/actions.ts
  - web/app/api/seed/route.ts
  - web/db/schema.ts
  - web/components/ui/tabs.tsx
  - web/components/ui/textarea.tsx
  - web/components/ui/alert-dialog.tsx
  - web/components/ui/tooltip.tsx
  - web/components/ui/skeleton.tsx
  - web/components/publication-card.tsx
  - web/components/content-queue.tsx
  - web/app/(dashboard)/dashboard/page.tsx
findings:
  critical: 3
  warning: 5
  info: 4
  total: 12
status: issues_found
---

# Phase 09: Code Review Report

**Reviewed:** 2026-04-20T00:00:00Z
**Depth:** standard
**Files Reviewed:** 11
**Status:** issues_found

## Summary

Phase 09 introduces the content queue: three server actions (`updateCaption`, `approvePublication`, `requestRegeneration`), a seed route, custom shadcn/ui primitives (tabs, textarea, alert-dialog, tooltip, skeleton), a `PublicationCard` component with optimistic UI, and a `ContentQueue` tab manager surfaced in the dashboard page.

The server-side authorization model is sound — ownership is validated before every mutation, and Zod input validation is applied where user data enters. The UI component architecture is reasonable and the optimistic-update flow is largely correct.

Three critical issues were identified:

1. A race condition in `requestRegeneration` allows concurrent requests to bypass the monthly quota limit.
2. `AlertDialogTrigger` wraps its child in a `<span>`, making the regeneration confirmation dialog non-openable in normal click interactions.
3. `useOptimistic` is called without its required updater argument, which is an incorrect API usage that can cause runtime failures.

Five warnings cover duplicated plan-limit constants, missing DB-level status validation, seed route concurrency safety, missing keyboard/focus-trap on the alert dialog, and `useOptimistic` rollback dead code.

---

## Critical Issues

### CR-01: Race condition in `requestRegeneration` — quota limit bypassable under concurrency

**File:** `web/app/(dashboard)/actions.ts:168-195`
**Issue:** The quota check and the counter increment are three separate sequential `UPDATE` statements with no transaction or row-level lock. Two concurrent requests (e.g., double-click before the first resolves, or two open tabs) can both read `currentUsed = 0`, both pass `currentUsed >= limit`, and both increment the counter — consuming 2 quota slots when only 1 should be used. For a `starter` plan (limit=3) a race of three simultaneous requests would allow unlimited regenerations.

**Fix:**
```typescript
// Wrap the entire check + reset + increment in a transaction with a row-level lock
try {
  const pub = await getOwnedPublication(publicationId, userId);

  let used = 0;
  let withinLimit = false;

  await db.transaction(async (tx) => {
    const [freshAccount] = await tx
      .select()
      .from(socialAccounts)
      .where(
        and(
          eq(socialAccounts.id, pub.socialAccountId),
          eq(socialAccounts.userId, userId),
        ),
      )
      .for('update') // row-level lock prevents concurrent increments
      .limit(1);

    if (!freshAccount) throw new Error('Conta social não encontrada');

    const plan = DEFAULT_PLAN;
    const limit = PLAN_LIMITS[plan] ?? PLAN_LIMITS['starter']!;
    const monthStart = startOfCurrentMonth();
    const needsReset =
      !freshAccount.regenerationsResetAt ||
      freshAccount.regenerationsResetAt < monthStart;

    used = needsReset ? 0 : freshAccount.regenerationsUsedThisMonth;

    if (used >= limit) {
      throw new Error('LIMIT_REACHED');
    }

    withinLimit = true;

    await tx
      .update(socialAccounts)
      .set({
        regenerationsUsedThisMonth: used + 1,
        ...(needsReset ? { regenerationsResetAt: monthStart } : {}),
      })
      .where(eq(socialAccounts.id, freshAccount.id));

    await tx
      .update(publications)
      .set({ status: 'pending', updatedAt: new Date() })
      .where(eq(publications.id, publicationId));
  });

  return { success: true, used: used + 1, limit: PLAN_LIMITS[DEFAULT_PLAN]! };
} catch (err) {
  if (err instanceof Error && err.message === 'LIMIT_REACHED') {
    return { success: false, error: 'Limite de gerações atingido para este mês', limitReached: true };
  }
  const message = err instanceof Error ? err.message : 'Erro desconhecido';
  return { success: false, error: message };
}
```

---

### CR-02: `AlertDialogTrigger` wraps children in `<span>` — dialog cannot open via button click

**File:** `web/components/ui/alert-dialog.tsx:30-32` and `web/components/publication-card.tsx:325-329`

**Issue:** `AlertDialogTrigger` is implemented as:
```tsx
function AlertDialogTrigger({ children, asChild: _asChild, ...props }) {
  return <span {...props}>{children}</span>
}
```
The caller in `publication-card.tsx` places a `<Button>` inside this trigger:
```tsx
<AlertDialogTrigger onClick={() => setRegenDialogOpen(true)}>
  <Button variant="outline" size="sm" disabled={isPending}>
    <RefreshCw className="size-3 mr-1" />Regenerar
  </Button>
</AlertDialogTrigger>
```
Clicks on the `<Button>` element are handled by the button's own DOM event handler, which does not call `setRegenDialogOpen(true)`. The `<span>`'s `onClick` only fires if the user clicks outside the button but still inside the span padding — practically never. The regeneration dialog will not open for almost all users.

**Fix (two parts):**

Part 1 — Update `AlertDialogTrigger` to render a `<button>` by default (or implement `asChild` cloning):
```tsx
function AlertDialogTrigger({
  children,
  asChild,
  ...props
}: {
  children: React.ReactNode;
  asChild?: boolean;
  onClick?: () => void;
}) {
  if (asChild && React.isValidElement(children)) {
    return React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
      ...props,
      onClick: (e: React.MouseEvent) => {
        props.onClick?.();
        (children as React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }>).props.onClick?.(e);
      },
    });
  }
  return <button type="button" {...props}>{children}</button>;
}
```

Part 2 — Update `publication-card.tsx` to use `asChild`:
```tsx
<AlertDialogTrigger asChild>
  <Button
    variant="outline"
    size="sm"
    disabled={isPending}
    onClick={() => setRegenDialogOpen(true)}
  >
    <RefreshCw className="size-3 mr-1" />Regenerar
  </Button>
</AlertDialogTrigger>
```

---

### CR-03: `useOptimistic` called without the required updater function argument

**File:** `web/components/publication-card.tsx:83-85`

**Issue:** React's `useOptimistic` hook requires two arguments: the initial state and an updater function `(currentState, action) => optimisticState`. The code omits the updater entirely:
```typescript
const [optimistic, updateOptimistic] = useOptimistic<OptimisticState>(
  { status: publication.status as PublicationStatus, caption: publication.caption }
);
```
When `updateOptimistic(newState)` is called, `newState` is passed as the `action` parameter to the (missing) updater. In some React versions this falls through to an identity behavior, but it is an undocumented implementation detail. In React 19 strict mode or future versions this can throw. TypeScript also reports an error here since the second overload of `useOptimistic` requires the updater.

**Fix:**
```typescript
const [optimistic, updateOptimistic] = useOptimistic(
  { status: publication.status as PublicationStatus, caption: publication.caption },
  (_currentState: OptimisticState, nextState: OptimisticState): OptimisticState => nextState,
);
```

---

## Warnings

### WR-01: `PLAN_LIMITS` constant duplicated between `actions.ts` and `dashboard/page.tsx`

**File:** `web/app/(dashboard)/actions.ts:14-19` and `web/app/(dashboard)/dashboard/page.tsx:10-15`

**Issue:** The same `PLAN_LIMITS` object and `DEFAULT_PLAN` string are copy-pasted in two files. If one is updated (e.g., `pro: 15`) the other silently diverges, causing the server to enforce a different limit than the UI displays to the user.

**Fix:** Extract to a shared module:
```typescript
// web/lib/plan-limits.ts
export const PLAN_LIMITS: Record<string, number> = {
  starter: 3,
  pro: 10,
  agency: Infinity,
};
export const DEFAULT_PLAN = 'starter';
```
Then import in both files: `import { PLAN_LIMITS, DEFAULT_PLAN } from '@/lib/plan-limits';`

---

### WR-02: `publications.status` has no database-level constraint — invalid values silently accepted

**File:** `web/db/schema.ts:135`

**Issue:** The column is defined as `text('status').notNull().default('draft')`. `PublicationStatus` is a TypeScript-only union. A direct SQL INSERT, a database migration that populates rows, or a future code path could write an unrecognized status string. In `publication-card.tsx`, `STATUS_LABEL[status]` and `STATUS_VARIANT[status]` return `undefined` for unknown statuses, rendering broken badges silently.

**Fix:** Use `pgEnum` to enforce the constraint at the database level:
```typescript
import { pgEnum } from 'drizzle-orm/pg-core';

export const publicationStatusEnum = pgEnum('publication_status', [
  'draft', 'pending', 'approved', 'published', 'failed',
]);

// In publications table:
status: publicationStatusEnum('status').notNull().default('draft'),
```
This requires a migration but prevents invalid data at the Postgres layer.

---

### WR-03: Seed route has no protection against concurrent duplicate inserts

**File:** `web/app/api/seed/route.ts:38-49` and `line 130`

**Issue:** The duplicate guard (checking if any publication exists for the user) and the actual `db.insert` are not atomic. Two concurrent requests can both pass the guard (`existing.length === 0`) and then both attempt to insert rows with the same primary keys (`seed-${userId}-1` etc.), causing Postgres to throw a unique-constraint violation, which bubbles up as an unhandled 500 error with no user-friendly response.

**Fix:**
```typescript
await db.insert(publications).values(seedPublications).onConflictDoNothing();
```
And wrap in a try/catch to return a clean JSON error response on any remaining failure.

---

### WR-04: `AlertDialogContent` has no `Escape` key handler and no focus trap

**File:** `web/components/ui/alert-dialog.tsx:51-69`

**Issue:** The dialog has `role="alertdialog"` and `aria-modal="true"`, which causes screen readers and ARIA-aware tools to announce it as a modal. However:
- Pressing `Escape` does not close it (only clicking the cancel button or backdrop works).
- Keyboard focus is not trapped inside the dialog — tabbing navigates outside behind the overlay.

Both are required behaviors per ARIA Authoring Practices Guide for modal dialogs.

**Fix:** Add an `Escape` handler on the content div. For focus trapping, use a small effect or a library like `focus-trap-react`:
```tsx
function AlertDialogContent({ className, children, ...props }) {
  const { onClose } = React.useContext(AlertDialogContext);
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <div
        role="alertdialog"
        aria-modal="true"
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
        tabIndex={-1}        // allows programmatic focus
        className={cn("fixed left-[50%] top-[50%] z-50 translate-x-[-50%] translate-y-[-50%] w-full max-w-lg rounded-lg border bg-background p-6 shadow-lg", className)}
        onClick={(e) => e.stopPropagation()}
        {...props}
      >
        {children}
      </div>
    </AlertDialogPortal>
  );
}
```
Use `useEffect` to call `.focus()` on the div ref when the dialog opens.

---

### WR-05: `handleApprove` rollback `updateOptimistic` call is dead code

**File:** `web/components/publication-card.tsx:138-139`

**Issue:**
```typescript
if (!result.success) {
  updateOptimistic({ status: optimistic.status, caption: optimistic.caption }); // dead code
  setActionError(result.error);
}
```
React's `useOptimistic` automatically reverts optimistic state when the enclosing transition completes with a non-optimistic outcome. The explicit `updateOptimistic` call in the failure branch fires after the transition has already settled, so it has no effect. This gives a false impression that rollback is explicitly managed, which could mislead future maintainers into trusting this pattern in contexts where it would not work.

**Fix:** Remove the redundant call:
```typescript
if (!result.success) {
  // useOptimistic reverts automatically on transition completion
  setActionError(result.error);
}
```

---

## Info

### IN-01: `<img>` element instead of `next/image` — misses optimization and lazy loading

**File:** `web/components/publication-card.tsx:177-181`

**Issue:** A plain `<img>` tag is used for publication media previews. Next.js `<Image>` provides automatic format optimization (WebP/AVIF), lazy loading, and blur placeholders with no extra effort.

**Fix:**
```tsx
import Image from 'next/image';
// In the image zone (container already has fixed dimensions):
<Image src={publication.mediaUrl} fill sizes="120px" className="object-cover" alt="Preview do conteúdo" />
```

---

### IN-02: Commented-out placeholder Trigger.dev call left in server action

**File:** `web/app/(dashboard)/actions.ts:197-202`

**Issue:** A block of explanatory comments including a commented-out `await tasks.trigger(...)` line is left in the production server action. This is a standard TODO that would be better tracked as a GitHub issue or project task than inline commented code.

**Fix:** Replace with a single-line `// TODO(Phase 11): trigger pipeline-run task via Trigger.dev` comment.

---

### IN-03: Seed route response `statuses` array does not match actual seed data order

**File:** `web/app/api/seed/route.ts:135`

**Issue:**
```typescript
statuses: ['draft', 'draft', 'pending', 'approved', 'failed'],
```
The actual seed data inserts items in order: draft, pending, draft, approved, failed (item index 2 is `status: 'draft'` not `'pending'`). The response field is incorrect documentation for the endpoint.

**Fix:**
```typescript
statuses: ['draft', 'pending', 'draft', 'approved', 'failed'],
```

---

### IN-04: `TabsContent` unmounts inactive tabs — resets in-progress edit state on tab switch

**File:** `web/components/ui/tabs.tsx:57`

**Issue:**
```typescript
if (ctx.value !== value) return null
```
Inactive tab content is fully unmounted. If a user is mid-edit on a `PublicationCard` (edit mode active, unsaved text), switching to another tab destroys that component's state. On returning to the original tab, the card starts fresh in view mode with the original caption, losing the user's in-progress edits silently.

**Fix:** Preserve component state by hiding instead of unmounting:
```tsx
function TabsContent({ value, children, className }) {
  const ctx = React.useContext(TabsContext);
  return (
    <div
      className={cn("mt-2", className)}
      hidden={ctx.value !== value}
    >
      {children}
    </div>
  );
}
```

---

_Reviewed: 2026-04-20T00:00:00Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
