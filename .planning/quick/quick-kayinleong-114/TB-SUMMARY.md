---
status: complete
---

## Goal
Fix /en/inventory (RSC to Client serialization error) and make a flagged-conversation click open that conversation.

## Changes Made
- `app/[lang]/(admin)/inventory/serialize-project.ts` (new) — pure `serializeProjectData`: drops `embedding`, deep-converts Timestamp-likes (`toDate()`) to `Date`, drops other non-plain instances, keeps `vpDate` a `Date|null`. Exports `ClientProjectData`.
- `app/[lang]/(admin)/inventory/serialize-project.test.ts` (new) — 8 tests: fake Timestamp/VectorValue/DocumentReference, nested `unitTypes` Timestamp, plain-prototype walk, `structuredClone`, no input mutation.
- `app/[lang]/(admin)/inventory/page.tsx:30,80,93` — uses the helper (old local `toDate` removed); `listProjects` failure now `console.error` (name/message only) before the empty-list fallback. Admin gate untouched.
- `app/[lang]/(admin)/inventory/project-list.tsx:35,48` — `SerializableProjectWithId.data` is now `ClientProjectData` (no `embedding`, no Timestamp).
- `app/[lang]/(admin)/conversations/initial-cid.ts` (+ `.test.ts`) (new) — `parseInitialCid`: single string, non-empty, <=200 chars, `[A-Za-z0-9_-]`, else null.
- `app/[lang]/(admin)/conversations/page.tsx:23-28,39,70,81` — accepts and awaits `searchParams`, validates `cid`, passes `initialCid`.
- `app/[lang]/(admin)/conversations/conversation-viewer.tsx:61,88,160-167` — `initialCid` prop; a mount effect (ref-guarded against StrictMode double run) calls the existing `openConversation`, so the same admin-gated audited action and thread error path apply.
- `app/[lang]/(coach)/flags/conversation-link.ts` (+ `.test.ts`) (new) — `flagConversationHref(lang, cid, isAdmin)`: link for admin, null for coach.
- `app/[lang]/(coach)/flags/flag-queue.tsx:60,90,181` — admin gets the Link; coach gets plain text; `isAdmin` prop now used.

## Root cause confirmed
1. Inventory: as diagnosed. Only `vpDate` was converted; `clientWorkbookImportedAt` (Timestamp), `embedding` (VectorValue/number[]) and possible nested Timestamps in `unitTypes` crossed to the client. No other cause found in project-list/project-form/collateral-form/import-form (they receive only the serialized list or no data). Type check: `ProjectDoc` has `clientWorkbookImportedAt?: Date | FieldValue`, `embedding: number[]`.
2. Flags: as diagnosed. The page ignored `searchParams` and the viewer only opened from its own search results. Extra finding: the link was shown to senior coaches too, but `/conversations` redirects non-admins Home. Now plain text for them.

## Verification
- `npx vitest run` on the three dirs: 4 files, 19 tests passed.
- `npx vitest run app/`: 37 files, 568 tests passed.
- `npx tsc --noEmit`: only 3 errors, all in `.next/types/validator.ts` for the deleted erasure / integrations / pdpa-settings pages (sibling, not mine; stale generated types). None in my files.
- `npx eslint` on all changed/added files: 0 errors. 1 pre-existing warning (`_lang` unused in conversation-viewer.tsx:88, not introduced by me).
- Vitest only includes `.ts` tests in a node environment, so there is no component render test for flag-queue; the admin-link vs coach-plain-text rule is tested via the extracted `flagConversationHref`.
- Not run: browser/live check (no live data allowed).

## Regression
- Inventory: ProjectList/ProjectForm read `name,status,priceValue,tenure,bedrooms,locationText,description,vpStatus,vpDate,bumiQuota,foreignEligible` — all preserved; `vpDate instanceof Date` still true. `listProjects`/crud/actions untouched.
- Conversations: search/open/flag paths unchanged; `initialCid` defaults to null so a plain `/conversations` behaves as before. Existing `actions.test.ts` unmodified and green.
- Flags: row actions, pagination, dismiss dialog unchanged. No existing test modified.

## Blockers
None. No i18n keys needed (no new copy). Note: `.next` stale types will clear on the next `next build`/dev run.
