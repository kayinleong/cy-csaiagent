import { describe, expect, it } from 'vitest'
import { FieldValue, GeoPoint, Timestamp } from 'firebase-admin/firestore'
import {
  collateralLink,
  fingerprintPlan,
  planCleanup,
  planCollateral,
  type CollateralEntry,
  type Snapshot,
} from './cleanup-data.plan'
import {
  DOCS_END,
  FILE_END,
  decodeData,
  docLine,
  encodeData,
  fieldDeleteLine,
  headerLine,
  parseBackup,
} from './cleanup-data.serde'

function snap(extra: Partial<Snapshot> = {}): Snapshot {
  return {
    conversations: [],
    conversationFlags: [],
    escalations: [],
    knowledgeGaps: [],
    rateBudgets: [],
    kbDocs: [],
    kbChunks: [],
    kbIngestionJobs: [],
    collateral: [],
    cohorts: [],
    leads: [],
    leadContext: [],
    agentProfiles: [],
    projectIds: ['p1', 'p2'],
    ...extra,
  }
}
const col = (id: string, extra: Partial<CollateralEntry> = {}): CollateralEntry => ({
  id,
  projectId: 'p1',
  externalUrl: 'https://x/a',
  storagePath: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  ...extra,
})
const cat = (plan: ReturnType<typeof planCleanup>, key: string) => plan.categories.find((c) => c.key === key)!

describe('D2: conversations and rate limits', () => {
  it('deletes every conversation, its messages subcollection and any other subcollection', () => {
    const plan = planCleanup(
      snap({
        conversations: [
          { id: 'c1', sub: { messages: ['m1', 'm2'], notes: ['n1'] } },
          { id: 'c2', sub: { messages: ['m3'] } },
          { id: 'c3' },
        ],
        conversationFlags: [{ id: 'f1' }],
        escalations: [{ id: 'e1' }, { id: 'e2' }],
        knowledgeGaps: [{ id: 'g1' }],
        rateBudgets: [{ id: 'r1' }],
      }),
    )
    expect(cat(plan, 'conversations').deletes).toEqual(['conversations/c1', 'conversations/c2', 'conversations/c3'])
    expect(cat(plan, 'conversations').subDeletes).toEqual([
      'conversations/c1/messages/m1',
      'conversations/c1/messages/m2',
      'conversations/c1/notes/n1',
      'conversations/c2/messages/m3',
    ])
    expect(plan.deletes).toContain('conversationFlags/f1')
    expect(plan.deletes).toContain('escalations/e2')
    expect(plan.deletes).toContain('knowledgeGaps/g1')
    expect(plan.deletes).toContain('rateBudgets/r1')
    expect(plan.problems).toEqual([])
  })

  it('deletes the subcollection docs of a phantom parent (no doc of its own) without planning the parent', () => {
    const plan = planCleanup(
      snap({
        conversations: [
          { id: 'c1', sub: { messages: ['m1'] } },
          { id: 'ghost', phantom: true, sub: { messages: ['m9'] } },
        ],
      }),
    )
    expect(cat(plan, 'conversations').deletes).toEqual(['conversations/c1'])
    expect(cat(plan, 'conversations').subDeletes).toEqual(['conversations/c1/messages/m1', 'conversations/ghost/messages/m9'])
    expect(plan.deletes).not.toContain('conversations/ghost')
    expect(plan.notes.join(' ')).toMatch(/1 parent paths have no document/)
  })

  it('never plans the kept collections (token tracking, audit, replyEdits)', () => {
    const plan = planCleanup(snap({ conversations: [{ id: 'c1', sub: { messages: ['m1'] } }] }))
    for (const p of plan.deletes) {
      expect(p).not.toMatch(/^(usageEvents|usageRollups|auditLogs|replyEdits|users|projects|appConfig|jobRuns|jobHeartbeats)\//)
    }
  })
})

describe('D3: superseded KB docs and their chunks', () => {
  const kbDocs = [
    { id: 'old1', status: 'superseded' },
    { id: 'old2', status: 'superseded' },
    { id: 'pub', status: 'published' },
    { id: 'unpub', status: 'unpublished' },
  ]
  const kbChunks = [
    { id: 'k1', docId: 'old1' },
    { id: 'k2', docId: 'old1' },
    { id: 'k3', docId: 'old2' },
    { id: 'k4', docId: 'pub' },
    { id: 'k5', docId: 'unpub' },
    { id: 'k6', docId: 'ghost' }, // points at no kbDoc: not in scope, left alone
    { id: 'k7' }, // no docId at all
  ]
  it('deletes only superseded docs and only the chunks that point at them', () => {
    const plan = planCleanup(snap({ kbDocs, kbChunks }))
    expect(cat(plan, 'kbDocsSuperseded').deletes).toEqual(['kbDocs/old1', 'kbDocs/old2'])
    expect(cat(plan, 'kbChunksOfSuperseded').deletes).toEqual(['kbChunks/k1', 'kbChunks/k2', 'kbChunks/k3'])
    expect(plan.deletes.some((p) => p === 'kbDocs/pub' || p === 'kbDocs/unpub')).toBe(false)
    expect(plan.deletes.some((p) => ['kbChunks/k4', 'kbChunks/k5', 'kbChunks/k6', 'kbChunks/k7'].includes(p))).toBe(false)
    expect(plan.notes.join(' ')).toMatch(/2 kbChunks point at no kbDoc/)
  })
  it('deletes every ingestion job with its shards, and lists the non-complete ones with timestamps', () => {
    const plan = planCleanup(
      snap({
        kbDocs,
        kbIngestionJobs: [
          { id: 'j1', status: 'complete', docId: 'pub', sub: { shards: ['000000', '000001'] } },
          { id: 'j2', status: 'complete', docId: 'old1' },
          { id: 'j3', status: 'processing', docId: 'pub', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-02T00:00:00.000Z' },
          { id: 'j4', status: 'pending', docId: 'gone', createdAt: '2026-03-05T00:00:00.000Z', updatedAt: null },
        ],
      }),
    )
    expect(cat(plan, 'kbIngestionJobs').deletes).toEqual(['kbIngestionJobs/j1', 'kbIngestionJobs/j2', 'kbIngestionJobs/j3', 'kbIngestionJobs/j4'])
    expect(cat(plan, 'kbIngestionJobs').subDeletes).toEqual(['kbIngestionJobs/j1/shards/000000', 'kbIngestionJobs/j1/shards/000001'])
    expect(plan.staleJobs).toEqual([
      { id: 'j3', status: 'processing', createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-02T00:00:00.000Z', docStatus: 'published' },
      { id: 'j4', status: 'pending', createdAt: '2026-03-05T00:00:00.000Z', updatedAt: null, docStatus: 'missing' },
    ])
  })
})

describe('D3: collateral', () => {
  it('uses externalUrl, falling back to storagePath, and trims', () => {
    expect(collateralLink({ externalUrl: ' https://x ', storagePath: 'a/b' })).toBe('https://x')
    expect(collateralLink({ externalUrl: '', storagePath: 'a/b' })).toBe('a/b')
    expect(collateralLink({ externalUrl: undefined, storagePath: '  ' })).toBeNull()
    expect(collateralLink({})).toBeNull()
  })

  it('keeps exactly one doc per project + link', () => {
    const r = planCollateral([
      col('c1'),
      col('c2'),
      col('c3'),
      col('c4', { projectId: 'p2' }), // same link, other project: its own group
      col('c5', { externalUrl: 'https://x/b' }),
    ])
    expect(r.groups).toBe(3)
    expect(r.duplicateIds).toHaveLength(2)
    const survivors = ['c1', 'c2', 'c3', 'c4', 'c5'].filter((id) => !r.duplicateIds.includes(id))
    expect(survivors).toHaveLength(3)
    expect(survivors).toContain('c4')
    expect(survivors).toContain('c5')
  })

  it('prefers the doc with both a url and a storage path, then the earliest created, then the lowest id', () => {
    const r1 = planCollateral([
      col('a', { storagePath: '' , createdAt: '2026-01-01T00:00:00.000Z' }),
      col('b', { storagePath: 'collateral/p1/x.pdf', createdAt: '2026-06-01T00:00:00.000Z' }),
    ])
    expect(r1.duplicateIds).toEqual(['a']) // b has both, so b is kept despite being newer

    const r2 = planCollateral([
      col('z', { createdAt: '2026-01-01T00:00:00.000Z' }),
      col('y', { createdAt: '2026-02-01T00:00:00.000Z' }),
    ])
    expect(r2.duplicateIds).toEqual(['y']) // earliest created kept

    const r3 = planCollateral([col('b'), col('a'), col('c')]) // same created time
    expect(r3.duplicateIds).toEqual(['b', 'c']) // lowest id kept

    const r4 = planCollateral([col('b', { createdAt: null }), col('a', { createdAt: '2026-01-01T00:00:00.000Z' })])
    expect(r4.duplicateIds).toEqual(['b']) // unknown created time ranks last
  })

  it('is independent of the order rows arrive in', () => {
    const rows = [col('c3'), col('c1', { storagePath: 'p' }), col('c2'), col('c9', { externalUrl: 'u2' })]
    const a = planCollateral(rows)
    const b = planCollateral([...rows].reverse())
    expect(a).toEqual(b)
  })

  it('deletes a doc with no url and no storage path, but keeps one that has a storage path', () => {
    const plan = planCleanup(
      snap({
        collateral: [
          col('keep1'),
          col('nolink1', { externalUrl: undefined, storagePath: '' }),
          col('nolink2', { externalUrl: '  ', storagePath: undefined }),
          col('pathonly', { projectId: 'p2', externalUrl: undefined, storagePath: 'collateral/p2/brochure.pdf' }),
        ],
      }),
    )
    expect(cat(plan, 'collateralNoLink').deletes).toEqual(['collateral/nolink1', 'collateral/nolink2'])
    expect(cat(plan, 'collateralDuplicates').deletes).toEqual([])
    expect(plan.deletes).not.toContain('collateral/pathonly')
    expect(plan.deletes).not.toContain('collateral/keep1')
    expect(plan.collateral.keptNotOpenable).toEqual(['pathonly'])
    expect(plan.kept.join('\n')).toMatch(/not openable/)
  })

  it('still dedupes storage-path-only docs by path', () => {
    const r = planCollateral([
      col('a', { externalUrl: undefined, storagePath: 'x/y.pdf' }),
      col('b', { externalUrl: undefined, storagePath: 'x/y.pdf' }),
    ])
    expect(r.duplicateIds).toEqual(['b'])
    expect(r.keptNotOpenable).toEqual(['a'])
  })

  it('reports collateral of no existing project but does not delete it unless duplicate or link-less', () => {
    const plan = planCleanup(snap({ collateral: [col('o1', { projectId: 'gone' })] }))
    expect(plan.deletes).toEqual([])
    expect(plan.notes.join(' ')).toMatch(/belong to no existing project/)
  })
})

describe('D4: cohorts and leads', () => {
  it('deletes cohorts, leads and leadContext, and removes only the cohortId field from profiles that carry it', () => {
    const plan = planCleanup(
      snap({
        cohorts: [{ id: 'co1' }],
        leads: [{ id: 'l1' }],
        leadContext: [{ id: 'lc1', sub: { notes: ['n'] } }],
        agentProfiles: [
          { id: 'u2', hasCohortId: true },
          { id: 'u1', hasCohortId: true },
          { id: 'u3', hasCohortId: false },
        ],
      }),
    )
    expect(plan.deletes).toEqual(['cohorts/co1', 'leadContext/lc1', 'leadContext/lc1/notes/n', 'leads/l1'])
    expect(plan.fieldDeletes).toEqual([
      { path: 'agentProfiles/u1', field: 'cohortId' },
      { path: 'agentProfiles/u2', field: 'cohortId' },
    ])
    expect(plan.deletes.some((p) => p.startsWith('agentProfiles/'))).toBe(false)
  })
})

describe('fingerprint', () => {
  const base = snap({
    conversations: [{ id: 'c1', sub: { messages: ['m1'] } }],
    kbDocs: [{ id: 'old', status: 'superseded' }],
    kbChunks: [{ id: 'k1', docId: 'old' }],
    collateral: [col('c1'), col('c2')],
    agentProfiles: [{ id: 'u1', hasCohortId: true }],
  })
  it('is stable across runs and input order', () => {
    const a = planCleanup(base)
    const b = planCleanup({
      ...base,
      collateral: [...base.collateral].reverse(),
      kbChunks: [...base.kbChunks].reverse(),
    })
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(b.fingerprint).toBe(a.fingerprint)
    expect(planCleanup(base).fingerprint).toBe(a.fingerprint)
  })
  it('changes when a deleted ref or a field delete changes', () => {
    const a = planCleanup(base).fingerprint
    expect(planCleanup({ ...base, conversations: [...base.conversations, { id: 'c9' }] }).fingerprint).not.toBe(a)
    expect(planCleanup({ ...base, agentProfiles: [{ id: 'u1', hasCohortId: false }] }).fingerprint).not.toBe(a)
    expect(planCleanup({ ...base, kbDocs: [{ id: 'old', status: 'published' }] }).fingerprint).not.toBe(a)
  })
  it('depends only on the refs, not on document contents or ids elsewhere', () => {
    const p = planCleanup(base)
    expect(p.fingerprint).toBe(fingerprintPlan(p.deletes, p.fieldDeletes))
    expect(fingerprintPlan(['a/1', 'a/2', 'a/1'], [])).toBe(fingerprintPlan(['a/2', 'a/1'], []))
  })
})

describe('backup serialize / deserialize round trip', () => {
  const refFor = (p: string) => ({ path: p })
  it('round-trips timestamps, vectors, nested data, dates, geopoints and bytes', () => {
    const data = {
      title: 'x',
      n: 3,
      neg: -0.5,
      nope: null,
      flag: true,
      when: new Timestamp(1_800_000_000, 123_456_789),
      date: new Date('2026-12-28T01:02:03.004Z'),
      pos: new GeoPoint(3.1, 101.6),
      raw: Buffer.from([1, 2, 3, 250]),
      list: [1, 'a', { deep: new Timestamp(5, 6) }],
      nested: { a: { b: [new Timestamp(7, 0)] } },
      embedding: FieldValue.vector([0.25, -0.5, 1]),
      weird: NaN,
    }
    const encoded = encodeData(data as unknown as Record<string, unknown>)
    // The encoded form is plain JSON and tagged.
    const text = JSON.stringify(encoded)
    expect(text).toContain('"__type":"timestamp"')
    expect(text).toContain('"__type":"vector"')
    expect(JSON.parse(text)).toEqual(encoded)
    const back = decodeData(JSON.parse(text), refFor)
    expect(back.when).toBeInstanceOf(Timestamp)
    expect((back.when as Timestamp).seconds).toBe(1_800_000_000)
    expect((back.when as Timestamp).nanoseconds).toBe(123_456_789)
    expect((back.list as unknown[])[2]).toEqual({ deep: new Timestamp(5, 6) })
    expect(back.date).toEqual(data.date)
    expect((back.pos as GeoPoint).isEqual(data.pos)).toBe(true)
    expect(Buffer.from(back.raw as Buffer)).toEqual(data.raw)
    expect(Number.isNaN(back.weird)).toBe(true)
    // The vector is rebuilt as a vector value that encodes back to the same numbers.
    expect(encodeData({ e: back.embedding })).toEqual({ e: { __type: 'vector', values: [0.25, -0.5, 1] } })
    // Re-encoding the decoded doc reproduces the original encoding exactly.
    expect(encodeData(back)).toEqual(encoded)
  })

  it('refuses a document field named like the type tag', () => {
    expect(() => encodeData({ x: { __type: 'timestamp' } })).toThrow(/__type/)
  })

  it('writes and parses the line-per-entry backup file', () => {
    const docs = [
      { path: 'conversations/c1', data: encodeData({ a: new Timestamp(1, 2), v: FieldValue.vector([1, 2]) } as unknown as Record<string, unknown>) },
      { path: 'conversations/c1/messages/m1', data: encodeData({ text: 'hello' }) },
    ]
    const fields = [{ path: 'agentProfiles/u1', field: 'cohortId', value: 'cohort-1' }]
    const header = { kind: 'cleanup-116' as const, fingerprint: 'f', takenAt: '2026-12-28T00:00:00.000Z', docCount: 2, fieldDeleteCount: 1 }
    const text =
      [headerLine(header), docLine(docs[0], true), docLine(docs[1], false), DOCS_END, fieldDeleteLine(fields[0], true), FILE_END].join('\n') + '\n'
    // Valid JSON as a whole.
    const whole = JSON.parse(text) as { docs: unknown[]; fieldDeletes: unknown[] }
    expect(whole.docs).toHaveLength(2)
    expect(whole.fieldDeletes).toHaveLength(1)
    const parsed = parseBackup(text)
    expect(parsed.header).toEqual(header)
    expect(parsed.docs).toEqual(docs)
    expect(parsed.fieldDeletes).toEqual(fields)
  })

  it('rejects a truncated backup', () => {
    const header = { kind: 'cleanup-116' as const, fingerprint: 'f', takenAt: 't', docCount: 1, fieldDeleteCount: 0 }
    const text = [headerLine(header), docLine({ path: 'a/1', data: {} }, true), DOCS_END].join('\n')
    expect(() => parseBackup(text)).toThrow(/truncated/)
  })
})
