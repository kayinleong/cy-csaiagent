---
status: complete
---

## Goal

Write, test and dry-run (never apply) the safe data-cleanup script for quick-kayinleong-116 decisions D2 (conversations and rate limits), D3 (superseded KB data, ingestion jobs, duplicate collateral) and D4 (cohort and lead data).

## Changes Made

All files are under `.planning/quick/quick-kayinleong-116/`. No git operations, no files outside `cleanup-data*`, `PLAN-cleanup.md` and this summary.

- `cleanup-data.plan.ts` — pure planner over snapshot arrays. Emits the sorted delete refs, field deletes, keep/delete reasoning, the non-complete ingestion jobs with timestamps, and the fingerprint (sha256 over sorted deletes plus field deletes). It raises a problem if it would ever delete outside the confirmed collections or a kbDoc that is not superseded.
- `cleanup-data.serde.ts` — lossless backup encoding (Timestamp, Date, vector, GeoPoint, bytes, DocumentReference, NaN) and the one-entry-per-line backup file layout with a parser.
- `cleanup-data.ts` — the runner.
  - Dry run (default) writes `PLAN-cleanup.md`.
  - `--apply --expect-plan <fp>` refuses on a fingerprint mismatch or any problem.
  - Backup is streamed to `backups/<stamp>.json` (gitignored) and read back before the first write.
  - Deletes are in batches of 400, children before parents.
  - It re-reads to confirm every planned ref is gone, every cohortId is gone from a profile that still exists, and every collection count matches. Collections the app appends to are only required not to shrink.
  - One `data_cleanup` audit row per category (actor `data-cleanup-116`).
  - Apply report goes to `cleanup-data.APPLY.md`.
  - `--restore <backup>` is dry-run by default; apply needs the backup's own fingerprint, rewrites the docs and re-compares each to the backup.
- `cleanup-data.plan.test.ts` — 20 tests (see Verification).
- `cleanup-data.vitest.config.ts` — the repo vitest config does not include `.planning/`, so this config runs the claim-folder tests.
- `PLAN-cleanup.md` — the dry-run report (counts, sample ids, fingerprint, no contents).

Rules as built:

- A kbChunk belongs to a doc through `docId` (verified against `KbChunkDoc`).
- Collateral is grouped by `projectId` plus the link (`externalUrl`, else `storagePath`). The keeper is the doc with both a url and a storage path, then the earliest Firestore createTime, then the lowest id. A doc with no link at all is deleted. A kept doc with a storage path but no url is listed as "not openable, kept".
- Every ingestion job goes, together with its `shards` subcollection.
- Subcollections are found recursively for every parent that is deleted, plus "phantom" parents (see Deviations).

## Verification

- `npx vitest run --config .planning/quick/quick-kayinleong-116/cleanup-data.vitest.config.ts`: 1 file, 20 tests passed. Covered:
  - D2 subcollections and the kept collections;
  - chunks that map to superseded docs only;
  - jobs with shards and stale-job timestamps;
  - the collateral keep rule (both url and path, then earliest, then lowest id), order independence, link-less delete, the "no url but has storagePath" keep, and storagePath-only dedupe;
  - D4, including that profiles are never deleted;
  - fingerprint stability across input order and its sensitivity to changes;
  - serialize/deserialize round trip, tag-collision refusal, and the backup file parse and truncation check.
- `npx vitest run .planning/quick/quick-kayinleong-116/` with the default config finds no tests, because the repo config excludes `.planning/`. The explicit `--config` above is the way to run them.
- `npx tsc --noEmit`: 0 errors in my files. The repo has 9 errors in sibling territory (E1 to E3 work in progress): inventory `import-form`, chat `route.ts`, reply tests, `lead-required.test.ts`.
- Live dry run executed twice, read-only. The first found the 11 phantom conversations (below); the second is the final plan.
- Never run: `--apply`, `--restore`. The apply and restore paths are type-checked only and are not exercised by a test against Firestore.

## Regression

- The script touches nothing except its own files. The dry run writes only `PLAN-cleanup.md`.
- The planner emits paths only in the 12 confirmed collections (guard-tested). Projects, published KB docs, usageEvents, usageRollups, auditLogs, replyEdits, users, jobRuns, jobHeartbeats and appConfig are never planned.
- The temporary diagnostic script I used to investigate the message count was deleted.

## Blockers

None for the dry run. For the orchestrator:

- Live traffic can change conversation, rate-budget and usage counts between the dry run and the apply. The apply refuses on a fingerprint change, so re-run the dry run if it does.
- The backup holds full docs, including the inline `chunkTexts` of ingestion jobs, so it can be large. It streams to disk and is not held in memory, but reading it back loads the file once.
- The audit module hashes every `raw` value, so the counts in the audit rows are hashes. The plain counts are in `cleanup-data.APPLY.md`.

## Deviations from the claim's counts

- Messages: the claim says 1,526. The recursive walk first found 1,515 under the 539 conversation docs. 11 messages sit under 11 conversation ids that have no document of their own ("phantom" parents). I added phantom handling, so the plan now deletes all 1,526 and no orphan messages are left behind.
- Collateral with no `externalUrl`: the claim says 2 would be deleted. Both have a storage path, so under the owner's rule neither is deleted as "no link". They share one path in the same project, so one is kept as "not openable but has a storage path" (`fXvX6GjOevurskRBwtK5`) and the other (`zAXv3kdaR8KdiFzupYXM`) is deleted as a duplicate. The duplicate total stays 1,168, so the plan deletes 1,168, not 1,170.
