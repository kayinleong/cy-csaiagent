---
claim: quick-kayinleong-117
status: complete
scope: F1-F4 from the live chat checks
---

## Goal
Fix the four faults the live chats found: "2 or 3 bedroom" searched only 2 (F1), the budget floor was ignored when a bedroom layout price was chosen (F2), internal jargon leaked into replies (F3), and a price refusal with only unpriced in-area projects implied stock that does not exist (F4). Every 113 decision (D1-D9) stays. No git writes, no live data writes, no model calls.

## Changes Made

### F1: bedroom ranges
- `src/inventory/bedrooms.ts:1-35` and `:46-70`: new types `BedroomSet {min,max}`, `BedroomBudget`, `BedroomFitOptions`.
- `src/inventory/bedrooms.ts` `bedroomFit(doc, n | BedroomSet, projectFromRM, options?)`: a layout counts when `min <= bedrooms <= max`; the D7 raw range counts when it intersects the set; the project-level fallback is `available` when `min <= project.bedrooms <= max`, `not_offered` above max, `unknown` otherwise. A single number behaves exactly as before.
- `src/inventory/search.ts:149-156` (`ParsedCriteria.bedroomsMax?`), `bedroomContext` (~`:1600`): `bedroomsMax` is honoured only for whole numbers with `bedrooms <= bedroomsMax <= 10`; anything else falls back to the exact match. `BedroomContext` gains `nMax`.
- `src/inventory/search.ts` `toProjectMatch`: `matchedCriteria.bedrooms` claims the chosen layout's count (project source: its stated count; a parsed range claims only for a single-count request).
- `src/inventory/search.ts` `buildExtras`: `closest_bedrooms` uses the same set (through `fitFor`); a `no_price` row names `bedrooms` only for a single count; `SoldOutForBedrooms` gains optional `bedroomsMax`.
- `src/agents/finder/tools.ts:397-416`: `bedroomsMax` in the `searchProjects` tool schema (nullable, optional, description says when to set it); the input is rejected unless `0 <= bedrooms <= bedroomsMax <= 10` in whole numbers (a `.refine` on the object, `path: ['bedroomsMax']`); passed to `searchProjects` as `bedroomsMax ?? null`.
- `src/agents/finder/schema.ts:~101`: `bedroomsMax` added to the criteria-parser `CriteriaSchema` (optional).
- `src/agents/finder/prompt.ts` (Matched Criteria section): "Bedroom ranges" rule.
- `app/[lang]/chat/match-list.tsx:~252`: the "Closest N-bedroom options" heading is used only when every closest row has the same count; mixed counts use the existing generic `closestHeading` (no new copy).

### F2: budget floor on the layout choice
- `src/inventory/bedrooms.ts` `bedroomFit`: each priced available layout has `lo = priceMinRM ?? grossMinRM`, `hi = max(lo, priceMaxRM ?? grossMaxRM ?? lo)`. It fits when `hi >= priceMin` and `lo <= priceMax`. Choice: cheapest fitting layout with `lo >= priceMin`, else the cheapest straddling one. No fit: `available` with the cheapest layout above the budget (placement gives `over`, feeding `closest_bedrooms`); all priced layouts below the floor and no unpriced one: new status `below_budget`; an unpriced available layout and nothing priced that fits or is over: unpriced `available` (D4 `no_bedroom_price`). Project-level fallback: `[from, top]` against the floor (`options.projectTopRM`). No budget floor: identical to before.
- `src/inventory/bedrooms.ts` `BedroomLayout.priceMaxRM: number | null` (the layout's own top, never below `priceRM`).
- `src/inventory/search.ts` `bedroomPlacement`: new result `below` (excluded; not a sold-out note, not closest). `bedroomContext.fitFor` passes `{priceMin, priceMax}` and the project top to `bedroomFit`. The BEDROOM gate drops `below`.
- `src/inventory/search.ts` `ProjectMatch.bedroomPriceMaxRM?` set in `toProjectMatch` only when the chosen layout's `lo < priceMin` and its top is above `lo`. `src/agents/finder/tools.ts:~245` copies it to the row; `src/agents/finder/schema.ts` `FinderRowSchema.bedroomPriceMaxRM` (optional, 26 keys now).
- `app/[lang]/chat/match-table.tsx:~129` new exported `formatPriceRange`; the Price cell (`:~270`) shows "RM 1,200,000 – 1,690,000" for a straddling layout, otherwise unchanged.
- `src/agents/finder/prompt.ts`: "Layouts that start under the budget floor" rule; the `bedroomLayout` shape now lists `priceMaxRM`.

### F3: jargon
- `src/agents/finder/prompt.ts` new section "Plain Words (no internal terms)" (no backticks): never name gate, price gate, search gate, noPrice, closest_bedrooms, soldOutForBedrooms, pricedInArea, priceValue, matchedCriteria, bedroomLayout, alternative kinds or tool names; say it in plain words ("No project in Penang has a price within RM500k").

### F4: no priced stock in the area
- `src/inventory/search.ts` `SearchResult` no_match arm gains `pricedInArea?: number`; computed before the price gate as the in-area candidates with `projectPriceRange(doc) !== null`; set on the `price` gate result and on the `bedrooms` gate result. Found results do not carry it.
- `src/agents/finder/tools.ts`: description names it; `toModelOutput` already spreads a `no_match`, so it reaches the model (test added).
- `src/agents/finder/prompt.ts` gate "price" bullet: with `pricedInArea` 0, say "D2 has no project in <area> with a price on record", list noPrice as no price indicated, never suggest a higher budget would reveal projects there.
- `src/agents/finder/index.ts:~266-285`: the offline refusal does the same (no "stretch the budget" step) when `pricedInArea === 0`.

## Verification
- `npx vitest run src/inventory src/agents/finder "app/[lang]/chat" app/api/chat src/router`: 36 files, 1316 passed, 26 skipped, 0 failed.
- `npx vitest run` (full): 101 files passed, 2122 tests passed; 1 file failed: `tests/finder-corpus-gates.test.ts` ENOENT on `projects.inventory.json` (expected, missing corpus).
- `npx tsc --noEmit`: clean.
- `npx eslint` on all 13 changed files: 0 errors, 18 warnings, all the existing `_args` / `_opts` unused-variable warnings in test mocks (none in new code).
- New tests: `bedrooms.test.ts` (11, fit with sets and budget), `search.test.ts` (12, live-like Royal / Bangsar Hill Park / Parkside fixtures), `tools.test.ts` (4), `finder.test.ts` (6), `match-table.test.ts` (3).
- Expected values from the brief, all asserted: criteria `bedrooms 2, RM1.5M-2.5M`: Royal matches with M1 at RM1.73M, Bangsar Hill Park and Parkside absent; with `bedroomsMax 3`: Royal (M1 1.73M) and Parkside (E2 3-bed at 1.6M) match, Bangsar Hill Park absent; `bedrooms 3, priceMax 1M` (the 113 owner case): no match, closest Royal M2 RM2.4M +140%; a lone 1.2M-1.69M 2-bed with `priceMin` 1.5M is a match with `bedroomPriceMaxRM` 1,690,000.

### Existing tests changed (expectation only)
- `src/inventory/search.test.ts`: four `toEqual` refusals gain `pricedInArea` (F4): the 098 "gate price" case (1), the 110 "nothing to offer" case (1), 113 "DC Residensi never a row" (1), 113 "Majestic alone" (0, Majestic is Mont Kiara so not in area). Two `bedroomLayout` `toEqual`s gain `priceMaxRM` (F2): the owner's case (`3_320_000`) and "n-bed match under budget" (`null`).
- `src/inventory/bedrooms.test.ts`: the Royal 3-bed layout `toEqual` gains `priceMaxRM: 3_320_000`.
- `src/agents/finder/tools.test.ts`: allowlist test renamed to twenty-six keys and gains `bedroomPriceMaxRM`; the shared `M2` layout fixture gains `priceMaxRM` (type).
- No test was weakened, removed or skipped.

## Regression
Code paths touched and checked by the existing suites (all green):
- `bedroomFit` callers: only `search.ts`. With a single count and no `priceMin` the layout choice, status and `priceRM` are identical to 113 (113 tests pass unchanged apart from the added `priceMaxRM` / `pricedInArea` keys).
- BEDROOM gate, `closest_bedrooms` (D1 in-area only, cheapest first, no cap, max 3), `noPrice` (D6, floor rule), `soldOutForBedrooms` (D3), `other_area` bedroom rule (D5): 113 tests unchanged.
- The 110 `over_budget` (<=30%, only without bedrooms), the 111 clarification (`statedCriteria` ignores `bedroomsMax`), the 112 heat order, the 116 routing (not touched): their tests pass.
- No sold-out recommendations: `below` is never a match and never a sold-out note; sold-out placement unchanged. Grounding: closest and noPrice rows still never claim the budget; `matchedCriteria.priceMax` for a straddling match is the cap the layout starts under (its from price <= `priceMax`).
- No psf x size estimate is ever shown as a price; the project-level fallback uses only real stated or layout prices.
- `projectMatchesPrice` / `projectPriceRange` untouched, so the corpus gate tests are unaffected.

## Blockers
- None. Notes for the orchestrator:
  - A project-level fallback match (no layout data, `source: 'project'`) whose from price is below the floor but whose top reaches it shows only the from price: there is no layout top to put in `bedroomPriceMaxRM`. The brief asked for `bedroomPriceMaxRM` for layouts only.
  - When priced layouts are all below the floor and an unpriced layout of that count exists, the project goes to the no-price group (it could fit). The brief did not say; this is the cautious reading of D4.
  - No i18n keys were added, so the i18n helper was not used.
  - Not re-run against live Firestore or with model calls (out of scope). The next live chat check should repeat the screenshot prompt to confirm F1 and F2 against the real data.
