---
status: complete
claim: quick-kayinleong-115
executor: B
pages: /dashboard, /flags, /agents, /agents/[uid], /coach-assignment
---

## Goal

Make the coach-group pages and /coach-assignment usable at 375px and say things in people's words (AUDIT.md R1, R4, R5, U8, U10).

## Changes Made

All under `app/[lang]/(coach)/` unless stated.

- `dashboard/page.tsx:188` (R1) section grid is `grid-cols-1` (minmax(0,1fr)), so a wide table scrolls inside its box and no longer widens the page.
- `_components/downline-table.tsx` (U8): stage and checkpoint go through the existing `journeyStageLabel` / `journeyCheckpointLabel` (the same mapping /agents uses). Days reads "{n} days". Progress reads "Step {n}" ("—" when 0). The value is the 1-based checkpoint position from `checkpointVelocity`. (R4) Checkpoint, Days and Progress are hidden below `md`; the checkpoint shows under the stage badge. The email cell wraps.
- `_components/stall-inbox.tsx` (U8): the badge shows a short label (Stalled / Knowledge gap) instead of the raw key. The long explanation ("Stalled — no activity for 2+ days") is stated once above the list, per distinct reason, instead of on every row. The row wraps on phones.
- `_components/dashboard-labels.ts` and `dashboard-labels.test.ts` (new): pure label helpers (KB status, pillar, stall reason) with 6 unit tests.
- `_components/kb-doc-explorer.tsx` (U10, U8, R4): placeholder is now "Search titles" with an aria-label. Status and "Used by" show labels. Language, Used by and Version are hidden below `md`. The retry button no longer reads "Loading documents…".
- `_components/reply-quality-panel.tsx`, `funnel-v2-panel.tsx`, `knowledge-gap-agg-panel.tsx`, `correction-eval-panel.tsx` (U8, R1, R5): the duplicate card heading is removed, because the page's section heading already has it, and the subtitle stays. Inner grids use `grid-cols-1` and then `md:grid-cols-2`. Funnel stage labels are translated. The gap panel's "By pillar" tab is now "All", with Coach/Reply labels from i18n, and its subtitle says "by assistant".
- `_components/metrics-panel.tsx` (U8, R1): chart stage labels are translated. The ramp chart legend and tooltip say "Step" and "Days" instead of the raw keys "checkpoint" and "days".
- `flags/flag-queue.tsx` (R4): Reason, Status and Flagged columns are hidden below `md`. The status and the reason sit under the conversation id on phones. Row actions stack, so the action stays on screen. `conversation-link.ts` is untouched.
- `agents/agent-list.tsx` (R4, U8): Checkpoint column is hidden below `md` and shown under the stage. The email wraps. Labels already used the journey mapping.
- `agents/[uid]/page.tsx` (R4): the header wraps, the long email breaks, and the metric grids are `grid-cols-1`. The cohort badge was not re-added.
- `app/[lang]/(admin)/coach-assignment/coach-reassign.tsx` (R4): the pickers are `w-full sm:w-72`. They were a fixed 288px.

### i18n (via the locked helper, patch `i18n-B-1.json`)

Added (EN, BM and ZH):
- `dashboard.daysValue`, `dashboard.stepValue`
- `dashboard.status.{published,unpublished,superseded}`
- `dashboard.pillar.{coach,finder,reply}`
- `dashboard.reasonKbMissBadge`, `dashboard.kbExplorerRetry`
- `dashboard.rampSeriesStep`, `dashboard.rampSeriesDays`
- `dashboard.v2.gapAll`

Changed:
- `dashboard.kbExplorerSearch` is now "Search titles".
- `dashboard.rampChartSubtitle` now says "Journey step and days per agent".
- `dashboard.v2.gapAggSubtitle` now says "by assistant".

Deleted: `dashboard.v2.gapByPillar` (grep showed it unused after the tab rename).

## Verification

- `npx vitest run "app/[lang]/(coach)" "app/[lang]/(admin)/coach-assignment" src/i18n`: 7 files, 31 tests pass. No existing test was modified.
- `npx tsc --noEmit`: the only errors are in `app/[lang]/(admin)/usage/agent-emails.test.ts` (sibling, not mine). None in my files.
- `npx eslint` on every changed and added file: 0 errors. One warning, `_lang` unused in `coach-reassign.tsx:67`; it was already there and was not touched.
- Key parity: every key in `en` is in `ms` and `zh`. `ms` and `zh` carry two extra keys, `_note` and `_review`, that were there before; `src/i18n` parity test passes.

## Regression

- The `/dashboard` role gate, queries, actions and server logic are untouched. No props or types changed, and `AgentRow` is the same.
- `MetricsPanel` reads `agent.velocity` and `agent.daysInJourney` as before. Only the chart series keys are now translated strings.
- Stall resolve and "View chat" are unchanged. Pagination, the correction dialog and the KB explorer fetch and filter are unchanged.
- Flags review and dismiss, the audited deep-link and `flagConversationHref` are unchanged (its test passes).
- `/agents` links still go to `/agents/[uid]`. Record-first-close is unchanged.
- The coach-assignment flow and confirm dialog are unchanged.

## Blockers

None. Not checked in a browser at 375px or 1280px; the orchestrator does that. Items I did not change:
- The "Nd ago" and "just now" relative time strings in stall-inbox and knowledge-gap-feed are hard-coded English (out of scope).
- The funnel bar charts' tooltips still show the raw series key "count".
