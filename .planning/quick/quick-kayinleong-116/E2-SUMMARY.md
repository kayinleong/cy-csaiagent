---
status: complete
executor: E2
claim: quick-kayinleong-116
---

## Goal
Remove the WhatsApp import, cohorts and leads admin pages, and the cohort UI everywhere else. No data writes (E4 owns the data).

## Changes Made
Deleted with `git rm` (10 files, staged):
- `app/[lang]/(admin)/whatsapp-import/{actions.ts,page.tsx,whatsapp-import-form.tsx}`
- `app/[lang]/(admin)/cohorts/{actions.ts,cohort-management.tsx,page.tsx}`
- `app/[lang]/(admin)/leads/{actions.ts,actions.test.ts,lead-management.tsx,page.tsx}`

Edited:
- `app/[lang]/_components/app-sidebar-nav.ts`: removed the `whatsappImport`, `cohorts` and `leads` nav items, their types and unused icons; section comments now say "Agents".
- `app/[lang]/_components/app-sidebar-nav.test.ts:99`: new test that no role sees the three items or any href to them. Removed `cohorts` from the Phase-7 key list.
- `app/[lang]/_components/app-sidebar.tsx`: comment.
- `src/dashboard/queries.ts`: removed `AgentProfile.cohortId`. `getOrgDaysToFirstClose()` no longer takes a cohort filter (it is an org-wide value, and the usage page already called it without one).
- `src/firebase/collections.ts`: removed `CohortDoc`, `cohortConverter`, `cohortsRef` and `AgentProfileDoc.cohortId`. Nothing referenced them any more. `leadsRef` and `leadContextRef` are untouched.
- `src/firebase/__tests__/rules.test.ts` (about :1828-1862): the type-compat test no longer uses `cohortId`. The cohorts rule tests are kept, because `firestore.rules` still has the block.
- `scripts/ci-guards.test.ts:~59`: dropped the cohorts glob from Guard 1. Guard 3 is kept.
- `src/firebase/client.ts`: comments about the removed page.
- `usage-dashboard.tsx`, `users/{page,actions,add-user-form}`, `model-config/*`, `audit-log/page.tsx`, `coach-assignment/page.tsx`, `conversations/actions.ts`, `debug-trigger.ts` and `users/ratelimit-actions.test.ts`: stale comment pointers to the deleted pages only.
- i18n, through the locked helper (patch at `/private/tmp/claude-502/s/016581270601/scratchpad/i18n-E2-1.json`):
  - deleted `nav.whatsappImport`, `nav.cohorts`, `nav.leads`, and the namespaces `adminCohorts`, `adminWhatsapp` and `adminLeads`;
  - changed `nav.sectionAgents` to "Agents" / "Ejen" / "代理";
  - changed `adminUsage.daysToCloseEmpty` to drop the word "cohort".

No API route was tied only to these pages. Home quick links and `proxy.ts` had no references.

## Verification
- `npx next typegen`, then `npx tsc --noEmit`: the only error is `app/[lang]/(admin)/inventory/page.tsx(33,28)`, missing `./import-form`. That is sibling E1 mid-work, not mine. It was clean before E1's change.
- `npx vitest run app/ src/dashboard src/i18n tests/ scripts/ci-guards.test.ts src/firebase`: 52 files passed, 692 tests passed, 180 skipped. The single failing suite is `tests/finder-corpus-gates.test.ts` (ENOENT on `projects.inventory.json`, expected).
- ESLint on every changed file: 0 problems.
- i18n parity: en, ms and zh have identical real key sets. ms and zh carry two top-level `_note` and `_review` meta keys that en lacks; that was true at HEAD too.
- Final greps: only intended leftovers remain (below).

## Regression
- `getOrgDaysToFirstClose` has one caller (`usage/page.tsx`), which already passed no arguments. The days-to-first-close panel stays, as an org-wide value.
- `AgentProfile.cohortId` was read nowhere (the agent profile badge was removed in 114).
- Nothing outside the deleted pages imported `cohorts/actions` or `leads/actions`.
- `src/whatsapp/parse.ts` is kept: `scripts/ingest-whatsapp-archives.ts` imports it.
- `jszip` is still used by the KB PPTX extraction and scripts.
- The audit-log viewer keeps the historical `cohort-*` and `lead-*` action labels, so old rows still render.

## Leftovers (intended)
- Audit-log labels for `cohort-create/update/delete`, `lead-*` and targets `cohorts` and `leads`: `audit-log/labels.ts`, `audit-log-viewer.tsx`, and i18n `adminAuditLog.actionLabels.*` and `targetLabels.*`.
- `app/[lang]/_components/debug-collections.ts` still lists `cohorts` and `leads`. The "Clear all data" debug list mirrors the collections that still exist in rules.
- `firestore.rules` and `firestore.indexes.json`: not touched. Now-unused rules: `match /cohorts`. The leads and leadContext rules were also left alone. `firestore.indexes.json` has no cohort, leads or leadContext entries, so nothing is unused there.
- `src/firebase/client.ts` `getClientStorage` now has no caller. It is left in place.
- Comment-only mentions of the deleted pages in `app-sidebar-nav.ts:123` and `users/*`.

## Reported, not edited (sibling or out of scope)
- `agentProfile.tileActiveLeads` (i18n) and `adminConversations.colLead`: lead wording in the agent profile and conversations viewer. These belong with E3's lead removal.
- The chat lead files (`app/[lang]/chat/lead-*`, `app/api/chat/route.ts` `writeLeadSlot`) are E3's.

## Blockers
None.
