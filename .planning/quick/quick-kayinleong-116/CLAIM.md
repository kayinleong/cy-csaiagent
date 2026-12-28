# Claim: quick-kayinleong-116
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-116, from quick-kayinleong-115 at 4620306. Stacked on 114/115; none are merged yet.
- started: 2026-12-28
- status: done
- summary: The owner's requests of 2026-12-28 (screenshot of /en/inventory):
  - Admin pages
    - Remove the WhatsApp import page.
    - Remove "Import via CSV" on /inventory.
    - Remove the cohorts page and all cohort data.
    - Remove the leads page and all lead data.
  - Inventory
    - A project's collateral view shows everything already ingested, not only a "create" form.
    - Clicking a project opens a slide-out panel instead of expanding below the table, where nobody notices it.
    - The table gets sorting and filters.
  - Chat
    - The three modes become one auto chat.
    - Remove leads.
  - Data
    - Clear all conversations and all usage limits, but keep token tracking.
    - Remove redundant or unused KB and project data without deleting any current project information.

## Owner decisions (2026-12-28, answered in chat)

**D1. Chat: Finder and Reply in one auto chat, with no lead.**
- One chat finds projects and drafts WhatsApp replies when a message is pasted, routed automatically.
- Drafting no longer needs a lead, and the lead code is removed.
- Coach is no longer a routed mode. "Talk to my coach" stays.
- These still apply:
  - no auto-send (copy to clipboard);
  - `no_sop_match` instead of invented SOP content;
  - PII pseudonymized at the Claude boundary;
  - an audit row on every client-related conversation.

**D2. Delete all conversation data and the rate limits.**
- Delete:
  - 539 `conversations` and their 1,526 `messages`;
  - 1 `conversationFlags`;
  - 19 `escalations`;
  - 2 `knowledgeGaps`;
  - 5 `rateBudgets`.
- Keep:
  - `usageEvents` (690) and `usageRollups` (57), which are the token tracking;
  - `auditLogs`, which are immutable (PDPA);
  - `replyEdits` (2), which were not in the confirmed list.

**D3. Redundant KB and project data to delete:**
- 249 `kbDocs` with status `superseded`, plus their 324 `kbChunks`;
- all `kbIngestionJobs`: 1,325 complete, plus 3 stuck as pending or processing;
- duplicate `collateral`: 1,168 docs that repeat the same project and link (one per project and link is kept), plus 2 with no `externalUrl`.

Kept:
- every active and hidden project;
- every published KB doc;
- every unique collateral link.

Firebase Storage objects are not touched.

**D4. Delete the cohort data.**
- Delete the 1 `cohorts` doc and remove `cohortId` from the 2 `agentProfiles` that carry it.
- `leads` and `leadContext` are already empty (0 docs).
- The cohort UI goes everywhere, including the cohort filter on /usage.

**Data safety.**
- Every delete runs through a script with a dry run that prints a plan fingerprint, then `--apply --expect-plan <fingerprint>`.
- A full JSON backup of every document goes to the gitignored `backups/` folder before the first write.
- After each write the script re-reads to confirm.
- One audit row per category.

## What will change

Four parallel executors, each owning separate files:
- **E1, inventory:**
  - remove CSV import;
  - a slide-out Sheet for edit and collateral;
  - a collateral panel that lists existing collateral and the project's KB documents;
  - sorting and filters.
- **E2, page removal:**
  - remove WhatsApp import, cohorts and leads (routes, nav, i18n, tests);
  - remove the cohort UI on /usage and elsewhere.
- **E3, chat:** Finder plus Reply, auto-routed, with no lead (D1).
- **E4, data:** the cleanup script and its dry run only. The orchestrator reviews the plan, then applies it.

## What has changed

| Commit | Change |
|---|---|
| `96d5a49` | Claim, plus the read-only data counters. Backups added to `.gitignore`. |
| `bb35dac` | **E2.** Removed `/whatsapp-import`, `/cohorts` and `/leads`: 10 files, sidebar, i18n. The cohort type and queries are gone, and days to first close is now org-wide. Orchestrator part: the conversation log has no Lead column, and the agent profile has no "Active leads" tile. |
| `452b27b` | **E1.** Inventory: CSV import removed. A slide-out Sheet with Details and Collateral tabs. Collateral lists the existing links (grouped, de-duplicated) and the project's KB documents, then the add form; it loads through `loadProjectLibraryAction`, which is admin-gated. Sort by name, status, price and beds; filter by status, tenure, bedrooms and price band over all projects. |
| `0e0f42f` | **E3.** One auto chat routes to finder or reply; coach is no longer routed, and "Talk to my coach" stays. Reply needs no lead: the lead picker, lead actions and `leadContext.ts` are removed, and `replyEdits.leadId` is optional. Two PDPA holes closed: the reply prompt and the router classifier now get the redacted text. A stale stored conversation starts a fresh thread quietly. A new hero card. The router and reply gold sets are updated (not run, live-pilot gated). |
| `de9ebc0` | **E4.** The data-cleanup runner and its report, `cleanup-data.APPLY.md`. |

### Live data (Firestore, 28 December 2026)

Applied with `cleanup-data.ts --apply --expect-plan ce60fb57…`. The dry run was re-run just before applying, and the fingerprint was unchanged.

- **Deleted, 7,651 docs:**
  - 539 conversations and 1,526 messages. 11 of those messages sat under conversation ids that had no conversation doc.
  - 1 conversation flag, 19 escalations, 2 knowledge gaps, 5 rate budgets.
  - 249 superseded KB docs and 324 chunks.
  - 1,328 ingestion jobs and their 2,489 shard sub-docs. The 3 non-complete jobs were last updated on 23 June and 6 September, so they were stale.
  - 1,168 duplicate collateral links.
  - 1 cohort.
- **Fields removed:** `cohortId` on 2 agent profiles.
- **Kept:**
  - 1 collateral doc with no link but with a storage path.
  - All 93 projects.
  - All 1,165 published KB docs and their 34,600 chunks.
  - 10,883 unique collateral links.
  - Usage events (690) and rollups (57).
  - The audit log (2,973, plus 14 cleanup rows).
  - replyEdits (2).
  - Firebase Storage was not touched.
- **Safety:**
  - A backup of every deleted doc and field went to `backups/2026-12-28T04-47-09-337Z.json` (42.8 MB, gitignored) and was read back intact before the first delete.
  - Re-reads found 0 planned refs left, 0 cohortId fields left and 0 count mismatches in the kept collections.
  - 14 `data_cleanup` audit rows were written.
  - To undo: `--restore <backup>`.

## Verification

### Regression report

**What was tested**
- `npx vitest run`: 1,996 passed and 223 skipped. The one failure, `tests/finder-corpus-gates.test.ts`, is an ENOENT on the gitignored corpus and fails the same way before this claim.
- The cleanup runner's own suite: 20 of 20 pass, covering the planner, the collateral keep rule, the fingerprint, phantom parents and the backup serde round trip.
- `tsc --noEmit`: 0 errors after `next typegen`.
- ESLint: 0 errors (7 older warnings).
- i18n: en, ms and zh each have the same 726 keys.
- Live re-count after the cleanup: see the counts above. Every kept collection is unchanged; the audit log grew by 14.

**What passed**
- The router tests: a pasted WhatsApp message goes to reply; a budget and area question goes to finder; a coach-like question goes to finder.
- The reply route works with no `leadId`. The draft never auto-sends, `no_sop_match` holds, and the audit row has no lead reference.
- The stale-thread tests (9).
- The inventory list-view tests (20), link-label tests (4) and project-library tests (13).
- The sidebar test: no role sees the removed pages.

**Ruled out**
- **KB pages after the job deletion:** with no job, `readIngestedContent` returns `jobStatus: null`, and the KB doc page shows its normal view. The two published docs that showed a stale "processing" no longer do.
- **Rate limits:** the budget doc is created again on first use (quick-008).

**Browser check (2026-12-28, local dev server on this branch, owner signed in as admin)**
- **`/en/inventory`:**
  - There is no CSV import. The headers Name, Status, Price and Beds sort (`aria-sort`).
  - The filters for status, tenure, bedrooms and price band work: "3 bedrooms" sorted by price gives "13 of 93 projects", cheapest first, with Clear filters.
  - Collateral opens a 640px right-side panel showing "Collateral on file (69)", grouped by Drive, drone footage, project info, showroom video and WhatsApp media ("Show all 64"), followed by the project's KB documents.
  - At 375px: no page overflow, the table fits (343/343), and the panel is full width with no overflow.
- **`/en/chat`:**
  - The chat loads after the conversation wipe with no error toast; the remembered thread was deleted.
  - There are 5 hero cards, including "Paste a WhatsApp message to draft a reply". Tapping it fills the input and focuses it, without sending.
  - The placeholder and subtitle name both abilities. There is no lead picker.
- **Removed pages:** `/en/whatsapp-import`, `/en/cohorts`, `/en/leads` and `/en/erasure` return 404.
- **Not done:** no chat message was sent. That would make a production model call and create a new conversation right after the wipe; routing is covered by unit tests.

**Left as suggestions**
- In the collateral panel, Google Drive links all read "drive.google.com". A clearer label ("Google Drive folder") would tell them apart.
- On narrow screens the stacked Edit / Collateral / Hide buttons make rows tall. Clicking the project name already opens the panel.
- The deployed app still runs older code until the next deploy.
