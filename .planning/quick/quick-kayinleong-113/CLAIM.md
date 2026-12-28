# Claim: quick-kayinleong-113
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-113 (from origin/main 35aa6cd)
- started: 2026-12-28
- status: in-progress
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

(Filled in as work completes.)

## Verification

(Filled in before close.)
