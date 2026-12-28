---
status: complete
claim: quick-kayinleong-113
date: 2026-12-28
branch: quick-kayinleong-113
head: 5ce0a0e
scope: read-only live proof against Firestore (no writes of any kind)
---

# quick-kayinleong-113: live proof

## Run commands

```
node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-113/live-proof.ts
node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-113/live-proof.ts --model-turn "<prompt>"
```

- The default run calls only `searchProjects`, `findProjectIdByName` and `getProjectDetail`. Each search reads Firestore and makes one Gemini query embedding.
- The `--model-turn` mode mirrors `scripts/diag-finder-toolpick.ts` (same agent, tools, 12-step budget; model id from Firestore `appConfig/modelConfig`) but prints the full sink rows and reply, which the diag script truncates to 200 characters. It is read-only too.
- Neither mode imports `adminDb` or calls a Firestore write method. `.env` was never opened or printed.
- Search criteria for A to D: segment `unknown`, nationality `unknown`, bumiputera `null`, monthlyIncome `null`, priceMin `null`, priceMax 1,000,000, freeText "suggest project with RM1m with 3 bedroom around damasara".

## Search A: bedrooms 3, locationPref "Damansara"

Result: found=false, reason no_match, **gate = `bedrooms`**.

| Bucket | Project | locationMatch | priceValue | bedroomLayout.priceRM | bedroomsText | alternative |
|---|---|---|---|---|---|---|
| alternative | Pavilion Damansara Heights: Royal Suites(RC) | in_area | 630,000 | **2,400,000** (M2, 3+1) | 1–3+1 | **closest_bedrooms**, overByPct 140 |
| alternative | Lunar Seputeh | - | 547,020 | 761,220 (Type B2, 3) | 1–4+1 | other_area |
| alternative | Padang Residences | - | 580,000 | 678,000 (Type B, 3) | 2–4 | other_area |
| alternative | Kensho @ Taman Desa | - | 563,160 | 624,800 (Type C, 3) | 2–3+1 | other_area |
| noPrice | Pavilion Damansara Heights | in_area | 930,000 | - | **1–4+1** | no_price, reason **no_bedroom_price** (bedrooms 3) |
| noPrice | Exsim Project | in_area | 0 | - | - | no_price, reason **no_price** |

- matches: 0. soldOutForBedrooms: 0.
- Serene Kwasa Damansara is NOT in noPrice (its smallest layout is 4+1 landed, so it is not a 3-bed project).
- Majestic @ Kiara Reserve appears nowhere. DC Residensi appears nowhere.

## Search B: bedrooms 3, locationPref "damasara" (the literal misspelling)

Result: found=false, reason no_match, **gate = `location`**.

| Bucket | Project | priceValue | bedroomLayout.priceRM | bedroomsText | alternative |
|---|---|---|---|---|---|
| alternative | Lunar Seputeh | 547,020 | 761,220 | 1–4+1 | other_area |
| alternative | Padang Residences | 580,000 | 678,000 | 2–4 | other_area |
| alternative | Kensho @ Taman Desa | 563,160 | 624,800 | 2–3+1 | other_area |

- matches 0, noPrice 0, soldOutForBedrooms 0. No Royal Suites, no Pavilion DH, no Exsim. See Findings 1.

## Search C: bedrooms 3, locationPref "Damansara Heights"

Result: found=true.

| Bucket | Project | locationMatch | priceValue | bedroomLayout.priceRM | bedroomsText | alternative |
|---|---|---|---|---|---|---|
| match | Riana Trees Residences | **nearby** | 628,000 | - | 3 | - |
| alternative | Pavilion Damansara Heights: Royal Suites(RC) | in_area | 630,000 | 2,400,000 (M2, 3+1) | 1–3+1 | closest_bedrooms, overByPct 140 |
| noPrice | Pavilion Damansara Heights | in_area | 930,000 | - | 1–4+1 | no_price, reason no_bedroom_price |

- soldOutForBedrooms 0. Exsim is not in noPrice here (its locationText only names "Damansara Empire", which the "Damansara Heights" needle does not match).
- The one match is a `nearby` project: the Finder presents it as around the area, never in it.

## Search D (control): bedrooms null, locationPref "Damansara"

Result: found=true. This keeps the quick-110/112 no-bedroom shape.

| Bucket | Project | locationMatch | priceValue | bedroomsText | alternative |
|---|---|---|---|---|---|
| match | Pavilion Damansara Heights: Royal Suites(RC) | in_area | 630,000 | 1–3+1 | - |
| match | Pavilion Damansara Heights | in_area | 930,000 | 1–4+1 | - |
| noPrice | Serene Kwasa Damansara | in_area | 0 | 4 | no_price, reason no_price |
| noPrice | Exsim Project | in_area | 0 | - | no_price, reason no_price |

- alternatives 0, soldOutForBedrooms 0.

## Name lookups (`findProjectIdByName`, one-element array, name read back through `getProjectDetail`)

| Input | Resolved id | Name read back |
|---|---|---|
| DC Residensi | UI9V4ibcLUMuYQkd5lQK | Damansara City Residency (DC Residensi) |
| Damansara City Residency | UI9V4ibcLUMuYQkd5lQK | Damansara City Residency (DC Residensi) |
| Damansara City Residency (DC Residensi) | UI9V4ibcLUMuYQkd5lQK | Damansara City Residency (DC Residensi) |
| RC | null | - |
| Royal Suites | null | - |
| Pavilion Damansara Heights | hAAy2kb4t5Aigzmv7MPO | Pavilion Damansara Heights |

## DC Residensi detail (`getProjectDetail`, D3 evidence)

status `active`; vpStatus true; vpDate 2017-01-01; priceValue 1,200,000; project bedrooms 1.

| 3-bed layout | soldOut | priceMinRM |
|---|---|---|
| Type C1 | true | null |
| Type E1 | true | null |
| Type E2 | not flagged | null |

- E2 is left as it is, per the owner's decision (no live write). DC therefore appears in no search row and no `soldOutForBedrooms` note, as D3 expects.

## Complaint check

| # | Complaint | Expected | Observed (live) | Result |
|---|---|---|---|---|
| C1 | DC Residensi reported "not in D2 active inventory"; VP question | "DC Residensi" and "Damansara City Residency" resolve to the active doc; VP 2017 / ready; never "not in inventory" | All three DC name forms resolve to UI9V4ibcLUMuYQkd5lQK; doc is `active`; vpDate 2017. Model turn 2 called `projectDetail` with projectName "DC Residensi" and answered "obtained its Vacant Possession (VP) in 2017 and is fully completed, ready to move in" with two KB citations. DC is in no search row. | PASS |
| C2 | Royal Suites shown at RM630k with Beds 1; owner expects "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil." | gate `bedrooms`, Royal Suites `closest_bedrooms` at the M2 3+1 layout price RM2,400,000 over budget | Search A: gate `bedrooms`; Royal Suites is `closest_bedrooms`, layout M2 / 3+1, RM 2,400,000, +140%. Model reply names Royal Suites M2 (3+1) at RM2.4 million, 140% above budget. | PASS |
| C3 | Exsim and Serene listed as budget matches with no price | Unpriced in-area projects leave the matches and go to noPrice; Serene is not a 3-bed project | Search A: Exsim and Pavilion Damansara Heights are in noPrice; Serene is not listed (4+1 landed only). Control D (no bedrooms): Serene and Exsim are in noPrice, not in matches. No unpriced project is in any `matches` list. | PASS |
| C4 | Pavilion Damansara Heights Beds shows "—" | bedroom range "1–4+1" | bedroomsText "1–4+1" in searches A, C, D and in the model-turn sink row. | PASS |
| C5 | No-price projects must read as "no price indicated", never as a match or as absent | `noPriceReason` set; reply says no price indicated, check with D2 sales admin | Sink rows: Pavilion DH `no_price`/`no_bedroom_price`, Exsim `no_price`/`no_price`. Reply: "Pavilion Damansara Heights (VP completed, freehold) has no 3-bedroom price indicated; worth checking with D2 sales admin." The reply never says "not in (active) inventory". (Exsim is in the sink rows but is not named in the reply text.) | PASS |

## Findings

1. **The literal "damasara" is NOT handled by code (as expected; scope not widened).** Search B (locationPref "damasara") hits the location gate: no stored text contains "damasara", so the result is gate `location` with only three other-area alternatives (no Royal Suites, no Pavilion DH, no Exsim). Production works only because the model corrects the spelling: in both model runs it passed `locationPref: "Damansara"`. If a model ever passed the raw misspelling through, the lead would be told Damansara has no project. A fuzzy or alias match in `locationNeedles` would close this; it is out of scope for 113.
2. **Extra noPrice entries found live:** none beyond Pavilion Damansara Heights and Exsim Project for the 3-bed search. Serene Kwasa Damansara appears only in the no-bedroom control (D), where it is correctly a noPrice entry. Accent PJ, The Atera PJ and 26 Araville PJ (psf-only) do not appear for a Damansara search.
3. **Majestic @ Kiara Reserve stayed out of closest (D1):** it appears in no bucket of any search A to D.
4. **DC Residensi appears in no search row (D3):** correct per the plan. Note the consequence: because E2 (3+1) is neither flagged sold out nor priced, DC is also absent from `soldOutForBedrooms`, so the Finder says nothing about DC in a bedroom search. The model learns about DC only when it calls `projectDetail`.
5. **Lookup observation (not a defect in the plan's scope):** `findProjectIdByName(["Royal Suites"])` and `["RC"]` return `null`. The stored name is "Pavilion Damansara Heights: Royal Suites(RC)" and only the parenthetical-alias form (as for DC Residensi) is resolved. If a lead asks for "details on Royal Suites" and the model passes that short name to `projectDetail`, it will not resolve. The plan lists no expectation for these two inputs; flagged for the owner.
6. **Cosmetic observation:** `matchedCriteria.priceMax` is `null` on the in-area `closest_bedrooms` and `no_price` entries and `1000000` on `other_area` entries; `matchedCriteria.bedrooms` is `null` on Exsim (no layouts). These entries are not matches, so this looks intended, but the field is not uniform across buckets.
7. **skipClarification:** the model did not set `skipClarification` in the `searchProjects` input in either run (the key is absent). The request was complete enough that no clarification gate fired.

No code bug found that blocks 113's acceptance criteria.

## Optional model turn

Model: `claude-sonnet-4-6` (from Firestore `appConfig/modelConfig`). Run twice for turn 1 (once through `scripts/diag-finder-toolpick.ts`, once through `live-proof.ts --model-turn`); both runs agreed on tool, input and SINK ROWS 6. The figures below are from the `--model-turn` run, which prints the full text.

### Turn 1: "suggest project with RM1m with 3 bedroom around damasara"

Tool calls: one, `searchProjects`.

| Input field | Value |
|---|---|
| locationPref | "Damansara" (model corrected the spelling) |
| bedrooms | 3 |
| priceMax | 1000000 |
| priceMin | null |
| projectName | n/a (searchProjects has none) |
| skipClarification | absent |
| freeText | "3 bedroom around Damansara under RM1 million" |

SINK ROWS: 6.

| Row | alternative | priceValue | bedroom layout / price | bedroomsText | noPriceReason | overBudgetPct |
|---|---|---|---|---|---|---|
| Pavilion Damansara Heights: Royal Suites(RC) | closest_bedrooms | 630,000 | 3+1, M2 / 2,400,000 | 1–3+1 | - | 140 |
| Lunar Seputeh | other_area | 547,020 | 3, Type B2 / 761,220 | 1–4+1 | - | - |
| Padang Residences | other_area | 580,000 | 3, Type B / 678,000 | 2–4 | - | - |
| Kensho @ Taman Desa | other_area | 563,160 | 3, Type C / 624,800 | 2–3+1 | - | - |
| Pavilion Damansara Heights | no_price | 930,000 | - | 1–4+1 | no_bedroom_price | - |
| Exsim Project | no_price | 0 | - | - | no_price | - |

Finish reason: stop. Reply text (no PIC, phone, email or WhatsApp content was present; nothing needed redacting):

```json
{
  "matches": [],
  "refusal": {
    "reason": "no_match",
    "explanation": "D2 has active projects in Damansara, but none with an available 3-bedroom layout priced within RM1,000,000. The closest 3-bedroom option in Damansara is Pavilion Damansara Heights: Royal Suites (RC) — its M2 (3+1) layout starts at RM2.4 million, which is RM1.4 million (140%) above the budget.",
    "nextSteps": [
      "Ask whether the lead can consider other areas — 3-bedroom units under RM1M are available in Seputeh (Lunar Seputeh from RM761k), KL East (Padang Residences from RM678k), and Taman Desa (Kensho @ Taman Desa from RM625k).",
      "Ask whether the lead can stretch the budget for a Damansara address — the closest 3+1 there starts at RM2.4M.",
      "Ask whether a smaller layout (1- or 2-bedroom) in Damansara within RM1M would work instead."
    ]
  },
  "summary": {
    "asked": "Area: Damansara | Budget: up to RM1 million | Bedrooms: 3 | Purpose: not stated.",
    "found": "No match — Damansara has active projects within budget, but none with an available 3-bedroom layout priced at or under RM1 million.",
    "suggestion": "The closest 3+1 in Damansara is Pavilion Damansara Heights: Royal Suites (RC) at RM2.4 million — well above budget. If the lead is open to other areas, Padang Residences (KL East) has a 3-bed from RM678k, Kensho @ Taman Desa has a 3-bed from RM625k, and Lunar Seputeh (Seputeh) has a 3-bed from RM761k — all within RM1 million. Also note: Pavilion Damansara Heights (VP completed, freehold) has no 3-bedroom price indicated; worth checking with D2 sales admin."
  }
}
```

Check against the owner's expectation ("No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil."):
- No 3-bed under RM1m in Damansara: stated.
- Closest is Royal Suites 3+1 at RM2.4mil: stated (M2, 3+1, RM2.4 million, 140% over).
- No-price project only as "no price indicated": Pavilion Damansara Heights is described that way. Exsim is in the sink rows but not named in the text.
- Never "not in (active) inventory": confirmed absent.
- Minor wording note: the third next step suggests a 1- or 2-bedroom option in Damansara, which goes beyond the owner's "3 and 3+1 only" definition of a match. It is offered as a question to the lead, not as a match.

### Turn 2: "What's the completion date (VP) for Damansara City Residency (DC Residensi)?"

| Input field | Value |
|---|---|
| tool | `projectDetail` (one call) |
| projectName | "DC Residensi" |
| question | "completion date VP" |
| locationPref / bedrooms / priceMax / skipClarification | n/a (not a searchProjects call) |

SINK ROWS: 0 (expected: a project lookup, no table). Finish reason: stop. Reply:

```json
{
  "answer": "DC Residensi obtained its Vacant Possession (VP) in **2017** and is fully completed — ready to move in. [KB:HlSICbOAeAk7DyjsZJYL] [KB:xOoKqfntwultni2Le785]"
}
```

VP for DC Residensi is 2017 and ready, as expected. The project was resolved, not reported as absent.
