# Claim: quick-kayinleong-115
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-115, from quick-kayinleong-114 d3fda3c. It builds on 114's admin cleanup, which touches the same pages. Neither branch is merged yet.
- started: 2026-12-28
- status: done
- summary: Owner request, 2026-12-28:
  - "unslop (not as in design, but in term of the usability of the admin dashboard)", with https://github.com/heydamir/unslop as the reference method;
  - "not all pages in admin pages is responsive, fix those too".

  Method taken from unslop: audit every sign with where it lives, then fix pass by pass. Keep every feature, its content and the order of sections, and invent no data. Unslop's visual passes (color, glow, gradients) are out of scope. This claim covers how the admin console works to use, and its layout on small screens.

  Pages: the admin console (`app/[lang]/(admin)/*`, plus the coach-group pages an admin uses: `/dashboard`, `/agents`, `/flags`) and the shared console shell and sidebar.

## What will change

Every sign and its fix is listed in `AUDIT.md`, which follows unslop's audit shape adapted to usability. You asked for fixes, not a review first, so unslop's "wait for approval" step is skipped. Every feature, its content and the section order stay.

**Layout on small screens:** three pages scroll sideways at 375px.
- The R1–R3 fixes cover `/dashboard` (787px), `/users` (214px) and `/usage` (78px).
- Seven tables scroll inside their own boxes with the row's action off screen. R4 hides secondary columns below `md`.

**Usability:**
- U1–U3 (findability): title search for 1,414 KB docs; name search for 93 projects; the add forms start collapsed so the list comes first.
- U4, U5, U7–U10 (copy and labels):
  - plain words instead of "RAG" and "pillar";
  - status labels instead of raw keys;
  - "—" instead of "0" for unknown beds;
  - local dates and readable actions in the audit log;
  - a distinct label per model-config field;
  - short search labels.
- U6 (data shown): agent emails instead of truncated uids on `/usage`.

**Split:** three executors with file-disjoint page groups.
- A: KB, inventory, WhatsApp import.
- B: coach dashboard, flags, agents, coach assignment.
- C: users, usage, audit log, model config, leads, roles, cohorts, conversations, home.

i18n changes go only through the locked `i18n-patch.mjs`.

## What has changed

| Commit | Change |
|---|---|
| `4317d8b` | Claim. |
| `276cbe1` | `AUDIT.md` (direction, then every sign with where it lives) and `i18n-patch.mjs`, a locked en/ms/zh patcher for parallel executors. |
| `10bef10` | The usability and responsive pass, 42 files. Executors A, B and C each own a page group, plus orchestrator fixes. Details per page are in `TA/TB/TC-SUMMARY.md`. |

Orchestrator fixes, made after the executors reported, from the browser sweep:
- `console-shell.tsx`: `SidebarInset` gets `min-w-0`. Beside the sidebar, the content column never shrank below its widest table, which is why five pages scrolled sideways at 768px.
- Table-cell responsive toggles move from `md` to `lg` in 12 files. From `md` the sidebar takes 256px, so secondary columns now return only at 1024px.
- `/inventory`: actions stack and Tenure is hidden until `xl`.
- `/cohorts`: the actions wrap.
- Long titles in the KB list and the dashboard explorer wrap with `overflow-wrap:anywhere`.
- The audit-log targets `knowledgeGaps` and `projects` get labels.

New pure helpers, each with tests:
- `app/[lang]/_lib/list-search.ts`: the search filter.
- `app/[lang]/_components/add-panel.tsx`: the collapsed add form.
- `(coach)/_components/dashboard-labels.ts`
- `(admin)/audit-log/labels.ts`
- `(admin)/usage/agent-emails.ts`: chunked `getUsers`, never logged.

## Verification

### Regression report

**What was tested**
- **Test suite.** `npx vitest run`: 1954 passed, 223 skipped. One failure, `tests/finder-corpus-gates.test.ts`, is an ENOENT on the gitignored corpus and fails the same way before this claim.
- **Types and lint.** `tsc --noEmit` reports 0 errors. ESLint reports 0 errors; the 4 warnings were already there.
- **Translations.** en, ms and zh have identical key sets of 862 keys each, and the lock was released.
- **Browser sweep.** Local dev server on this branch, signed in as admin. Every admin page was measured in iframes at 375, 768, 1024 and 1280px.
  - Page-level sideways scroll is 0 on all 16 pages at all four widths. Before: `/dashboard` +787px, `/users` +214px and `/usage` +78px at 375; `/kb` +197px, `/inventory` +256px, `/leads` +178px, `/roles` +33px and `/audit-log` +25px at 768.
  - Each row's action is inside the table's box at every width, except the `/roles` capability × role matrix, which scrolls by design.

**What passed (seen in the browser)**
- The KB search "pavilion damansara" matches across all documents and returns 5 pages of results.
- `/dashboard` on a phone shows "Onboarding · Not started" instead of raw keys.
- An audit-log row reads "28 Dec 2026, 12:20 pm · Coach viewed agent data · Agent profile".
- `/usage` shows agent emails.
- The model-config labels read "New model ID for Coach / Finder / Reply / Router / Grader".

**What was ruled out, and why**
- **Features.** None removed; every server action, gate and query is unchanged, apart from the `/usage` email lookup.
- **The 114 work.** `initial-cid` and the flag links were not touched, and the cohort badge was not re-added.
- **Tests.** No existing test was changed.

**Left as suggestions for the owner (not changed)**
- `/conversations` opens empty until a search. A recent-conversations list would be a new feature.
- The relative times in the stall inbox ("2d ago") are hard-coded English, and the funnel tooltip shows the raw key "count".
- The audit-log time is shown in Asia/Kuala_Lumpur, so the server and client render the same; it is not the viewer's browser zone.
