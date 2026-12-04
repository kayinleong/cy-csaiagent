# Claim: quick-kayinleong-111
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-111 (from origin/main 0de90d4)
- started: 2026-12-04
- status: done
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
Commits:
- cc2aed5 (contract)
- 9e3ec71 and ec2d342 (clarifying questions)
- ff0bf60 (availability)
- 0e5deee (Finder-only chat, built by a Sonnet subagent, file-disjoint, reviewed before commit)
- 95e2526 (e2e)

**1. Clarifying questions**
- `src/agents/finder/prompt.ts`: a new "Vague Requests" section.
  - Count the request's area / budget / bedrooms / purpose; earlier turns count.
  - With only one stated: a JSON `clarifyingQuestion` with at most three numbered questions for the missing ones, before any search, ending with how to skip.
  - Asked once. "just show me" / "any" / "skip" searches.
  - Two or more stated: search now.
  - The old unconditional purpose question is folded in, and the override section is cross-referenced.
- `src/agents/finder/tools.ts`: the rule is ENFORCED by the search tool, because the prompt alone asked in only 1 of 3 real runs.
  - `statedCriteria` counts area, budget, bedrooms, purpose, tenure and a commercial property type.
  - With at most one, the tool returns `needs_clarification` with `missing` (area, purpose, bedrooms, budget; at most three), never calls `searchProjects`, and empties the table.
  - `skipClarification` (only for "just show me", answered questions, or a request specific in another way) lets the search through.
- `app/[lang]/chat/match-list.tsx`: the clarifying question renders as sanitised markdown, so the numbered list keeps its lines.

**2. Availability column**
- `src/inventory/search.ts`: `layoutAvailability(unitTypes)`. Every match and alternative carries `availability` { status, soldOutLayouts, layoutCount }; sold out only when every listed layout is sold out.
- `tools.ts`: the row carries `availability`, plus the counts when layouts are listed.
- `match-table.tsx`: an Availability column right after Price.
  - "Available", with "N of M layouts sold out" underneath when some layouts are sold out.
  - "Sold out" when all are.
  - A dash for an older row.
  - `COLUMN_COUNT` is now 9.
- `prompt.ts`: a sold-out project is said plainly, never offered as available, and goes last.
- EN / BM / 中文 strings.

**3. Finder-only chat** (subagent)
- `app/api/chat/route.ts`:
  - pillar always 'finder', routeDecision `finder:finder_only`;
  - `routeAsync` is no longer called (no classifier call);
  - an old client's override is parsed but ignored.
- `chat-header.tsx`: no pillar switch; one row. Logo, title and language toggles stay hidden below sm, exactly as before.
- `chat-shell.tsx`, `chat-input.tsx`: no pillar state. Every send carries `override: 'finder'` and is decoded as Finder output. The Reply-only lead gate and lead picker mount are removed.
- `hero-empty-state.tsx`: four Finder cards (finder, finderInvest, finderFamily, finderCompare), the Finder subtitle, no mode chip.
- Coach / Reply / router modules stay in the codebase, unreachable from the chat; old Reply turns still render in history.
- `e2e/reply-draft.spec.ts` is skipped (no Reply tab), with the reason.

**Tests:**
- `tools.test.ts`: 5 new (vague check ×4, availability row), allowlist at 20 keys.
- `search.test.ts`: 2 new (availability).
- `finder.test.ts`: 1 new (vague rule).
- `finder-clarifying.test.ts`: 2 new.
- `finder-availability.test.ts`: 4 new.
- Subagent:
  - route and chat-route assert Finder for coach / reply overrides and that `routeAsync` is never called;
  - `reply-pillar-flag.test.ts` rewritten: no switch, the four Finder cards, a tap sends no pillar;
  - `mobile-layout` and `lead-required` updated;
  - Reply / Coach routing tests retired.
- `project-detail.test.ts`: its old-path reproduction opts out of the vague check.

## Verification
- **Real Finder** (claude-sonnet-4-6, this branch's code, live data, read-only):
  - **"Suggest me RM 1.2 mil project":**
    - Before: a search with about 50 rows.
    - After: asked in 5 of 5 runs (EN ×4, BM ×1): area, own stay or investment, bedrooms, then how to skip.
    - The first two EN runs answered in plain text instead of the JSON envelope (the chat would still show them as text). After spelling out the JSON shape, both re-runs returned the JSON `clarifyingQuestion`.
  - **"3 bedroom in Bangsar under RM1.5M for own stay":** searched straight away, no question. Every row carries availability.
  - **Vague prompt, then the question, then "just show me":** searched (budget only), no second question.
- **Browser** (a temporary fixture page with the real ChatHeader, HeroEmptyState and MatchList; not committed, moved out of the repo afterwards):
  - The header has no Auto / Coach / Finder controls: "D2 Agent Assistant · EN BM 中文 · Talk to my coach".
  - Four Finder cards.
  - The clarifying question renders as a three-item list.
  - The Availability column comes after Price, with "Available · 14 of 18 layouts sold out", "Available" and "Sold out".
  - At 375px there is no horizontal page scroll (scrollWidth 375). The mobile header hides the title and language toggles, as it did before.
- **Tests and checks:**
  - `npx vitest run` passes 1894, 223 skipped. The only failure is `tests/finder-corpus-gates.test.ts`, which needs the gitignored `projects.inventory.json` (it failed before this claim too).
  - `npx tsc --noEmit -p .` clean.
  - `eslint` on every changed file: 0 errors (24 warnings, the test files' existing unused-mock and unused-directive pattern).
  - Secret scan of the diff: clean.

## Regression report
- **Specific searches** (two or more criteria): unchanged; the tool searches exactly as before (tests). The table, alternatives (110) and summary are untouched.
- **Detail requests and named-project questions** use projectDetail, which the vague check does not touch.
- **The Details button** sends its prompt through `handleSuggestion` (onAsk), and still opens inline (108/109).
- **Routing.** Every message goes to the Finder.
  - Coach-style questions ("walk me through my first viewing") now get the Finder, which declines out-of-scope questions as before.
  - Talk to my coach (escalation) is unchanged.
- **Leads.** The Finder's per-lead criteria memory (finderSlot) only ever ran with a leadId, and only the Reply lead picker set one, so a Finder user never had it. Nothing changes for them; the leadId prop is kept for a future lead picker.
- **Availability** is display plus a prompt rule only. Search filtering and ranking are unchanged; sold-out-status projects are still never returned.

## Known limitations
- **Not deployed:** nothing is pushed or merged.
- **Availability is layout-level.** Today it shows "Available" on every row: no active project is fully sold out, and 5 are partly sold out. "Sold out" appears only if every listed layout of a listed project is marked sold out in the client sheet. Projects whose status is sold_out are never listed (the no-sold-out-recommendations rule).
- **Vague-check edge cases.** It counts the structured criteria the model passes. A request that is specific in a way the tool has no field for (a developer name, "near an MRT") relies on the model setting `skipClarification`.
- **Coach Q&A is unreachable from the chat.** Onboarding and SOP questions get the Finder's out-of-scope reply.
