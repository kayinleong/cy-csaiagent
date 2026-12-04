# Claim: quick-kayinleong-111
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-111 (from origin/main 0de90d4)
- started: 2026-12-04
- status: in-progress
- summary: Focus-group prep from the bosses' review:
  - the Finder asks clarifying questions when a request is vague;
  - the result table gets an Availability column;
  - the Auto / Coach / Finder mode switch is removed, and every message goes to the Finder.

## The feedback
1. "the AI should prompt more questions clarify with the user.. if the question is vague.. like 'Suggest me RM 1.2 mil project'". Measured today with the real Finder: that prompt runs a search straight away and lists about 50 projects across the inventory.
2. "add one more column that indicate if the project is either sold out or available". Live data today: 86 active and 4 hidden projects. Search shows active projects only (the no-sold-out-recommendations rule). Of the active ones, none is fully sold out and 5 have some layouts sold out (DC Residensi 14/18, Southpoint 5/11, Sentral Suites 3/7, One Eleven 1/6, Eden BRDB 1/5).
3. "rn there have 3 mode, auto, finder and coach, remove them and the default mode is always finder".

## What will change
**Wave 1 (contract, orchestrator)**
- EN / BM / 中文 strings:
  - the availability column;
  - the Finder-only placeholder and welcome subtitle;
  - three Finder suggestion cards.
- `FinderRow` gains `availability` ('available' | 'sold_out'), `soldOutLayouts` and `layoutCount`.

**Wave 2 (parallel, file-disjoint)**
- A. Orchestrator, clarifying questions (`src/agents/finder/prompt.ts`, `app/[lang]/chat/match-list.tsx`).
  - A request that names only one thing among area, budget, bedrooms and purpose (e.g. only a budget) gets up to three short questions for the missing ones, in one `clarifyingQuestion`, before any search. "Just show me" still skips the questions.
  - The question renders with line breaks.
- B. Orchestrator, availability column (`src/inventory/search.ts`, `src/agents/finder/tools.ts`, `app/[lang]/chat/match-table.tsx`, tests).
  - Each match carries its layout availability: sold out when every listed layout is sold out, otherwise available, with "N of M layouts sold out" when some are.
  - The table shows an Availability column.
  - The prompt never presents a sold-out project as available.
- C. Subagent, mode removal (`app/[lang]/chat/chat-header.tsx`, `chat-shell.tsx`, `chat-input.tsx`, `hero-empty-state.tsx`, `app/api/chat/route.ts`, their tests).
  - No mode switch.
  - The route always uses the Finder: no router call, and an old client's override is ignored.
  - The welcome cards are Finder prompts.
  - The placeholder and subtitle are Finder-only.
  - "Talk to my coach" (escalation) stays.

**Wave 3:** full tests, tsc and lint. Real runs: the vague prompt (asks), a specific prompt (searches), and "just show me". A browser check of the header, the welcome screen and the column.

## What has changed
(pending)

## Verification
(pending)
