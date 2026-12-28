/**
 * cleanup-data.plan.ts — the pure planner behind cleanup-data.ts (quick-kayinleong-116).
 *
 * Inputs are snapshot arrays (ids and the few fields the rules need; no Firestore, no file
 * reads, no document contents), so every rule is unit-testable. Output is the exact set of
 * document paths to delete, the field deletes, the keep/delete reasoning and a plan
 * fingerprint (sha256 over the sorted refs).
 *
 * The confirmed scope (owner decisions D2, D3, D4 in CLAIM.md):
 *
 *   D2  conversations (+ every subcollection doc, i.e. `messages`), conversationFlags,
 *       escalations, knowledgeGaps, rateBudgets.
 *   D3  kbDocs with status 'superseded' + the kbChunks whose `docId` points at one of them;
 *       every kbIngestionJobs doc (+ its `shards` subcollection); duplicate collateral
 *       (same projectId + same link, one kept) and collateral with neither link nor
 *       storage path.
 *   D4  every cohorts doc; the `cohortId` FIELD removed from agentProfiles; leads and
 *       leadContext (empty at count time, planned anyway in case that changed).
 *
 * Never planned, by construction: projects, published / non-superseded kbDocs and their
 * chunks, usageEvents, usageRollups, auditLogs, replyEdits, users, jobRuns, jobHeartbeats,
 * appConfig, Storage objects. The planner only ever emits paths in the collections above.
 */

import { createHash } from 'node:crypto'

export const ACTOR = 'data-cleanup-116'

export interface DocEntry {
  id: string
  /**
   * A parent that has no document of its own, only subcollection docs under it (Firestore
   * lists these through listDocuments). Its subcollection docs are deleted; there is no
   * parent doc to delete or back up.
   */
  phantom?: boolean
  /** Subcollection name -> doc ids in it (every one is deleted with the parent). */
  sub?: Record<string, string[]>
}
export interface KbDocEntry extends DocEntry {
  status?: string
}
export interface KbChunkEntry extends DocEntry {
  docId?: string
}
export interface JobEntry extends DocEntry {
  status?: string
  docId?: string
  createdAt?: string | null
  updatedAt?: string | null
}
export interface CollateralEntry extends DocEntry {
  projectId?: string
  externalUrl?: unknown
  storagePath?: unknown
  /** ISO create time of the doc (Firestore createTime), null when unknown. */
  createdAt?: string | null
}
export interface AgentProfileEntry extends DocEntry {
  hasCohortId: boolean
}

export interface Snapshot {
  conversations: DocEntry[]
  conversationFlags: DocEntry[]
  escalations: DocEntry[]
  knowledgeGaps: DocEntry[]
  rateBudgets: DocEntry[]
  kbDocs: KbDocEntry[]
  kbChunks: KbChunkEntry[]
  kbIngestionJobs: JobEntry[]
  collateral: CollateralEntry[]
  cohorts: DocEntry[]
  leads: DocEntry[]
  leadContext: DocEntry[]
  agentProfiles: AgentProfileEntry[]
  /** Ids of every existing project (only used to report orphan collateral). */
  projectIds: string[]
}

export interface FieldDelete {
  path: string
  field: string
}

export interface PlanCategory {
  key: string
  /** Top-level collection the paths live in (the audit target). */
  collection: string
  label: string
  /** Why these docs, in a sentence. */
  rule: string
  /** Parent doc paths deleted. */
  deletes: string[]
  /** Subcollection doc paths deleted (deleted before their parents). */
  subDeletes: string[]
  fieldDeletes: FieldDelete[]
}

export interface StaleJob {
  id: string
  status: string
  createdAt: string | null
  updatedAt: string | null
  /** Status of the kbDoc the job belongs to: 'published' | 'superseded' | ... | 'missing'. */
  docStatus: string
}

export interface Plan {
  categories: PlanCategory[]
  /** Every path to delete (parents and subcollection docs), sorted and unique. */
  deletes: string[]
  fieldDeletes: FieldDelete[]
  /** Kept-with-reason lines for the report. */
  kept: string[]
  /** Non-complete ingestion jobs, with timestamps, for the orchestrator to judge as stale. */
  staleJobs: StaleJob[]
  notes: string[]
  /** Refuse to apply while any are present. */
  problems: string[]
  fingerprint: string
  collateral: {
    groups: number
    kept: number
    duplicates: number
    noLink: number
    keptNotOpenable: string[]
  }
}

const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''

/** The link a collateral doc is identified by: its external URL, else its storage path. */
export function collateralLink(c: Pick<CollateralEntry, 'externalUrl' | 'storagePath'>): string | null {
  if (hasText(c.externalUrl)) return c.externalUrl.trim()
  if (hasText(c.storagePath)) return c.storagePath.trim()
  return null
}

/** Sort key: both url and storage path first, then earliest created, then lowest id. */
function keepRank(c: CollateralEntry): [number, string, string] {
  const both = hasText(c.externalUrl) && hasText(c.storagePath) ? 0 : 1
  return [both, c.createdAt ?? '9999-12-31T23:59:59.999Z', c.id]
}
function compareRank(a: CollateralEntry, b: CollateralEntry): number {
  const ra = keepRank(a)
  const rb = keepRank(b)
  if (ra[0] !== rb[0]) return ra[0] - rb[0]
  if (ra[1] !== rb[1]) return ra[1] < rb[1] ? -1 : 1
  return ra[2] < rb[2] ? -1 : ra[2] > rb[2] ? 1 : 0
}

export interface CollateralPlan {
  duplicateIds: string[]
  noLinkIds: string[]
  keptNotOpenable: string[]
  groups: number
  kept: number
}

/**
 * Group by projectId + link; keep exactly one doc per group (best rank), delete the rest.
 * A doc with neither externalUrl nor storagePath belongs to no group and is deleted.
 * A kept doc with a storage path but no externalUrl is reported as "not openable, kept".
 */
export function planCollateral(rows: CollateralEntry[]): CollateralPlan {
  const groups = new Map<string, CollateralEntry[]>()
  const noLinkIds: string[] = []
  for (const c of rows) {
    const link = collateralLink(c)
    if (link === null) {
      noLinkIds.push(c.id)
      continue
    }
    const key = `${c.projectId ?? ''}\u0000${link}`
    const g = groups.get(key)
    if (g) g.push(c)
    else groups.set(key, [c])
  }
  const duplicateIds: string[] = []
  const keptNotOpenable: string[] = []
  for (const g of groups.values()) {
    const sorted = [...g].sort(compareRank)
    const keep = sorted[0]
    if (!hasText(keep.externalUrl)) keptNotOpenable.push(keep.id)
    for (const d of sorted.slice(1)) duplicateIds.push(d.id)
  }
  return {
    duplicateIds: duplicateIds.sort(),
    noLinkIds: noLinkIds.sort(),
    keptNotOpenable: keptNotOpenable.sort(),
    groups: groups.size,
    kept: groups.size,
  }
}

function paths(collection: string, entries: DocEntry[]): { deletes: string[]; subDeletes: string[] } {
  const deletes: string[] = []
  const subDeletes: string[] = []
  for (const e of entries) {
    if (!e.phantom) deletes.push(`${collection}/${e.id}`)
    for (const [name, ids] of Object.entries(e.sub ?? {})) {
      for (const sid of ids) subDeletes.push(`${collection}/${e.id}/${name}/${sid}`)
    }
  }
  return { deletes: deletes.sort(), subDeletes: subDeletes.sort() }
}

export function fingerprintPlan(deletes: readonly string[], fieldDeletes: readonly FieldDelete[]): string {
  const d = [...new Set(deletes)].sort()
  const f = fieldDeletes.map((x) => `${x.path}#${x.field}`).sort()
  return createHash('sha256').update(JSON.stringify({ deletes: d, fieldDeletes: f })).digest('hex')
}

export function planCleanup(s: Snapshot): Plan {
  const categories: PlanCategory[] = []
  const kept: string[] = []
  const notes: string[] = []
  const problems: string[] = []
  const phantoms = [
    ...s.conversations, ...s.conversationFlags, ...s.escalations, ...s.knowledgeGaps, ...s.rateBudgets,
    ...s.kbIngestionJobs, ...s.cohorts, ...s.leads, ...s.leadContext,
  ].filter((e) => e.phantom).length
  if (phantoms) notes.push(`${phantoms} parent paths have no document but still hold subcollection docs (e.g. messages of a conversation doc that no longer exists); those subcollection docs are deleted too.`)

  const simple = (
    key: string,
    collection: string,
    label: string,
    rule: string,
    entries: DocEntry[],
  ) => {
    categories.push({ key, collection, label, rule, ...paths(collection, entries), fieldDeletes: [] })
  }

  // D2 — conversations and the rate limits.
  simple('conversations', 'conversations', 'Conversations (with messages)', 'all conversation docs and every subcollection doc under them', s.conversations)
  simple('conversationFlags', 'conversationFlags', 'Conversation flags', 'all', s.conversationFlags)
  simple('escalations', 'escalations', 'Escalations', 'all', s.escalations)
  simple('knowledgeGaps', 'knowledgeGaps', 'Knowledge gaps', 'all', s.knowledgeGaps)
  simple('rateBudgets', 'rateBudgets', 'Rate-limit budgets', 'all', s.rateBudgets)

  // D3 — superseded KB docs and their chunks.
  const superseded = s.kbDocs.filter((d) => d.status === 'superseded')
  const supersededIds = new Set(superseded.map((d) => d.id))
  const liveKbIds = new Set(s.kbDocs.map((d) => d.id))
  simple('kbDocsSuperseded', 'kbDocs', 'Superseded KB document versions', "kbDocs with status == 'superseded'", superseded)
  const chunks = s.kbChunks.filter((c) => c.docId !== undefined && supersededIds.has(c.docId))
  simple('kbChunksOfSuperseded', 'kbChunks', 'Chunks of superseded KB documents', 'kbChunks whose docId is a superseded kbDoc', chunks)
  const orphanChunks = s.kbChunks.filter((c) => c.docId === undefined || !liveKbIds.has(c.docId)).length
  if (orphanChunks) notes.push(`${orphanChunks} kbChunks point at no kbDoc; not in the confirmed scope, left alone.`)
  const keptDocs = s.kbDocs.length - superseded.length
  kept.push(`${keptDocs} non-superseded kbDocs and their ${s.kbChunks.length - chunks.length - orphanChunks} chunks stay.`)

  // D3 — every ingestion job (+ shards subcollection).
  simple('kbIngestionJobs', 'kbIngestionJobs', 'KB ingestion jobs', 'all jobs, finished or not, with their shards subcollection', s.kbIngestionJobs)
  const docStatus = (id?: string) => (id === undefined ? 'missing' : (s.kbDocs.find((d) => d.id === id)?.status ?? (liveKbIds.has(id) ? 'unknown' : 'missing')))
  const staleJobs: StaleJob[] = s.kbIngestionJobs
    .filter((j) => !j.phantom && j.status !== 'complete')
    .map((j) => ({
      id: j.id,
      status: j.status ?? 'none',
      createdAt: j.createdAt ?? null,
      updatedAt: j.updatedAt ?? null,
      docStatus: docStatus(j.docId),
    }))
    .sort((a, b) => (a.id < b.id ? -1 : 1))

  // D3 — duplicate collateral.
  const col = planCollateral(s.collateral)
  const dupSet = new Set(col.duplicateIds)
  const noLinkSet = new Set(col.noLinkIds)
  const dupEntries = s.collateral.filter((c) => dupSet.has(c.id))
  const noLinkEntries = s.collateral.filter((c) => noLinkSet.has(c.id))
  simple('collateralDuplicates', 'collateral', 'Duplicate collateral links', 'same projectId + same link (externalUrl, else storagePath): one kept (both url and storage path first, then earliest created, then lowest id), the rest deleted', dupEntries)
  simple('collateralNoLink', 'collateral', 'Collateral with no link at all', 'neither externalUrl nor storagePath, so nothing to open', noLinkEntries)
  kept.push(`${col.kept} unique collateral links stay (one per project + link).`)
  if (col.keptNotOpenable.length) {
    kept.push(`${col.keptNotOpenable.length} collateral docs kept: not openable (no externalUrl) but have a storage path: ${col.keptNotOpenable.join(', ')}`)
  }
  const pids = new Set(s.projectIds)
  const orphanCollateral = s.collateral.filter((c) => c.projectId === undefined || !pids.has(c.projectId)).length
  if (orphanCollateral) notes.push(`${orphanCollateral} collateral docs belong to no existing project; only deleted if they are duplicates or link-less.`)

  // D4 — cohorts, leads, and the cohortId field.
  simple('cohorts', 'cohorts', 'Cohorts', 'all', s.cohorts)
  simple('leads', 'leads', 'Leads', 'all (empty at count time)', s.leads)
  simple('leadContext', 'leadContext', 'Lead context', 'all (empty at count time)', s.leadContext)
  const fieldDeletes: FieldDelete[] = s.agentProfiles
    .filter((p) => p.hasCohortId)
    .map((p) => ({ path: `agentProfiles/${p.id}`, field: 'cohortId' }))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
  categories.push({
    key: 'agentProfilesCohortId',
    collection: 'agentProfiles',
    label: 'cohortId removed from agent profiles',
    rule: 'FieldValue.delete() on the cohortId field only; the profile is kept',
    deletes: [],
    subDeletes: [],
    fieldDeletes,
  })

  const deletes = [...new Set(categories.flatMap((c) => [...c.deletes, ...c.subDeletes]))].sort()

  // Guard rails: the planner must never emit a path outside the confirmed collections, and
  // every deleted kbDoc must be superseded.
  const allowed = new Set(['conversations', 'conversationFlags', 'escalations', 'knowledgeGaps', 'rateBudgets', 'kbDocs', 'kbChunks', 'kbIngestionJobs', 'collateral', 'cohorts', 'leads', 'leadContext'])
  for (const p of deletes) {
    const root = p.split('/')[0]
    if (!allowed.has(root)) problems.push(`planned delete outside the confirmed scope: ${root}`)
  }
  for (const p of deletes) {
    if (p.startsWith('kbDocs/') && !supersededIds.has(p.split('/')[1])) problems.push(`planned delete of a kbDoc that is not superseded: ${p}`)
  }

  return {
    categories,
    deletes,
    fieldDeletes,
    kept,
    staleJobs,
    notes,
    problems,
    fingerprint: fingerprintPlan(deletes, fieldDeletes),
    collateral: {
      groups: col.groups,
      kept: col.kept,
      duplicates: col.duplicateIds.length,
      noLink: col.noLinkIds.length,
      keptNotOpenable: col.keptNotOpenable,
    },
  }
}

/** Counts for the report: parents, subcollection docs and field deletes in one category. */
export function categoryCounts(c: PlanCategory): { parents: number; sub: number; fields: number } {
  return { parents: c.deletes.length, sub: c.subDeletes.length, fields: c.fieldDeletes.length }
}
