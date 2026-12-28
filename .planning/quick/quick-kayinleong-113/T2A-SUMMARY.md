---
status: complete
task: T2A (wave 2, server half)
claim: quick-kayinleong-113
---

## Goal
Wire Task 1's bedroom-aware search result into the Finder server: client rows, model output, prompt rules, offline refusal wording, persisted-envelope order and one promptfoo case, so "3 bedroom under RM1m around Damansara" reaches the agent as the truth (D1-D9).

## Changes Made
- `src/agents/finder/tools.ts`
  - `:236-252` `toFinderRow` copies `bedroomsText` (D7); `bedroomPriceRM` / `bedroomLayoutLabel` ("3+1, Type M2", sliced to 80) / `bedroomCount` from `bedroomLayout` (D4); `overBudgetRM/Pct` for `over_budget` AND `closest_bedrooms` (D5); `noPriceReason` (+ `bedroomCount` when present) for `no_price` (D6). Nothing computed, `priceValue` still the copied project value (I7).
  - `:311` new `resultRows()`: found = matches, alternatives, noPrice; no_match = alternatives, noPrice; else empty. Used by both sink writes (`:458`, `:488`). REPLACE semantics and the summaries rule unchanged. Inline collateral stays on the top matches only.
  - `:509` `toModelOutput`: found keeps matches capped at MAX_MATCHES and strips layouts/details from `alternatives` and `noPrice`; no_match strips both; `soldOutForBedrooms` passes through; ineligible untouched.
  - `:1127` not_found message (D8, D9): "call searchProjects with the project name as freeText and skipClarification: true", then projectDetail when it returns the same project, keeps "Do not substitute a different project", ends "Only if that name search also misses may you say the project is not on record". The "inventory record" clause is gone.
  - Tool description names noPrice, closest_bedrooms and gate 'bedrooms'; the `skipClarification` describe() gains "a project name you are looking up after projectDetail returned not_found".
- `src/agents/finder/prompt.ts` (no backtick; 13 backticks before and after, all in the file's own comments/delimiters)
  - `:63` header bullet; `:184` closest_bedrooms (D5, quote `alternative.layout.priceRM`, "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil."); `:188` noPrice (D6); `:189` soldOutForBedrooms (D3/D4); `:200` gate "bedrooms"; `:205` "A project missing from a filtered search was filtered out" (D9); `:223` Bedroom matches + the Matched Criteria bedrooms line rewrite; budget-floor rule allows "except a match's bedroomLayout"; priceValue 0 now "no price is indicated (check with D2 sales admin)"; Closing Summary example "bedrooms are not a filter" dropped; alternatives sentence names "Closest N-bedroom options above your budget" and "No price indicated"; Sold-out layouts rule gains the D3 sentence incl. the DC Residensi example; Vague Requests and the not_found bullet gain `skipClarification: true` (D8); `:277` "When the agent asks two things in one message" (D9); Output Format 'Never populate two' kept, with the two-question exception appended.
- `src/agents/finder/index.ts:318,342` `case 'bedrooms'` in `noMatchExplanation` and `noMatchNextSteps` (names no project).
- `app/api/chat/route.ts:765-776` the `refusal && rows.length > 0` branch now runs BEFORE the `answer && projectSheets.length > 0` branch (D9). No other branch changed.
- `evals/gold/finder-grounding.yaml:344` Case D (10th case, live_pilot_gated): the owner's message, expected behaviour, and javascript asserts for a no-3-bed signal, an RM2.4mil mention, no "not (in|on) (the )?(D2 )?(active )?inventory", no "RM ?630", "Certainly" and the MY-phone gate. Asserts exercised on a good and a bad sample string.
- Tests (RED first, confirmed failing before implementation):
  - `src/agents/finder/tools.test.ts:645` new describe, 10 tests (sink order for both arms, every row passes FinderRowSchema, closest and no-price field values, model view strips and passes through, 60-row view under 8,000 chars, ineligible untouched, tool description anchors, skipClarification describe, statedCriteria ignores freeText). The Task 1 allowlist test is untouched.
  - `src/agents/finder/project-detail.test.ts:975` new describe, 5 tests (DC Residensi and Damansara City Residency resolve via bracket alias; E2 reaches the model with no soldOut key; not_found message anchors; prompt anchor).
  - `src/agents/finder/finder.test.ts`: offline gate loop gains `'bedrooms'` (the only edit to an existing test); `:945` new describe, 9 tests (anchors 1, 3, 4, 5, 6, 10, gate "bedrooms", D8, no backtick, offline bedrooms refusal).

## Verification
- `npx vitest run src/inventory/ src/agents/finder/ app/api/chat/`: 17 files passed, 758 passed, 26 skipped (pre-existing skips), 0 failed.
- `npx vitest run "app/[lang]/chat/"` (informational, 2B's area): 16 files, 327 passed, 0 failed at the time of the final run.
- `npx tsc --noEmit`: exit 0, no output.
- `npx eslint` on the seven TS files: 0 errors, 0 warnings.
- Gates: "inventory record" in tools.ts = 0; "skipClarification: true" tools.ts = 1, prompt.ts = 3; "soldOutForBedrooms" in prompt.ts = 2; 'gate "bedrooms"' in prompt.ts = 2; "case 'bedrooms'" in index.ts = 2; route.ts branch-order node check = 1; finder-grounding.yaml parses with 10 cases.

## Regression
- `toFinderRow` additions are all conditional spreads, so a result without the new fields yields byte-identical rows: the existing "14-key allowlist" and sink-order tests pass unmodified.
- `recordSearchRows` callers: both in `makeSearchProjectsTool.execute`; the old `{found:false, reason:'no_match'}` sink test (`rows` stays `[]`) and the no_match REPLACE test pass.
- `toModelOutput`: all pre-existing cases (60-row cap, 8,000-char guard, ineligible passthrough, quick-110 alternatives view) pass unmodified.
- `findProjectIdByName` / `projectDetail`: all of project-detail.test.ts passes, including "a near name is a miss" and "two projects with the same name key" (tier-1 behaviour untouched).
- Prompt: every string existing tests assert is intact; finder.test.ts, project-detail.test.ts and tests that scan the prompt are green.
- Route: the reorder only changes which branch wins when BOTH a refusal with rows and an answer with sheets exist. Matches branch still first. `app/api/chat/route.test.ts` passes.

## Blockers
None. Notes:
- After the reorder, a turn that carries both a refusal and an answer persists the rows and summaries but not the project sheets (the answer-with-sheets branch no longer runs for it). The plan said to change nothing else, so I left it; the sheets can be attached in the refusal branch later if wanted.
- No route-level test pins the branch order (the route test harness does not exercise the persisted envelope); the plan's node text check covers it.
- Whole-suite state not rerun by me (T1 recorded `tests/finder-corpus-gates.test.ts` failing on the gitignored `projects.inventory.json`, pre-existing).

## Self-Check: PASSED
All edited files exist; tsc, eslint and the scoped vitest runs above are clean; this file has `status: complete`.
