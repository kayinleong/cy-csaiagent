---
claim: quick-kayinleong-113
decided: 2026-12-28
---

# quick-kayinleong-113: locked decisions

Research is split in two files in this folder:
- `RESEARCH-code.md`: the code paths;
- `RESEARCH-data.md`: the live Firestore data and the master sheet.

The decisions below are locked. D1–D3 come from the owner. D4–D9 come from the orchestrator, based on the owner's wording.

## Owner decisions (2026-12-28)

**D1. Majestic @ Kiara Reserve is Mont Kiara, not "around Damansara".**
- For "3 bedroom around Damansara under RM1m", the closest 3-bed is **Royal Suites 3+1 (Type M2, 1,550 sqft) at RM2.4mil**.
- **No data change is needed.** `projectLocationMatch` (`src/inventory/search.ts:797`) already classes Majestic as `nearby`: in "Mont Kiara / Damansara Heights", only the first name in the slash list counts.
- So the closest-bedrooms alternative must read **`in_area` projects only**.
- **Do NOT write `area` on Majestic. No live Firestore writes happen in this claim.**

**D2. A "3 bedroom" request matches `bedrooms === 3` exactly.**
- 3+1 is stored as 3, so it counts.
- 4-bed and larger do not count. Neither do 2-bed or smaller.
- Serene Kwasa Damansara (smallest unit 4+1) therefore never shows for a 3-bed request.

**D3. DC Residensi Type E2 stays as it is in Firestore.** It is a 3+1, 2,982 sqft, with no price and no sold-out flag.
- The Finder must say: C1 and E1 (3-bed) are sold out, and the E2 3+1 has no price indicated.
- It must never say "not in inventory". It must never say "all 3-bed sold out".

## Orchestrator decisions (from the owner's wording)

**D4. When `bedrooms` is given, the bedroom-plus-budget gate decides matches.**

`bedroomFit(doc, n)` returns one of:
- `available`: at least one layout with `bedrooms === n` that is not sold out. `priceRM` is the lowest of `priceMinRM ?? grossMinRM` over those layouts, or null when none is priced.
- `sold_out`: layouts with `bedrooms === n` exist, and all are `soldOut`.
- `not_offered`: the project states bedroom counts and none equals n. This covers:
  - layouts that state bedrooms with no n among them;
  - no layout bedroom data, and project `bedrooms` (the minimum) > n;
  - a parsed bedroom range (D7) that excludes n.
- `unknown`: no layout states bedrooms, project `bedrooms` is 0 or less than n, and there is no range.
  - Exception: when there is no layout bedroom data and project `bedrooms === n`, return `available` with `priceRM` = the project's from price. The minimum is n, so the cheapest unit is the n-bed.

The verdict decides where each project goes:

| Fit | With a budget (`priceMax`) | Without a budget |
|---|---|---|
| `available` with `priceRM ≤ priceMax` | match | match (whether or not priced) |
| `available` with a price over budget | candidate for `closest_bedrooms` (D5) | — |
| `available` with `priceRM` null | the no-price group (D6), reason `no_bedroom_price` | match |
| `unknown` | the no-price group, reason `no_bedroom_price`. We cannot confirm an n-bed under budget. | kept as today |
| `sold_out` | never a match, never a table row; listed for the model in `soldOutForBedrooms` | same |
| `not_offered` | excluded | excluded |

- **Budget floor for the no-price group.** A `no_bedroom_price` project (whether `available` unpriced or `unknown`) joins the no-price group only when its project from price is null or ≤ `priceMax`.
  - Otherwise every unit costs more than the budget, so it is excluded, as today.
  - DC Residensi is the example: from RM1.2mil, so it is not in the group. A detail question about it still reports C1/E1 sold out and E2 with no price.
- Matches never claim `matchedCriteria.bedrooms` unless the fit is `available`.
- A match's Price cell shows the **n-bed layout price** (`priceRM`), not the project's from price. This applies when `priceRM` comes from a layout.

**D5. `closest_bedrooms` alternative.**
- When `bedrooms` and `priceMax` are both given and no in-area project is an n-bed match under budget:
  - take the in-area projects whose fit is `available` with a price over budget;
  - order them by `priceRM`, cheapest first;
  - keep at most `MAX_ALTERNATIVES` (3);
  - apply **no** 30% cap.
- Each entry carries `overByRM`, `overByPct`, and the layout (label, bedrooms, priceRM, sizeSqft).
- The heading is its own, not "Slightly above your budget". For example: "Closest {n}-bedroom options above your budget". The row shows the layout price and "+N%".
- The model must phrase it as: "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil."
- quick-110's `over_budget` (≤30%) and `other_area` alternatives stay as they are for searches without bedrooms.
- When bedrooms are given, the `other_area` pool must apply the same bedroom-budget rule, so complaint 2 does not repeat in another area.

**D6. The "No price indicated" group** (this answers the owner's last question). The Finder suggests in-area projects that it cannot price for the request, labelled as such, and never as matches:
- It contains in-area projects with no price of any kind (`projectPriceRange(doc) === null`), reason `no_price`. With bedrooms given, they must also not be `not_offered` or `sold_out`. It also contains the `no_bedroom_price` cases from D4.
- It appears only on searches with a budget (`priceMax` set). It is in-area only, capped at 5, and ordered 🔥 first, then relevance.
- It never claims `matchedCriteria.priceMax`.
- The Price cell reads "Not indicated", never a from price and never a psf × size estimate. The row carries a reason the model and the UI can state: "No price indicated", or "3-bed price not indicated".
- The heading is "No price indicated — check with D2 sales admin", in EN, BM and 中文.
- This reverses the quick-085 D2 rule ("no price passes a budget") **inside the search gate only**. The pure `projectMatchesPrice` stays as it is, so the corpus gate tests do not change.

**D7. The Beds column shows a bedroom range.**
- The range is built from `unitTypes`: min to max over the available layouts, falling back to all layouts when none is available. Add "+1" when the top layout's label or raw matches `/\d\s*\+\s*1|\bbed(?:room)?s?\s*\+\s*1\b/i`. For example "1–3+1", or "3+1" when min equals max.
  - Amended by the orchestrator after planning: the second branch catches the 19 sheet rows written "3 Bedroom + 1" / "3 Bedrooms + 1+1", so DC Residensi reads "1–3+1". The plan's "known limitation" about this regex is void.
- When no layout states bedrooms, parse a range from a layout's `raw` text, such as Pavilion Damansara Heights' "1 bedroom up to 4+1 bedroom" → "1–4+1". The same parsed range feeds `bedroomFit` (D4): a range that includes n with no per-bedroom price gives `available` with `priceRM` null.
- Fall back to project `bedrooms` (>0), otherwise "—".
- This is display and the bedroom gate only. **No data writes.**

**D8. Name lookup: bracket aliases** in `findProjectIdByName`.
- Tier 1, full-key equality, is unchanged.
- Tier 2 runs only when tier 1 has 0 hits. It compares:
  - input keys against each stored name's bracket aliases: the text inside each `(...)`, and the name with the brackets removed;
  - the input's own bracket aliases against stored full keys.
- Drop alias keys under 6 characters, so "(RC)" adds nothing.
- Never split on ":" or "@".
- Keep the unique-hit rule.
- With this, "DC Residensi" and "Damansara City Residency" both resolve to "Damansara City Residency (DC Residensi)".
- The `not_found` fallback search must pass `skipClarification: true` (tool message plus prompt). `freeText` still does not count in `statedCriteria`.

**D9. Prompt rules.**
- A project missing from a *filtered* search was filtered out. Never say it is "not in inventory" or "not in the active inventory".
- Only a projectDetail `not_found` followed by a name search that also misses allows "not on record".
- Describe the `closest_bedrooms` result, the no-price group and the `soldOutForBedrooms` notes as in D3–D6.
- When the user asks two questions in one turn (for example the VP date of DC Residensi, then a search), answer both.
