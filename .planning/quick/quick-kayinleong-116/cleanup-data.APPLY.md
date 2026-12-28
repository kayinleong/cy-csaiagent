# Data cleanup (quick-kayinleong-116): apply

Counts, document ids and reasoning only. No document contents, no emails, no message text.

- Target: live
- Read at: 2026-12-28T04:47:08.993Z
- Total docs to delete: 7651 · fields to remove: 2
- Problems: 0
- Plan fingerprint: `ce60fb57c079f5108598b365860e300705519b60c7c5366e59b1e82edd7e5931`

## Counts per category

| Category | Collection | Docs deleted | Subcollection docs | Fields removed | Rule |
|---|---|---:|---:|---:|---|
| Conversations (with messages) | conversations | 539 | 1526 | 0 | all conversation docs and every subcollection doc under them |
| Conversation flags | conversationFlags | 1 | 0 | 0 | all |
| Escalations | escalations | 19 | 0 | 0 | all |
| Knowledge gaps | knowledgeGaps | 2 | 0 | 0 | all |
| Rate-limit budgets | rateBudgets | 5 | 0 | 0 | all |
| Superseded KB document versions | kbDocs | 249 | 0 | 0 | kbDocs with status == 'superseded' |
| Chunks of superseded KB documents | kbChunks | 324 | 0 | 0 | kbChunks whose docId is a superseded kbDoc |
| KB ingestion jobs | kbIngestionJobs | 1328 | 2489 | 0 | all jobs, finished or not, with their shards subcollection |
| Duplicate collateral links | collateral | 1168 | 0 | 0 | same projectId + same link (externalUrl, else storagePath): one kept (both url and storage path first, then earliest created, then lowest id), the rest deleted |
| Collateral with no link at all | collateral | 0 | 0 | 0 | neither externalUrl nor storagePath, so nothing to open |
| Cohorts | cohorts | 1 | 0 | 0 | all |
| Leads | leads | 0 | 0 | 0 | all (empty at count time) |
| Lead context | leadContext | 0 | 0 | 0 | all (empty at count time) |
| cohortId removed from agent profiles | agentProfiles | 0 | 0 | 2 | FieldValue.delete() on the cohortId field only; the profile is kept |

## Sample ids (first 5 per category)

- Conversations (with messages): conversations/chat-007786d6-ab0c-4277-a543-f083c6a192e7, conversations/chat-00bd7cc1-2e56-4f8e-967d-9b59cdd707d8, conversations/chat-00c242dc-d5ba-4c6e-b75b-4b0784b5ff35, conversations/chat-0100ce68-2dfd-498a-8f32-8c4d9eed7aee, conversations/chat-01e1a3f9-3fa6-4105-aaae-e3db57c3f87d · sub-docs e.g. conversations/chat-007786d6-ab0c-4277-a543-f083c6a192e7/messages/zTeGgnjcd4iZ9qgDtiEV, conversations/chat-00bd7cc1-2e56-4f8e-967d-9b59cdd707d8/messages/2CQhIrrUenx06MC3fRU3, conversations/chat-00bd7cc1-2e56-4f8e-967d-9b59cdd707d8/messages/n9TaV5BmBiwKOzHZEsRX
- Conversation flags: conversationFlags/Nv0fnVqjlWEXPSNGkKzE
- Escalations: escalations/0CiQbcedYyqzJr3h8Ime, escalations/1KVsvqCOseTI6O0FW4BI, escalations/7CDdvhwyG6yfvsjXjdsu, escalations/BGIpUe2iQpbHe5jlt3Hx, escalations/BvJbENvA1f6ty8ukfx2s
- Knowledge gaps: knowledgeGaps/81082387aef80f9729d8d6e43a74bfeee0025756d10fa20be4ac6a517208dfa4, knowledgeGaps/91d1bc1edf1a612fe0972ca16d80f338982c78410b745d93163a82c41ca0c5b6
- Rate-limit budgets: rateBudgets/PKbExs2tanYfhYA3HPVTGkditb32, rateBudgets/U9ZHLmgHgScvonjxuMI6ioGryhN2, rateBudgets/uqkKlMmU6UcDwvVz5umQZUeZ4Un1, rateBudgets/vejrLT8gV4VByceulVg4emUDZql2, rateBudgets/vpvjQdiCePf7PtGRV12xQzPdVFJ2
- Superseded KB document versions: kbDocs/08VvlGA9OUjrh5j1zjZJ, kbDocs/0MOlStmvrUA3QsK5yXax, kbDocs/0S3voKvzWzLC0diQ9n3W, kbDocs/0ydocv0PmxwdlJxBewYL, kbDocs/1bI5wido8aEUXWaXmua8
- Chunks of superseded KB documents: kbChunks/08FXUGakTmC3DIEt7ETf, kbChunks/0Gfc2fXR1vukhHmVydMF, kbChunks/0UPhboDLjt1OCbudRPyr, kbChunks/0Xq0LjqRiqojTRxW2Av2, kbChunks/0kofZ1pzM5yPzmCNlrmI
- KB ingestion jobs: kbIngestionJobs/job-0006b464a65ca282, kbIngestionJobs/job-000c21369e552c16, kbIngestionJobs/job-0047f13030c7bed1, kbIngestionJobs/job-006e1e242e2c6886, kbIngestionJobs/job-00bd6aef4788d9f0 · sub-docs e.g. kbIngestionJobs/job-6bc6d7f3412f9033/shards/000000, kbIngestionJobs/job-6bc6d7f3412f9033/shards/000001, kbIngestionJobs/job-6bc6d7f3412f9033/shards/000002
- Duplicate collateral links: collateral/02eNUaFY3THNL6SzCx80, collateral/03r4IoVUKEtY7eKLagMA, collateral/04YgiBKYal9TliTEK98c, collateral/08HmEnTxqzvFsOc5bChg, collateral/0GrEPQ0AnRRmLJoaQelU
- Collateral with no link at all: —
- Cohorts: cohorts/pwGUS2EbBlZjO8Yggrlc
- Leads: —
- Lead context: —
- cohortId removed from agent profiles: 2 profiles (ids withheld: they are user ids)

## Collateral

- Total collateral docs read: 12051
- Unique project + link groups (one kept each): 10883
- Duplicates deleted: 1168
- Link-less docs deleted (no externalUrl and no storagePath): 0
- Kept although not openable (no externalUrl, has a storagePath): 1 — fXvX6GjOevurskRBwtK5

## Kept

- 1165 non-superseded kbDocs and their 34600 chunks stay.
- 10883 unique collateral links stay (one per project + link).
- 1 collateral docs kept: not openable (no externalUrl) but have a storage path: fXvX6GjOevurskRBwtK5

## Kept collections (counts must not change)

| Collection | Docs |
|---|---:|
| usageEvents | 690 |
| usageRollups | 57 |
| auditLogs | 2973 |
| replyEdits | 2 |
| users | 16 |
| agentProfiles | 12 |
| jobRuns | 5 |
| jobHeartbeats | 5 |
| appConfig | 1 |
| projects | 93 |
| erasureRequests | 0 |
| evals | 0 |

## Ingestion jobs

- By status: {"complete":1325,"pending":1,"processing":2}
- Non-complete jobs (check they are stale before applying): 3

| Job | Status | Created | Last update | kbDoc status |
|---|---|---|---|---|
| job-8a6ee59c9c5b14dd | pending | 2026-06-23T10:17:08.081Z | 2026-06-23T10:17:09.001Z | missing |
| job-9cfc626b614898aa | processing | 2026-09-06T07:26:54.721Z | 2026-09-06T07:32:02.569Z | published |
| job-ecda6077e404284b | processing | 2026-08-23T01:57:29.355Z | 2026-09-06T05:53:53.507Z | published |

## Notes

- 11 parent paths have no document but still hold subcollection docs (e.g. messages of a conversation doc that no longer exists); those subcollection docs are deleted too.

## Apply

`node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/cleanup-data.ts --apply --expect-plan ce60fb57c079f5108598b365860e300705519b60c7c5366e59b1e82edd7e5931`

## Applied

- Backup: `.planning/quick/quick-kayinleong-116/backups/2026-12-28T04-47-09-337Z.json` (gitignored; 7651 docs, 2 fields, 42771935 bytes; read back intact)

## Verification

- Planned refs still present: 0
- Profiles still carrying cohortId (or missing): 0

| Collection | Before | After | Expected |
|---|---:|---:|---:|
| usageEvents | 690 | 690 | 690 |
| usageRollups | 57 | 57 | 57 |
| auditLogs | 2973 | 2973 | 2973 |
| replyEdits | 2 | 2 | 2 |
| users | 16 | 16 | 16 |
| agentProfiles | 12 | 12 | 12 |
| jobRuns | 5 | 5 | 5 |
| jobHeartbeats | 5 | 5 | 5 |
| appConfig | 1 | 1 | 1 |
| projects | 93 | 93 | 93 |
| erasureRequests | 0 | 0 | 0 |
| evals | 0 | 0 | 0 |
| conversations | 539 | 0 | 0 |
| conversationFlags | 1 | 0 | 0 |
| escalations | 19 | 0 | 0 |
| knowledgeGaps | 2 | 0 | 0 |
| rateBudgets | 5 | 0 | 0 |
| kbDocs | 1414 | 1165 | 1165 |
| kbChunks | 34924 | 34600 | 34600 |
| kbIngestionJobs | 1328 | 0 | 0 |
| collateral | 12051 | 10883 | 10883 |
| cohorts | 1 | 0 | 0 |
| leads | 0 | 0 | 0 |
| leadContext | 0 | 0 | 0 |

- Audit rows written: 14 (action data_cleanup, actor data-cleanup-116)

Undo: `cleanup-data.ts --restore .planning/quick/quick-kayinleong-116/backups/2026-12-28T04-47-09-337Z.json` (dry run, then `--apply --expect-plan ce60fb57c079f5108598b365860e300705519b60c7c5366e59b1e82edd7e5931`).
