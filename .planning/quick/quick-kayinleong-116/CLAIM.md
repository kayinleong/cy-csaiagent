# Claim: quick-kayinleong-116
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-116, from quick-kayinleong-115 at 4620306. Stacked on 114/115; none are merged yet.
- started: 2026-12-28
- status: in-progress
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

(Filled in as work completes.)

## Verification

(Filled in before close.)
