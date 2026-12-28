/**
 * cleanup-data.ts — the quick-kayinleong-116 data cleanup: conversations and rate limits
 * (D2), redundant KB / ingestion / collateral data (D3), and the cohort and lead data (D4).
 * What is planned, and the rules, live in cleanup-data.plan.ts; the scope is the owner's
 * decisions D2, D3 and D4 in CLAIM.md. Project docs, published KB docs, token tracking
 * (usageEvents, usageRollups) and the audit log are never touched.
 *
 * DRY RUN by default: reads everything read-only, builds the plan, prints counts, the keep /
 * delete reasoning, the non-complete ingestion jobs with their timestamps, sample ids (ids
 * only) and the plan fingerprint, and writes PLAN-cleanup.md next to this file. Writes
 * nothing to Firestore.
 *
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/cleanup-data.ts
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/cleanup-data.ts \
 *       --apply --expect-plan <fingerprint>
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/cleanup-data.ts \
 *       --restore .planning/quick/quick-kayinleong-116/backups/<stamp>.json [--apply --expect-plan <fingerprint>]
 *
 * Apply order: refuse unless --expect-plan equals the freshly recomputed fingerprint -> count
 * every collection -> full JSON backup of every doc to delete (subcollection docs included)
 * and of every field to remove, streamed to the gitignored backups/ folder and read back
 * BEFORE the first write -> deletes in batches of <= 400, children before parents -> re-read:
 * every planned ref gone, every kept collection's count unchanged, every cohortId gone from a
 * profile that still exists -> one audit row per category (hashes only).
 *
 * Undo: `--restore <backup>` rewrites every backed-up doc exactly (dry run first; apply with
 * the backup's own fingerprint). Firebase Storage objects are never touched, so nothing there
 * needs restoring.
 *
 * Never logs or writes document contents: the report and the console carry counts, doc ids
 * (random auto ids) and the audit-safe fields named in the plan. The backup file is the one
 * place contents go, and it is gitignored.
 *
 * SAFETY ORDER: `assertSafeTarget` runs first; every Firebase-touching module is imported
 * afterwards.
 */

import { closeSync, createReadStream, mkdirSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { assertSafeTarget } from '@/src/inventory/client-workbook-safety'
import {
  ACTOR,
  categoryCounts,
  fingerprintPlan,
  planCleanup,
  type CollateralEntry,
  type DocEntry,
  type JobEntry,
  type KbChunkEntry,
  type KbDocEntry,
  type Plan,
  type Snapshot,
} from './cleanup-data.plan'
import {
  DOCS_END,
  FILE_END,
  decodeData,
  decodeValue,
  docLine,
  encodeData,
  encodeValue,
  fieldDeleteLine,
  headerLine,
  parseBackup,
  type BackupDoc,
  type BackupFieldDelete,
  type BackupHeader,
  type Json,
} from './cleanup-data.serde'

const CLAIM_DIR = '.planning/quick/quick-kayinleong-116'
const KNOWN_FLAGS = ['--apply', '--expect-plan', '--restore']
const BATCH = 400
/** Read this many docs per getAll while backing up (jobs can carry large inline text). */
const BACKUP_READ_CHUNK = 40
/** Collections whose docs the cleanup must leave exactly as they are. */
const KEPT_COLLECTIONS = ['usageEvents', 'usageRollups', 'auditLogs', 'replyEdits', 'users', 'agentProfiles', 'jobRuns', 'jobHeartbeats', 'appConfig', 'projects', 'erasureRequests', 'evals']
/** Kept collections the running app appends to; verification only requires they did not shrink. */
const APPEND_ONLY = new Set(['usageEvents', 'usageRollups', 'auditLogs', 'jobRuns', 'jobHeartbeats'])
/** Delete children before parents. */
const APPLY_ORDER = [
  'conversations', 'conversationFlags', 'escalations', 'knowledgeGaps', 'rateBudgets',
  'kbChunksOfSuperseded', 'kbDocsSuperseded', 'kbIngestionJobs', 'collateralDuplicates', 'collateralNoLink',
  'cohorts', 'leads', 'leadContext', 'agentProfilesCohortId',
]

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`)
  return v
}

async function mapPool<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  return out
}

const iso = (v: unknown, fallback?: { toDate(): Date }): string | null => {
  if (v && typeof (v as { toDate?: unknown }).toDate === 'function') return (v as { toDate(): Date }).toDate().toISOString()
  if (v instanceof Date) return v.toISOString()
  return fallback ? fallback.toDate().toISOString() : null
}

function stable(v: Json): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v)
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
}

function sample(paths: readonly string[], n = 5): string {
  return paths.slice(0, n).join(', ') || '—'
}

async function main(): Promise<number> {
  // 1. Env guard, before anything can initialise the Admin SDK.
  const target = assertSafeTarget(process.env)

  const args = process.argv.slice(2)
  for (const a of args) if (a.startsWith('--') && !KNOWN_FLAGS.includes(a)) throw new Error(`unknown flag ${a}`)
  const apply = args.includes('--apply')
  const expectPlan = flagValue(args, '--expect-plan')
  const restoreFrom = flagValue(args, '--restore')
  if (expectPlan !== undefined && !apply) throw new Error('--expect-plan only applies together with --apply')
  if (apply && expectPlan === undefined) throw new Error('refusing to apply without --expect-plan')
  const restoring = restoreFrom !== undefined

  // 2. Only now load the Firebase-touching modules.
  const [{ adminDb }, firestore, audit] = await Promise.all([
    import('@/src/firebase/admin'),
    import('firebase-admin/firestore'),
    import('@/src/audit/log'),
  ])
  const countOf = async (c: string) => (await adminDb.collection(c).count().get()).data().count

  if (restoring) return restore(restoreFrom!, apply, expectPlan, target, adminDb, audit)

  // 3. Live state, read-only.
  const snapshot = await readSnapshot(adminDb)
  let plan = planCleanup(snapshot)
  // Second pass: list the subcollections (messages, shards, ...) under every doc to delete.
  await attachSubcollections(adminDb, snapshot, plan)
  plan = planCleanup(snapshot)

  const keptCounts: Record<string, number> = {}
  for (const c of KEPT_COLLECTIONS) keptCounts[c] = await countOf(c)

  const mode = apply ? 'apply' : 'dry-run'
  const reportPath = `${CLAIM_DIR}/${apply ? 'cleanup-data.APPLY.md' : 'PLAN-cleanup.md'}`
  const L = buildReport(plan, snapshot, keptCounts, target, mode)

  console.log(`═══ data cleanup (quick-kayinleong-116): ${mode} ═══`)
  console.log(`  target:      ${target}`)
  console.log('  category                                    parents   sub-docs   fields')
  for (const c of plan.categories) {
    const n = categoryCounts(c)
    console.log(`  ${c.key.padEnd(42)} ${String(n.parents).padStart(8)} ${String(n.sub).padStart(10)} ${String(n.fields).padStart(8)}`)
  }
  console.log(`  total deletes: ${plan.deletes.length}   field deletes: ${plan.fieldDeletes.length}`)
  console.log(`  collateral:   ${plan.collateral.groups} unique project+link groups kept, ${plan.collateral.duplicates} duplicates, ${plan.collateral.noLink} without any link, ${plan.collateral.keptNotOpenable.length} kept as not-openable-but-has-storage-path`)
  for (const k of plan.kept) console.log(`  keep:         ${k}`)
  for (const n of plan.notes) console.log(`  note:         ${n}`)
  console.log(`  non-complete ingestion jobs (${plan.staleJobs.length}):`)
  for (const j of plan.staleJobs) console.log(`    ${j.id}  status=${j.status}  createdAt=${j.createdAt ?? '—'}  lastUpdate=${j.updatedAt ?? '—'}  kbDoc=${j.docStatus}`)
  for (const p of plan.problems) console.log(`  PROBLEM: ${p}`)
  console.log(`  fingerprint: ${plan.fingerprint}`)

  const finish = (code: number) => {
    mkdirSync(dirname(reportPath), { recursive: true })
    writeFileSync(reportPath, L.join('\n') + '\n')
    console.log(`  report:      ${reportPath}`)
    return code
  }
  if (!apply) return finish(plan.problems.length ? 1 : 0)

  // 4. Apply.
  if (plan.problems.length) {
    L.push('## Refused', '', '- the plan has problems')
    return finish(1)
  }
  if (expectPlan !== plan.fingerprint) {
    L.push('## Refused', '', `- the live plan fingerprint ${plan.fingerprint} differs from the approved ${expectPlan}`)
    console.log('  REFUSED: the fingerprint differs from the approved one; re-run the dry run')
    return finish(1)
  }

  const before: Record<string, number> = { ...keptCounts }
  for (const c of new Set(plan.categories.map((x) => x.collection))) before[c] = await countOf(c)

  // 4a. Backup BEFORE the first write.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${CLAIM_DIR}/backups/${stamp}.json`
  mkdirSync(dirname(backupPath), { recursive: true })
  const header: BackupHeader = {
    kind: 'cleanup-116',
    fingerprint: plan.fingerprint,
    takenAt: new Date().toISOString(),
    docCount: plan.deletes.length,
    fieldDeleteCount: plan.fieldDeletes.length,
  }
  const fd = openSync(backupPath, 'w')
  try {
    writeSync(fd, headerLine(header) + '\n')
    let first = true
    for (let i = 0; i < plan.deletes.length; i += BACKUP_READ_CHUNK) {
      const paths = plan.deletes.slice(i, i + BACKUP_READ_CHUNK)
      const snaps = await adminDb.getAll(...paths.map((p) => adminDb.doc(p)))
      for (const s of snaps) {
        if (!s.exists) throw new Error(`a planned doc vanished before the backup (${s.ref.path}); nothing was written`)
        const doc: BackupDoc = { path: s.ref.path, data: encodeData(s.data() as Record<string, unknown>) }
        writeSync(fd, docLine(doc, first) + '\n')
        first = false
      }
    }
    writeSync(fd, DOCS_END + '\n')
    first = true
    for (const f of plan.fieldDeletes) {
      const s = await adminDb.doc(f.path).get()
      if (!s.exists) throw new Error(`a profile vanished before the backup (${f.path}); nothing was written`)
      const value = encodeValue(s.get(f.field))
      const row: BackupFieldDelete = { path: f.path, field: f.field, value }
      writeSync(fd, fieldDeleteLine(row, first) + '\n')
      first = false
    }
    writeSync(fd, FILE_END + '\n')
  } finally {
    closeSync(fd)
  }
  const reread = parseBackup(readFileSync(backupPath, 'utf8'))
  if (reread.docs.length !== plan.deletes.length || reread.fieldDeletes.length !== plan.fieldDeletes.length || reread.header.fingerprint !== plan.fingerprint) {
    throw new Error('the backup did not read back intact; nothing was written')
  }
  const backupBytes = statSync(backupPath).size
  L.push('## Applied', '', `- Backup: \`${backupPath}\` (gitignored; ${reread.docs.length} docs, ${reread.fieldDeletes.length} fields, ${backupBytes} bytes; read back intact)`)
  console.log(`  backup:      ${backupPath} (${reread.docs.length} docs, ${reread.fieldDeletes.length} fields, ${backupBytes} bytes, read back intact)`)

  // 4b. Deletes, children before parents, <= BATCH per commit.
  const unknown = plan.categories.map((c) => c.key).filter((k) => !APPLY_ORDER.includes(k))
  if (unknown.length) throw new Error(`categories missing from the apply order: ${unknown.join(', ')}`)
  let done = 0
  for (const key of APPLY_ORDER) {
    const cat = plan.categories.find((c) => c.key === key)
    if (!cat) continue
    const paths = [...cat.subDeletes, ...cat.deletes]
    for (let i = 0; i < paths.length; i += BATCH) {
      const batch = adminDb.batch()
      for (const p of paths.slice(i, i + BATCH)) batch.delete(adminDb.doc(p))
      await batch.commit()
      done += Math.min(BATCH, paths.length - i)
      console.log(`  deleted ${done}/${plan.deletes.length}  (${key})`)
    }
    for (let i = 0; i < cat.fieldDeletes.length; i += BATCH) {
      const batch = adminDb.batch()
      for (const f of cat.fieldDeletes.slice(i, i + BATCH)) batch.update(adminDb.doc(f.path), { [f.field]: firestore.FieldValue.delete() })
      await batch.commit()
      console.log(`  removed ${Math.min(cat.fieldDeletes.length, i + BATCH)}/${cat.fieldDeletes.length} cohortId fields  (${key})`)
    }
  }

  // 4c. Re-read: every planned ref gone, every kept collection unchanged.
  const stillThere: string[] = []
  for (let i = 0; i < plan.deletes.length; i += 300) {
    const refs = plan.deletes.slice(i, i + 300).map((p) => adminDb.doc(p))
    const snaps = await adminDb.getAll(...refs, { fieldMask: [] })
    for (const s of snaps) if (s.exists) stillThere.push(s.ref.path)
  }
  const fieldStill: string[] = []
  for (const f of plan.fieldDeletes) {
    const s = await adminDb.doc(f.path).get()
    if (!s.exists || s.get(f.field) !== undefined) fieldStill.push(f.path)
  }
  const mismatches: string[] = []
  const after: Record<string, number> = {}
  for (const c of Object.keys(before)) {
    after[c] = await countOf(c)
    const removed = plan.deletes.filter((p) => p.startsWith(`${c}/`) && p.split('/').length === 2).length
    const expected = before[c] - removed
    if (APPEND_ONLY.has(c) ? after[c] < expected : after[c] !== expected) mismatches.push(`${c}: expected ${APPEND_ONLY.has(c) ? 'at least ' : ''}${expected}, found ${after[c]}`)
  }
  L.push('', '## Verification', '', `- Planned refs still present: ${stillThere.length}`, `- Profiles still carrying cohortId (or missing): ${fieldStill.length}`)
  L.push('', '| Collection | Before | After | Expected |', '|---|---:|---:|---:|')
  for (const c of Object.keys(before)) {
    const removed = plan.deletes.filter((p) => p.startsWith(`${c}/`) && p.split('/').length === 2).length
    L.push(`| ${c} | ${before[c]} | ${after[c]} | ${before[c] - removed} |`)
  }
  console.log(`  verify:      ${stillThere.length} planned refs still present, ${fieldStill.length} cohortId fields still present, ${mismatches.length} count mismatches`)
  for (const m of mismatches) console.log(`  MISMATCH: ${m}`)
  if (stillThere.length || fieldStill.length || mismatches.length) {
    L.push('', '## FAILED verification', '', ...mismatches.map((m) => `- ${m}`))
    return finish(1)
  }

  // 4d. One audit row per category (hashes only).
  for (const c of plan.categories) {
    const n = categoryCounts(c)
    await audit.log({
      actorUid: ACTOR,
      action: 'data_cleanup',
      targetRef: c.collection,
      raw: { category: c.key, parents: n.parents, subDocs: n.sub, fieldDeletes: n.fields, fingerprint: plan.fingerprint, backup: backupPath },
    })
  }
  L.push('', `- Audit rows written: ${plan.categories.length} (action data_cleanup, actor ${ACTOR})`, '', `Undo: \`cleanup-data.ts --restore ${backupPath}\` (dry run, then \`--apply --expect-plan ${plan.fingerprint}\`).`)
  console.log(`  audit:       ${plan.categories.length} rows (data_cleanup)`)
  return finish(0)
}

type AdminDb = import('firebase-admin/firestore').Firestore

async function readSnapshot(adminDb: AdminDb): Promise<Snapshot> {
  // listDocuments also returns parents that have no doc of their own but still hold
  // subcollection docs (found: 11 conversations with a message each); those are `phantom`.
  const phantomsOf = async (c: string, real: Set<string>): Promise<DocEntry[]> =>
    (await adminDb.collection(c).listDocuments()).filter((r) => !real.has(r.id)).map((r) => ({ id: r.id, phantom: true }))
  const ids = async (c: string): Promise<DocEntry[]> => {
    const docs = (await adminDb.collection(c).select().get()).docs.map((d) => ({ id: d.id }))
    return [...docs, ...(await phantomsOf(c, new Set(docs.map((d) => d.id))))]
  }

  const kbDocs: KbDocEntry[] = (await adminDb.collection('kbDocs').select('status').get()).docs.map((d) => ({ id: d.id, status: d.get('status') as string | undefined }))
  const kbChunks: KbChunkEntry[] = (await adminDb.collection('kbChunks').select('docId').get()).docs.map((d) => ({ id: d.id, docId: d.get('docId') as string | undefined }))
  const jobDocs = (await adminDb.collection('kbIngestionJobs').select('status', 'docId', 'createdAt', 'updatedAt').get()).docs
  const jobPhantoms = await phantomsOf('kbIngestionJobs', new Set(jobDocs.map((d) => d.id)))
  const kbIngestionJobs: JobEntry[] = [...jobDocs.map((d) => ({
    id: d.id,
    status: d.get('status') as string | undefined,
    docId: d.get('docId') as string | undefined,
    createdAt: iso(d.get('createdAt'), d.createTime),
    updatedAt: iso(d.get('updatedAt'), d.updateTime),
  })), ...jobPhantoms]
  const collateral: CollateralEntry[] = (await adminDb.collection('collateral').select('projectId', 'externalUrl', 'storagePath').get()).docs.map((d) => ({
    id: d.id,
    projectId: d.get('projectId') as string | undefined,
    externalUrl: d.get('externalUrl'),
    storagePath: d.get('storagePath'),
    createdAt: iso(null, d.createTime),
  }))
  const agentProfiles = (await adminDb.collection('agentProfiles').select('cohortId').get()).docs.map((d) => ({ id: d.id, hasCohortId: d.get('cohortId') !== undefined }))

  return {
    conversations: await ids('conversations'),
    conversationFlags: await ids('conversationFlags'),
    escalations: await ids('escalations'),
    knowledgeGaps: await ids('knowledgeGaps'),
    rateBudgets: await ids('rateBudgets'),
    kbDocs,
    kbChunks,
    kbIngestionJobs,
    collateral,
    cohorts: await ids('cohorts'),
    leads: await ids('leads'),
    leadContext: await ids('leadContext'),
    agentProfiles,
    projectIds: (await ids('projects')).filter((d) => !d.phantom).map((d) => d.id),
  }
}

/**
 * For every parent doc the plan deletes, list its subcollections (recursively) and attach their
 * doc ids, so the next plan deletes them too. Nested levels are flattened into the key
 * ("messages/<id>/replies"), which the planner turns into the full path.
 */
async function attachSubcollections(adminDb: AdminDb, snap: Snapshot, plan: Plan): Promise<void> {
  const targets = new Set(plan.deletes.filter((p) => p.split('/').length === 2))
  const lists: [string, DocEntry[]][] = [
    ['conversations', snap.conversations], ['conversationFlags', snap.conversationFlags], ['escalations', snap.escalations],
    ['knowledgeGaps', snap.knowledgeGaps], ['rateBudgets', snap.rateBudgets], ['kbDocs', snap.kbDocs], ['kbChunks', snap.kbChunks],
    ['kbIngestionJobs', snap.kbIngestionJobs], ['collateral', snap.collateral], ['cohorts', snap.cohorts], ['leads', snap.leads], ['leadContext', snap.leadContext],
  ]
  const work: { entry: DocEntry; path: string }[] = []
  for (const [coll, entries] of lists) for (const e of entries) if (e.phantom || targets.has(`${coll}/${e.id}`)) work.push({ entry: e, path: `${coll}/${e.id}` })

  const walk = async (docPath: string, prefix: string, out: Record<string, string[]>): Promise<void> => {
    for (const sub of await adminDb.doc(docPath).listCollections()) {
      const docs = (await sub.select().get()).docs
      const key = prefix ? `${prefix}/${sub.id}` : sub.id
      if (docs.length) out[key] = docs.map((d) => d.id)
      for (const d of docs) await walk(d.ref.path, `${key}/${d.id}`, out)
    }
  }
  let n = 0
  await mapPool(work, 20, async (w) => {
    const out: Record<string, string[]> = {}
    await walk(w.path, '', out)
    if (Object.keys(out).length) w.entry.sub = out
    if (++n % 500 === 0) console.log(`  listed subcollections of ${n}/${work.length} docs`)
  })
}

function buildReport(plan: Plan, snap: Snapshot, keptCounts: Record<string, number>, target: string, mode: string): string[] {
  const L: string[] = [
    `# Data cleanup (quick-kayinleong-116): ${mode}`,
    '',
    'Counts, document ids and reasoning only. No document contents, no emails, no message text.',
    '',
    `- Target: ${target}`,
    `- Read at: ${new Date().toISOString()}`,
    `- Total docs to delete: ${plan.deletes.length} · fields to remove: ${plan.fieldDeletes.length}`,
    `- Problems: ${plan.problems.length}`,
    `- Plan fingerprint: \`${plan.fingerprint}\``,
    '',
    '## Counts per category',
    '',
    '| Category | Collection | Docs deleted | Subcollection docs | Fields removed | Rule |',
    '|---|---|---:|---:|---:|---|',
  ]
  for (const c of plan.categories) {
    const n = categoryCounts(c)
    L.push(`| ${c.label} | ${c.collection} | ${n.parents} | ${n.sub} | ${n.fields} | ${c.rule} |`)
  }
  L.push('', '## Sample ids (first 5 per category)', '')
  for (const c of plan.categories) {
    if (c.key === 'agentProfilesCohortId') {
      L.push(`- ${c.label}: ${c.fieldDeletes.length} profiles (ids withheld: they are user ids)`)
    } else {
      L.push(`- ${c.label}: ${sample(c.deletes)}${c.subDeletes.length ? ` · sub-docs e.g. ${sample(c.subDeletes, 3)}` : ''}`)
    }
  }
  L.push('', '## Collateral', '', `- Total collateral docs read: ${snap.collateral.length}`, `- Unique project + link groups (one kept each): ${plan.collateral.groups}`, `- Duplicates deleted: ${plan.collateral.duplicates}`, `- Link-less docs deleted (no externalUrl and no storagePath): ${plan.collateral.noLink}`, `- Kept although not openable (no externalUrl, has a storagePath): ${plan.collateral.keptNotOpenable.length}${plan.collateral.keptNotOpenable.length ? ` — ${plan.collateral.keptNotOpenable.join(', ')}` : ''}`)
  L.push('', '## Kept', '', ...plan.kept.map((k) => `- ${k}`))
  L.push('', '## Kept collections (counts must not change)', '', '| Collection | Docs |', '|---|---:|', ...Object.entries(keptCounts).map(([c, n]) => `| ${c} | ${n} |`))
  const jobsByStatus: Record<string, number> = {}
  for (const j of snap.kbIngestionJobs) jobsByStatus[j.status ?? 'none'] = (jobsByStatus[j.status ?? 'none'] ?? 0) + 1
  L.push('', '## Ingestion jobs', '', `- By status: ${JSON.stringify(jobsByStatus)}`, `- Non-complete jobs (check they are stale before applying): ${plan.staleJobs.length}`)
  if (plan.staleJobs.length) {
    L.push('', '| Job | Status | Created | Last update | kbDoc status |', '|---|---|---|---|---|')
    for (const j of plan.staleJobs) L.push(`| ${j.id} | ${j.status} | ${j.createdAt ?? '—'} | ${j.updatedAt ?? '—'} | ${j.docStatus} |`)
  }
  L.push('', '## Notes', '', ...(plan.notes.length ? plan.notes.map((n) => `- ${n}`) : ['None.']))
  if (plan.problems.length) L.push('', '## Problems (apply refused until resolved)', '', ...plan.problems.map((p) => `- ${p}`))
  L.push('', '## Apply', '', `\`node_modules/.bin/tsx --env-file=.env ${CLAIM_DIR}/cleanup-data.ts --apply --expect-plan ${plan.fingerprint}\``, '')
  return L
}

// ─── Restore ──────────────────────────────────────────────────────────────────

async function restore(
  file: string,
  apply: boolean,
  expectPlan: string | undefined,
  target: string,
  adminDb: AdminDb,
  audit: typeof import('@/src/audit/log'),
): Promise<number> {
  // Stream the file line by line into parseBackup's input (it needs the whole text; backups
  // are bounded by what the Admin SDK returned, so this fits in memory).
  const lines: string[] = []
  const rl = createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })
  for await (const l of rl) lines.push(l)
  const backup = parseBackup(lines.join('\n'))
  const fingerprint = fingerprintPlan(backup.docs.map((d) => d.path), backup.fieldDeletes.map((f) => ({ path: f.path, field: f.field })))
  if (fingerprint !== backup.header.fingerprint) throw new Error('the backup content does not match its fingerprint; refusing')

  const refFor = (p: string) => adminDb.doc(p)
  let existing = 0
  for (let i = 0; i < backup.docs.length; i += 300) {
    const snaps = await adminDb.getAll(...backup.docs.slice(i, i + 300).map((d) => adminDb.doc(d.path)), { fieldMask: [] })
    existing += snaps.filter((s) => s.exists).length
  }
  console.log(`═══ data cleanup restore (quick-kayinleong-116): ${apply ? 'apply' : 'dry-run'} ═══`)
  console.log(`  target:      ${target}`)
  console.log(`  backup:      ${file} (taken ${backup.header.takenAt})`)
  console.log(`  docs:        ${backup.docs.length} to rewrite (${existing} already exist and would be overwritten with the backed-up content)`)
  console.log(`  fields:      ${backup.fieldDeletes.length} cohortId values to put back`)
  console.log(`  fingerprint: ${fingerprint}`)
  if (!apply) return 0
  if (expectPlan !== fingerprint) {
    console.log('  REFUSED: --expect-plan does not equal the backup fingerprint')
    return 1
  }

  let done = 0
  for (let i = 0; i < backup.docs.length; i += BATCH) {
    const batch = adminDb.batch()
    for (const d of backup.docs.slice(i, i + BATCH)) batch.set(adminDb.doc(d.path), decodeData(d.data, refFor))
    await batch.commit()
    done += Math.min(BATCH, backup.docs.length - i)
    console.log(`  restored ${done}/${backup.docs.length}`)
  }
  const missingProfiles: string[] = []
  for (const f of backup.fieldDeletes) {
    const ref = adminDb.doc(f.path)
    if (!(await ref.get()).exists) {
      missingProfiles.push(f.path)
      continue
    }
    await ref.update({ [f.field]: decodeValue(f.value, refFor) })
  }

  // Re-read and compare every restored doc to the backup.
  const bad: string[] = []
  for (let i = 0; i < backup.docs.length; i += BACKUP_READ_CHUNK) {
    const chunk = backup.docs.slice(i, i + BACKUP_READ_CHUNK)
    const snaps = await adminDb.getAll(...chunk.map((d) => adminDb.doc(d.path)))
    snaps.forEach((s, k) => {
      if (!s.exists || stable(encodeData(s.data() as Record<string, unknown>)) !== stable(chunk[k].data)) bad.push(chunk[k].path)
    })
  }
  console.log(`  verify:      ${bad.length} docs differ from the backup, ${missingProfiles.length} profiles missing`)
  if (bad.length) return 1
  await audit.log({ actorUid: ACTOR, action: 'data_cleanup_restore', targetRef: 'cleanup-116', raw: { docs: backup.docs.length, fields: backup.fieldDeletes.length, fingerprint } })
  return 0
}

main().then(
  (code) => process.exit(code),
  (err) => {
    // Message only: a stack trace from the Admin SDK can carry request details.
    console.error(`failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  },
)
