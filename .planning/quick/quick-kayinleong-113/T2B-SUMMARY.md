---
status: complete
---
## Goal
Task 2B (UI) of quick-kayinleong-113: render the new Finder row fields (closest-bedroom group, no-price group, bedroom-layout price, Beds range, refusal + answer) in the chat table, with EN/BM/中文 parity.

## Changes Made
- `src/i18n/messages/en.json:110-115`, `ms.json:112-117`, `zh.json:112-117`: six new `chat.matchTable` keys (closestBedroomsHeading, closestHeading, noPriceHeading, priceNotIndicated, noPriceReason, noBedroomPriceReason), with `{n}` placeholders where interpolated (D5, D6).
- `app/[lang]/chat/match-table.tsx:262-275`: price is not formatted for a `no_price` row (D6); any other row prefers a positive `bedroomPriceRM` over `priceValue` (D4, D5).
- `app/[lang]/chat/match-table.tsx:329-372`: `no_price` Price cell shows "Not indicated" (`data-slot="no-price-cell"`) with a muted reason note (`{n}-bed price not indicated` or `No price indicated`). The "+N%" badge now shows for `over_budget` and `closest_bedrooms` (D5). `bedroomLayoutLabel` renders as `data-slot="bedroom-layout-note"` when a price is shown (D4).
- `app/[lang]/chat/match-table.tsx:384`: Beds cell shows `bedroomsText` (D7) and falls back to the original expression. The exact substring `row.bedrooms > 0 ? row.bedrooms : EM_DASH` is kept (count 1). `COLUMN_COUNT` is unchanged.
- `app/[lang]/chat/match-list.tsx:110-112`: the refusal branch renders `answer` through MarkdownMessage before RefusalCard (D9).
- `app/[lang]/chat/match-list.tsx:251-289`: MatchGroups now has the order recommended, nearby, closest_bedrooms, over_budget, no_price, other_area. The closest heading uses `bedroomCount` of the first row that has one (> 0), else the generic `closestHeading`. The recommended and nearby filters still exclude every alternative row.
- `app/[lang]/chat/finder-alternatives.test.ts:313-end`: 4 new describe blocks (written first and red: 14 failed, then green). They cover group order, the closest row's heading, price, badge and layout note, a missing `bedroomCount` heading fallback, the no_price group (heading, "Not indicated", reason notes, no price ever shown, even with `bedroomPriceRM`), the badge count (2), `bedroomPriceRM` on a match, the Beds range, fallback and dash, answer-before-refusal-card (D9), six-key i18n parity with `{n}`, and ms/zh rendering without `chat.` markers.

## Verification
- `npx vitest run "app/[lang]/chat/"`: 16 files, 327 tests, all passed (re-run at the end: same). finder-alternatives.test.ts went from 14 failing new tests to 0.
- `npx eslint` on the three owned files: clean.
- JSON.parse of en/ms/zh: ok.
- Gates:
  - noPriceHeading: 1 in each of en, ms and zh;
  - "closest_bedrooms" in match-list.tsx: 2 (>=1);
  - "MarkdownMessage content={answer}" in match-list.tsx: 3 (>=3);
  - Beds fallback substring in match-table.tsx: 1.
- `npx tsc --noEmit`: 2 errors, both in sibling 2A's files, not mine:
  - `src/agents/finder/finder.test.ts(1014,12) TS18048 'refusal.nextSteps' is possibly 'undefined'`;
  - `src/agents/finder/tools.test.ts(734,70) TS2322`.
  No errors in app/[lang]/chat or the i18n files.

## Regression
- The pre-existing match-table.test.ts (static code assertions and i18n key resolution), finder-availability, match-summaries, project-sheet and finder-clarifying tests all pass unmodified.
- The over_budget +28% badge test and "1 alternative" count labels still pass.
- recommended and nearby groups still exclude all alternative rows.
- A row without the new optional fields (an older persisted turn) renders as before: priceValue, number or dash for Beds, no layout note.
- The answer and matches branches are untouched; the refusal branch gains only the optional answer block above RefusalCard.

## Blockers
None for 2B. Sibling 2A's two tsc errors (above) are theirs to resolve. No files outside my list were touched; no git write commands were run.
