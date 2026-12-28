---
status: complete
task: T1 (wave 1)
claim: quick-kayinleong-113
---

## Goal
Bedroom-aware search core, the type contract and bracket-alias name lookup, so "3 bedroom under RM1m around Damansara" returns the truth (gate 'bedrooms', closest Royal Suites M2 at RM2.4mil, labelled no-price group).

## Changes Made
- `src/inventory/bedrooms.ts` (NEW) — pure `parseBedroomRange`, `bedroomsText`, `bedroomFit` and the `BedroomRange` / `BedroomLayout` / `BedroomFit` types. D2 (exact count), D3 (only `soldOut: true` is sold out), D4 (fit statuses), D7 (range text; amended "+1" regex `/\d\s*\+\s*1|\bbed(?:room)?s?\s*\+\s*1\b/i`, only the max layout decides the "+1", "1+1" is still 1 bedroom).
- `src/inventory/bedrooms.test.ts` (NEW) — 27 pure tests; DC-like text is "1–3+1" (the plan's "known limitation" test is dropped).
- `src/inventory/search.ts`
  - :260 `NoMatchGate` gains 'bedrooms'; :276 `ProjectAlternative` (4 kinds); :287 `SoldOutForBedrooms`; :295 `SearchResult` gains `alternatives` / `noPrice` / `soldOutForBedrooms` on found, `noPrice` / `soldOutForBedrooms` on no_match; :442/:445 `MAX_NO_PRICE`, `MAX_SOLD_OUT_NOTES`; `ProjectMatch.bedroomsText` / `bedroomLayout`; re-exports of the bedroom helpers (top of file).
  - :1359 price gate (D6): an in-area project with no price of any kind goes to a no-price pool when `priceMax` is set (to the sold-out pool when its N-bed layouts are sold out, dropped when N-bed is not offered). A nearby unpriced project is still dropped (quick-106). `projectMatchesPrice` / `projectPriceRange` untouched.
  - :1406 BEDROOM gate (D2, D4) via `bedroomPlacement` (:1625), the single encoding of the D4 table; empties to gate 'bedrooms'.
  - :1591 `bedroomContext` — memoised per-search `bedroomFit`; the project from price is passed only when it is not a psf estimate (I7).
  - :1662 `toProjectMatch` — `bedroomsText` on every entry, `bedroomLayout` (D4), `matchedCriteria.bedrooms` only when the fit is available, `matchedCriteria.priceMax` from the layout price else the stated price, never for closest / noPrice (I3, I4).
  - :1788 `withAlternatives` + :1810 `buildExtras` — one shared builder for the no_match and found paths. closest_bedrooms (D1 in-area only, D5 cheapest layout first, no 30% cap, cap 3, income ceiling on the layout price), over_budget only without bedrooms, other_area with the bedroom rule and gate 'bedrooms', noPrice (heat then relevance, cap 5), sold-out notes (cap 5). No embed call when nothing but sold-out notes (or nothing) is offered (I1).
  - Found path attaches closest_bedrooms (only when every match is `nearby`, I2), noPrice and the notes, reusing the query vector.
  - :2227 `nameAliasKeys` + :2257 `findProjectIdByName` — tier 1 unchanged (>=2 hits = null, tier 2 never runs); tier 2 bracket aliases (alias keys under 6 chars dropped, no ":" / "@" split, unique-hit rule), still one `select('name')` read. D8.
  - Header / GROUNDING / PRICE GATE / RANK ORDER comments updated.
- `src/inventory/search.test.ts` — new describes "quick-kayinleong-113 ... bedrooms are a filter" (:2261, 12 tests incl. the owner's case, DC never a row, Majestic never closest, sold-out notes, I2 found arm, other_area bedroom rule, no-budget column) and "findProjectIdByName resolves bracket aliases" (:2640, 9 tests). The mock gains `select` + hoisted `mockNamesGet`. The 5 named tests are rewritten on purpose (D4/D6), each saying why; one new test pins that a floor-only search still admits an unpriced project.
- `src/agents/finder/schema.ts:338-362` — `alternative` enum widened to 4 kinds; new optional SERVER-computed keys `bedroomsText`, `bedroomPriceRM`, `bedroomLayoutLabel`, `bedroomCount`, `noPriceReason` (20 -> 25 keys).
- `src/agents/finder/tools.test.ts:193` — only the allowlist test: "twenty-five intended keys", five keys added, the three `not.toContain` assertions kept.

## Verification
- `npx vitest run src/inventory/ src/agents/finder/ "app/[lang]/chat/"`: 32 files, 963 passed, 26 skipped, **1 failed** (see Blockers). Baseline was 31 files, 916 passed, 26 skipped.
- `npx tsc --noEmit`: exit 0, no output. `src/agents/finder/tools.ts` compiles UNCHANGED after the enum widening.
- `npx eslint` on the six files: 0 errors, 18 warnings, all of the pre-existing `_args` / `_opts` kind in old test code (none from new code).
- Grep gates: `bedrooms.ts` present; non-comment `closest_bedrooms` count in search.ts = 8 (>=1); `soldOutForBedrooms` = 6 (>=1); `'closest_bedrooms'` in schema.ts = 1 (>=1).
- Full suite `npx vitest run`: 95 files (93 passed, 4 skipped, 2 failed); 1966 passed, 223 skipped, 1 failed test; 1 failed file is `tests/finder-corpus-gates.test.ts` (ENOENT on the gitignored `projects.inventory.json`, known pre-existing). The only other failure is the Cheras test below.
- A scratch copy of the suite with the one-line fix below (since deleted) passed 112/112.

## Regression
- Callers of `searchProjects`: `src/agents/finder/tools.ts` (compiles, not edited), `src/inventory/index.ts`, finder/project-detail tests (all green). `findProjectIdByName`: `tools.ts` only; tier 1 behaviour unchanged, so the existing project-detail tests pass unmodified.
- Searches WITHOUT `bedrooms` are unchanged except the intended D6 move (in-area unpriced + `priceMax` -> noPrice). Every quick-110 / 111 / 112 test passes unmodified, including "nothing to offer leaves the refusal exactly as before" (no embed call).
- Tests changed: only the 5 named (D2 admitted, D2 unpriced survivor, "bedrooms is echoed ONLY", UAT N2, quick-106 REPORTED CASE) plus the tools.test.ts allowlist. No other existing test was edited.
- `projectMatchesPrice` / `projectPriceRange` / `projectTopPrice` untouched (corpus gates and D6).

## Blockers
**One existing test, not in the plan's list of 5, now fails and was NOT edited (per instructions):**
`src/inventory/search.test.ts:681` — "quick-kayinleong-050: locationPref is a hard filter > a Cheras query DOES return the Cheras project when one exists". It searches `bedrooms: 2`, priceMax 800k, 'Cheras, KL' against `proj-active-b` (a 4-bedroom minimum, no layouts, RM620k) and expects it as a match. Under locked D2/D4 a project whose minimum is 4 bedrooms is `not_offered` for a 2-bed request, so the result is now a no_match gate 'bedrooms'. The test predates bedrooms as a filter (its intent is "the Cheras project is returned"). Recommended minimal fix, verified on a scratch copy: in that one test call `searchProjects({ ...CHERAS_QUERY, bedrooms: 4 })` (project bedrooms 4 === 4 -> available at the project from price RM620k <= RM800k -> match). Needs the orchestrator's/owner's OK.

Discretion calls to be aware of (nothing else deviates from the plan):
- `closest_bedrooms` requires a fit with a priced layout; a project that is N-bed only by its project minimum (no layouts) and over budget is not offered as closest (there is no layout to show).
- Sold-out notes are not restricted to in-area projects (as the plan wrote it); they are capped at 5 and deduped.
- Exported type shapes match the plan's interfaces block exactly (ProjectAlternative, SoldOutForBedrooms, SearchResult, BedroomFit / BedroomLayout / BedroomRange, 5 schema keys). `bedroomFit`'s `layout` is the same object as `alternative.layout` / `bedroomLayout`.
