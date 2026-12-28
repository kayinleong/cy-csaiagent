# Claim: quick-kayinleong-114
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-114 (from origin/main 35aa6cd; independent of the unmerged quick-kayinleong-113)
- started: 2026-12-28
- status: done
- summary: Admin cleanup the owner asked for on 2026-12-28:
  1. Remove the unfinished admin pages /en/erasure, /en/pdpa-settings and /en/integrations: the routes and their sidebar entries.
  2. Users: cohort is not required when creating a user, and cohort is no longer shown.
  3. Fix /en/inventory, which is broken.
  4. Clicking a flagged conversation on /en/flags goes nowhere. The row links to /en/conversations?cid=…, which the conversations page ignores.

## What will change

Two parallel executors, each owning its own files. The orchestrator commits one commit per part.

**Part A: remove the three pages and the cohort display**
- **Pages.** `git rm` the route files under `app/[lang]/(admin)/erasure/`, `pdpa-settings/` and `integrations/`. Remove their sidebar entries, the "Integrations" quick link on the home page, and the i18n keys only they used.
- **PDPA engine.** `src/pdpa/*` and the sweep job stay. Only the admin UI goes.
- **Cohort.**
  - Remove the cohort picker from Add user, and `cohortId` from the create-user action.
  - Remove the cohort badge on the agent profile page.
  - Remove the i18n keys only these used.
  - Kept: the Cohorts admin page, cohort analytics and filters, and the data field. Interpretation of "remove cohort from user"; to confirm with the owner.

**Part B: fix /en/inventory and the flagged-conversation link**
- **Inventory.** The page passes whole project docs to a client component. Since the quick-096 import, 85 docs carry a Firestore Timestamp, `clientWorkbookImportedAt`, and many store `embedding` as a VectorValue. Neither is a plain object, so rendering fails.
  - Fix: a pure serializer that drops `embedding`, turns Timestamps into Dates, and drops other class instances.
  - A failure in `listProjects` gets logged instead of silently showing an empty list.
- **Flags.**
  - `/en/flags` rows link to `/en/conversations?cid=…`, but that page ignored `cid`. It now reads and validates `cid`, and the viewer opens that conversation on load.
  - Non-admins (senior coaches), who cannot open `/conversations`, see the id as plain text instead of a dead link.

## What has changed

| Commit | Change |
|---|---|
| `077e04c` | Claim. |
| `e03b6f8` | **Part A: three pages removed and cohort hidden.**<br>Removed `/erasure`, `/pdpa-settings` and `/integrations`: 8 route files, their sidebar entries, the home "Integrations" link, and their i18n namespaces and nav keys in EN, BM and 中文.<br>Add user has no cohort picker, the create action no longer takes `cohortId`, and the agent profile has no cohort badge. The cohort i18n keys are gone.<br>Kept: `src/pdpa/*`, the sweep job, the Cohorts page, cohort analytics and the data field. |
| `a147cd4` | **Part B: inventory and flags.**<br>`serialize-project.ts` (new, 8 tests): the inventory page passes plain data only. A `listProjects` failure is logged.<br>`initial-cid.ts` (new, tests): `/conversations?cid=` opens that conversation.<br>`conversation-link.ts` (new, tests): only admins get the link on `/flags`; senior coaches see plain text. |

The per-part details are in `TA-SUMMARY.md` and `TB-SUMMARY.md`.

## Verification

### Regression report
**What was tested**
- `npx vitest run`: 1923 passed, 223 skipped. The one failure is `tests/finder-corpus-gates.test.ts`, with ENOENT on the gitignored corpus. It failed the same way before this claim.
- `tsc --noEmit`: 0 errors after `next typegen`. The stale `.next/types` still pointed at the deleted pages.
- ESLint on the changed files: 0 errors.
- i18n: en, ms and zh are valid JSON with identical key sets (807 each).
- Live, read-only (`check-inventory-serialize.ts`): 93 projects read.
  - Before: the raw docs carry 85 `clientWorkbookImportedAt` Timestamps plus 27 `vpDate` Timestamps. The old page converted only `vpDate`, so it broke.
  - After `serializeProjectData`: 0 non-plain values, and 0 `structuredClone` failures.

**What passed**
- No link to a removed route remains (grep over `app`, `src` and `proxy.ts`). A new sidebar test checks that no role sees the three removed items.
- `cid` validation, the admin-only link rule and the serializer contract are covered by unit tests.

**What was ruled out, and why**
- PDPA erasure engine and sweep job: untouched. No server code imported the deleted pages.
- `/conversations` without `cid`: unchanged (`initialCid` defaults to null).
- `ProjectList` and `ProjectForm`: they read only fields the serializer keeps. `vpDate instanceof Date` still holds.

**Browser check (2026-12-28, local dev server on this branch, the owner signed in as admin)**
- `/en/inventory` renders: "Projects (93)", the first page of rows, no console errors.
- `/en/flags`: clicking the flagged row opens `/en/conversations?cid=chat-075c90a…`, and the conversation log dialog loads its messages.
- `/en/users`: the list has no cohort column. With role New Agent selected, Add user shows Email, Temporary password, Display name and Role, with no cohort.
- The sidebar has 16 links, none to the removed pages. `/en/erasure`, `/en/pdpa-settings` and `/en/integrations` return 404.

**Side effect to know**
- erasure requests can no longer be filed from the admin UI. The engine and its unused constants (`PDPA_POLICY`, `PDPA_ERASURE_ROUTE`) remain.
