---
status: complete
claim: quick-kayinleong-113
date: 2026-12-28
---

## Goal

Fix four wrong Finder answers for "suggest project with RM1m with 3 bedroom around damasara", and suggest in-area projects without a price as labelled extras. The details per task are in `T1-SUMMARY.md`, `T2A-SUMMARY.md` and `T2B-SUMMARY.md`. The live run is in `LIVE-PROOF.md`.

## Changes Made

### `2cdc0fa`: search core (T1)

- `src/inventory/bedrooms.ts` (new) has three functions:
  - `bedroomFit` matches `bedrooms === n`; 3+1 is stored as 3 and counts (D2, D4).
  - `bedroomsText` builds a range from the layouts, or parses one from raw text, e.g. "1–4+1" (D7).
  - `parseBedroomRange`.
- `src/inventory/search.ts`:
  - **Price gate.** With a budget, an in-area project with no price goes to `noPrice`, never to the matches (D6). `projectMatchesPrice` is unchanged.
  - **Bedroom gate.** A new gate, `'bedrooms'`, runs after the price gate (D4).
  - **`closest_bedrooms` alternative.** In-area only, cheapest first, no 30% cap (D1, D5).
  - **Other outputs.** A `noPrice` list (at most 5, 🔥 first) and `soldOutForBedrooms` notes. `other_area` applies the same bedroom rule.
  - **Name lookup.** `findProjectIdByName` has a tier 2 for bracket aliases (D8).
- `src/agents/finder/schema.ts`: FinderRow gets 4 alternative kinds and 5 new optional keys, 25 in all.
- Tests: rewrote the 5 tests that asserted the old rules and the quick-050 Cheras test (now `bedrooms: 4`).

### `74a3b4e`: Finder server (T2A)

- `tools.ts`:
  - rows and model output for the new kinds;
  - the not_found fallback passes `skipClarification: true`, and "not on record" is allowed only after that search also misses.
- `prompt.ts`: the D9 rules.
- `index.ts`: wording for the bedrooms gate.
- `route.ts`: a refusal that also carries an answer keeps its rows on reload.
- `finder-grounding.yaml`: case D.

### `5ce0a0e`: Finder UI (T2B)

- `match-table.tsx`:
  - the Price cell shows the N-bed layout price;
  - no-price rows show "Not indicated" plus a reason;
  - the +N% badge shows on closest rows;
  - Beds shows the range.
- `match-list.tsx`:
  - two new groups, "Closest N-bedroom options above your budget" and "No price indicated — check with D2 sales admin";
  - a refusal shows its answer first.
- 6 new i18n keys in EN, BM and 中文.

## Verification

- `npx vitest run` (full): 2007 passed, 223 skipped. One file fails: `tests/finder-corpus-gates.test.ts`, with ENOENT on the gitignored `projects.inventory.json`. It failed the same way before this claim.
- The scoped Finder suites: 1085 passed.
- `npx tsc --noEmit`: 0 errors. ESLint: 0 errors on the changed files.
- **Live, read-only (`LIVE-PROOF.md`):** C1 to C5 all pass on live Firestore and a real Finder turn.
  - Search "3 bed, Damansara, ≤RM1m" returns gate `bedrooms`. The closest is Royal Suites M2 3+1 at RM2,400,000 (+140%). noPrice holds Pavilion Damansara Heights ("3-bed price not indicated", "1–4+1") and Exsim ("No price indicated"). Serene, Majestic and DC Residensi are absent.
  - "DC Residensi" and "Damansara City Residency" resolve to the active doc. The model's VP answer is 2017, ready to move in.

## Regression

- **quick-110:** a refusal with nothing to offer is byte-identical and makes no embedding call. `over_budget` (≤30%, cheapest first) still applies to searches without bedrooms.
- **quick-111:** `needs_clarification` still fires for vague searches, and freeText still does not count. The Availability column is unchanged.
- **quick-112:** in-area → 🔥 → relevance. `heat` never reaches the model.
- **No sold-out recommendations:** an N-bed sold-out project is never a row.
- **Grounding:** closest and no-price rows never claim the budget. No psf × size estimate is ever shown as a price.
- **Untouched:** `projectMatchesPrice` / `projectPriceRange` and the corpus gate tests.

## Blockers

None.

Known limitations, reported and not fixed:
- **The misspelling "damasara" is not handled by code.** The model corrected it to "Damansara" in both live runs.
- **Short names do not resolve.** "Royal Suites" alone does not resolve through projectDetail; the stored name is "Pavilion Damansara Heights: Royal Suites(RC)".
- **DC Residensi stays silent in bedroom searches.** Its E2 3+1 is neither priced nor sold out (owner decision D3), so only a projectDetail answer mentions it.
- **Refusal plus answer drops project sheets.** A turn with both persists the rows but not the project sheets. The refusal view never shows sheets anyway.
- **Not deployed.**
