---
status: complete
---

## Goal
Remove the unfinished admin pages erasure, pdpa-settings and integrations (UI only), and stop requiring or showing a cohort for users. The PDPA engine, the Cohorts admin page, cohort analytics and the `cohortId` data field stay.

## Changes Made
Deleted (staged with `git rm`, not committed):
- `app/[lang]/(admin)/erasure/{actions.test.ts,actions.ts,erasure-request-form.tsx,erasure-status-list.tsx,page.tsx}`
- `app/[lang]/(admin)/integrations/{integrations-shell.test.ts,page.tsx}`
- `app/[lang]/(admin)/pdpa-settings/page.tsx`

Edited:
- `app/[lang]/_components/app-sidebar-nav.ts:32,40,58,65,178-183,196` — removed the `integrations`, `erasure` and `pdpaSettings` nav items, their union keys and the unused `Plug`, `Trash2` and `ShieldAlert` icon imports.
- `app/[lang]/_components/app-sidebar-nav.test.ts:99-108` — added a test that no role sees the three removed items; `:169,178` — removed `pdpaSettings` from the Phase-7 key list and placement map; header comments and counts updated.
- `app/[lang]/page.tsx:241` — removed the "Integrations" admin quick link.
- `app/[lang]/(admin)/users/add-user-form.tsx:10,30,33,39,53,64,135` — removed the cohort picker, state, `cohorts` prop, `CohortSummary` import and the `cohortId` argument. The component is now `AddUserForm()`.
- `app/[lang]/(admin)/users/page.tsx:17,63,83` — removed the `listCohorts` import and fetch, and the `cohorts` prop.
- `app/[lang]/(admin)/users/actions.ts:27,40-41,73,109,148,155` — removed `cohortId` from `CreateUserInput`, the `agentProfiles` cohort write and the cohort in the audit payload; removed the now-unused `agentProfilesRef` and `TENANT_ID` imports; doc comments updated. Role and claim logic untouched.
- `app/[lang]/(coach)/agents/[uid]/page.tsx:27,101,117` — removed the `cohortsRef` import, the cohort name lookup and the cohort badge.
- `src/i18n/messages/{en,ms,zh}.json` — removed the namespaces `adminErasure`, `adminPdpa` and `integrations`; `nav.erasure`, `nav.integrations` and `nav.pdpaSettings`; `adminUsers.{cohortLabel,cohortPlaceholder,cohortNone,cohortHint,cohortEmptyHint}`; and `agentProfile.cohortBadge`. 69 lines removed from each file.

## Verification
- `npx vitest run app/ src/i18n/ tests/`: 41 files passed, 592 tests passed. 1 suite failed to load, `tests/finder-corpus-gates.test.ts` (ENOENT on the gitignored `projects.inventory.json`). That failure is pre-existing.
- `npx tsc --noEmit`: no errors in source files. The only errors are 3 in the stale, gitignored `.next/types/validator.ts`, which still points at the deleted pages. They clear on the next `next build` or `next dev`.
- `npx eslint` on the 7 changed .ts/.tsx files: clean.
- i18n: all three files are valid JSON and have identical real key sets (807 keys each). `ms` and `zh` carry two extra metadata keys, `_note` and `_review`; that was already the case at HEAD.
- `grep -rn "/erasure\|pdpa-settings\|/integrations" app src proxy.ts`: no link to a removed route remains. The remaining hits are comments only: `sign-out-button.tsx:21`, `src/pdpa/erasure.ts` / `src/pdpa/policy-constants.ts` path comments, and the `src/pdpa/erasure.ts` references in `leads/actions.ts`.

## Regression
- No server-side code imported from the deleted `app/` files. `src/pdpa/*` and `src/jobs/*` are untouched; the sweep, `eraseDataSubject` and the PDPA tests still pass.
- The Cohorts admin page, cohort analytics and filters, and the `cohortId` field in `src/firebase/collections.ts` are untouched.
- The audit-log viewer's "erasure" action label stays, because it labels historical audit rows.
- `role-assignment.tsx` keeps its `capRunErasure` capability label, because it describes the role, not the page.
- Role and claim logic in `createUser` is unchanged.

## Blockers
None. Two leftovers for the orchestrator:
- `src/pdpa/policy-constants.ts` (`PDPA_POLICY`, `PDPA_ERASURE_ROUTE`) is now unused, since the deleted pdpa-settings page was its only consumer. I left it because `src/pdpa/*` was off-limits.
- `proxy.ts` and the `debug-collections.ts` `erasureRequests` collection name needed no change.
