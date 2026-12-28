---
status: complete
claim: quick-kayinleong-116
executor: E1
scope: /en/inventory
---

## Goal
Remove "Import via CSV" from /inventory, open edit and collateral in a right-side slide-out panel, show what is already ingested for a project (collateral links and KB documents) before the add form, and add sorting and filters to the project table.

## Changes Made
- `app/[lang]/(admin)/inventory/import-form.tsx` — removed (`git rm`, staged).
- `app/[lang]/(admin)/inventory/page.tsx` — CSV section and `ImportForm` import removed; header comment updated.
- `app/[lang]/(admin)/inventory/actions.ts:171-192` — new `loadProjectLibraryAction(projectId)`; `importProjectsAction` and the `created`/`errors` result fields removed (no other caller; grep clean). New `ProjectLibraryResult` type at `:73`.
- `src/inventory/project-library.ts` (new) — admin-gated `readProjectLibrary`, plus pure `groupCollateral`, `selectProjectKbDocs`, `kbDocBelongsToProject`, `webUrl`.
- `app/[lang]/(admin)/inventory/project-panel.tsx` (new) — `Sheet` (full width on phones, 640px from `sm`), title = project name, Details and Collateral tabs, each tab scrolls inside.
- `app/[lang]/(admin)/inventory/collateral-panel.tsx` (new) — loads the library when the tab opens; lists collateral links by type (deduplicated, count, new tab, `rel="noopener noreferrer"`, first 8 per type then "Show all"), then the project's KB documents (title, language, status, version, link to `/${lang}/kb/${id}`), then an "Add collateral" button that opens the existing form. Loading, empty and error (with retry) states.
- `app/[lang]/(admin)/inventory/project-list.tsx` — sortable headers (Name, Status, Price, Beds; `aria-sort`, indicator), filters (Status, Tenure, Bedrooms, Price band) next to the name search, "N of 93 projects" + "Clear filters" when filtered, name click / Edit / Collateral open the panel, Hide/Unhide kept in the row. Everything runs before pagination and resets to page 1. Price 0 shows "—" and tenure "" shows "—". A sort select + direction button is shown below `lg` (where Beds is hidden). Hide/Unhide and save now use `router.refresh()` instead of `window.location.reload()` so search, filters, sort and page survive.
- `app/[lang]/(admin)/inventory/list-view.ts` (new) — pure filter/sort/tenure-normalise/price-band logic, reusing `filterBySearch` from `_lib/list-search.ts`.
- `app/[lang]/(admin)/inventory/link-label.ts` (new) — short label for a collateral link (file name, else host).
- `app/[lang]/(admin)/inventory/project-form.tsx` — new `embedded` prop (no card frame/heading inside the panel), unique field ids via `useId` (the add form and the panel can be mounted together), 2-column rows now `grid-cols-1 sm:grid-cols-2`. Same fields, validation and action.
- `app/[lang]/(admin)/inventory/collateral-form.tsx` — dead `existing` chip list removed (the panel list replaces it), `embedded` and `onAttached` props, `grid-cols-1 sm:grid-cols-2`.
- Tests added: `list-view.test.ts` (20), `link-label.test.ts` (4), `src/inventory/project-library.test.ts` (13).
- i18n (via the locked helper, patches in the scratchpad `i18n-E1-1.json`, `i18n-E1-2.json`), en/ms/zh.

## Verification
- `npx vitest run "app/[lang]/(admin)/inventory" "app/[lang]/_lib" src/inventory src/i18n`: 17 files, 494 passed, 26 skipped, 0 failed.
- `npx tsc --noEmit`: no errors in my files. The only errors are `src/agents/reply/reply.test.ts` (4, `leadId` / arity), which is sibling E3's area, not mine.
- `npx eslint "app/[lang]/(admin)/inventory" src/inventory/project-library.ts src/inventory/project-library.test.ts`: clean.
- en/ms/zh key parity: 0 mismatches (the existing `_note` / `_review` keys exist only in ms/zh at HEAD, not mine). Every `t('…')` in the inventory components resolves.
- Live read-only check (tsx, Server Action core function, `--env-file=.env`): 93 projects. Tenures normalise to freehold / leasehold / unknown. 26 have price 0 and 30 have beds 0 (shown as "—", match only "Any"). `readProjectLibrary` on 6 projects, 651 ms in total: 18 Madge Uthant 147 distinct links and 7 KB docs; Aetas Damansara 534 links and 1 KB doc; Aetas Seputeh 569 links and 17 KB docs. Collateral types seen: project-info, whatsapp-media, drive, reels, fb-ads, drone-footage, teaser and others (non-standard types are shown as plain words).

## Regression
- Add project (collapsed AddPanel), edit, collateral create, hide/unhide, name search, pagination: code paths kept; no other file imports `ProjectForm`, `CollateralForm`, `ProjectList` or the inventory actions (grep).
- Core import code in `src/inventory/import.ts` untouched. Gates and Firestore rules untouched. `projectDetail` / Finder untouched (the KB matching rule is a copy of `kbDocBelongsToProject`, not an import, so the Finder bundle is not pulled into the admin action).
- Edit saves now close the panel and `router.refresh()` rather than a full reload.

## Blockers
- No browser check: no browser tool was available to me, so the layout at 375/768/1024/1280 and the panel animation were not looked at. The responsive rules follow the 115 breakpoints in the code, but someone should open /en/inventory at 375px.
- Interpretation: "controls are full width on phones" is implemented as a 2-column grid (search and sort span both columns) to keep the list above the fold; say so if you want one per row.
- Duplicate collateral is deduplicated in the panel only; the data cleanup itself is E4's script. Hundreds of WhatsApp media links per project remain visible behind "Show all".
- The KB link between a project and its documents is by name (category or title subject), because `kbDocs` has no `projectId`. A document whose title/category does not exactly match the project name will not be listed.
- `inventory.fieldVpDate` was already unused before this task; left alone.
