# Claim: quick-kayinleong-112
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-112 (from origin/main e117277)
- started: 2026-12-14
- status: done
- summary: Sync the project inventory with the Skool classroom (every non-Archive project) and the client's "_D2 Project Info.xlsx" (all active):
  - add the projects Firestore does not have yet;
  - update existing projects with new information (no duplicates);
  - retire inventory projects that are in neither source, or that Skool files under Archive;
  - rank Finder recommendations by the Skool fire-icon count (more 🔥 = higher).
  Extraction is done by this Claude Code session, not by the app's production model calls.

## What will change

- **Ranking (code).** `ProjectDoc` gets an optional `heat` (the Skool 🔥 count, 0–3). The Finder orders results:
  1. in the asked area first;
  2. more 🔥 next;
  3. relevance last.
  The model never sees `heat`, `skoolId` or `skoolSection`.
- **Live data (scripts, dry run first, then `--apply --expect-plan <fingerprint>`, backup first, every write re-read, one audit row each).**
  - Excel field updates go through the existing 096 import runner.
  - Skool adds, write-up updates, 🔥, collateral links and retires go through a new sync runner (`scripts/sync-inventory-112.ts`).
  - Fact sheets go through the existing `scripts/ingest-client-factsheets.ts`.
- **Retire = `status: 'hidden'`**: the existing reversible soft delete. Nothing is deleted.
- **No production Claude calls.** This session read Skool and the sheet and wrote the hand-extracted fields into `sync-config.json`. Gemini embeddings are still used, because search needs them.

## What has changed

### Code (commits on this branch)

| Commit | Change |
|---|---|
| `ab557ed` | Claim. |
| `6cd344a` | Ranking by 🔥 (details below). |
| `4a6ca30` | `scripts/scrape-skool/login.ts:36`: `SKOOL_PASSWORD` is optional. Without it the script fills in only the email and the person types the password in the window. |
| `c160895` | `.planning/quick/quick-kayinleong-096/wbparse.py:226`: the bedrooms regex reads "1room", "2+1 Rooms" and "Dual Key 2 Rooms", and still rejects "3 bathrooms" and ranges. 9 new cases; verifier `--self-test` 8/8. |
| `9f0e38c` | Sync runner and planner (details below). |
| `4c0d2d7` | A repeat sync run treats already-created projects as done (`scripts/sync-inventory-112.plan.ts:272`), plus a test. |

Ranking by 🔥 (`6cd344a`):
- `src/firebase/collections.ts:432-444`: `heat?`, `skoolId?`, `skoolSection?`.
- `src/inventory/search.ts:1062`: `heatOf()` (finite ≥ 0, floored, else 0).
- `src/inventory/search.ts:1348`: the 🔥 sort after segment weights, before the in-area split.
- `src/inventory/search.ts:1535`: "other areas" alternatives sort by 🔥, then score. Over-budget alternatives stay cheapest first.
- `src/inventory/search.ts:1629`: `queryInventory` sorts by 🔥.
- `src/agents/finder/tools.ts:548`: `toInventoryRows` strips the three Skool fields before the model sees a row.
- 8 tests in `src/inventory/search.test.ts`, plus 1 in `src/agents/finder/tools.test.ts`.

Sync runner and planner (`9f0e38c`):
- `scripts/sync-inventory-112.plan.ts` is the pure planner:
  - every live project must land in exactly one decision, otherwise the plan reports a problem and nothing runs;
  - there is no fuzzy matching, only an alias table;
  - it never writes `name` or sheet-owned fields.
- `scripts/sync-inventory-112.ts` is the runner, with `--apply --expect-plan`, `--restore` and a backup plus collateral ledger.
- `.planning/quick/quick-kayinleong-112/sync-config.json` holds the aliases, creates, re-activation, retires and the Archive list.
- 16 planner tests.

### Live data (Firestore, 14 December 2026)

| | Before | After |
|---|---|---|
| Projects | 90 | 93 |
| Active | 86 | 89 |
| Hidden | 4 | 4 |

- **Added (3):**
  - Beverly TRX (`OpPrda5GecwQJ1OFqEPx`, 🔥🔥🔥, Skool + sheet);
  - Divine KLCC (`YN37fDrKkmnnFvCCsJRm`, sheet only);
  - Serene Kwasa Damansara (`VxjrynUmZJgAAtgpHeMe`, 🔥🔥, Skool only).
- **Re-activated (1):** Papyrus North Kiara (`jfGktrDLSRQpHdS7oVOE`, 🔥). It was a hidden placeholder and now carries its Skool write-up.
- **Retired (1):** Property 1 (`QOQWBk8ofys0pPSK4LcS`), a test record in neither source.
  - Aetas Damansara, Stonor 3 and Tribeca Bukit Bintang were already hidden and stay hidden.
  - None of the 7 Skool Archive projects existed in Firestore.
- **Updated:**
  - Sheet import: 9 projects, 40 field changes, 5 re-embedded. Report: `IMPORT-APPLY.md`; plan: `IMPORT-DRYRUN-pre-apply.md`.
  - Sync: 86 projects got `heat`, `skoolId` and `skoolSection`, and 12 got a newer Skool write-up. 13 were re-embedded and 31 Drive links were attached as collateral. Report: `SYNC-APPLY.md`.
  - Fact sheets: 83 refreshed (source label now 14 December 2026) and 2 created (Beverly TRX 4 chunks, Divine KLCC 2 chunks). Reports: `build/FACTSHEETS-*.md`, `new-projects/FACTSHEETS-*.md`.
- 🔥 among active projects: none 10, 🔥 35, 🔥🔥 22, 🔥🔥🔥 22.

Backups (gitignored, they hold full write-ups):
- import: `.planning/quick/quick-kayinleong-096/backups/2026-12-14T10-55-03-817Z/`
- sync: `.planning/quick/quick-kayinleong-112/backups/2026-12-14T10-55-30-767Z.json` (+ `.collateral.json`)

## Verification

- **Sync is complete.** A sync dry run after apply plans 0 creates, 0 patches, 0 collateral links, 0 problems (`SYNC-RECHECK.md`).
- **Sheet is complete.** The workbook was rebuilt with every project mapped (86 of 86, Park Green's duplicate row ignored), and an import dry run against live plans 0 changes across 87 projects (`recheck/IMPORT-RECHECK.md`).
- **Before/after snapshots** match the table above exactly. The only status changes are Property 1 (active → hidden) and Papyrus (hidden → active). The only new docs are the 3 creates.
- **Tests:**
  - full Vitest: 1919 passed, 223 skipped;
  - 1 file fails, `tests/finder-corpus-gates.test.ts`. It reads the gitignored `projects.inventory.json` corpus, which this checkout does not have, so the failure is not caused by this change.
- **Static checks:**
  - `tsc --noEmit` (both `tsconfig.json` and `tsconfig.typecheck.json`): 0 errors;
  - ESLint on every changed file: 0 errors, and the same 18 warnings `main` has (all in `search.test.ts`).
- **Secrets / PII scan** of every report committed here: no emails, phone numbers, keys or private-key blocks. Write-ups appear only as a character count.

## Regression report

- **Finder ranking.** The in-area order still comes first, so the 🔥 sort only reorders within the in-area group and within the other-areas group.
  - Over-budget alternatives keep cheapest first (test).
  - Projects without `heat` count as 0, so docs that never came from Skool behave as before (test).
- **Model input.** `toInventoryRows` strips `heat`, `skoolId` and `skoolSection` (test), so prompt contents and token counts are unchanged.
- **Sheet import (096).** The only parser change is the bedrooms regex. All 86 projects re-import with 0 changes, so the earlier imports still match their sources.
- **Status filter.** Retire uses the existing `status: 'hidden'`, which `searchProjects` already excludes. No query or rule changed.
- **Ruled out.** No Firestore rules, indexes, routes or UI changed, so the rules suite and Playwright are not affected.

## Known limitations

- Beverly TRX: 10 gross prices are held back (the sheet gives bare numbers with no unit). Nett from RM1,712,270 is used.
- Divine KLCC has no prices in the sheet, and no Skool page, so its 🔥 is 0.
- Serene Kwasa Damansara has no price (Skool states none), so `priceValue` is 0.
- Sierra Hijau (Landed) is sheet-only, so its 🔥 is 0.
- The kbDocs of retired projects were left in place. They are reachable only through a hidden project.
- The Skool login cookies sit in this session's scratch folder (outside the repo). The temporary Skool password should be changed.
- Not deployed. The ranking code needs a deploy before chat users see it; the data changes are already live.

## Undo

- Sync: `node_modules/.bin/tsx --env-file=.env scripts/sync-inventory-112.ts --restore .planning/quick/quick-kayinleong-112/backups/2026-12-14T10-55-30-767Z.json` (dry run), then add `--apply --expect-plan <fingerprint>`.
- Import: `node_modules/.bin/tsx --env-file=.env scripts/import-client-workbook.ts --restore .planning/quick/quick-kayinleong-096/backups/2026-12-14T10-55-03-817Z/projects-backup.json`, same two steps.
- A sync restore puts back patched fields only (it re-hides Papyrus, re-activates Property 1, and reverts 🔥 and write-ups). The 3 created projects, the 31 collateral links (ids in the `.collateral.json` ledger) and the 2 new fact-sheet docs stay until someone approves deleting them.
