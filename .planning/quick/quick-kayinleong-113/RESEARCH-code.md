---
status: complete
claim: quick-kayinleong-113
scope: code paths only (live data and the master sheet are covered in RESEARCH-data.md)
researched: 2026-12-28
confidence: HIGH for code behaviour (read this session); MEDIUM for the root-cause split wherever it depends on live field values
---

# quick-kayinleong-113: Finder code-path research

## Summary

All four complaints come from code rules that were **deliberate earlier decisions**. They are not bugs in the implementation. Three facts sit behind them:

1. **Bedrooms are never a filter.** `searchProjects` only uses bedrooms to order things. It orders the layouts in Details and orders projects inside a relevance tier.
2. **The budget gate reads the project's "from" price.** That price is the cheapest available layout of any size. It never reads the price of a layout with the requested bedroom count.
3. **A project with no price of any kind passes a budget.** This was the user's choice in quick-085 D2.

The Beds column shows the project-level `bedrooms` field, and every importer writes the *smallest* layout's count into it.

The name lookup only matches when the whole name is equal once case and punctuation are stripped. So "DC Residensi" and "Damansara City Residency" both miss the stored "Damansara City Residency (DC Residensi)". The tool's fallback ("searchProjects with the name as freeText") then runs into the quick-111 vague-request check, so the model ends up saying the project is "not in the D2 inventory record".

**Primary recommendation:**
- Add one pure helper in `src/inventory/search.ts`, `bedroomFit(unitTypes, n)`, and use it in three places:
  - a bedroom-plus-budget gate, which runs after the price gate;
  - a "closest N-bed above budget" alternative with no 30% cap;
  - a list of "N-bed sold out" notes.
- Move in-area projects with no price out of the matches and into a labelled `noPrice` list that renders in its own table group.
- Add a bedroom range for display, read from `unitTypes`.
- Let `findProjectIdByName` match on the part of a name in brackets, and on the name with that part removed.

## Phase Requirements (complaint → code)

| # | Root cause | Code / data / prompt |
|---|---|---|
| 1 | The name lookup matches the whole name only (`search.ts:1816-1825`). The fallback search is blocked by `needs_clarification` (`tools.ts:386-389`). The prompt has no rule saying that a project missing from a *filtered* search is not "absent from inventory". | Code + prompt. The stored name is "Damansara City Residency (DC Residensi)" according to the quick-105 mapping. The live value needs confirming in RESEARCH-data.md. |
| 2 | Bedrooms are not a filter (`search.ts:1396`, `1441`). The price gate compares `priceValue`, the from price of any layout, with `priceMax` (`search.ts:859`). Royal Suites passes at RM630k, which is almost certainly its smallest layout. Even if it had been excluded, the 30% over-budget cap (`search.ts:1506`) rules out a RM2.4M alternative. | Code. Whether Type M2 carries a RM2.4M price in `unitTypes` is data, and I could not confirm it. Without that price, the code cannot say "RM2.4mil". |
| 3 | `projectMatchesPrice` returns true when `projectPriceRange` is null (`search.ts:858`). The 106 extra rule (`search.ts:1263`) drops only *nearby* projects with no price. In-area ones are still admitted. | Code (a deliberate quick-085 D2 rule that now has to be reversed). |
| 4 | Beds is `row.bedrooms` (`match-table.tsx:346`) = `doc.bedrooms` (`search.ts:1420`, `tools.ts:216`), which is the smallest layout count (`client-workbook.ts:765-769`; Skool extractor `scripts/scrape-skool/to-inventory.ts:108` "the SMALLEST layout offered. 0 if not stated."). 0 renders as "—". | Code + data. Royal Suites shows "1" because of the code (it shows the minimum). PDH shows "—" because its `bedrooms` is 0. A range built from layouts can fix PDH only if its `unitTypes` carry bedroom counts. That is data, and I could not confirm it. |

## Findings by question

### A. Name lookup
- **Path.** `makeProjectDetailTool` (`tools.ts:1008`):
  1. it calls `getProjectDetail(id)` (`search.ts:1751`), which does not filter by status (by design, `search.ts:1726-1742`);
  2. when that misses, it calls `findProjectIdByName([projectName, givenId])` (`tools.ts:1066`).
- **Matching.** `projectNameKey` = `value.toLowerCase().replace(/[^a-z0-9]+/g, '')` (`search.ts:1797-1799`), and the stored key must equal the input key (`search.ts:1820-1825`). There is no alias, prefix, contains, fuzzy or embedding match, and two hits resolve to null. The tests pin this:
  - `project-detail.test.ts:837-845`: a near name is a miss;
  - `project-detail.test.ts:847-857`: twins resolve to neither.
- **Why DC Residensi misses.** "Damansara City Residency (DC Residensi)" → `damansaracityresidencydcresidensi`. The model's "close variations", "DC Residensi" (`dcresidensi`) and "Damansara City Residency" (`damansaracityresidency`), never equal that key.
- **Status.** Not filtered on the name path. A project with partly or fully sold-out layouts is found, and `unitTypes[].soldOut` travels in the payload (`search.ts:1785`). Only `status !== 'active'` adds the `availability` warning (`tools.ts:1149-1156`).
- **"Not in inventory" wording.**
  - The `not_found` message (`tools.ts:1082-1088`) ends: "only if the search does not return it, tell the agent the project is not in the D2 inventory record". The prompt repeats this (`prompt.ts:301`).
  - The fallback it prescribes is a `searchProjects` call with only `freeText`. `statedCriteria` ignores `freeText` (`tools.ts:262-279`), so `stated=[]` returns `needs_clarification` (`tools.ts:386-389`) unless the model sets `skipClarification`. `prompt.ts:222` lists only "a named developer" as a reason to skip.
  - Even when the search runs, the model sees at most 8 rows.
  - The word "active" is not in the tool message. It most likely comes from `prompt.ts:167` ("D2 genuinely has no active project…") applied to a project that the turn-2 budget search had filtered out.

### B. Budget filter (`src/inventory/search.ts`)
- **The price gate** is at `1253-1277`. It calls `projectMatchesPrice` (`852-862`), which uses `projectPriceRange` (`890-918`):
  - the from price is `priceValue`, otherwise the cheapest available layout, otherwise the psf rate × size;
  - the ceiling is checked against `range.from` (`859`);
  - the floor is checked against `range.top` (`860`).
- **Bedrooms are never read** in the gate. A project with no price passes (`858`). A project with no bedroom data passes, because bedrooms are not a filter at all.
- **Bedrooms only:**
  - order the layouts (`summaryLayouts`, `quick-facts.ts:116-143`);
  - break ties inside an own_stay tier (`search.ts:1045-1049`);
  - set `matchedCriteria.bedrooms` only when `doc.bedrooms === n` (`1441`).
- **So the gate tests "any layout under the budget". It never tests "an N-bed layout under the budget". Complaint 2 is confirmed.**
  - RM630k is `priceValue`: R5 sets the lowest available nett layout price (`client-workbook.ts:773-777`).
  - The 3+1 is stored as `bedrooms: 3` (`collections.ts:504-508`: "`1+1` layouts store 1"). `summaryLayouts` therefore puts it first in Details, which is why it "correctly surfaced".

### C. Sold-out handling
- `layoutAvailability` (`search.ts:1450-1458`) counts sold-out layouts across all bedroom sizes, for the Availability column only (quick-111). It never interacts with bedrooms.
- If a project's only 3-bed layouts are sold out, it is still a match when its from price fits. If its from price does not fit, it vanishes silently.
- No path in the code reports "3-bed sold out" for a search. projectDetail returns `unitTypes` with `soldOut`, and the prompt (`prompt.ts:295`) tells the model to label those layouts. So a *detail* answer could say it, once the name resolves.

### D. Table rendering
- The rows come from the server: `recordSearchRows` → `toFinderRow` (`tools.ts:210-243`, `287-298`). The route attaches them (`app/api/chat/route.ts:750-773`, and `1424` for streaming). Nothing in the table is model markdown: the model is told to omit `rows` (`prompt.ts:136-140`).
- **Price** is `formatPrice(row.priceValue)` (`match-table.tsx:264`), the project's from price whatever bedroom count was asked for. The "+N%" badge appears only for `alternative === 'over_budget'` (`match-table.tsx:324-325`).
- **Beds** is `row.bedrooms > 0 ? row.bedrooms : EM_DASH` (`match-table.tsx:346`). It reads only the project-level field and ignores the layouts.

### E. Alternatives (quick-110)
- `withAlternatives` (`search.ts:1484-1562`) runs only on a no_match with gate `location` or `price`.
  - **over_budget** (`1500-1510`): in-area, a *stated* `priceValue` above `priceMax` and at most `priceMax*1.3` (`1506`, `OVER_BUDGET_TOLERANCE = 0.3` at `350`), cheapest first, at most 3.
  - **other_area** (`1512-1522`): outside the area, with a stated price, within budget, 🔥 first and then by score (`1535`).
- RM2.4M against RM1M is +140%, so it is excluded by the cap. More fundamentally, Royal Suites *passed* the price gate (RM630k), so no no_match happened and no alternative ran.
- **Cleanest fix: a new alternative kind, `closest_bedrooms`.** When `bedrooms` and `priceMax` are both given and no in-area project has an available N-bed layout at or under the budget:
  - take the in-area projects with an available, *priced* N-bed layout;
  - sort them by that layout's price, cheapest first;
  - keep at most `MAX_ALTERNATIVES`, with **no 30% cap**;
  - carry `{ overByRM, overByPct, layout: { label, bedrooms, priceRM, sizeSqft } }`.
- It needs its own heading. "Slightly above your budget" is false at +140%.

### F. Projects with no price as labelled extras
- **The seam already exists.**
  - `MatchGroups` (`app/[lang]/chat/match-list.tsx:245-269`) splits rows by `row.alternative` into groups with their own headings. It renders in both the found and the refusal state (`match-list.tsx:110-115`, `183`).
  - The route attaches rows for either state (`route.ts:759-773`).
  - `toModelOutput` already removes layouts from alternatives (`tools.ts:476-483`).
- **Minimal change:**
  1. In the price gate (`search.ts:1257-1264`), divert in-area candidates with `projectPriceRange(doc) === null` into a `noPrice` list instead of admitting them. Cap it (for example at 5) and order it 🔥 first.
  2. Put `noPrice?: ProjectMatch[]` on both the `found:true` and the `no_match` arms. Each entry carries `alternative: { kind: 'no_price' }` and `matchedCriteria.priceMax: null`.
  3. In `recordSearchRows`, append those rows after the matches and alternatives. In `toModelOutput`, pass them stripped by `withoutLayouts`, outside the `MAX_MATCHES` slice.
  4. In the UI:
     - add `'no_price'` to the `FinderRow.alternative` enum (`schema.ts:332`);
     - add a `no_price` group to `MatchGroups` with the heading "No price indicated, check with D2 sales admin" (EN, BM and 中文 in `src/i18n/messages/*.json:107-110`).
  5. In the prompt: "noPrice = in-area projects with no price on record. Mention them after the matches as 'no price indicated'. Never put them in matches, never call them within budget."
- **Leave `projectMatchesPrice` alone and change only the gate.** `tests/finder-corpus-gates.test.ts:130-180` and the other-area pool (`search.ts:1518-1519`, which already requires a stated price) rely on the pure function.

## Architecture Patterns: the recommended change set

```
searchProjects
  location gate ─► type gate ─► areaPool
     │
     ├─ bedroomFit(doc.unitTypes, n) for each areaPool doc (when criteria.bedrooms is set)
     │     'unknown'      no layout states a bedroom count → today's behaviour (from price)
     │     'not_offered'  layouts state bedrooms, none has n → excluded
     │     'sold_out'     n-bed layouts exist, all soldOut → excluded + soldOutForBedrooms note
     │     'available'    priceRM = min(priceMinRM ?? grossMinRM) over available n-bed layouts (null if unpriced)
     ├─ price gate: range === null (in area) → noPrice list (not a match)
     ├─ bedroom-budget gate (bedrooms && priceMax): 'available' passes only if priceRM !== null && priceRM <= priceMax
     │     priceRM === null → noPrice list ("n-bed price not indicated")
     │     emptied → no_match gate 'bedrooms' + closest_bedrooms alternatives (no 30% cap)
     └─ affordability, rank (🔥 / in-area order unchanged)
```

- `bedroomFit` should be pure and exported, sitting beside `layoutAvailability`. Match on `u.bedrooms === n`, because 3+1 is stored as 3. Whether a 4-bed should count for a 3-bed request is an open question.
- Add `'bedrooms'` to the `NoMatchGate` type (`search.ts:224`). `gate` is read only by the server and the prompt, never by the UI (grep: there is no use under `app/`). The prompt needs one more gate line at `prompt.ts:181-186`.
- `withAlternatives`: the `other_area` pool should apply the same bedroom-budget check when bedrooms are given. Otherwise it repeats complaint 2 in another area.
- **Display (complaint 4):**
  - add `bedroomsText` to `ProjectMatch` and `FinderRow`, built from `unitTypes` (min–max over available layouts, or over all layouts when none is available, the same basis as `client-workbook.ts:756-758`);
  - append "+1" when the top layout's `label`/`raw` matches `/\d\s*\+\s*1/`;
  - render `row.bedroomsText ?? (row.bedrooms > 0 ? row.bedrooms : '—')` at `match-table.tsx:346`.
  - For a `closest_bedrooms` row, show the layout price in the Price cell (map it in `toFinderRow`) and the label ("3+1, Type M2"), so the "+140%" badge matches the price shown.
- **Name lookup (complaint 1)**, in `findProjectIdByName`:
  - Tier 1 (unchanged): full-key equality.
  - Tier 2, only when tier 1 has 0 hits: compare the input keys with each stored name's *bracket aliases*. A bracket alias is the key of the text inside each `(...)`, or of the name with the brackets removed, with keys under 6 characters dropped (so "(RC)" yields no alias). The input's own aliases are compared with stored full keys too.
  - Keep the unique-hit rule. Never split on ":" or "@": the "Imperial Residences" near-miss test (`project-detail.test.ts:837-845`) and "Pavilion Damansara Heights" vs "Pavilion Damansara Heights: Royal Suites(RC)" depend on that.
  - Also change the `not_found` message (`tools.ts:1082-1088`) and `prompt.ts:301` to say "with skipClarification: true". Add "a project name" to `prompt.ts:222`.
  - Add a prompt rule: "a project missing from a filtered search was filtered out. Never say it is not in inventory. Only a projectDetail not_found followed by a name search that misses allows 'not on record'."

## Common Pitfalls
1. **Reversing quick-085 D2** (unknown price admitted). Tests that change:
   - `search.test.ts:931-946` (D2 admit) and `948-966` (unpriced claims no budget): rewrite them to assert the project is in `noPrice` and not in `matches`;
   - `search.test.ts:2014-2032` (expects `nopriceDH` among the in-area matches).
   - `projectMatchesPrice` tests (`2005-2011`) and the corpus gates stay as they are if only the gate changes.
   - The prompt lines `prompt.ts:206-207` ("priceValue 0 … not yet released") need rewording.
2. **quick-110:**
   - keep the "byte-identical refusal and no embedding call when there is nothing to offer" test;
   - keep `over_budget` cheapest first, with the 30% cap for the non-bedroom case;
   - a `closest_bedrooms` row must not render under "Slightly above your budget";
   - the alternative-count label (`match-table.tsx:227-229`) must count `no_price` rows as alternatives.
3. **quick-111:** `needs_clarification` must still fire for vague searches. Allow name-only searches only through `skipClarification`, and do not count `freeText` in `statedCriteria`, or the vague check breaks (`tools.test.ts:604-627`). Availability counts stay layout-wide.
4. **quick-112:** keep the order in-area → 🔥 → relevance. `noPrice` ordered 🔥 first is fine. Strip `heat` from any new model-facing list (`toInventoryRows` already does this for queryInventory; `ProjectMatch` has no `heat`).
5. **No sold-out recommendations:**
   - a project whose N-bed layouts are all sold out must never be a match or a row. Report it only as text (`soldOutForBedrooms: [{ projectId, name }]`) for the model;
   - `closest_bedrooms` and the bedroom-budget gate read only layouts that are not sold out. `summaryLayouts` already nulls their prices.
6. **Grounding:**
   - neither a `noPrice` entry nor a `closest_bedrooms` entry may claim `matchedCriteria.priceMax`;
   - a `closest_bedrooms` entry may claim `bedrooms` (its layout matches) and `locationPref` (in-area);
   - never print a psf × size estimate as a price.
7. **Allowlist tests:** `tools.test.ts:192-226` (FinderRow has exactly 20 keys) and `tools.test.ts:508` must list every new row key (`bedroomsText`, the layout label).
8. **Data dependence:** if Royal Suites' Type M2 has no `priceMinRM`/`grossMinRM`, or PDH has no `unitTypes` with bedroom counts, the code fix cannot produce "RM2.4mil" or "1–4+1". It will place them under `noPrice` / unknown instead. Check this against RESEARCH-data.md before committing to the owner's exact wording.

## Validation Architecture
- **Framework:** Vitest 4.1.7 (`package.json`: `"test": "vitest run"`).
- **Quick run:**
  ```
  npx vitest run src/inventory/search.test.ts src/agents/finder/ "app/[lang]/chat/finder-alternatives.test.ts" "app/[lang]/chat/match-table.test.ts"
  ```
  This is 8 files, 328 tests, all passing at baseline on 2026-12-28.
- **Full suite:** `npx vitest run`. `tests/finder-corpus-gates.test.ts` fails without the gitignored corpus, and failed before this claim too.
- **Fixtures:**
  - `search.test.ts` builds `FIXTURES` and ad-hoc docs (`makeAdHocSnap`, layout helper near `1785`/`1916-1956`; Damansara Heights fixtures `royal`, `nopriceDH`) and mocks `projectsRef().get` and `embedText`;
  - `project-detail.test.ts` mocks the `select('name')` read as `{ id, get: () => name }` (`851-852`);
  - `tools.test.ts` drives `execute`/`toModelOutput` with a sink.
- **New tests:**
  - search: Royal-like (1-bed RM630k, 3-bed RM2.4M) for 3-bed under RM1M → no_match gate `bedrooms` + `closest_bedrooms` RM2.4M (+140%);
  - search: a DC-like project with 3-bed all sold out → `soldOutForBedrooms`, and never a match or a row;
  - search: an in-area project with no price → `noPrice`, not in matches;
  - search: no bedrooms given → unchanged;
  - `bedroomFit` / `bedroomsText` unit tests;
  - `findProjectIdByName`: "DC Residensi" and "Damansara City Residency" resolve, "RC" does not, and the near-miss and twins tests still pass;
  - tools: rows and model output for `noPrice`;
  - match-list and table: the new groups and headings;
  - finder.test.ts: prompt rule strings.
- **Promptfoo:** `evals/gold/finder-grounding.yaml` (live-pilot-gated). Add one case: "3 bedroom around Damansara under RM1M". The assertions are: the reply says no 3-bed under budget, names the closest 3-bed with its real price, lists the no-price projects only as "no price indicated", and never says "not in inventory" for a named project that is on record.

## Assumptions Log
| # | Claim | Risk if wrong |
|---|---|---|
| A1 | The live stored name is "Damansara City Residency (DC Residensi)". This is inferred from `.planning/quick/quick-kayinleong-105/build/project-mapping.json` and the fact-sheet title. | If the stored name is "DC Residensi", the full string from turn 1 misses too. The bracket-alias fix still resolves it (the input's own alias `dcresidensi` equals the stored full key). |
| A2 | Royal Suites' RM630k is its smallest layout, and Type M2 has (or lacks) a RM2.4M layout price. | Decides whether "Closest is … RM2.4mil" can be produced by code alone. |
| A3 | "3 bedroom" should match `bedrooms === 3` only, with 3+1 stored as 3. | If the owner expects 4-bed to count too, use `>=`. |
| A4 | A hard bedroom gate (exclude when layouts show no available N-bed) is acceptable. It reverses the quick-110 known limitation "No bedroom filtering". | It hides projects whose layout data is incomplete. Projects with no layout data are left unaffected for that reason. |

## Open Questions
1. Should projects with no price be capped (5?), and should they be shown when no budget is given? Recommendation: only on a budget search, in-area, cap 5.
2. Should the bedroom range include sold-out layouts? The master list says "1 to 4+1" across all types. Recommendation: available layouts, falling back to all, with the Availability column covering the rest.
3. Should `closest_bedrooms` show 1 project or up to 3? Recommendation: up to 3 cheapest, and the model names the closest.

## Sources
All of these were read this session:
- `src/inventory/search.ts` (1-360, 800-1079, 1129-1826)
- `src/agents/finder/tools.ts` (all)
- `src/agents/finder/prompt.ts` (all)
- `src/inventory/quick-facts.ts:60-143`
- `src/firebase/collections.ts:290-309, 474-535`
- `src/inventory/client-workbook.ts:740-789`
- `scripts/scrape-skool/to-inventory.ts:108`
- `app/[lang]/chat/match-table.tsx:106-121, 227-229, 264, 324-346`
- `app/[lang]/chat/match-list.tsx:220-287`
- `app/api/chat/route.ts:745-777`
- `src/agents/finder/schema.ts:290-332`
- `src/agents/finder/tools.test.ts:192-226`
- `src/agents/finder/project-detail.test.ts:760-874`
- `src/inventory/search.test.ts:925-992, 2005-2060`
- the quick-110/111/112 CLAIM.md files
