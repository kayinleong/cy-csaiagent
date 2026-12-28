---
claim: quick-kayinleong-115
date: 2026-12-28
method: unslop (heydamir/unslop, CC BY 4.0, by Damir Sokolovsky) adapted from visual design to usability and layout
evidence: local dev server on quick-kayinleong-114/115, signed in as admin; every admin page measured at 375px and outlined at 1280px
---

# Admin console: usability and responsive audit

## Direction

Unslop's five lines, applied to usability.

- **Product.** The console where D2's admins look after what the AI agents know and do: the knowledge base, the project inventory, users and roles, flagged conversations and usage.
- **Character.** Plain, exact, task-first.
- **Moments.** On each page, the list that page exists to manage comes first and can be searched: documents, projects, users. "Add" stays available but no longer pushes that list off the screen.
- **Signature.** Every value reads in people's words:
  - emails or names instead of IDs;
  - dates in local format instead of ISO strings;
  - statuses as labels ("Published", "Active") instead of raw keys;
  - no internal jargon ("RAG", "pillar", collection names).
- **Small screens.** At 375px no page scrolls sideways. Tables keep the columns needed to act, and the rest drop below the `md` breakpoint. Header controls wrap.

The rules carried over from unslop: keep every feature, its content and the order of sections; invent no data; never replace one kind of clutter with another. Its visual passes (color, glow, gradients, type) are out of scope.

## Signs found

### Layout on small screens (measured at 375px)

| # | Where | Sign | Fix |
|---|---|---|---|
| R1 | `/dashboard`, `(coach)/dashboard/page.tsx` `grid gap-8` | The page scrolls sideways by 787px. A grid track grows to the widest table, so the whole page widens. | `grid-cols-[minmax(0,1fr)]` on the section grid (or `min-w-0` on its children). The table then scrolls inside its own box. |
| R2 | `/users`, `(admin)/users/page.tsx` `grid gap-10` | The page scrolls sideways by 214px. Same cause. | Same fix. |
| R3 | `/usage`, `usage-dashboard.tsx` | The page scrolls sideways by 78px. The header row (title plus a fixed `w-40` select) does not wrap, and a `grid-cols-2` chart row is too wide at 375. | Let the header wrap, make the select full width on phones, use a single column below `sm`. |
| R4 | Tables on `/kb` (681px wide), `/inventory` (938), `/audit-log` (940), `/leads` (673), `/roles` (530), `/cohorts` (471), `/flags` (428) | At 375 they scroll sideways inside their box, and the row's action is often off screen. | Keep the identifying column, the status and the actions. Hide secondary columns below `md` (e.g. Lang/Version on KB; Tenure/Location on inventory; Target on audit log). The roles matrix keeps scrolling, since it is a matrix by nature. |
| R5 | The same `container … grid gap-*` page wrapper is copied on other pages | The R1 failure is waiting for the next wide table. | Apply the `minmax(0,1fr)` column wherever a page's section grid holds a table or chart. |

### Usability

| # | Where | Sign | Fix |
|---|---|---|---|
| U1 | `/kb` | 1,414 documents at 10 per page (142 pages) and no search. | Add a title search over the list, matched across all pages, not only the current page. |
| U2 | `/kb`, `/inventory` | The add form sits above the list and pushes it below the fold. `/inventory` shows two "Add project" headings (a section h2 plus a card title). | Keep the section order, but start the add form collapsed behind an "Add document" / "Add project" button. Drop the duplicate heading. |
| U3 | `/inventory` | 93 projects and no search. | A name search over the list. |
| U4 | `/kb` copy | The subtitle reads "chunked and indexed for RAG retrieval". The table column says "Pillar" while the form says "Used by" for the same thing. Status shows as the raw key "published". | Use plain words ("The AI agents answer from published documents"), "Used by" in both places, and status labels. |
| U5 | `/inventory` table | Beds shows "0" when the count is unknown. Status shows as the raw key "active". | "—" for an unknown count, and status labels. |
| U6 | `/usage`, per-agent breakdown | The agent column shows a truncated uid ("…ioGryhN2"). | Show the agent's email, resolved on the server in chunks like quick-011/012 did. Never log it. |
| U7 | `/audit-log` | Time is a raw ISO string ("2026-12-28T04:04:47.969Z"). Action is a raw key ("coach_drilldown"). Target is a collection name ("agentProfiles"). | Local date and time. A readable action label with the key kept as a muted hint. A readable target. |
| U8 | `/dashboard` | Stage and checkpoint show raw keys ("onboarding", "start"). Progress reads "#0". The "Reply Quality" heading appears twice. "By pillar" is jargon. | Labels for stage and checkpoint, a progress value a person can read, one heading, and "By assistant" (or the existing "Used by" wording). |
| U9 | `/model-config` | All five inputs share the label "New model ID", so a screen reader hears five identical fields. | Put the pillar in each label ("New model ID for Finder"). |
| U10 | Search placeholders | "Search by title…" and "Search by conversation ID or agent email…". | Short labels ("Search titles", "Conversation ID or agent email"), no trailing ellipsis. |

### Seen and left alone

- **`/conversations` opens empty.** It shows only a search box until you know an ID or email. A "recent conversations" list would be a new feature, so it is a suggestion for the owner, not a change here.
- **`/leads` shows a lead labelled `<LEAD_ID:…>`.** That is the stored label (pseudonymised data), not a UI fault.
- **Inventory Hide/Unhide has no confirmation.** It is a reversible toggle, which is fine.
- **The roles matrix scrolls sideways on phones.** A capability × role matrix needs every column.

## Passes, in order

1. **Layout:** R1–R5.
2. **Copy and labels:** U4, U5, U7, U8, U9, U10.
3. **Findability:** U1, U3, U2.
4. **Data shown:** U6.

Each executor owns a group of pages and runs every pass on them.
