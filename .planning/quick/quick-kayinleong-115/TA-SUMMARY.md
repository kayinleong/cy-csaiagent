---
status: complete
claim: quick-kayinleong-115
executor: A
pages: /kb, /inventory, /whatsapp-import
---

## Goal

Make `/kb` and `/inventory` searchable, collapse their add forms, put their copy and labels in plain words, and make their tables usable at 375px. Check `/whatsapp-import` at 375px.

## Changes Made

- `app/[lang]/_lib/list-search.ts` (new) and `list-search.test.ts` (new, 7 tests) — pure, case-insensitive, all-words text filter (U1, U3). Callers filter before paginating.
- `app/[lang]/_components/add-panel.tsx` (new) — a collapsed "Add …" button. It opens the form in place and reads "Cancel" while open (U2).
- `app/[lang]/(admin)/kb/page.tsx:27,110-119`:
  - subtitle comes from i18n `kb.subtitle` and no longer mentions RAG (U4);
  - the "Add document" h2 is removed and the form sits in an `AddPanel` (U2).
- `app/[lang]/(admin)/kb/kb-doc-list.tsx`:
  - title search `query` state, filtered after pillar and before superseded and pagination (`:134-141`, search box `:277-`, "no match" message) (U1);
  - status labels Published / Draft / Superseded (`:79-90`) (U4);
  - column header "Used by" via `kb.pillarSelectLabel` (U4);
  - Lang / Used by / Version hidden below `md` (`hidden md:table-cell` on th and td), title wraps on phones, table `text-xs md:text-sm` (R4).
- `app/[lang]/(admin)/kb/kb-doc-form.tsx:362,504` — removed "chunked and indexed for RAG retrieval" and "400-token passages … vector retrieval" from the form's helper text (U4).
- `app/[lang]/(admin)/inventory/page.tsx:31,107-113` — the duplicate "Add project" h2 is removed and the form sits in an `AddPanel` (U2).
- `app/[lang]/(admin)/inventory/project-list.tsx`:
  - name search filtered before pagination (`:77`, Input, "no match" message) (U3);
  - Beds shows "—" for 0 or unknown;
  - status labels via the existing `statusActive` / `statusSoldOut` / `statusHidden` keys (U5);
  - Tenure / Beds / Location hidden below `md`; name and price wrap, actions stack on phones, `text-xs md:text-sm` (R4).
- `app/[lang]/(admin)/whatsapp-import/whatsapp-import-form.tsx:565,651` — real 375px problems only. The match/new radio row now wraps (`flex-wrap`), since the two labels total about 350px. The detected group name `dd` gets `break-words`.
- Not changed: `/kb/[docId]` (the edit form is still expanded there), the inventory CSV import, server actions, and the admin gates.

## i18n (applied through the locked helper)

- Added to en, ms and zh:
  - `kb.subtitle`, `kb.searchPlaceholder`, `kb.noMatches`
  - `kb.statusPublished`, `kb.statusDraft`, `kb.statusSuperseded`, `kb.cancel`
  - `inventory.searchPlaceholder`, `inventory.noMatches`
- Removed: none.

## Verification

- `npx vitest run` on kb, inventory, whatsapp-import, `app/[lang]/_lib` and `src/i18n`: 4 files, 25 tests, all passed (including the 7 new ones and i18n parity).
- Catalog parity check: en, ms and zh each have 860 keys, with identical key sets.
- `npx tsc --noEmit`: the only errors are in `app/[lang]/(admin)/usage/agent-emails.test.ts(22)`. That is a sibling's file and not mine. None in my files.
- `npx eslint` on my files: 0 errors. Two pre-existing warnings, unused `_lang` in `project-list.tsx` and unused `lang` in `whatsapp-import-form.tsx`.

## Regression

Code paths touched:

- KB list: pillar tabs, the superseded toggle, bulk move/copy, per-row publish and delete, and pagination. These are unchanged. The search only adds a filter step between them, and page resets to 1 on query change.
- Reply-empty state: untouched logic. The search box is added beside the tabs.
- Inventory list: edit and collateral inline forms, and hide/unhide. These are unchanged. Edit still reads from the unfiltered `projects`.
- Both add forms: same components and props. They are only mounted lazily inside `AddPanel`. Cancel unmounts them and discards typed text.
- `KbDocForm` in edit mode on `/kb/[docId]`: only helper copy changed.
- The three non-`en` locales: all keys added in each.

## Blockers

- None. One caveat: I could not view the pages at 375px. With four columns kept, the inventory table (and the KB table's checkbox, title, status, switch and Delete) may still scroll slightly inside its own box on the narrowest phones. The orchestrator's browser check should confirm. If it does, the next step is to drop the price or status column below `sm`.
- The sibling file `usage/agent-emails.test.ts` currently fails `tsc` with TS7006.
