# Claim: quick-kayinleong-113
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-113 (from origin/main 35aa6cd)
- started: 2026-12-28
- status: done
- summary: Fix four wrong Finder answers the user found for "suggest project with RM1m with 3 bedroom around damasara":
  1. DC Residensi was called "not in D2 active inventory"; it is in the master list as "Damansara City Residency (DC Residensi)" and should be reported as 3-bed sold out.
  2. Royal Suites (RC) was listed at RM630k as a 3-bed match; the 3+1 (Type M2, 1,550 sqft) is about RM2.4mil, so the answer should be "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil."
  3. Exsim Project and Serene Kwasa Damansara were listed as matches with no price; projects without a price should not count as budget matches.
  4. Pavilion Damansara Heights showed "—" for bedrooms; the master list says 1 to 4+1.
  Plus the question: can the Finder still mention in-area projects that have no price, labelled as "no price indicated"?

## What will change

Research (`RESEARCH-code.md`, `RESEARCH-data.md`) found that the live data is right in every case except one gap. Here is what is stored:
- Royal Suites' M2 has `bedrooms 3` and a price of RM2.4–3.32mil. The RM630k shown is the S1 suite, the project's "from" price.
- DC Residensi is `active` under the name "Damansara City Residency (DC Residensi)".
- Exsim and Serene have no price in any source.
- **The one data gap:** Pavilion Damansara Heights has no bedroom count. Its only layout says "1 bedroom up to 4+1 bedroom" in raw text.

The wrong answers come from three earlier rules:
- bedrooms were never a filter (quick-110);
- a project with no price passed a budget (quick-085 D2);
- the name lookup accepted only an exact name (quick-102).

Owner decisions (2026-12-28; full list in `quick-kayinleong-113-CONTEXT.md`):
- **Majestic @ Kiara Reserve is Mont Kiara.** The code already treats it as `nearby`, so no data change is needed.
- **"3 bedroom" means 3 or 3+1**, never 4+.
- **DC Residensi E2 data stays as it is.** No live writes in this claim.

Code changes (no live data writes):
- **Bedroom-plus-budget gate.** A match needs an available layout of the asked bedroom count priced within budget. The Price cell shows that layout's price.
- **"Closest N-bed above your budget" alternative.** In-area only, cheapest first, no 30% cap. Gives "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil."
- **"No price indicated" group.** In-area projects we cannot price for the request, never matches. Only on budget searches, at most 5.
- **Sold-out notes.** The model hears that a project's asked bedroom count is sold out. These projects never become a row.
- **Beds column shows a range** read from the layouts, or parsed from raw text, e.g. "1–4+1".
- **The name lookup matches bracket aliases.** "DC Residensi" and "Damansara City Residency" both resolve. The fallback search skips the vague-request check.
- **Prompt rule.** A project dropped by a filtered search is never "not in inventory".

## What has changed

| Commit | Change |
|---|---|
| `731a301` | Claim. |
| `2ba718e` | Research, owner decisions (CONTEXT.md D1–D9), plan. |
| `2cdc0fa` | Search core (T1): `src/inventory/bedrooms.ts` (new), and in `search.ts` the bedroom gate, `closest_bedrooms`, `noPrice`, `soldOutForBedrooms` and bracket-alias name lookup. `schema.ts` grows to 25 keys. 6 tests rewritten on purpose. |
| `74a3b4e` | Finder server (T2A): rows and model output in `tools.ts`, the not_found fallback with `skipClarification: true`, the D9 prompt rules, the `bedrooms` gate wording in `index.ts`, the `route.ts` envelope order, and eval case D. |
| `5ce0a0e` | Finder UI (T2B): Price cell, Beds range, the closest and "No price indicated" groups, the answer shown before the refusal, and 6 i18n keys in EN/BM/中文. |

No live Firestore writes. Details are in `quick-kayinleong-113-SUMMARY.md` and `T1/T2A/T2B-SUMMARY.md`.

## Verification

### Regression report

**What was tested**
- `npx vitest run`: 2007 passed, 223 skipped.
  - One failure: `tests/finder-corpus-gates.test.ts`, with ENOENT on the gitignored `projects.inventory.json`. It failed the same way before this claim.
- The scoped Finder suites: 1085 passed.
- `tsc --noEmit`: 0 errors. ESLint: 0 errors.
- Live, read-only proof: `LIVE-PROOF.md`, using `live-proof.ts` against live Firestore and two real Finder turns.

**What passed (live)**

| # | Expected | Observed |
|---|---|---|
| C1 | DC Residensi found | "DC Residensi", "Damansara City Residency" and the full name all resolve to the active doc. The model answers VP 2017, ready to move in. It never says "not in inventory". |
| C2 | No 3-bed under RM1m; the closest is Royal Suites | Gate `bedrooms`. Closest is Royal Suites M2 3+1 at RM2,400,000 (+140%). The reply names it at RM2.4 million. |
| C3 | No unpriced project in matches; Serene not offered for a 3-bed | Exsim is in noPrice, not in matches. Serene is absent: it is 4+1 landed only. |
| C4 | Pavilion Damansara Heights shows a bedroom range | Its Beds column reads "1–4+1". |
| C5 | The no-price group | Pavilion DH: "3-bed price not indicated". Exsim: "No price indicated". The reply says to check with D2 sales admin. |

**Ruled out, and why**
- **quick-110/111/112 regressions:** their tests pass unmodified.
- **Sold-out recommendations:** a sold-out N-bed project never becomes a row; covered by tests.
- **Majestic as closest:** it is `nearby`, per test and live.
- **DC shown as a row:** it is above the budget floor, per test and live.
- **Live data writes:** none. The write-method grep on `live-proof.ts` returns 0.

**Known limitations (not fixed)**
- The code does not handle the misspelling "damasara"; the model corrects it.
- A short "Royal Suites" lookup does not resolve.
- DC Residensi is silent in bedroom searches, because E2 is neither priced nor sold out (D3).
- The work is not deployed.
